import { describe, expect, it } from 'vitest';

import { AcceptedPlan, FinancialGoal, FinancialProfile, emptyProfile } from '../models/financial-goal';
import { Transaction } from '../models/transaction';
import {
  buildPlan,
  buildScenarios,
  calculateEmi,
  calculateMonthlyBuffer,
  describePlanChange,
  profileTotals,
  toAcceptedPlan
} from './goal-planner';
import { buildMentorMessages, calculateDailyBudget, calculateGoalProgress, spendKind } from './daily-budget';

const TODAY = new Date(2026, 11, 7); // 7 Dec 2026, local time

// The example from the feature brief: ₹60,000 salary, ₹15,000 EMI,
// ₹15,000 food and other expenses, ₹2,00,000 savings, ₹10,00,000 car
// with a ₹3,00,000 down payment.
function briefProfile(): FinancialProfile {
  const p = emptyProfile();
  p.salary = 60000;
  p.fixed.personalLoanEmi = 15000;
  p.variable.food = 10000;
  p.variable.other = 5000;
  p.currentSavings = 200000;
  p.emergencyFund = 200000;
  return p;
}

const carGoal = {
  targetPrice: 1000000,
  savedForGoal: 200000,
  downPayment: 300000,
  extraCosts: 0
};

describe('profile totals and buffer', () => {
  it('covers fixed and essential costs before anything else', () => {
    const t = profileTotals(briefProfile());
    expect(t.income).toBe(60000);
    expect(t.fixed).toBe(15000);
    expect(t.essential).toBe(10000);
    expect(t.optional).toBe(5000);
    expect(t.disposable).toBe(30000);
  });

  it('keeps 10% of the free money as a buffer when the emergency fund is healthy', () => {
    // emergency fund 2,00,000 >= 3 × (15,000 + 10,000)
    expect(calculateMonthlyBuffer(briefProfile())).toBe(3000);
  });

  it('keeps 25% back while the emergency fund is low', () => {
    const p = briefProfile();
    p.emergencyFund = 10000;
    expect(calculateMonthlyBuffer(p)).toBe(7500);
  });
});

describe('EMI', () => {
  it('matches the standard reducing-balance formula', () => {
    // ₹7,00,000 at 9% for 5 years ≈ ₹14,531
    expect(calculateEmi(700000, 9, 60)).toBe(14531);
  });

  it('handles zero interest and zero principal', () => {
    expect(calculateEmi(120000, 0, 12)).toBe(10000);
    expect(calculateEmi(0, 9, 60)).toBe(0);
  });
});

describe('buildPlan', () => {
  it('works out the balanced plan for the brief example', () => {
    const plan = buildPlan(carGoal, briefProfile(), { scenario: 'balanced' }, TODAY);

    // free 30,000 − buffer 3,000 = 27,000 savable; balanced saves 75%
    expect(plan.maxSaving).toBe(27000);
    expect(plan.monthlySaving).toBe(20250);
    expect(plan.remainingToSave).toBe(100000);
    expect(plan.monthsToGoal).toBe(5);
    expect(plan.expectedDate).toBe('2027-05-01');
    expect(plan.loanAmount).toBe(700000);
    expect(plan.feasible).toBe(true);
  });

  it('always balances: income = fixed + essential + flexible + saving + buffer', () => {
    for (const scenario of ['conservative', 'balanced', 'aggressive'] as const) {
      const p = buildPlan(carGoal, briefProfile(), { scenario }, TODAY);
      const sum = p.totals.fixed + p.essentialBudget + p.optionalBudget + p.monthlySaving + p.monthlyBuffer;
      expect(sum).toBe(p.totals.income);
    }
  });

  it('orders the scenarios from slowest to fastest', () => {
    const [c, b, a] = buildScenarios(carGoal, briefProfile(), 9, TODAY);
    expect(c.monthlySaving).toBeLessThan(b.monthlySaving);
    expect(b.monthlySaving).toBeLessThan(a.monthlySaving);
    expect(c.monthsToGoal).toBeGreaterThanOrEqual(b.monthsToGoal);
    expect(b.monthsToGoal).toBeGreaterThanOrEqual(a.monthsToGoal);
  });

  it('never cuts essentials: aggressive trims at most 25% of optional spending', () => {
    const a = buildPlan(carGoal, briefProfile(), { scenario: 'aggressive' }, TODAY);
    expect(a.optionalCut).toBe(1250);
    expect(a.essentialBudget).toBe(10000);
    expect(a.optionalBudget).toBe(5000 - 1250);
  });

  it('clamps a custom monthly saving to what is safe', () => {
    const p = buildPlan(carGoal, briefProfile(), { scenario: 'custom', monthlySaving: 999999 }, TODAY);
    expect(p.monthlySaving).toBe(27000 + 1250);
  });

  it('suggests the shortest tenure whose EMI fits the monthly saving', () => {
    const p = buildPlan(carGoal, briefProfile(), { scenario: 'balanced' }, TODAY);
    // room = min(20,250, 30,000 − 15,000) = 15,000 → 5 years (≈14,531)
    expect(p.tenureYears).toBe(5);
    expect(p.emi).toBe(14531);
    expect(p.totalInterest).toBe(14531 * 60 - 700000);
  });

  it('respects a chosen tenure and down payment', () => {
    const p = buildPlan(carGoal, briefProfile(), { scenario: 'balanced', tenureYears: 7, downPayment: 400000 }, TODAY);
    expect(p.tenureYears).toBe(7);
    expect(p.loanAmount).toBe(600000);
    expect(p.remainingToSave).toBe(200000);
  });

  it('uses a preferred loan amount to derive the down payment', () => {
    const p = buildPlan({ ...carGoal, preferredLoan: 800000 }, briefProfile(), { scenario: 'balanced' }, TODAY);
    expect(p.downPayment).toBe(200000);
    expect(p.remainingToSave).toBe(0);
    expect(p.monthsToGoal).toBe(0);
  });

  it('refuses to plan when expenses use the whole income', () => {
    const profile = briefProfile();
    profile.variable.shopping = 40000;
    const p = buildPlan(carGoal, profile, { scenario: 'balanced' }, TODAY);
    expect(p.feasible).toBe(false);
    expect(p.monthlySaving).toBe(0);
    expect(p.expectedDate).toBeNull();
  });

  it('flags a target date that cannot be met', () => {
    const p = buildPlan({ ...carGoal, targetDate: '2027-01-15' }, briefProfile(), { scenario: 'conservative' }, TODAY);
    expect(p.monthsToTargetDate).toBe(1);
    expect(p.meetsTargetDate).toBe(false);
    expect(p.warnings.some(w => w.includes('target date'))).toBe(true);
  });
});

describe('plan change summary', () => {
  it('explains a rise in expenses and the delay it causes', () => {
    const before = buildPlan(carGoal, briefProfile(), { scenario: 'balanced' }, TODAY);
    const accepted = toAcceptedPlan(before, { scenario: 'balanced' }, TODAY);

    const profile = briefProfile();
    profile.variable.food = 22000;
    const after = buildPlan(carGoal, profile, { scenario: 'balanced' }, TODAY);

    const lines = describePlanChange(accepted, after);
    expect(lines).toContain('Your essential expenses increased by ₹12,000.');
    expect(lines.some(l => l.includes('later by'))).toBe(true);
  });
});

describe('daily budget', () => {
  const accepted: AcceptedPlan = toAcceptedPlan(
    buildPlan(carGoal, briefProfile(), { scenario: 'balanced' }, TODAY),
    { scenario: 'balanced' },
    new Date(2026, 10, 20)
  );
  // spending money each month = essential 10,000 + flexible 11,750
  const tx = (date: string, category: string, amount: number): Transaction =>
    ({ id: date + category + amount, title: category, category, amount, date });

  it('classifies categories', () => {
    expect(spendKind('Rent')).toBe('fixed');
    expect(spendKind('Food')).toBe('essential');
    expect(spendKind('Shopping')).toBe('optional');
    expect(spendKind('Something new')).toBe('optional');
  });

  it('spreads the month evenly when nothing is spent', () => {
    const b = calculateDailyBudget(accepted, [], TODAY);
    expect(b.monthBudget).toBe(21750);
    expect(b.daysLeft).toBe(25);
    expect(b.todayAllowance).toBe(870);
    expect(b.status).toBe('on-track');
  });

  it('shrinks today after overspending earlier in the month', () => {
    const b = calculateDailyBudget(accepted, [tx('2026-12-02', 'Shopping', 9250)], TODAY);
    expect(b.todayAllowance).toBe(500); // (21,750 − 9,250) / 25
    expect(b.status).toBe('behind');
  });

  it('tracks what is left of today', () => {
    const b = calculateDailyBudget(accepted, [tx('2026-12-07', 'Food', 250)], TODAY);
    expect(b.spentToday).toBe(250);
    expect(b.todayRemaining).toBe(870 - 250);
  });

  it('keeps fixed bills out of spending money unless they run over plan', () => {
    const b = calculateDailyBudget(accepted, [tx('2026-12-01', 'Rent', 4000)], TODAY);
    // plan set aside nothing for logged fixed bills (only an EMI), so all 4,000 is an overrun
    expect(b.fixedOverrun).toBe(4000);
    expect(b.monthBudget).toBe(17750);
    expect(b.spentThisMonth).toBe(0);
  });

  it('ignores other months', () => {
    const b = calculateDailyBudget(accepted, [tx('2026-11-30', 'Food', 5000)], TODAY);
    expect(b.spentThisMonth).toBe(0);
  });
});

describe('goal progress and mentor', () => {
  const accepted = toAcceptedPlan(
    buildPlan(carGoal, briefProfile(), { scenario: 'balanced' }, TODAY),
    { scenario: 'balanced' },
    new Date(2026, 9, 5) // accepted 5 Oct → 2 full months by Dec
  );
  const goal: FinancialGoal = {
    id: 'g1',
    name: 'Car',
    ...carGoal,
    profile: briefProfile(),
    status: 'active',
    plan: accepted,
    createdAt: '2026-10-05',
    contributions: [
      { date: '2026-10-31', amount: 20250 },
      { date: '2026-11-30', amount: 20250 },
      { date: '2026-12-03', amount: 5000 }
    ]
  };

  it('measures progress against what should be saved by now', () => {
    const p = calculateGoalProgress(goal, accepted, TODAY);
    expect(p.saved).toBe(245500);
    expect(p.percent).toBe(82);
    expect(p.savedThisMonth).toBe(5000);
    expect(p.expectedSavedByNow).toBe(240500);
    expect(p.status).toBe('on-track');
  });

  it('speaks kindly when the day is overspent', () => {
    const budget = calculateDailyBudget(accepted, [{ id: 'x', title: 'Dinner', category: 'Food', amount: 1070, date: '2026-12-07' }], TODAY);
    const msgs = buildMentorMessages(goal, budget, calculateGoalProgress(goal, accepted, TODAY), new Date(2026, 11, 7, 20));
    const over = msgs.find(m => m.tone === 'warning');
    expect(over?.text).toContain("Don't worry");
    expect(msgs.some(m => m.text.includes('You saved ₹5,000 this month'))).toBe(true);
    expect(msgs.some(m => m.text.includes("82% there"))).toBe(true);
  });
});
