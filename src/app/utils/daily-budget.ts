// Daily Expense Mentor engine. Pure and deterministic, like goal-planner.ts.
// It reads the accepted plan plus the user's real transactions (the same
// ones on the Expenses page, never a second copy), so adding, editing or
// deleting an expense recalculates everything here automatically.

import { AcceptedPlan, FinancialGoal } from '../models/financial-goal';
import { Transaction } from '../models/transaction';
import { formatInr } from './goal-planner';

export type SpendKind = 'fixed' | 'essential' | 'optional';
export type PlanStatus = 'on-track' | 'at-risk' | 'behind';

// Maps the Expenses page categories onto the plan's buckets. Fixed
// categories are paid from the fixed allocation, not from daily spending
// money, so logging the rent never eats into "today's allowance".
const CATEGORY_KIND: Record<string, SpendKind> = {
  Rent: 'fixed',
  Utilities: 'fixed',
  Education: 'fixed',
  Food: 'essential',
  Medical: 'essential',
  Transport: 'essential',
  Petrol: 'essential',
  Shopping: 'optional',
  Entertainment: 'optional',
  Travel: 'optional',
  Other: 'optional'
};

export function spendKind(category: string): SpendKind {
  return CATEGORY_KIND[category] ?? 'optional';
}

export function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export interface CategorySpend {
  category: string;
  kind: SpendKind;
  amount: number;
}

export interface DailyBudget {
  monthBudget: number;
  fixedLogged: number;
  fixedOverrun: number;
  spentThisMonth: number;
  spentBeforeToday: number;
  spentToday: number;
  remainingMonth: number;
  daysLeft: number;
  todayAllowance: number;
  todayRemaining: number;
  essentialSpent: number;
  optionalSpent: number;
  byCategory: CategorySpend[];
  paceRatio: number;
  status: PlanStatus;
}

export function calculateDailyBudget(plan: AcceptedPlan, transactions: Transaction[], today: Date = new Date()): DailyBudget {

  const todayKey = dateKey(today);
  const monthKey = todayKey.substring(0, 7);
  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const day = today.getDate();

  const monthTx = transactions.filter(t => (t.date ?? '').substring(0, 7) === monthKey);

  const categoryMap = new Map<string, number>();
  let fixedLogged = 0;
  let spentBeforeToday = 0;
  let spentToday = 0;
  let essentialSpent = 0;
  let optionalSpent = 0;

  for (const t of monthTx) {
    const amount = Number(t.amount) || 0;
    const kind = spendKind(t.category);
    categoryMap.set(t.category, (categoryMap.get(t.category) ?? 0) + amount);

    if (kind === 'fixed') {
      fixedLogged += amount;
      continue;
    }
    if (kind === 'essential') essentialSpent += amount; else optionalSpent += amount;

    const key = t.date.substring(0, 10);
    if (key === todayKey) spentToday += amount;
    else if (key < todayKey) spentBeforeToday += amount;
    // Future-dated expenses this month are still counted in spentThisMonth.
  }

  // Fixed bills paid above what the plan set aside for them have to come
  // out of this month's spending money.
  const fixedOverrun = Math.max(0, fixedLogged - plan.fixedNonEmi);
  const monthBudget = plan.essentialBudget + plan.optionalBudget - fixedOverrun;

  const spentThisMonth = essentialSpent + optionalSpent;
  const remainingMonth = monthBudget - spentThisMonth;
  const daysLeft = daysInMonth - day + 1;

  // Spread what was left at the start of today across the remaining days.
  // Overspending yesterday shrinks today; underspending grows it. Anything
  // already booked for a later date this month is set aside first.
  const remainingAtStartOfToday = monthBudget - (spentThisMonth - spentToday);
  const todayAllowance = Math.max(0, Math.floor(remainingAtStartOfToday / daysLeft));
  const todayRemaining = todayAllowance - spentToday;

  const expectedSoFar = monthBudget * (day / daysInMonth);
  const paceRatio = expectedSoFar > 0 ? spentThisMonth / expectedSoFar : (spentThisMonth > 0 ? Infinity : 0);
  const status: PlanStatus = remainingMonth < 0 || paceRatio > 1.2
    ? 'behind'
    : paceRatio > 1 ? 'at-risk' : 'on-track';

  const byCategory = [...categoryMap.entries()]
    .map(([category, amount]) => ({ category, kind: spendKind(category), amount }))
    .sort((a, b) => b.amount - a.amount);

  return {
    monthBudget,
    fixedLogged,
    fixedOverrun,
    spentThisMonth,
    spentBeforeToday,
    spentToday,
    remainingMonth,
    daysLeft,
    todayAllowance,
    todayRemaining,
    essentialSpent,
    optionalSpent,
    byCategory,
    paceRatio,
    status
  };
}

export interface GoalProgress {
  saved: number;
  target: number;
  remaining: number;
  percent: number;
  savedThisMonth: number;
  expectedSavedByNow: number;
  monthsElapsed: number;
  projectedMonthsLeft: number;
  projectedDate: string | null;
  status: PlanStatus;
}

export function calculateGoalProgress(goal: FinancialGoal, plan: AcceptedPlan, today: Date = new Date()): GoalProgress {

  const contributions = goal.contributions ?? [];
  const monthKey = dateKey(today).substring(0, 7);

  const saved = goal.savedForGoal + contributions.reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const savedThisMonth = contributions
    .filter(c => c.date.substring(0, 7) === monthKey)
    .reduce((s, c) => s + (Number(c.amount) || 0), 0);

  const target = plan.downPaymentTarget;
  const remaining = Math.max(0, target - saved);
  const percent = target > 0 ? Math.min(100, Math.round((saved / target) * 100)) : 100;

  // Full months since acceptance. The current month's saving is not
  // expected until it has ended.
  const accepted = new Date(plan.acceptedAt);
  const monthsElapsed = Math.max(0,
    (today.getFullYear() - accepted.getFullYear()) * 12 + (today.getMonth() - accepted.getMonth()));
  const expectedSavedByNow = Math.min(target, goal.savedForGoal + monthsElapsed * plan.monthlySaving);

  const projectedMonthsLeft = remaining === 0
    ? 0
    : plan.monthlySaving > 0 ? Math.ceil(remaining / plan.monthlySaving) : Infinity;
  const projectedDate = Number.isFinite(projectedMonthsLeft)
    ? dateKey(new Date(today.getFullYear(), today.getMonth() + projectedMonthsLeft, 1))
    : null;

  const status: PlanStatus = saved >= expectedSavedByNow
    ? 'on-track'
    : saved >= expectedSavedByNow - plan.monthlySaving ? 'at-risk' : 'behind';

  return {
    saved,
    target,
    remaining,
    percent,
    savedThisMonth,
    expectedSavedByNow,
    monthsElapsed,
    projectedMonthsLeft,
    projectedDate,
    status
  };
}

export function worstStatus(...statuses: PlanStatus[]): PlanStatus {
  if (statuses.includes('behind')) return 'behind';
  if (statuses.includes('at-risk')) return 'at-risk';
  return 'on-track';
}

export interface MentorMessage {
  tone: 'info' | 'success' | 'warning';
  icon: string;
  text: string;
}

// The mentor's voice: supportive and practical, never guilt-tripping.
// Messages are built from templates over the calculated numbers.
export function buildMentorMessages(
  goal: FinancialGoal,
  budget: DailyBudget,
  progress: GoalProgress,
  now: Date = new Date()
): MentorMessage[] {

  const messages: MentorMessage[] = [];
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const goalName = goal.name.trim() || 'your goal';
  const statusText = progress.status === 'on-track'
    ? 'is on track'
    : progress.status === 'at-risk' ? 'needs a little attention' : 'is behind schedule, but it can be recovered';

  if (progress.remaining === 0) {
    messages.push({
      tone: 'success',
      icon: 'bi-trophy',
      text: `Congratulations! You have saved the full ${formatInr(progress.target)} for ${goalName}.`
    });
  }

  if (budget.spentToday === 0) {
    messages.push({
      tone: 'info',
      icon: 'bi-sun',
      text: `${greeting}! ${goalName} ${statusText}. You can spend up to ${formatInr(budget.todayAllowance)} today while keeping your savings target.`
    });
  } else if (budget.todayRemaining >= 0) {
    messages.push({
      tone: 'success',
      icon: 'bi-check-circle',
      text: `You spent ${formatInr(budget.spentToday)} today. You have ${formatInr(budget.todayRemaining)} left in today's suggested budget.`
    });
  } else {
    const tomorrow = budget.daysLeft > 1
      ? ` Tomorrow's limit becomes about ${formatInr(Math.max(0, Math.floor((budget.remainingMonth) / (budget.daysLeft - 1))))}.`
      : '';
    messages.push({
      tone: 'warning',
      icon: 'bi-exclamation-circle',
      text: `You are ${formatInr(-budget.todayRemaining)} over today's suggested limit. Don't worry, the rest of the month has been adjusted to make up for it.${tomorrow}`
    });
  }

  if (budget.remainingMonth < 0) {
    messages.push({
      tone: 'warning',
      icon: 'bi-wallet2',
      text: `This month's spending is ${formatInr(-budget.remainingMonth)} over plan. Your goal savings and EMIs are still protected; try to keep the remaining days light.`
    });
  }

  if (budget.fixedOverrun > 0) {
    messages.push({
      tone: 'warning',
      icon: 'bi-receipt',
      text: `Fixed bills this month are ${formatInr(budget.fixedOverrun)} more than planned, so that amount has come out of your flexible budget.`
    });
  }

  if (progress.savedThisMonth > 0) {
    messages.push({
      tone: 'success',
      icon: 'bi-piggy-bank',
      text: `Great! You saved ${formatInr(progress.savedThisMonth)} this month. You're getting closer to ${goalName}.`
    });
  }

  if (progress.remaining > 0) {
    messages.push({
      tone: 'info',
      icon: 'bi-flag',
      text: `Your target is ${formatInr(progress.target)}. You have saved ${formatInr(progress.saved)} so far. You're ${progress.percent}% there!`
    });
  }

  return messages;
}
