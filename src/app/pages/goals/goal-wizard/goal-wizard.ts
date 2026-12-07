import { Component, effect, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';

import {
  FinancialGoal,
  FinancialProfile,
  PlanOptions,
  ScenarioKey,
  emptyProfile
} from '../../../models/financial-goal';
import { GoalService } from '../../../services/goal.service';
import { IncomeService } from '../../../services/income.service';
import { TransactionService } from '../../../services/transaction.service';
import {
  DEFAULT_ANNUAL_RATE,
  PlanResult,
  TENURE_OPTIONS,
  buildPlan,
  buildScenarios,
  describePlanChange,
  toAcceptedPlan
} from '../../../utils/goal-planner';
import { profileFromHistory } from '../../../utils/profile-from-history';

type Step = 1 | 2 | 3;

@Component({
  selector: 'app-goal-wizard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './goal-wizard.html',
  styleUrl: './goal-wizard.css'
})
export class GoalWizardComponent {

  private goals = inject(GoalService);
  private incomeService = inject(IncomeService);
  private transactionService = inject(TransactionService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly tenureOptions = TENURE_OPTIONS;

  readonly fixedFields: { key: keyof FinancialProfile['fixed']; label: string }[] = [
    { key: 'homeLoanEmi', label: 'Home loan EMI' },
    { key: 'personalLoanEmi', label: 'Personal loan EMI' },
    { key: 'otherEmi', label: 'Other EMIs' },
    { key: 'rent', label: 'Rent' },
    { key: 'insurance', label: 'Insurance' },
    { key: 'subscriptions', label: 'Subscriptions, bills & other fixed' }
  ];

  readonly variableFields: { key: keyof FinancialProfile['variable']; label: string; essential: boolean }[] = [
    { key: 'food', label: 'Food & groceries', essential: true },
    { key: 'transport', label: 'Transport / fuel', essential: true },
    { key: 'medical', label: 'Medical', essential: true },
    { key: 'shopping', label: 'Shopping', essential: false },
    { key: 'entertainment', label: 'Entertainment', essential: false },
    { key: 'other', label: 'Other daily expenses', essential: false }
  ];

  step: Step = 1;
  saving = false;
  error = '';
  prefillNote = '';

  // The goal being created or edited. `existing` is the saved copy, kept to
  // compare against an accepted plan before it is replaced.
  existing: FinancialGoal | undefined;
  goal: FinancialGoal = {
    id: '',
    name: '',
    targetPrice: 0,
    targetDate: undefined,
    savedForGoal: 0,
    downPayment: 0,
    preferredLoan: undefined,
    extraCosts: 0,
    profile: emptyProfile(),
    status: 'draft',
    createdAt: ''
  };

  options: PlanOptions = { scenario: 'balanced', annualInterestRate: DEFAULT_ANNUAL_RATE };
  confirmReplace = false;

  private readonly editId = this.route.snapshot.paramMap.get('id');
  private initialised = false;
  ready = false;

  // After a page refresh Firestore may not have answered yet, so wait for
  // the data before filling the form (once only, so edits aren't reset).
  private readonly init = effect(() => {
    if (this.initialised) return;

    if (this.editId) {
      if (this.goals.loading()) return;
      const found = this.goals.getGoal(this.editId);
      if (found) {
        this.existing = found;
        this.goal = structuredClone(found);
        if (found.plan) {
          this.options = { ...found.plan.options };
        }
      } else {
        this.error = 'This goal could not be found.';
      }
    } else {
      if (this.incomeService.loading() || this.transactionService.loading()) return;
      this.prefillFromTracker();
    }

    this.initialised = true;
    this.ready = true;
  });

  // ---- Step 2: profile ----

  prefillFromTracker(): void {
    const history = profileFromHistory(this.incomeService.income(), this.transactionService.transactions());
    const p = history.profile;
    const current = this.goal.profile;
    // Only fill fields the user has not typed into yet.
    current.salary ||= p.salary;
    for (const k of Object.keys(p.fixed) as (keyof FinancialProfile['fixed'])[]) current.fixed[k] ||= p.fixed[k];
    for (const k of Object.keys(p.variable) as (keyof FinancialProfile['variable'])[]) current.variable[k] ||= p.variable[k];

    const parts: string[] = [];
    if (history.incomeMonth) parts.push(`income from ${history.incomeMonth}`);
    if (history.monthsUsed.length) parts.push(`average spending over ${history.monthsUsed.length} month${history.monthsUsed.length === 1 ? '' : 's'} of expenses`);
    this.prefillNote = parts.length
      ? `Filled in from your tracker: ${parts.join(' and ')}. Check and adjust anything that looks off.`
      : 'No earlier income or expenses were found, so please enter your numbers.';
  }

  // ---- Step 3: plan ----

  get scenarios(): PlanResult[] {
    return buildScenarios(this.goal, this.goal.profile, this.options.annualInterestRate ?? DEFAULT_ANNUAL_RATE);
  }

  get plan(): PlanResult {
    return buildPlan(this.goal, this.goal.profile, this.options);
  }

  get changeSummary(): string[] {
    return this.existing?.plan ? describePlanChange(this.existing.plan, this.plan) : [];
  }

  chooseScenario(key: ScenarioKey): void {
    this.options = {
      scenario: key,
      annualInterestRate: this.options.annualInterestRate,
      downPayment: this.options.downPayment
    };
  }

  // Any manual tweak turns the plan into a custom one, starting from the
  // numbers the user was looking at.
  customise(field: 'monthlySaving' | 'tenureYears' | 'downPayment', value: number | null): void {
    const current = this.plan;
    this.options = {
      scenario: 'custom',
      annualInterestRate: this.options.annualInterestRate,
      monthlySaving: this.options.monthlySaving ?? current.monthlySaving,
      tenureYears: this.options.tenureYears,
      downPayment: this.options.downPayment,
      [field]: value === null || value === undefined || (value as unknown) === '' ? undefined : Number(value)
    };
  }

  setRate(value: number): void {
    this.options = { ...this.options, annualInterestRate: Number(value) || 0 };
  }

  // ---- Navigation and validation ----

  get targetDateInPast(): boolean {
    return !!this.goal.targetDate && new Date(this.goal.targetDate) <= new Date();
  }

  get hasNegativeAmount(): boolean {
    const g = this.goal;
    return !(g.savedForGoal >= 0 && g.downPayment >= 0 && g.extraCosts >= 0)
      || (g.preferredLoan !== undefined && g.preferredLoan !== null && g.preferredLoan < 0);
  }

  get goalValid(): boolean {
    const g = this.goal;
    return !!g.name.trim()
      && g.targetPrice > 0
      && !this.hasNegativeAmount
      && g.downPayment <= g.targetPrice
      && (g.preferredLoan === undefined || g.preferredLoan === null || g.preferredLoan <= g.targetPrice)
      && !this.targetDateInPast;
  }

  get profileValid(): boolean {
    const p = this.goal.profile;
    const values = [
      p.salary, p.otherIncome, p.currentSavings, p.emergencyFund, p.investments, p.availableBalance,
      ...Object.values(p.fixed), ...Object.values(p.variable)
    ];
    return p.salary > 0 && values.every(v => typeof v === 'number' && v >= 0);
  }

  next(): void {
    if (this.step === 1 && this.goalValid) this.step = 2;
    else if (this.step === 2 && this.profileValid) this.step = 3;
    window.scrollTo({ top: 0 });
  }

  back(): void {
    if (this.step > 1) {
      this.step = (this.step - 1) as Step;
    } else {
      this.router.navigate(['/goals']);
    }
  }

  // ---- Saving ----

  get needsReplaceConfirm(): boolean {
    return !!this.existing?.plan;
  }

  async saveDraft(): Promise<void> {
    await this.persist(false);
  }

  async accept(): Promise<void> {
    if (!this.plan.feasible) return;
    if (this.needsReplaceConfirm && !this.confirmReplace) return;
    await this.persist(true);
  }

  private async persist(accept: boolean): Promise<void> {
    this.saving = true;
    this.error = '';
    try {
      const goal: FinancialGoal = {
        ...this.goal,
        // Empty optional number inputs arrive as null.
        preferredLoan: this.goal.preferredLoan ?? undefined,
        targetDate: this.goal.targetDate || undefined,
        createdAt: this.goal.createdAt || new Date().toISOString(),
        contributions: this.goal.contributions ?? []
      };

      let id: string | undefined;
      if (accept) {
        goal.plan = toAcceptedPlan(this.plan, { ...this.options });
        id = await this.goals.activateGoal(goal);
      } else {
        // A draft keeps any previously accepted plan untouched.
        id = await this.goals.saveGoal({ ...goal, plan: this.existing?.plan, status: this.existing?.status ?? 'draft' });
      }

      this.router.navigate(id && accept ? ['/goals', id] : ['/goals']);
    } catch (e) {
      console.error('Saving goal failed', e);
      this.error = 'Could not save the goal. Check your connection and try again.';
    } finally {
      this.saving = false;
    }
  }

  // ---- Display helpers ----

  scenarioLabel(key: ScenarioKey): string {
    return { conservative: 'Conservative', balanced: 'Balanced', aggressive: 'Aggressive', custom: 'Custom' }[key];
  }

  scenarioHint(key: ScenarioKey): string {
    return {
      conservative: 'Saves half of what you can. More breathing room, slower progress.',
      balanced: 'Saves three quarters of what you can. A steady middle path.',
      aggressive: 'Saves everything safe and trims optional spending by up to 25%. Fastest, but tighter.',
      custom: 'Your own numbers.'
    }[key];
  }

  monthsText(months: number): string {
    if (!Number.isFinite(months)) return 'Not reachable';
    if (months === 0) return 'Already saved';
    const y = Math.floor(months / 12);
    const m = months % 12;
    return [y ? `${y} yr` : '', m ? `${m} mo` : ''].filter(Boolean).join(' ');
  }

}
