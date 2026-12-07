import { Component, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterModule } from '@angular/router';

import { FinancialGoal } from '../../models/financial-goal';
import { GoalService } from '../../services/goal.service';
import { MentorService } from '../../services/mentor.service';
import { calculateGoalProgress } from '../../utils/daily-budget';

@Component({
  selector: 'app-goals',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './goals.html',
  styleUrl: './goals.css'
})
export class GoalsComponent {

  private goalService = inject(GoalService);
  private mentor = inject(MentorService);
  private router = inject(Router);

  goals = this.goalService.goals;
  loading = this.goalService.loading;
  active = this.mentor.active;

  others = computed(() => this.goals().filter(g => g.id !== this.active()?.goal.id));

  percent(goal: FinancialGoal): number {
    if (!goal.plan) {
      const target = goal.downPayment + goal.extraCosts;
      return target > 0 ? Math.min(100, Math.round((goal.savedForGoal / target) * 100)) : 0;
    }
    return calculateGoalProgress(goal, goal.plan, this.mentor.now()).percent;
  }

  open(goal: FinancialGoal): void {
    this.router.navigate(goal.plan ? ['/goals', goal.id] : ['/goals', goal.id, 'edit']);
  }

  async remove(goal: FinancialGoal, event: Event): Promise<void> {
    event.stopPropagation();
    if (!confirm(`Delete the goal "${goal.name}"? Its plan and savings history will be removed.`)) return;
    await this.goalService.deleteGoal(goal.id);
  }

  statusLabel(status: string): string {
    return status === 'on-track' ? 'On Track' : status === 'at-risk' ? 'At Risk' : 'Behind Schedule';
  }

}
