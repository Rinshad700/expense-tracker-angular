// Financial Mentor data model. One document per goal under
// users/{uid}/goals. The profile is stored on the goal (not globally) so an
// accepted plan always keeps the exact numbers it was calculated from.

export interface FixedExpenses {
  homeLoanEmi: number;
  personalLoanEmi: number;
  otherEmi: number;
  rent: number;
  insurance: number;
  subscriptions: number;
}

export interface VariableExpenses {
  food: number;
  transport: number;
  shopping: number;
  entertainment: number;
  medical: number;
  other: number;
}

export interface FinancialProfile {
  salary: number;
  otherIncome: number;
  fixed: FixedExpenses;
  variable: VariableExpenses;
  currentSavings: number;
  emergencyFund: number;
  investments: number;
  availableBalance: number;
}

export type ScenarioKey = 'conservative' | 'balanced' | 'aggressive' | 'custom';

// The user's own choices on the review screen. Anything left undefined
// falls back to what the engine suggests.
export interface PlanOptions {
  scenario: ScenarioKey;
  downPayment?: number;
  tenureYears?: number;
  monthlySaving?: number;
  annualInterestRate?: number;
}

// The numbers frozen at the moment the user pressed "Accept My Plan".
// The daily mentor reads only these, never a fresh recalculation, so an
// accepted plan never changes without the user's approval.
export interface AcceptedPlan {
  acceptedAt: string;
  options: PlanOptions;
  monthlyIncome: number;
  fixedTotal: number;
  // The part of fixedTotal paid in ways that show up as expenses here (rent,
  // insurance, subscriptions). EMIs are left out because banks debit them
  // directly and users rarely log them.
  fixedNonEmi: number;
  essentialBudget: number;
  optionalBudget: number;
  monthlySaving: number;
  monthlyBuffer: number;
  downPaymentTarget: number;
  loanAmount: number;
  tenureYears: number;
  annualInterestRate: number;
  emi: number;
  totalInterest: number;
  monthsToGoal: number;
  expectedDate: string;
}

export interface GoalContribution {
  date: string;
  amount: number;
  note?: string;
}

export type GoalStatus = 'draft' | 'active' | 'achieved';

export interface FinancialGoal {
  id: string;
  name: string;
  targetPrice: number;
  targetDate?: string;
  savedForGoal: number;
  downPayment: number;
  preferredLoan?: number;
  extraCosts: number;
  profile: FinancialProfile;
  status: GoalStatus;
  plan?: AcceptedPlan;
  contributions?: GoalContribution[];
  createdAt: string;
}

export function emptyProfile(): FinancialProfile {
  return {
    salary: 0,
    otherIncome: 0,
    fixed: { homeLoanEmi: 0, personalLoanEmi: 0, otherEmi: 0, rent: 0, insurance: 0, subscriptions: 0 },
    variable: { food: 0, transport: 0, shopping: 0, entertainment: 0, medical: 0, other: 0 },
    currentSavings: 0,
    emergencyFund: 0,
    investments: 0,
    availableBalance: 0
  };
}
