// Pre-fills the financial profile from what the Expense Tracker already
// knows, so users don't type their income and spending in twice.

import { FinancialProfile, emptyProfile } from '../models/financial-goal';
import { Income } from '../models/income';
import { Transaction } from '../models/transaction';

// Which profile field each Expenses category feeds.
const CATEGORY_FIELD: Record<string, { group: 'fixed' | 'variable'; field: string }> = {
  Rent: { group: 'fixed', field: 'rent' },
  Utilities: { group: 'fixed', field: 'subscriptions' },
  Education: { group: 'fixed', field: 'subscriptions' },
  Food: { group: 'variable', field: 'food' },
  Transport: { group: 'variable', field: 'transport' },
  Petrol: { group: 'variable', field: 'transport' },
  Medical: { group: 'variable', field: 'medical' },
  Shopping: { group: 'variable', field: 'shopping' },
  Entertainment: { group: 'variable', field: 'entertainment' },
  Travel: { group: 'variable', field: 'other' },
  Other: { group: 'variable', field: 'other' }
};

export interface HistorySummary {
  profile: FinancialProfile;
  monthsUsed: string[];
  incomeMonth: string | null;
}

// Averages the last `months` complete months (the current month is
// skipped because it is only partly spent).
export function profileFromHistory(
  income: Income[],
  transactions: Transaction[],
  today: Date = new Date(),
  months = 3
): HistorySummary {

  const profile = emptyProfile();

  const monthKeys: string[] = [];
  for (let i = 1; i <= months; i++) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    monthKeys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }

  const used = monthKeys.filter(m => transactions.some(t => (t.date ?? '').startsWith(m)));

  if (used.length) {
    const totals: Record<string, Record<string, number>> = { fixed: {}, variable: {} };
    for (const t of transactions) {
      if (!used.includes((t.date ?? '').substring(0, 7))) continue;
      const target = CATEGORY_FIELD[t.category] ?? { group: 'variable', field: 'other' };
      totals[target.group][target.field] = (totals[target.group][target.field] ?? 0) + (Number(t.amount) || 0);
    }
    for (const group of ['fixed', 'variable'] as const) {
      for (const [field, sum] of Object.entries(totals[group])) {
        (profile[group] as unknown as Record<string, number>)[field] = Math.round(sum / used.length);
      }
    }
  }

  // Latest recorded month of income, preferring this month if present.
  const sorted = [...income].sort((a, b) => b.month.localeCompare(a.month));
  const latest = sorted[0];
  if (latest) {
    profile.salary = Number(latest.amount) || 0;
  }

  return { profile, monthsUsed: used, incomeMonth: latest?.month ?? null };
}
