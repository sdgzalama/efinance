// Changes to an existing loan, apart from its journey (loans.ts) and the money received
// (repayments.ts). All under /api/loans, all for signed-in staff.
//
//   PUT  /api/loans/16                          change the application (only while Awaiting Approval)
//   PUT  /api/loans/16/officer                  another loan officer
//   PUT  /api/loans/16/end-date                 another end date (needs a reason)
//   POST /api/loans/16/additions                "Addition Loan", more money lent on the same loan
//   POST /api/loans/16/additions/3/cancel       
//   POST /api/loans/16/charges                  "Add Charges": a fee or a penalty
//   POST /api/loans/16/charges/5/cancel         
//   POST /api/loans/16/transfer                 the loan and its borrower move to another branch
//   POST /api/loans/16/restructure              what is still owed becomes a new loan
//
// Additions and charges change the schedule; changeExtras (loanAccount.ts) works it out again.

import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import { guardBranch, requireAuth, requirePermission, signedInUser } from '../auth.js';
import { cancelEntry, moneyAccount, postEntry } from '../ledger.js';
import { cents, changeExtras, loadSchedule, loanBalance, logEvent, round, saveSchedule } from '../loanAccount.js';
import { today } from '../loanMath.js';
import { HttpError, idParam, oneOf, pastDate, requiredAmount, requiredDate, requiredId, requiredText } from '../validate.js';
import { changeLoan, checkGroupLimit, insertLoan, loanNumber, planFor, readTerms, RUNNING_STATUSES } from './loans.js';

export const loanChangesRouter = Router();
loanChangesRouter.use(requireAuth);
loanChangesRouter.param('id', guardBranch('loans'));

const ONLY_ACTIVE = 'This can only be done on an active loan';
const money = (amount: number) => amount.toLocaleString('en-US', { minimumFractionDigits: 2 });
const dateText = (isoDate: string) => isoDate.split('-').reverse().join('.');

// --- Edit the application ---

loanChangesRouter.put('/:id', requirePermission('loans.apply'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const productId = requiredId(req.body?.productId, 'the loan product');
  const officerId = requiredId(req.body?.officerId, 'the loan officer');
  const terms = readTerms(req.body);
  await changeLoan(
    id,
    ['pending'],
    'Only a loan awaiting approval can be edited. Cancel the approval first',
    async (connection, loan) => {
      if (loan.group_id) await checkGroupLimit(connection, loan.group_id, terms.principal, id);
      if (productId !== loan.product_id) {
        const [[product]] = await connection.query<RowDataPacket[]>(
          'SELECT is_group FROM loan_products WHERE id = ? AND is_active = 1',
          [productId],
        );
        // A group loan stays a group loan, and an ordinary loan can't become one.
        if (!product || (product.is_group === 1) !== (loan.group_id !== null)) {
          throw new HttpError(400, 'Choose the loan product');
        }
      }
      if (officerId !== loan.loan_officer_id) await officerName(connection, officerId);

      const plan = planFor(terms);
      await connection.query('UPDATE loans SET ? WHERE id = ?', [
        {
          product_id: productId,
          interest_method: terms.interestMethod,
          interest_rate: terms.interestRate,
          repayment_cycle: terms.cycle,
          installments: terms.installments,
          proposed_amount: terms.principal,
          principal: terms.principal,
          interest: plan.interest,
          fees: terms.applicationFee,
          disbursement_date: terms.disbursementDate,
          first_payment_date: terms.firstPaymentDate,
          end_date: plan.endDate,
          loan_officer_id: officerId,
        },
        id,
      ]);
      await saveSchedule(connection, id, plan);
      await logEvent(
        connection,
        id,
        user.id,
        'Application edited',
        `${money(loan.principal)} at ${loan.interest_rate} %, ${loan.installments} ${loan.repayment_cycle} → ` +
          `${money(terms.principal)} at ${terms.interestRate} %, ${terms.installments} ${terms.cycle}`,
      );
    },
  );
  res.json({ ok: true });
});

// The officer's name, or an error when that person can't be chosen.
async function officerName(connection: PoolConnection, officerId: number): Promise<string> {
  const [[officer]] = await connection.query<RowDataPacket[]>(
    "SELECT COALESCE(NULLIF(full_name, ''), username) AS name FROM users WHERE id = ? AND is_active = 1",
    [officerId],
  );
  if (!officer) throw new HttpError(400, 'Choose the loan officer');
  return officer.name;
}

loanChangesRouter.put('/:id/officer', requirePermission('loans.change'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const officerId = requiredId(req.body?.officerId, 'the loan officer');
  await changeLoan(id, RUNNING_STATUSES, 'This loan is finished, so its officer stays', async (connection) => {
    const name = await officerName(connection, officerId);
    await connection.query('UPDATE loans SET loan_officer_id = ? WHERE id = ?', [officerId, id]);
    await logEvent(connection, id, user.id, 'Loan officer changed', `Now ${name}`);
  });
  res.json({ ok: true });
});

// The end date is the day of the last instalment, so that instalment moves with it.
loanChangesRouter.put('/:id/end-date', requirePermission('loans.change'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const endDate = requiredDate(req.body?.endDate, 'End Date');
  const reason = requiredText(req.body?.reason, 'the reason', 500);
  await changeLoan(id, ['active'], ONLY_ACTIVE, async (connection, loan) => {
    const schedule = await loadSchedule(connection, id);
    const earliest = schedule[schedule.length - 2]?.dueDate ?? loan.released_on!;
    if (endDate <= earliest) throw new HttpError(400, `The end date must be after ${dateText(earliest)}`);
    await changeExtras(connection, id, today(), () =>
      connection.query('UPDATE loans SET custom_end_date = ? WHERE id = ?', [endDate, id]),
    );
    await logEvent(connection, id, user.id, 'End date changed', `${dateText(loan.end_date!)} → ${dateText(endDate)}. ${reason}`);
  });
  res.json({ ok: true });
});

// --- Addition Loan ---

loanChangesRouter.post('/:id/additions', requirePermission('loans.change'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const addedOn = pastDate(req.body?.addedOn, 'The addition date');
  const amount = requiredAmount(req.body?.amount, 'the amount');
  const accountId = requiredId(req.body?.accountId, 'what the money is paid from');
  await changeLoan(id, ['active'], ONLY_ACTIVE, async (connection, loan) => {
    if (addedOn < loan.released_on!) throw new HttpError(400, 'The addition date is before the loan was paid out');
    if (loan.group_id) await checkGroupLimit(connection, loan.group_id, round(loan.principal + amount), id);
    const account = await moneyAccount(connection, accountId);
    // The same flat interest as the loan itself: once, at the loan's rate.
    const interest = round((amount * loan.interest_rate) / 100);
    await changeExtras(connection, id, today(), async () => {
      const [result] = await connection.query<ResultSetHeader>('INSERT INTO loan_additions SET ?', [
        { loan_id: id, added_on: addedOn, principal: amount, interest, account_id: account.id, created_by: user.id },
      ]);
      await postEntry(connection, {
        kind: 'addition',
        sourceId: result.insertId,
        branchId: loan.branch_id,
        date: addedOn,
        title: `Addition to loan ${loanNumber(id)}`,
        description: loan.borrower_name,
        userId: user.id,
        lines: [
          { account: 'loans', debit: amount },
          { account: account.id, credit: amount },
        ],
      });
    });
  });
  res.status(201).json({ ok: true });
});

loanChangesRouter.post('/:id/additions/:additionId/cancel', requirePermission('loans.change'), async (req, res) => {
  const id = idParam(req.params.id);
  const additionId = idParam(req.params.additionId);
  const user = signedInUser(res);
  const reason = requiredText(req.body?.reason, 'the reason', 500);
  await changeLoan(id, ['active'], ONLY_ACTIVE, async (connection, loan) => {
    const [[addition]] = await connection.query<RowDataPacket[]>(
      'SELECT cancelled_at FROM loan_additions WHERE id = ? AND loan_id = ?',
      [additionId, id],
    );
    if (!addition) throw new HttpError(404, 'Addition not found');
    if (addition.cancelled_at !== null) throw new HttpError(409, 'This addition is already cancelled');
    const [[entry]] = await connection.query<RowDataPacket[]>(
      "SELECT branch_id FROM journal_entries WHERE kind = 'addition' AND source_id = ? AND cancelled_at IS NULL",
      [additionId],
    );
    if (entry && entry.branch_id !== loan.branch_id) {
      throw new HttpError(409, 'Another branch paid this out. Transfer the loan back to that branch first');
    }
    await changeExtras(connection, id, today(), () =>
      connection.query('UPDATE loan_additions SET cancelled_at = NOW(), cancelled_by = ?, cancel_reason = ? WHERE id = ?', [
        user.id,
        reason,
        additionId,
      ]),
    );
    await cancelEntry(connection, 'addition', additionId, user.id, reason);
  });
  res.json({ ok: true });
});

// --- Charges ---

loanChangesRouter.post('/:id/charges', requirePermission('loans.charge'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const type = oneOf(req.body?.type, 'the charges type', ['fees', 'penalty'] as const);
  const chargedOn = pastDate(req.body?.chargedOn, 'The charges date');
  const amount = requiredAmount(req.body?.amount, 'the amount');
  await changeLoan(id, ['active'], ONLY_ACTIVE, async (connection, loan) => {
    if (chargedOn < loan.released_on!) throw new HttpError(400, 'The charges date is before the loan was paid out');
    // Nothing goes in the books yet: a charge is income once it is paid.
    await changeExtras(connection, id, today(), () =>
      connection.query('INSERT INTO loan_charges SET ?', [
        { loan_id: id, type, charged_on: chargedOn, amount, created_by: user.id },
      ]),
    );
  });
  res.status(201).json({ ok: true });
});

loanChangesRouter.post('/:id/charges/:chargeId/cancel', requirePermission('loans.change'), async (req, res) => {
  const id = idParam(req.params.id);
  const chargeId = idParam(req.params.chargeId);
  const user = signedInUser(res);
  const reason = requiredText(req.body?.reason, 'the reason', 500);
  await changeLoan(id, ['active'], ONLY_ACTIVE, async (connection) => {
    const [[charge]] = await connection.query<RowDataPacket[]>(
      'SELECT cancelled_at FROM loan_charges WHERE id = ? AND loan_id = ?',
      [chargeId, id],
    );
    if (!charge) throw new HttpError(404, 'Charge not found');
    if (charge.cancelled_at !== null) throw new HttpError(409, 'This charge is already cancelled');
    await changeExtras(connection, id, today(), () =>
      connection.query('UPDATE loan_charges SET cancelled_at = NOW(), cancelled_by = ?, cancel_reason = ? WHERE id = ?', [
        user.id,
        reason,
        chargeId,
      ]),
    );
  });
  res.json({ ok: true });
});

// --- Transfer to another branch ---

loanChangesRouter.post('/:id/transfer', requirePermission('loans.transfer'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const toBranchId = requiredId(req.body?.toBranchId, 'the branch');
  await changeLoan(id, RUNNING_STATUSES, 'A finished loan stays in its branch', async (connection, loan) => {
    if (toBranchId === loan.branch_id) throw new HttpError(400, 'The loan is already in that branch');
    if (loan.group_id) throw new HttpError(409, 'This is a group loan. It stays in the branch of its group');
    const [branches] = await connection.query<RowDataPacket[]>('SELECT id, name FROM branches WHERE id IN (?)', [
      [loan.branch_id, toBranchId],
    ]);
    const nameOf = (branchId: number) => branches.find((branch) => branch.id === branchId)?.name as string | undefined;
    const to = nameOf(toBranchId);
    if (!to) throw new HttpError(400, 'Choose the branch');

    // The borrower goes along, but not while they still owe money in a group of the old branch.
    const [[groupLoan]] = await connection.query<RowDataPacket[]>(
      'SELECT id FROM loans WHERE borrower_id = ? AND group_id IS NOT NULL AND status IN (?) LIMIT 1',
      [loan.borrower_id, RUNNING_STATUSES],
    );
    if (groupLoan) {
      throw new HttpError(409, `This borrower still has group loan ${loanNumber(groupLoan.id)} in this branch`);
    }
    await connection.query('UPDATE loans SET branch_id = ? WHERE id = ?', [toBranchId, id]);
    await connection.query('UPDATE borrowers SET branch_id = ?, group_id = NULL WHERE id = ?', [toBranchId, loan.borrower_id]);
    await logEvent(connection, id, user.id, 'Transferred', `${nameOf(loan.branch_id)} → ${to}`);

    // In the books: the old branch hands over what is owed, the new branch takes it on.
    const { owed } = await loanBalance(connection, id);
    if (loan.status === 'active' && owed.principal > 0) {
      const entry = {
        kind: 'loan_transfer' as const,
        sourceId: id,
        date: today(),
        description: loan.borrower_name,
        userId: user.id,
      };
      await postEntry(connection, {
        ...entry,
        branchId: loan.branch_id,
        title: `Loan ${loanNumber(id)} moved to ${to}`,
        lines: [
          { account: 'interbranch', debit: owed.principal },
          { account: 'loans', credit: owed.principal },
        ],
      });
      await postEntry(connection, {
        ...entry,
        branchId: toBranchId,
        title: `Loan ${loanNumber(id)} came from ${nameOf(loan.branch_id)}`,
        lines: [
          { account: 'loans', debit: owed.principal },
          { account: 'interbranch', credit: owed.principal },
        ],
      });
    }
  });
  res.json({ ok: true });
});

// --- Loan Restructure ---

// The borrower can't keep up: everything still owed becomes the principal of a new loan with new
// terms, and the old loan ends. eFinance's rule: the interest must have been paid first.
loanChangesRouter.post('/:id/restructure', requirePermission('loans.change'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const restructuredOn = pastDate(req.body?.restructuredOn, 'The restructure date');
  const newId = await changeLoan(id, ['active'], ONLY_ACTIVE, async (connection, loan) => {
    if (restructuredOn < loan.released_on!) throw new HttpError(400, 'The date is before the loan was paid out');
    const { original, owed, totalPaid, totalOwed } = await loanBalance(connection, id);
    if (cents(totalPaid) < cents(original.interest)) {
      throw new HttpError(
        409,
        `Please complete the interest payments first: TZS ${money(original.interest)}, of which ${money(totalPaid)} is paid`,
      );
    }
    const terms = readTerms({
      ...req.body,
      interestMethod: 'flat',
      principal: String(totalOwed),
      disbursementDate: restructuredOn,
    });
    if (loan.group_id) await checkGroupLimit(connection, loan.group_id, totalOwed, id);

    const loanId = await insertLoan(connection, {
      borrowerId: loan.borrower_id,
      branchId: loan.branch_id,
      groupId: loan.group_id,
      productId: loan.product_id,
      officerId: loan.loan_officer_id ?? user.id,
      createdBy: user.id,
      terms,
    });
    // It starts at once: no money is paid out, and someone who may change loans has just agreed to it.
    await connection.query(
      `UPDATE loans SET status = 'active', released_on = ?, approved_on = ?, approved_by = ?, disbursed_by = ?,
                        approval_notes = ?, restructured_from_id = ?
        WHERE id = ?`,
      [restructuredOn, restructuredOn, user.id, user.id, `Replaces loan ${loanNumber(id)}`, id, loanId],
    );
    await connection.query("UPDATE loans SET status = 'restructured', closed_on = ? WHERE id = ?", [restructuredOn, id]);
    await postEntry(connection, {
      kind: 'restructure',
      sourceId: loanId,
      branchId: loan.branch_id,
      date: restructuredOn,
      title: `Loan ${loanNumber(id)} restructured as ${loanNumber(loanId)}`,
      description: loan.borrower_name,
      userId: user.id,
      lines: [
        { account: 'loans', debit: totalOwed },
        { account: 'loans', credit: owed.principal },
        { account: 'interest', credit: owed.interest },
        { account: 'fees', credit: owed.fees },
        { account: 'penalties', credit: owed.penalty },
      ],
    });
    await logEvent(connection, id, user.id, 'Restructured', `TZS ${money(totalOwed)} moved to loan ${loanNumber(loanId)}`);
    return loanId;
  });
  res.status(201).json({ loan: { id: newId } });
});
