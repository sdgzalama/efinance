// Loans: apply, approve, reject, pay out (disburse), list and details. Every route needs a
// signed-in staff member; the ones marked "admins" also need the admin role.
//
//   GET    /api/loans/options              loan products and loan officers for the application form
//   POST   /api/loans/preview              works out interest, end date and schedule (saves nothing)
//   POST   /api/loans                      new loan application                → Awaiting Approval
//   GET    /api/loans?view=approval&…      one of the eFinance loan lists (see VIEWS)
//   GET    /api/loans?view=all&groupId=3   every loan of one group (for the group's page)
//   GET    /api/loans/16                   loan details: balance, schedule, repayments, collateral
//   POST   /api/loans/16/approve           Awaiting Approval   → Awaiting Disbursal
//   POST   /api/loans/16/request-reject    Awaiting Approval           → Awaiting Reject (needs a reason)
//   POST   /api/loans/16/cancel-reject     Awaiting Reject             → Awaiting Approval
//   POST   /api/loans/16/reject            Awaiting Approval / Awaiting Reject → Rejected
//   POST   /api/loans/16/unreject          Rejected            → Awaiting Approval
//   POST   /api/loans/16/cancel-approval   Awaiting Disbursal  → Awaiting Approval
//   POST   /api/loans/16/disburse          Awaiting Disbursal  → Active (the money is paid out)
//   POST   /api/loans/16/cancel-disburse   Active, nothing repaid yet → Awaiting Disbursal
//   DELETE /api/loans/16                   only a loan whose money was never paid out
//
// The interest and the schedule are always worked out here on the server (loanMath.ts), never
// taken from the app, so every loan follows the same rule.
//
// What happens to a loan after that is in loanChanges.ts (edit, addition, charges, transfer …) and
// repayments.ts (money received). The money paid out is written in the books (ledger.ts).
//
// Group loans are made in groups.ts (one loan per member) with the helpers exported here. After
// that they are ordinary loans: the same lists, approval, disbursal and details.

import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import { checkBranchOf, guardBranch, requireAuth, requirePermission, signedInUser } from '../auth.js';
import { db, likePattern, withTransaction } from '../db.js';
import { cancelEntry, moneyAccount, postEntry } from '../ledger.js';
import { cents, logEvent, round, saveSchedule } from '../loanAccount.js';
import {
  coverInstallments,
  INTEREST_METHODS,
  planFlatLoan,
  REPAYMENT_CYCLES,
  today,
  type LoanPlan,
  type LoanTerms,
  type RepaymentCycle,
} from '../loanMath.js';
import {
  HttpError,
  idParam,
  oneOf,
  optionalAmount,
  optionalText,
  pastDate,
  percent,
  requiredAmount,
  requiredDate,
  requiredId,
  requiredText,
  wholeNumber,
} from '../validate.js';

export const loansRouter = Router();
loansRouter.use(requireAuth);
loansRouter.param('id', guardBranch('loans'));

export type LoanStatus = 'pending' | 'reject_requested' | 'approved' | 'active' | 'closed' | 'restructured' | 'rejected';

// Loans that are neither finished nor turned down: on their way to being paid out, or being repaid.
export const RUNNING_STATUSES: LoanStatus[] = ['pending', 'reject_requested', 'approved', 'active'];

// The eFinance loan lists and the statuses each one shows.
const VIEWS: Record<string, LoanStatus[]> = {
  active: ['active'], // "All Loans"
  awaiting: ['pending', 'reject_requested', 'approved'], // "Awaiting Loans": everything not paid out yet
  approval: ['pending'],
  disbursal: ['approved'],
  reject: ['reject_requested'],
  rejected: ['rejected'],
  closed: ['closed'],
  all: [...RUNNING_STATUSES, 'closed', 'restructured', 'rejected'],
};

// The "Sort" choices. Only these fixed pieces of SQL can be used, never text from the app.
const SORTS: Record<string, string> = {
  newest: 'l.id DESC',
  name: 'b.full_name ASC, l.id DESC',
  'disbursed-asc': 'l.disbursement_date ASC, l.id ASC',
  'disbursed-desc': 'l.disbursement_date DESC, l.id DESC',
  'end-asc': 'l.end_date ASC, l.id ASC',
  'end-desc': 'l.end_date DESC, l.id DESC',
};

// "No. of rows" choices.
const ROW_LIMITS = [25, 50, 100, 200, 500];

// eFinance shows loan numbers with 6 digits: 15 → "000015".
export const loanNumber = (id: number) => String(id).padStart(6, '0');

// --- Reading the loan terms the app sends ---

function checkDates(disbursementDate: string, firstPaymentDate: string) {
  if (firstPaymentDate <= disbursementDate) {
    throw new HttpError(400, 'First Payment Date must be after the Disbursement Date');
  }
}

export function readTerms(body: Record<string, unknown> | undefined) {
  const terms = {
    interestMethod: oneOf(body?.interestMethod, 'the interest method', INTEREST_METHODS),
    cycle: oneOf(body?.cycle, 'the loan term', REPAYMENT_CYCLES),
    installments: wholeNumber(body?.installments, 'No. of Repayments', 1, 1000),
    interestRate: percent(body?.interestRate, 'Interest Rate'),
    principal: requiredAmount(body?.principal, 'Principal Amount'),
    applicationFee: optionalAmount(body?.applicationFee, 'Application fee') ?? 0,
    disbursementDate: requiredDate(body?.disbursementDate, 'Disbursement Date'),
    firstPaymentDate: requiredDate(body?.firstPaymentDate, 'First Payment Date'),
  };
  checkDates(terms.disbursementDate, terms.firstPaymentDate);
  return terms;
}

export function planFor(terms: ReturnType<typeof readTerms>): LoanPlan {
  return planFlatLoan({
    principal: terms.principal,
    interestRate: terms.interestRate,
    fees: terms.applicationFee,
    installments: terms.installments,
    cycle: terms.cycle,
    firstPaymentDate: terms.firstPaymentDate,
  });
}

// Saves a new loan application (status "pending") with its schedule, and gives back its id.
export async function insertLoan(
  connection: PoolConnection,
  loan: {
    borrowerId: number;
    branchId: number;
    groupId: number | null; // the group it is taken in; null = an ordinary loan
    productId: number;
    officerId: number;
    createdBy: number;
    terms: ReturnType<typeof readTerms>;
  },
): Promise<number> {
  const { terms } = loan;
  const plan = planFor(terms);
  const [result] = await connection.query<ResultSetHeader>('INSERT INTO loans SET ?', [
    {
      borrower_id: loan.borrowerId,
      branch_id: loan.branchId,
      group_id: loan.groupId,
      product_id: loan.productId,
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
      loan_officer_id: loan.officerId,
      created_by: loan.createdBy,
    },
  ]);
  await saveSchedule(connection, result.insertId, plan);
  return result.insertId;
}

// The rule of group loans: the members' running loans together may not be more than the group's
// loan amount. Call it before a group loan of `amount` is added or changed. `exceptLoanId` is the
// loan being changed, so its old amount isn't counted as well.
// FOR UPDATE makes a second person adding to the same group wait, so two loans can't both take
// the last of the money.
export async function checkGroupLimit(
  connection: PoolConnection,
  groupId: number,
  amount: number,
  exceptLoanId = 0,
) {
  const [[group]] = await connection.query<RowDataPacket[]>(
    'SELECT loan_amount FROM borrower_groups WHERE id = ? FOR UPDATE',
    [groupId],
  );
  if (!group) throw new HttpError(404, 'Group not found');
  const [[used]] = await connection.query<RowDataPacket[]>(
    'SELECT COALESCE(SUM(principal), 0) AS total FROM loans WHERE group_id = ? AND id <> ? AND status IN (?)',
    [groupId, exceptLoanId, RUNNING_STATUSES],
  );
  const left = round(group.loan_amount - used!.total);
  if (cents(amount) > cents(left)) {
    const text = Math.max(left, 0).toLocaleString('en-US', { minimumFractionDigits: 2 });
    throw new HttpError(409, `Total loan amount exceeds the group loan amount. TZS ${text} is left`);
  }
}

// --- Form choices and the live preview ---

loansRouter.get('/options', async (_req, res) => {
  const [products] = await db.query<RowDataPacket[]>(
    `SELECT id, name, is_group, interest_rate, repayment_cycle, installments, application_fee
       FROM loan_products WHERE is_active = 1 ORDER BY name`,
  );
  const [officers] = await db.query<RowDataPacket[]>(
    "SELECT id, COALESCE(NULLIF(full_name, ''), username) AS name FROM users WHERE is_active = 1 ORDER BY name",
  );
  // Where money can be paid out from or received in ("Payment Mode").
  const [moneyAccounts] = await db.query<RowDataPacket[]>(
    'SELECT id, name FROM accounts WHERE is_money = 1 AND is_active = 1 ORDER BY code',
  );
  res.json({
    products: products.map((p) => ({
      id: p.id,
      name: p.name,
      isGroup: p.is_group === 1,
      // What a new application starts with (Settings → Loan Products).
      interestRate: p.interest_rate,
      cycle: p.repayment_cycle,
      installments: p.installments,
      applicationFee: p.application_fee,
    })),
    officers,
    moneyAccounts,
  });
});

// The review on the application form: what the loan will cost and when each instalment is due.
loansRouter.post('/preview', (req, res) => {
  res.json({ plan: planFor(readTerms(req.body)) });
});

// --- New application ---

loansRouter.post('/', requirePermission('loans.apply'), async (req, res) => {
  const user = signedInUser(res);
  const borrowerId = requiredId(req.body?.borrowerId, 'the borrower');
  await checkBranchOf(user, 'borrowers', borrowerId);
  const productId = requiredId(req.body?.productId, 'the loan product');
  const officerId = requiredId(req.body?.officerId, 'the loan officer');
  const terms = readTerms(req.body);

  const loanId = await withTransaction(async (connection) => {
    const [[borrower]] = await connection.query<RowDataPacket[]>('SELECT branch_id FROM borrowers WHERE id = ?', [
      borrowerId,
    ]);
    if (!borrower) throw new HttpError(404, 'Borrower not found');
    const [[product]] = await connection.query<RowDataPacket[]>(
      'SELECT is_group FROM loan_products WHERE id = ? AND is_active = 1',
      [productId],
    );
    if (!product) throw new HttpError(400, 'Choose the loan product');
    if (product.is_group === 1) throw new HttpError(400, 'Group loans are added on the Groups screen');
    const [[officer]] = await connection.query<RowDataPacket[]>('SELECT id FROM users WHERE id = ? AND is_active = 1', [
      officerId,
    ]);
    if (!officer) throw new HttpError(400, 'Choose the loan officer');

    return insertLoan(connection, {
      borrowerId,
      branchId: borrower.branch_id,
      groupId: null,
      productId,
      officerId,
      createdBy: user.id,
      terms,
    });
  });

  res.status(201).json({ loan: { id: loanId } });
});

// --- Lists ---

loansRouter.get('/', requirePermission('loans.view'), async (req, res) => {
  const statuses = VIEWS[String(req.query.view ?? 'active')];
  if (!statuses) throw new HttpError(400, 'Unknown loan list');
  const branchId = Number(req.query.branchId) || 0;
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
  const productId = Number(req.query.productId) || 0;
  const officerId = Number(req.query.officerId) || 0;
  const groupId = Number(req.query.groupId) || 0;
  const order = SORTS[String(req.query.sort ?? 'newest')] ?? SORTS.newest;
  const requestedLimit = Number(req.query.limit);
  const limit = ROW_LIMITS.includes(requestedLimit) ? requestedLimit : 50;

  const where = ['l.branch_id = ?', 'l.status IN (?)'];
  const params: unknown[] = [branchId, statuses];
  if (search) {
    // Name, phone or check number contains the text; a number may also be the loan ID.
    const like = likePattern(search);
    const matches = ['b.full_name LIKE ?', 'b.phone LIKE ?', 'b.check_number LIKE ?'];
    params.push(like, like, like);
    if (/^\d+$/.test(search)) {
      matches.push('l.id = ?');
      params.push(Number(search));
    }
    where.push(`(${matches.join(' OR ')})`);
  }
  if (productId) {
    where.push('l.product_id = ?');
    params.push(productId);
  }
  if (officerId) {
    where.push('l.loan_officer_id = ?');
    params.push(officerId);
  }
  if (groupId) {
    where.push('l.group_id = ?');
    params.push(groupId);
  }
  params.push(limit);

  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT l.id, l.borrower_id, b.full_name AS borrower_name, p.name AS product, l.repayment_cycle,
            l.installments, l.disbursement_date, l.first_payment_date, l.released_on, l.end_date,
            l.principal, l.interest, l.fees, l.penalty, l.status, l.created_at, l.reject_reason,
            COALESCE(NULLIF(o.full_name, ''), o.username) AS officer,
            COALESCE(r.paid, 0) AS paid, COALESCE(r.paid_scheduled, 0) AS paid_scheduled
       FROM loans l
       JOIN borrowers b ON b.id = l.borrower_id
       JOIN loan_products p ON p.id = l.product_id
       LEFT JOIN users o ON o.id = l.loan_officer_id
       LEFT JOIN (SELECT loan_id, SUM(amount) AS paid,
                         SUM(principal_part + interest_part + fees_part) AS paid_scheduled
                    FROM repayments WHERE cancelled_at IS NULL GROUP BY loan_id) r ON r.loan_id = l.id
      WHERE ${where.join(' AND ')}
      ORDER BY ${order}
      LIMIT ?`,
    params,
  );

  // The instalment amounts of these loans, to count how many are fully paid ("Install 3/4").
  const amountsByLoan = new Map<number, number[]>();
  if (rows.length > 0) {
    const [lines] = await db.query<RowDataPacket[]>(
      'SELECT loan_id, amount FROM loan_installments WHERE loan_id IN (?) ORDER BY loan_id, number',
      [rows.map((row) => row.id)],
    );
    for (const line of lines) {
      const list = amountsByLoan.get(line.loan_id) ?? [];
      list.push(line.amount);
      amountsByLoan.set(line.loan_id, list);
    }
  }

  res.json({
    loans: rows.map((l) => {
      const due = round(l.principal + l.interest + l.fees + l.penalty);
      const amounts = amountsByLoan.get(l.id) ?? [];
      const covered = coverInstallments(amounts, l.paid_scheduled);
      return {
        id: l.id,
        loanNumber: loanNumber(l.id),
        borrowerId: l.borrower_id,
        borrowerName: l.borrower_name,
        product: l.product,
        cycle: l.repayment_cycle,
        installments: l.installments,
        paidInstallments: covered.filter((paid, i) => cents(paid) >= cents(amounts[i]!)).length,
        disbursementDate: l.disbursement_date,
        firstPaymentDate: l.first_payment_date,
        releasedOn: l.released_on,
        endDate: l.end_date,
        principal: l.principal,
        interest: l.interest,
        fees: l.fees,
        penalty: l.penalty,
        due,
        paid: l.paid,
        outstanding: round(due - l.paid),
        officer: l.officer,
        status: l.status,
        submittedOn: String(l.created_at).slice(0, 10),
        rejectReason: l.reject_reason,
      };
    }),
  });
});

// --- Details ---

loansRouter.get('/:id', requirePermission('loans.view'), async (req, res) => {
  const id = idParam(req.params.id);
  const name = (alias: string) => `COALESCE(NULLIF(${alias}.full_name, ''), ${alias}.username)`;
  const [[l]] = await db.query<RowDataPacket[]>(
    `SELECT l.*, b.full_name AS borrower_name, b.phone AS borrower_phone, b.position AS borrower_position,
            b.check_number AS borrower_check_number, p.name AS product, br.name AS branch_name,
            g.name AS group_name,
            (SELECT n.id FROM loans n WHERE n.restructured_from_id = l.id LIMIT 1) AS restructured_to_id,
            ${name('o')} AS officer_name, ${name('c')} AS created_by_name, ${name('a')} AS approved_by_name,
            ${name('d')} AS disbursed_by_name, ${name('q')} AS reject_requested_by_name,
            ${name('x')} AS rejected_by_name
       FROM loans l
       JOIN borrowers b ON b.id = l.borrower_id
       JOIN loan_products p ON p.id = l.product_id
       JOIN branches br ON br.id = l.branch_id
       JOIN users c ON c.id = l.created_by
       LEFT JOIN borrower_groups g ON g.id = l.group_id
       LEFT JOIN users o ON o.id = l.loan_officer_id
       LEFT JOIN users a ON a.id = l.approved_by
       LEFT JOIN users d ON d.id = l.disbursed_by
       LEFT JOIN users q ON q.id = l.reject_requested_by
       LEFT JOIN users x ON x.id = l.rejected_by
      WHERE l.id = ?`,
    [id],
  );
  if (!l) throw new HttpError(404, 'Loan not found');

  const [lines] = await db.query<RowDataPacket[]>(
    `SELECT number, due_date, principal_part, interest_part, fees_part, amount
       FROM loan_installments WHERE loan_id = ? ORDER BY number`,
    [id],
  );
  const [repayments] = await db.query<RowDataPacket[]>(
    `SELECT r.id, r.type, r.paid_on, r.amount, r.principal_part, r.interest_part, r.fees_part, r.penalty_part,
            r.payment_mode, r.reference, r.cancelled_at, r.cancel_reason, ${name('u')} AS received_by
       FROM repayments r JOIN users u ON u.id = r.received_by
      WHERE r.loan_id = ?
      ORDER BY r.paid_on DESC, r.id DESC`,
    [id],
  );
  const [collaterals] = await db.query<RowDataPacket[]>(
    'SELECT item_name, value FROM collaterals WHERE borrower_id = ? ORDER BY id',
    [l.borrower_id],
  );

  const [additions] = await db.query<RowDataPacket[]>(
    `SELECT a.id, a.added_on, a.principal, a.interest, a.cancelled_at, a.cancel_reason, ac.name AS account,
            ${name('u')} AS added_by
       FROM loan_additions a JOIN users u ON u.id = a.created_by JOIN accounts ac ON ac.id = a.account_id
      WHERE a.loan_id = ? ORDER BY a.id`,
    [id],
  );
  const [charges] = await db.query<RowDataPacket[]>(
    `SELECT c.id, c.type, c.charged_on, c.amount, c.cancelled_at, c.cancel_reason, ${name('u')} AS added_by
       FROM loan_charges c JOIN users u ON u.id = c.created_by
      WHERE c.loan_id = ? ORDER BY c.id`,
    [id],
  );
  const [events] = await db.query<RowDataPacket[]>(
    `SELECT e.id, e.happened_at, e.action, e.detail, ${name('u')} AS user_name
       FROM loan_events e JOIN users u ON u.id = e.user_id
      WHERE e.loan_id = ? ORDER BY e.id DESC`,
    [id],
  );

  // What has been paid towards each part (cancelled repayments don't count).
  const counted = repayments.filter((r) => r.cancelled_at === null);
  const sum = (key: string) => round(counted.reduce((total, r) => total + Number(r[key]), 0));
  const original = {
    principal: l.principal,
    interest: l.interest,
    fees: l.fees,
    penalty: l.penalty,
    total: round(l.principal + l.interest + l.fees + l.penalty),
  };
  const paid = {
    principal: sum('principal_part'),
    interest: sum('interest_part'),
    fees: sum('fees_part'),
    penalty: sum('penalty_part'),
    total: sum('amount'),
  };
  const outstanding = {
    principal: round(original.principal - paid.principal),
    interest: round(original.interest - paid.interest),
    fees: round(original.fees - paid.fees),
    penalty: round(original.penalty - paid.penalty),
    total: round(original.total - paid.total),
  };

  // Each instalment with what has been paid towards it, and its state.
  const day = today();
  const isActive = l.status === 'active';
  const covered = coverInstallments(
    lines.map((line) => line.amount),
    round(paid.principal + paid.interest + paid.fees),
  );
  const schedule = lines.map((line, i) => {
    const paidHere = covered[i]!;
    const unpaid = round(line.amount - paidHere);
    let state = 'planned'; // the money isn't paid out yet, so nothing is due
    if (unpaid === 0) state = 'paid';
    else if (isActive && line.due_date < day) state = 'overdue';
    else if (isActive && paidHere > 0) state = 'partly';
    else if (isActive) state = 'due';
    return {
      number: line.number,
      dueDate: line.due_date,
      principal: line.principal_part,
      interest: line.interest_part,
      fees: line.fees_part,
      amount: line.amount,
      paid: paidHere,
      unpaid,
      state,
    };
  });

  // In arrears = instalments due up to today − what was paid towards them (the dashboard's rule).
  const dueToDate = schedule.filter((line) => line.dueDate <= day).reduce((total, line) => total + line.amount, 0);
  const arrears = isActive ? Math.max(0, round(dueToDate - (paid.principal + paid.interest + paid.fees))) : 0;
  const next = isActive ? schedule.find((line) => line.unpaid > 0) : undefined;

  res.json({
    loan: {
      id: l.id,
      loanNumber: loanNumber(l.id),
      status: l.status,
      borrowerId: l.borrower_id,
      clientId: String(l.borrower_id).padStart(8, '0'),
      borrowerName: l.borrower_name,
      borrowerPhone: l.borrower_phone,
      borrowerPosition: l.borrower_position,
      borrowerCheckNumber: l.borrower_check_number,
      branchId: l.branch_id,
      branchName: l.branch_name,
      groupId: l.group_id,
      groupName: l.group_name,
      productId: l.product_id,
      product: l.product,
      interestMethod: l.interest_method,
      interestRate: l.interest_rate,
      cycle: l.repayment_cycle as RepaymentCycle,
      installments: l.installments,
      proposedAmount: l.proposed_amount,
      principal: l.principal,
      fees: l.fees,
      disbursementDate: l.disbursement_date,
      firstPaymentDate: l.first_payment_date,
      releasedOn: l.released_on,
      endDate: l.end_date,
      closedOn: l.closed_on,
      restructuredFromId: l.restructured_from_id,
      restructuredToId: l.restructured_to_id,
      officerId: l.loan_officer_id,
      officer: l.officer_name,
      submittedBy: l.created_by_name,
      submittedOn: String(l.created_at).slice(0, 10),
      approvedBy: l.approved_by_name,
      approvedOn: l.approved_on,
      approvalNotes: l.approval_notes,
      disbursedBy: l.disbursed_by_name,
      rejectReason: l.reject_reason,
      rejectRequestedBy: l.reject_requested_by_name,
      rejectedBy: l.rejected_by_name,
      rejectedOn: l.rejected_on,
    },
    balance: { original, paid, outstanding, arrears, nextDue: next ? { dueDate: next.dueDate, amount: next.unpaid } : null },
    schedule,
    repayments: repayments.map((r) => ({
      id: r.id,
      type: r.type,
      paidOn: r.paid_on,
      amount: r.amount,
      principal: r.principal_part,
      interest: r.interest_part,
      fees: r.fees_part,
      penalty: r.penalty_part,
      paymentMode: r.payment_mode,
      reference: r.reference,
      receivedBy: r.received_by,
      cancelled: r.cancelled_at !== null,
      cancelReason: r.cancel_reason,
    })),
    additions: additions.map((a) => ({
      id: a.id,
      date: a.added_on,
      principal: a.principal,
      interest: a.interest,
      account: a.account,
      addedBy: a.added_by,
      cancelled: a.cancelled_at !== null,
      cancelReason: a.cancel_reason,
    })),
    charges: charges.map((c) => ({
      id: c.id,
      type: c.type,
      date: c.charged_on,
      amount: c.amount,
      addedBy: c.added_by,
      cancelled: c.cancelled_at !== null,
      cancelReason: c.cancel_reason,
    })),
    events: events.map((e) => ({
      id: e.id,
      happenedAt: e.happened_at,
      action: e.action,
      detail: e.detail,
      userName: e.user_name,
    })),
    collaterals: collaterals.map((c) => ({ itemName: c.item_name, value: c.value })),
  });
});

// --- Moving a loan along: approve, reject, pay out … ---

export interface LoanRow extends RowDataPacket {
  id: number;
  borrower_id: number;
  borrower_name: string; // looked up by changeLoan
  branch_id: number;
  group_id: number | null;
  product_id: number;
  loan_officer_id: number | null;
  status: LoanStatus;
  proposed_amount: number;
  principal: number;
  interest_rate: number;
  fees: number;
  installments: number;
  repayment_cycle: RepaymentCycle;
  first_payment_date: string;
  released_on: string | null;
  end_date: string | null;
  closed_on: string | null;
  restructured_from_id: number | null;
  reject_reason: string | null;
}

function termsOf(loan: LoanRow): LoanTerms {
  return {
    principal: loan.principal,
    interestRate: loan.interest_rate,
    fees: loan.fees,
    installments: loan.installments,
    cycle: loan.repayment_cycle,
    firstPaymentDate: loan.first_payment_date,
  };
}

// Locks the loan (so two people can't change it at the same moment), checks it is in one of the
// `allowed` statuses, then makes the change. Everything is saved together or not at all.
// Gives back whatever `change` gives back (e.g. the id of a new repayment).
export async function changeLoan<T>(
  id: number,
  allowed: LoanStatus[],
  wrongStatusMessage: string,
  change: (connection: PoolConnection, loan: LoanRow) => Promise<T>,
): Promise<T> {
  return withTransaction(async (connection) => {
    const [[loan]] = await connection.query<LoanRow[]>('SELECT * FROM loans WHERE id = ? FOR UPDATE', [id]);
    if (!loan) throw new HttpError(404, 'Loan not found');
    if (!allowed.includes(loan.status)) throw new HttpError(409, wrongStatusMessage);
    const [[borrower]] = await connection.query<RowDataPacket[]>('SELECT full_name FROM borrowers WHERE id = ?', [
      loan.borrower_id,
    ]);
    loan.borrower_name = borrower!.full_name;
    return change(connection, loan);
  });
}

loansRouter.post('/:id/approve', requirePermission('loans.approve'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const approvedOn = requiredDate(req.body?.approvedOn, 'the approval date');
  const amount = requiredAmount(req.body?.approvedAmount, 'the approved amount');
  const notes = optionalText(req.body?.notes, 'Notes', 500);
  await changeLoan(id, ['pending'], 'Only a loan awaiting approval can be approved', async (connection, loan) => {
    if (loan.group_id) await checkGroupLimit(connection, loan.group_id, amount, id);
    // The approved amount may differ from the amount applied for: work the interest out again.
    const plan = planFlatLoan({ ...termsOf(loan), principal: amount });
    await connection.query(
      `UPDATE loans SET status = 'approved', principal = ?, interest = ?, end_date = ?,
                        approved_on = ?, approved_by = ?, approval_notes = ?
        WHERE id = ?`,
      [amount, plan.interest, plan.endDate, approvedOn, user.id, notes, id],
    );
    await saveSchedule(connection, id, plan);
  });
  res.json({ ok: true });
});

loansRouter.post('/:id/request-reject', requirePermission('loans.apply'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const reason = requiredText(req.body?.reason, 'the reason', 500);
  await changeLoan(id, ['pending'], 'Only a loan awaiting approval can be sent for rejection', async (connection) => {
    await connection.query(
      "UPDATE loans SET status = 'reject_requested', reject_reason = ?, reject_requested_by = ? WHERE id = ?",
      [reason, user.id, id],
    );
  });
  res.json({ ok: true });
});

loansRouter.post('/:id/cancel-reject', requirePermission('loans.apply'), async (req, res) => {
  const id = idParam(req.params.id);
  await changeLoan(id, ['reject_requested'], 'This loan is not awaiting rejection', async (connection) => {
    await connection.query(
      "UPDATE loans SET status = 'pending', reject_reason = NULL, reject_requested_by = NULL WHERE id = ?",
      [id],
    );
  });
  res.json({ ok: true });
});

loansRouter.post('/:id/reject', requirePermission('loans.approve'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const typedReason = optionalText(req.body?.reason, 'The reason', 500);
  await changeLoan(
    id,
    ['pending', 'reject_requested'],
    'Only a loan awaiting approval or rejection can be rejected',
    async (connection, loan) => {
      const reason = typedReason ?? loan.reject_reason;
      if (!reason) throw new HttpError(400, 'Enter the reason');
      await connection.query(
        "UPDATE loans SET status = 'rejected', reject_reason = ?, rejected_on = ?, rejected_by = ? WHERE id = ?",
        [reason, today(), user.id, id],
      );
    },
  );
  res.json({ ok: true });
});

loansRouter.post('/:id/unreject', requirePermission('loans.approve'), async (req, res) => {
  const id = idParam(req.params.id);
  await changeLoan(id, ['rejected'], 'This loan is not rejected', async (connection, loan) => {
    // A rejected loan didn't count towards its group's amount; from now on it does again.
    if (loan.group_id) await checkGroupLimit(connection, loan.group_id, loan.principal, id);
    await connection.query(
      `UPDATE loans SET status = 'pending', reject_reason = NULL, reject_requested_by = NULL,
                        rejected_on = NULL, rejected_by = NULL
        WHERE id = ?`,
      [id],
    );
  });
  res.json({ ok: true });
});

loansRouter.post('/:id/cancel-approval', requirePermission('loans.approve'), async (req, res) => {
  const id = idParam(req.params.id);
  await changeLoan(id, ['approved'], 'This loan is not awaiting disbursal', async (connection, loan) => {
    if (loan.group_id) await checkGroupLimit(connection, loan.group_id, loan.proposed_amount, id);
    // Back to the amount applied for, with its interest and schedule.
    const plan = planFlatLoan({ ...termsOf(loan), principal: loan.proposed_amount });
    await connection.query(
      `UPDATE loans SET status = 'pending', principal = proposed_amount, interest = ?, end_date = ?,
                        approved_on = NULL, approved_by = NULL, approval_notes = NULL
        WHERE id = ?`,
      [plan.interest, plan.endDate, id],
    );
    await saveSchedule(connection, id, plan);
  });
  res.json({ ok: true });
});

loansRouter.post('/:id/disburse', requirePermission('loans.disburse'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const disbursedOn = pastDate(req.body?.disbursedOn, 'The disbursement date');
  const firstPaymentDate = requiredDate(req.body?.firstPaymentDate, 'the first payment date');
  const accountId = requiredId(req.body?.accountId, 'what the money is paid from');
  checkDates(disbursedOn, firstPaymentDate);
  await changeLoan(id, ['approved'], 'Only an approved loan can be disbursed', async (connection, loan) => {
    // The dates may have moved since the application: the schedule follows them.
    const plan = planFlatLoan({ ...termsOf(loan), firstPaymentDate });
    await connection.query(
      `UPDATE loans SET status = 'active', disbursement_date = ?, released_on = ?, first_payment_date = ?,
                        end_date = ?, disbursed_by = ?
        WHERE id = ?`,
      [disbursedOn, disbursedOn, firstPaymentDate, plan.endDate, user.id, id],
    );
    await saveSchedule(connection, id, plan);
    const account = await moneyAccount(connection, accountId);
    await postEntry(connection, {
      kind: 'disbursement',
      sourceId: id,
      branchId: loan.branch_id,
      date: disbursedOn,
      title: `Loan ${loanNumber(id)} paid out`,
      description: loan.borrower_name,
      userId: user.id,
      lines: [
        { account: 'loans', debit: loan.principal },
        { account: account.id, credit: loan.principal },
      ],
    });
  });
  res.json({ ok: true });
});

// The money wasn't paid out after all. Only while nothing has happened on the loan since.
loansRouter.post('/:id/cancel-disburse', requirePermission('loans.disburse'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const reason = requiredText(req.body?.reason, 'the reason', 500);
  await changeLoan(id, ['active'], 'Only an active loan can go back to Awaiting Disbursal', async (connection, loan) => {
    if (loan.restructured_from_id) throw new HttpError(409, 'This loan replaced an older one, so no money was paid out');
    const [[used]] = await connection.query<RowDataPacket[]>(
      `SELECT (SELECT COUNT(*) FROM repayments WHERE loan_id = ? AND cancelled_at IS NULL)
              + (SELECT COUNT(*) FROM loan_additions WHERE loan_id = ? AND cancelled_at IS NULL)
              + (SELECT COUNT(*) FROM loan_charges WHERE loan_id = ? AND cancelled_at IS NULL) AS total`,
      [id, id, id],
    );
    if (Number(used!.total) > 0) {
      throw new HttpError(409, 'This loan already has repayments, additions or charges. Cancel those first');
    }
    const [[entry]] = await connection.query<RowDataPacket[]>(
      "SELECT branch_id FROM journal_entries WHERE kind = 'disbursement' AND source_id = ? AND cancelled_at IS NULL",
      [id],
    );
    if (entry && entry.branch_id !== loan.branch_id) {
      throw new HttpError(409, 'Another branch paid this loan out. Transfer it back to that branch first');
    }
    const plan = planFlatLoan(termsOf(loan));
    await connection.query(
      `UPDATE loans SET status = 'approved', released_on = NULL, disbursed_by = NULL, custom_end_date = NULL, end_date = ?
        WHERE id = ?`,
      [plan.endDate, id],
    );
    await saveSchedule(connection, id, plan);
    await cancelEntry(connection, 'disbursement', id, user.id, reason);
    await logEvent(connection, id, user.id, 'Disbursement cancelled', reason);
  });
  res.json({ ok: true });
});

// Delete (admins). Only loans whose money was never paid out, so no repayment can depend on them.
// The schedule goes with the loan.
loansRouter.delete('/:id', requirePermission('loans.delete'), async (req, res) => {
  const id = idParam(req.params.id);
  await changeLoan(
    id,
    ['pending', 'reject_requested', 'approved', 'rejected'],
    "This loan's money has been paid out, so it can't be deleted",
    async (connection) => {
      const [[kept]] = await connection.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM repayments WHERE loan_id = ?', [
        id,
      ]);
      if (kept!.total > 0) throw new HttpError(409, 'This loan has cancelled repayments in its history, so it must stay');
      await connection.query('DELETE FROM loans WHERE id = ?', [id]);
    },
  );
  res.status(204).end();
});
