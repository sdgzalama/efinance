// Loan arithmetic: interest, the repayment schedule, and how repayments cover it.
//
// eFinance's "Flat" method, worked out from the loans in the live eFinance system:
//   interest    = principal × rate ÷ 100        (once, for the whole loan; not per month)
//   total due   = principal + interest + fees    (fees = the application fee)
//   instalments = the total split into equal parts, one per period (month, week or day);
//                 the first is due on the first payment date.
// Example: 1,000,000 at 13 % with a 20,000 fee over 4 weeks →
//          interest 130,000, total 1,150,000, four instalments of 287,500.
//
// Money is counted in whole cents (integers) so the instalments always add up exactly to
// the total; ordinary decimals would drift by a cent here and there.

export const REPAYMENT_CYCLES = ['monthly', 'weekly', 'daily'] as const;
export type RepaymentCycle = (typeof REPAYMENT_CYCLES)[number];

export const INTEREST_METHODS = ['flat'] as const;

export type ScheduleLine = {
  number: number; // 1, 2, 3 …
  dueDate: string; // "YYYY-MM-DD"
  principal: number;
  interest: number;
  fees: number;
  amount: number; // principal + interest + fees
};

export type LoanPlan = {
  interest: number;
  total: number; // principal + interest + fees
  endDate: string; // the last instalment's due date
  schedule: ScheduleLine[];
};

export type LoanTerms = {
  principal: number;
  interestRate: number; // percent for the whole loan
  fees: number;
  installments: number;
  cycle: RepaymentCycle;
  firstPaymentDate: string;
};

const toCents = (amount: number) => Math.round(amount * 100);
const fromCents = (cents: number) => cents / 100;

// --- Dates as "YYYY-MM-DD". Worked out in UTC so a summer-time change can never shift a day. ---

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

// The due date of instalment number `index + 1`: the first payment date plus `index` periods.
// Months keep the same day number; a day the month doesn't have becomes its last day
// (31 Jan → 28 Feb → 31 Mar).
export function dueDate(firstPaymentDate: string, cycle: RepaymentCycle, index: number): string {
  const [year, month, day] = firstPaymentDate.split('-').map(Number) as [number, number, number];
  if (cycle === 'monthly') {
    const daysInMonth = new Date(Date.UTC(year, month + index, 0)).getUTCDate();
    return isoDate(new Date(Date.UTC(year, month - 1 + index, Math.min(day, daysInMonth))));
  }
  const step = cycle === 'weekly' ? 7 : 1;
  return isoDate(new Date(Date.UTC(year, month - 1, day + step * index)));
}

// Today on the server's calendar (the server runs on Tanzanian time).
export function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// --- The plan ---

// Splits `cents` into `count` equal parts; the last part takes whatever is left over.
// [10000 cents into 3] → [3333, 3333, 3334]
function split(cents: number, count: number): number[] {
  let each = Math.round(cents / count);
  // Rounding up could leave the last part negative for tiny amounts; round down then.
  if (each * (count - 1) > cents) each = Math.floor(cents / count);
  return Array.from({ length: count }, (_, i) => (i < count - 1 ? each : cents - each * (count - 1)));
}

// Works out the interest, the total and the whole schedule for a flat-interest loan.
export function planFlatLoan(terms: LoanTerms): LoanPlan {
  const principalCents = toCents(terms.principal);
  const interestCents = Math.round((principalCents * terms.interestRate) / 100);
  const feesCents = toCents(terms.fees);

  const principalParts = split(principalCents, terms.installments);
  const interestParts = split(interestCents, terms.installments);
  const feesParts = split(feesCents, terms.installments);

  const schedule = principalParts.map((principal, i) => {
    const interest = interestParts[i]!;
    const fees = feesParts[i]!;
    return {
      number: i + 1,
      dueDate: dueDate(terms.firstPaymentDate, terms.cycle, i),
      principal: fromCents(principal),
      interest: fromCents(interest),
      fees: fromCents(fees),
      amount: fromCents(principal + interest + fees),
    };
  });

  return {
    interest: fromCents(interestCents),
    total: fromCents(principalCents + interestCents + feesCents),
    endDate: schedule[schedule.length - 1]!.dueDate,
    schedule,
  };
}

// --- Changes to a running loan ---

// Something added to a running loan: an "Addition Loan" (more principal, with its interest) or
// an extra fee.
export type Extra = { date: string; principal: number; interest: number; fees: number };

// Puts the extras into the schedule. Added principal and interest are spread equally over the
// instalments still to come (due on or after the day it was added); a fee goes on the next one.
// When nothing is still to come, everything goes on the last instalment.
export function addExtras(schedule: ScheduleLine[], extras: Extra[]): ScheduleLine[] {
  const lines = schedule.map((line) => ({
    ...line,
    principal: toCents(line.principal),
    interest: toCents(line.interest),
    fees: toCents(line.fees),
  }));
  for (const extra of extras) {
    let coming = lines.filter((line) => line.dueDate >= extra.date);
    if (coming.length === 0) coming = lines.slice(-1);
    const principalParts = split(toCents(extra.principal), coming.length);
    const interestParts = split(toCents(extra.interest), coming.length);
    coming.forEach((line, i) => {
      line.principal += principalParts[i]!;
      line.interest += interestParts[i]!;
    });
    coming[0]!.fees += toCents(extra.fees);
  }
  return lines.map((line) => ({
    number: line.number,
    dueDate: line.dueDate,
    principal: fromCents(line.principal),
    interest: fromCents(line.interest),
    fees: fromCents(line.fees),
    amount: fromCents(line.principal + line.interest + line.fees),
  }));
}

// --- Repayments against the schedule ---

// An amount split into what it is for.
export type Parts = { principal: number; interest: number; fees: number; penalty: number };

// Works out what a payment pays off. First any penalty (eFinance: "must be paid before loan
// repayment"), then the instalments in order, and inside each instalment the fees, then the
// interest, then the principal.
// `paid` is what was paid towards each part so far. The payment may not be more than what is owed.
export function splitPayment(
  schedule: { principal: number; interest: number; fees: number }[],
  penalty: number,
  paid: Parts,
  amount: number,
): Parts {
  let left = toCents(amount);
  const result = { principal: 0, interest: 0, fees: 0, penalty: 0 };
  const take = (part: keyof Parts, owed: number) => {
    const cents = Math.min(Math.max(owed, 0), left);
    result[part] += cents;
    left -= cents;
  };

  take('penalty', toCents(penalty) - toCents(paid.penalty));
  // What earlier payments already covered of each part, used up instalment by instalment.
  const before = { fees: toCents(paid.fees), interest: toCents(paid.interest), principal: toCents(paid.principal) };
  for (const line of schedule) {
    for (const part of ['fees', 'interest', 'principal'] as const) {
      const due = toCents(line[part]);
      const covered = Math.min(due, before[part]);
      before[part] -= covered;
      take(part, due - covered);
    }
  }
  if (left > 0) throw new Error('Payment is more than what is owed'); // the caller checks this first
  return {
    principal: fromCents(result.principal),
    interest: fromCents(result.interest),
    fees: fromCents(result.fees),
    penalty: fromCents(result.penalty),
  };
}

// How much of each instalment has been paid. Repayments fill the instalments in order:
// the first one completely, then the second, and so on.
// `paid` = what was repaid towards principal + interest + fees (penalties are separate).
export function coverInstallments(amounts: number[], paid: number): number[] {
  let left = toCents(paid);
  return amounts.map((amount) => {
    const cents = Math.min(toCents(amount), Math.max(left, 0));
    left -= cents;
    return fromCents(cents);
  });
}
