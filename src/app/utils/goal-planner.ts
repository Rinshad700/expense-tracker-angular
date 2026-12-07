// Financial Goal Planner engine. Pure, deterministic arithmetic: no Angular,
// no Firestore, no AI. Every number the mentor shows comes from here, so it
// can be tested on its own (goal-planner.spec.ts).
//
// Monthly allocation rules, applied in this order:
//   1. Fixed commitments (EMIs, rent, insurance, subscriptions) come first.
//   2. Essential spending (food, transport, medical) is protected.
//   3. A buffer is kept back: 10% of what is left, plus another 15% while
//      the emergency fund covers less than 3 months of fixed + essential costs.
//   4. Only what remains can go to goal savings. The scenario decides how
//      much of it to save; anything not saved stays as flexible spending.
// Income always equals fixed + essential + flexible + saving + buffer.

import {
  AcceptedPlan,
  FinancialGoal,
  FinancialProfile,
  PlanOptions,
  ScenarioKey
} from '../models/financial-goal';

export const DEFAULT_ANNUAL_RATE = 9;
export const TENURE_OPTIONS = [3, 4, 5, 6, 7];

// Share of the available savings each scenario puts towards the goal.
const SCENARIO_SAVING_SHARE: Record<Exclude<ScenarioKey, 'custom'>, number> = {
  conservative: 0.5,
  balanced: 0.75,
  aggressive: 1
};

// The aggressive plan may also trim optional spending (shopping,
// entertainment, other) by up to this share. Essentials are never cut.
export const MAX_OPTIONAL_CUT = 0.25;

const BUFFER_SHARE = 0.1;
const EMERGENCY_TOP_UP_SHARE = 0.15;
const EMERGENCY_MONTHS = 3;
const MAX_EMI_TO_INCOME = 0.5;

export interface ProfileTotals {
  income: number;
  existingEmis: number;
  fixed: number;
  fixedNonEmi: number;
  essential: number;
  optional: number;
  disposable: number;
}

export interface PlanResult {
  scenario: ScenarioKey;
  totals: ProfileTotals;
  monthlyBuffer: number;
  maxSaving: number;
  monthlySaving: number;
  optionalCut: number;
  essentialBudget: number;
  optionalBudget: number;
  downPayment: number;
  downPaymentTarget: number;
  remainingToSave: number;
  monthsToGoal: number;
  expectedDate: string | null;
  loanAmount: number;
  tenureYears: number;
  annualInterestRate: number;
  emi: number;
  totalInterest: number;
  emiToIncomePct: number;
  monthsToTargetDate: number | null;
  requiredMonthlyForTargetDate: number | null;
  meetsTargetDate: boolean | null;
  feasible: boolean;
  warnings: string[];
  explanation: string[];
}

const round = (n: number) => Math.round(n);

export function formatInr(n: number): string {
  return '₹' + round(n).toLocaleString('en-IN');
}

export function profileTotals(p: FinancialProfile): ProfileTotals {
  const existingEmis = p.fixed.homeLoanEmi + p.fixed.personalLoanEmi + p.fixed.otherEmi;
  const fixedNonEmi = p.fixed.rent + p.fixed.insurance + p.fixed.subscriptions;
  const fixed = existingEmis + fixedNonEmi;
  const essential = p.variable.food + p.variable.transport + p.variable.medical;
  const optional = p.variable.shopping + p.variable.entertainment + p.variable.other;
  const income = p.salary + p.otherIncome;

  return {
    income,
    existingEmis,
    fixed,
    fixedNonEmi,
    essential,
    optional,
    disposable: income - fixed - essential - optional
  };
}

export function calculateMonthlyBuffer(p: FinancialProfile, t = profileTotals(p)): number {
  const free = Math.max(0, t.disposable);
  const emergencyLow = p.emergencyFund < EMERGENCY_MONTHS * (t.fixed + t.essential);
  return round(free * (BUFFER_SHARE + (emergencyLow ? EMERGENCY_TOP_UP_SHARE : 0)));
}

// Standard reducing-balance EMI: P·r·(1+r)^n / ((1+r)^n − 1).
export function calculateEmi(principal: number, annualRatePct: number, months: number): number {
  if (principal <= 0 || months <= 0) return 0;
  const r = annualRatePct / 1200;
  if (r === 0) return round(principal / months);
  const f = Math.pow(1 + r, months);
  return round((principal * r * f) / (f - 1));
}

// Whole calendar months from `from` until the month of `to` (at least 1).
export function monthsUntil(from: Date, toIso: string): number {
  const to = new Date(toIso);
  const months = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
  return Math.max(1, months);
}

export function addMonths(from: Date, months: number): string {
  const d = new Date(from.getFullYear(), from.getMonth() + months, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

export function buildPlan(
  goal: Pick<FinancialGoal, 'targetPrice' | 'targetDate' | 'savedForGoal' | 'downPayment' | 'preferredLoan' | 'extraCosts'>,
  profile: FinancialProfile,
  options: PlanOptions,
  today: Date = new Date()
): PlanResult {

  const totals = profileTotals(profile);
  const warnings: string[] = [];
  const explanation: string[] = [];

  const monthlyBuffer = calculateMonthlyBuffer(profile, totals);
  const maxSaving = Math.max(0, round(totals.disposable) - monthlyBuffer);
  const maxOptionalCut = round(totals.optional * MAX_OPTIONAL_CUT);

  // How much to save each month.
  let monthlySaving: number;
  if (options.monthlySaving !== undefined) {
    monthlySaving = round(Math.min(Math.max(0, options.monthlySaving), maxSaving + maxOptionalCut));
  } else if (options.scenario === 'custom') {
    monthlySaving = round(maxSaving * SCENARIO_SAVING_SHARE.balanced);
  } else {
    monthlySaving = round(maxSaving * SCENARIO_SAVING_SHARE[options.scenario]);
    if (options.scenario === 'aggressive') monthlySaving += maxOptionalCut;
  }
  const optionalCut = Math.max(0, monthlySaving - maxSaving);
  const optionalBudget = totals.optional + maxSaving - monthlySaving;

  // Down payment and loan.
  const price = Math.max(0, goal.targetPrice);
  let downPayment = options.downPayment
    ?? (goal.preferredLoan !== undefined && goal.preferredLoan !== null
      ? price - goal.preferredLoan
      : goal.downPayment);
  downPayment = Math.min(Math.max(0, downPayment), price);

  const downPaymentTarget = downPayment + Math.max(0, goal.extraCosts);
  const remainingToSave = Math.max(0, downPaymentTarget - Math.max(0, goal.savedForGoal));
  const monthsToGoal = remainingToSave === 0
    ? 0
    : monthlySaving > 0 ? Math.ceil(remainingToSave / monthlySaving) : Infinity;
  const expectedDate = Number.isFinite(monthsToGoal) ? addMonths(today, monthsToGoal) : null;

  const loanAmount = price - downPayment;
  const annualInterestRate = options.annualInterestRate ?? DEFAULT_ANNUAL_RATE;

  // Once the goal is bought, the money that went to savings pays the EMI
  // instead. Suggest the shortest tenure that fits within that, and keeps all
  // EMIs together at or below half of income.
  const emiRoom = Math.min(monthlySaving, totals.income * MAX_EMI_TO_INCOME - totals.existingEmis);
  let tenureYears = options.tenureYears ?? 0;
  if (!tenureYears) {
    tenureYears = TENURE_OPTIONS.find(y => calculateEmi(loanAmount, annualInterestRate, y * 12) <= emiRoom)
      ?? TENURE_OPTIONS[TENURE_OPTIONS.length - 1];
  }
  const emi = calculateEmi(loanAmount, annualInterestRate, tenureYears * 12);
  const totalInterest = loanAmount > 0 ? emi * tenureYears * 12 - loanAmount : 0;
  const emiToIncomePct = totals.income > 0
    ? round(((totals.existingEmis + emi) / totals.income) * 100)
    : 0;

  // Target date check.
  let monthsToTargetDate: number | null = null;
  let requiredMonthlyForTargetDate: number | null = null;
  let meetsTargetDate: boolean | null = null;
  if (goal.targetDate) {
    monthsToTargetDate = monthsUntil(today, goal.targetDate);
    requiredMonthlyForTargetDate = Math.ceil(remainingToSave / monthsToTargetDate);
    meetsTargetDate = monthsToGoal <= monthsToTargetDate;
  }

  // Warnings: honest about what does not work.
  let feasible = true;
  if (totals.income <= 0) {
    feasible = false;
    warnings.push('Add your monthly income so a plan can be made.');
  } else if (totals.disposable <= 0) {
    feasible = false;
    warnings.push(`Your expenses use all of your income (${formatInr(totals.disposable)} left each month). Reduce expenses before saving for this goal.`);
  } else if (monthlySaving === 0 && remainingToSave > 0) {
    feasible = false;
    warnings.push('This plan saves nothing each month, so the goal cannot be reached.');
  }
  if (profile.emergencyFund < EMERGENCY_MONTHS * (totals.fixed + totals.essential)) {
    warnings.push(`Your emergency fund covers less than ${EMERGENCY_MONTHS} months of essential costs, so part of each month is kept aside to rebuild it.`);
  }
  if (loanAmount > 0 && emi > emiRoom) {
    warnings.push(`An EMI of ${formatInr(emi)} is more than you can comfortably pay (${formatInr(Math.max(0, emiRoom))} a month). Consider a bigger down payment or a cheaper target.`);
  }
  if (emiToIncomePct > MAX_EMI_TO_INCOME * 100) {
    warnings.push(`All your EMIs together would take ${emiToIncomePct}% of your income. Lenders usually expect 50% or less.`);
  }
  if (goal.savedForGoal > profile.currentSavings + profile.availableBalance) {
    warnings.push('The savings set aside for this goal are more than your total savings and balance. Please check those numbers.');
  }
  if (meetsTargetDate === false && requiredMonthlyForTargetDate !== null) {
    const reachable = requiredMonthlyForTargetDate <= maxSaving + maxOptionalCut;
    warnings.push(reachable
      ? `To reach the goal by your target date you need to save ${formatInr(requiredMonthlyForTargetDate)} a month. Try the aggressive plan or raise your monthly saving.`
      : `Reaching the goal by your target date needs ${formatInr(requiredMonthlyForTargetDate)} a month, more than you can safely save. Consider a later date or a smaller down payment.`);
  }

  // Explanation: why the numbers are what they are.
  explanation.push(`From ${formatInr(totals.income)} income, fixed commitments (${formatInr(totals.fixed)}) and essentials (${formatInr(totals.essential)}) are covered first.`);
  explanation.push(`${formatInr(monthlyBuffer)} a month is kept as a safety buffer${monthlyBuffer > 0 && profile.emergencyFund < EMERGENCY_MONTHS * (totals.fixed + totals.essential) ? ', including rebuilding your emergency fund' : ''}.`);
  explanation.push(`That leaves up to ${formatInr(maxSaving)} you could save. This plan saves ${formatInr(monthlySaving)}${optionalCut > 0 ? `, which means trimming optional spending by ${formatInr(optionalCut)}` : ''}.`);
  if (remainingToSave > 0 && Number.isFinite(monthsToGoal)) {
    explanation.push(`You need ${formatInr(remainingToSave)} more for the down payment${goal.extraCosts > 0 ? ' and extra costs' : ''}, which takes about ${monthsToGoal} month${monthsToGoal === 1 ? '' : 's'}.`);
  } else if (remainingToSave === 0) {
    explanation.push('You already have the down payment saved.');
  }
  if (loanAmount > 0) {
    explanation.push(`A ${tenureYears}-year loan of ${formatInr(loanAmount)} at an assumed ${annualInterestRate}% gives an EMI of about ${formatInr(emi)}. This is an estimate; a bank's actual offer may differ.`);
  }

  return {
    scenario: options.scenario,
    totals,
    monthlyBuffer,
    maxSaving,
    monthlySaving,
    optionalCut,
    essentialBudget: totals.essential,
    optionalBudget,
    downPayment,
    downPaymentTarget,
    remainingToSave,
    monthsToGoal,
    expectedDate,
    loanAmount,
    tenureYears,
    annualInterestRate,
    emi,
    totalInterest,
    emiToIncomePct,
    monthsToTargetDate,
    requiredMonthlyForTargetDate,
    meetsTargetDate,
    feasible,
    warnings,
    explanation
  };
}

export function buildScenarios(
  goal: Parameters<typeof buildPlan>[0],
  profile: FinancialProfile,
  annualInterestRate = DEFAULT_ANNUAL_RATE,
  today: Date = new Date()
): PlanResult[] {
  return (['conservative', 'balanced', 'aggressive'] as const)
    .map(scenario => buildPlan(goal, profile, { scenario, annualInterestRate }, today));
}

export function toAcceptedPlan(result: PlanResult, options: PlanOptions, now: Date = new Date()): AcceptedPlan {
  return {
    acceptedAt: now.toISOString(),
    options,
    monthlyIncome: result.totals.income,
    fixedTotal: result.totals.fixed,
    fixedNonEmi: result.totals.fixedNonEmi,
    essentialBudget: result.essentialBudget,
    optionalBudget: result.optionalBudget,
    monthlySaving: result.monthlySaving,
    monthlyBuffer: result.monthlyBuffer,
    downPaymentTarget: result.downPaymentTarget,
    loanAmount: result.loanAmount,
    tenureYears: result.tenureYears,
    annualInterestRate: result.annualInterestRate,
    emi: result.emi,
    totalInterest: result.totalInterest,
    monthsToGoal: result.monthsToGoal,
    expectedDate: result.expectedDate ?? ''
  };
}

// Plain-language summary of what changed between the accepted plan and a
// recalculated one, shown before the user decides whether to replace it.
export function describePlanChange(previous: AcceptedPlan, next: PlanResult): string[] {
  const lines: string[] = [];

  const diff = (label: string, before: number, after: number) => {
    const d = round(after - before);
    if (d !== 0) lines.push(`${label} ${d > 0 ? 'increased' : 'decreased'} by ${formatInr(Math.abs(d))}.`);
  };

  diff('Your monthly income', previous.monthlyIncome, next.totals.income);
  diff('Your fixed commitments', previous.fixedTotal, next.totals.fixed);
  diff('Your essential expenses', previous.essentialBudget, next.essentialBudget);
  diff('Your monthly goal saving', previous.monthlySaving, next.monthlySaving);
  diff('Your down payment target', previous.downPaymentTarget, next.downPaymentTarget);

  if (previous.expectedDate && next.expectedDate) {
    const shift = monthsUntil(new Date(previous.expectedDate), next.expectedDate);
    const earlier = new Date(next.expectedDate) < new Date(previous.expectedDate);
    const sameMonth = next.expectedDate.substring(0, 7) === previous.expectedDate.substring(0, 7);
    if (!sameMonth) {
      const months = earlier ? monthsUntil(new Date(next.expectedDate), previous.expectedDate) : shift;
      lines.push(`Your goal date moves ${earlier ? 'earlier' : 'later'} by ${months} month${months === 1 ? '' : 's'}.`);
    } else {
      lines.push('Your goal date stays the same.');
    }
  } else if (!next.expectedDate) {
    lines.push('With these numbers the goal can no longer be reached. Adjust the plan before accepting it.');
  }

  return lines;
}
