import { Injectable, computed, inject, signal } from '@angular/core';

import { FinancialGoal } from '../models/financial-goal';
import {
  DailyBudget,
  GoalProgress,
  MentorMessage,
  PlanStatus,
  buildMentorMessages,
  calculateDailyBudget,
  calculateGoalProgress,
  worstStatus
} from '../utils/daily-budget';
import { GoalService } from './goal.service';
import { TransactionService } from './transaction.service';

export interface MentorState {
  goal: FinancialGoal;
  budget: DailyBudget;
  progress: GoalProgress;
  messages: MentorMessage[];
  status: PlanStatus;
}

// Joins the accepted plan with the live transaction list. Because both are
// signals, adding, editing or deleting an expense anywhere in the app
// recalculates the daily allowance, progress and messages on its own.
@Injectable({
  providedIn: 'root'
})
export class MentorService {

  private goals = inject(GoalService);
  private transactions = inject(TransactionService);

  // Ticks every minute so "today" rolls over at midnight and the greeting
  // follows the time of day without a page reload.
  readonly now = signal(new Date());

  constructor() {
    setInterval(() => this.now.set(new Date()), 60_000);
  }

  readonly active = computed(() => {
    const goal = this.goals.activeGoal();
    return goal ? this.stateFor(goal) : null;
  });

  stateFor(goal: FinancialGoal): MentorState | null {
    if (!goal.plan) return null;
    const now = this.now();
    const budget = calculateDailyBudget(goal.plan, this.transactions.transactions(), now);
    const progress = calculateGoalProgress(goal, goal.plan, now);
    return {
      goal,
      budget,
      progress,
      messages: buildMentorMessages(goal, budget, progress, now),
      status: worstStatus(budget.status, progress.status)
    };
  }

}
