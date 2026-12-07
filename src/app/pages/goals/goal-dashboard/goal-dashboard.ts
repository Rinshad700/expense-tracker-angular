import { Component, ElementRef, OnDestroy, computed, effect, inject, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, NgForm } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { Chart } from 'chart.js/auto';

import { FinancialGoal, GoalContribution } from '../../../models/financial-goal';
import { GoalService } from '../../../services/goal.service';
import { MentorService } from '../../../services/mentor.service';
import { PlanStatus, dateKey } from '../../../utils/daily-budget';

@Component({
  selector: 'app-goal-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './goal-dashboard.html',
  styleUrl: './goal-dashboard.css'
})
export class GoalDashboardComponent implements OnDestroy {

  private goalService = inject(GoalService);
  private mentor = inject(MentorService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  loading = this.goalService.loading;
  goal = computed(() => this.goalService.goals().find(g => g.id === this.id));
  state = computed(() => {
    const g = this.goal();
    return g ? this.mentor.stateFor(g) : null;
  });

  showSavingForm = false;
  saving = false;
  contribution: GoalContribution = { date: dateKey(new Date()), amount: 0, note: '' };

  private chartCanvas = viewChild<ElementRef<HTMLCanvasElement>>('progressChart');
  private chart: Chart | null = null;

  constructor() {
    // Redraw whenever the plan, savings or canvas change.
    effect(() => {
      const canvas = this.chartCanvas();
      const goal = this.goal();
      if (canvas && goal?.plan) {
        this.drawChart(canvas.nativeElement, goal);
      }
    });
  }

  ngOnDestroy(): void {
    this.chart?.destroy();
  }

  // ---- Savings contributions ----

  openSavingForm(): void {
    const plan = this.goal()?.plan;
    const remaining = this.state()?.progress.remaining ?? 0;
    this.contribution = {
      date: dateKey(new Date()),
      amount: Math.min(plan?.monthlySaving ?? 0, remaining),
      note: ''
    };
    this.showSavingForm = true;
  }

  async addSaving(form: NgForm): Promise<void> {
    const goal = this.goal();
    if (!form.valid || !goal || !(this.contribution.amount > 0)) return;
    this.saving = true;
    try {
      await this.goalService.addContribution(goal.id, {
        date: this.contribution.date,
        amount: Number(this.contribution.amount),
        note: this.contribution.note?.trim() || undefined
      });
      this.showSavingForm = false;
    } finally {
      this.saving = false;
    }
  }

  async removeSaving(index: number): Promise<void> {
    const goal = this.goal();
    if (!goal || !confirm('Remove this saving entry?')) return;
    await this.goalService.removeContribution(goal, index);
  }

  async markAchieved(): Promise<void> {
    const goal = this.goal();
    if (!goal) return;
    await this.goalService.markAchieved(goal);
    this.router.navigate(['/goals']);
  }

  // ---- Display helpers ----

  statusLabel(status: PlanStatus): string {
    return status === 'on-track' ? 'On Track' : status === 'at-risk' ? 'At Risk' : 'Behind Schedule';
  }

  todayPercent(): number {
    const b = this.state()?.budget;
    if (!b || b.todayAllowance <= 0) return b && b.spentToday > 0 ? 100 : 0;
    return Math.min(100, Math.round((b.spentToday / b.todayAllowance) * 100));
  }

  monthPercent(): number {
    const b = this.state()?.budget;
    if (!b || b.monthBudget <= 0) return 0;
    return Math.min(100, Math.round((b.spentThisMonth / b.monthBudget) * 100));
  }

  maxCategory(): number {
    return Math.max(1, ...(this.state()?.budget.byCategory.map(c => c.amount) ?? [1]));
  }

  sortedContributions(goal: FinancialGoal): { c: GoalContribution; index: number }[] {
    return (goal.contributions ?? [])
      .map((c, index) => ({ c, index }))
      .sort((a, b) => b.c.date.localeCompare(a.c.date));
  }

  // Planned vs actual savings, month by month, from acceptance to the
  // expected goal date.
  private drawChart(canvas: HTMLCanvasElement, goal: FinancialGoal): void {
    const plan = goal.plan!;
    const start = new Date(plan.acceptedAt);
    const today = new Date();
    const plannedMonths = Number.isFinite(plan.monthsToGoal) ? plan.monthsToGoal : 12;
    const elapsed = (today.getFullYear() - start.getFullYear()) * 12 + today.getMonth() - start.getMonth();
    const span = Math.max(plannedMonths, elapsed) + 1;

    const labels: string[] = [];
    const planned: number[] = [];
    const actual: (number | null)[] = [];
    const contributions = goal.contributions ?? [];

    for (let i = 0; i < span; i++) {
      const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
      const key = dateKey(d).substring(0, 7);
      labels.push(d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }));
      planned.push(Math.min(plan.downPaymentTarget, goal.savedForGoal + i * plan.monthlySaving));
      actual.push(i <= elapsed
        ? goal.savedForGoal + contributions.filter(c => c.date.substring(0, 7) <= key).reduce((s, c) => s + c.amount, 0)
        : null);
    }

    this.chart?.destroy();
    this.chart = new Chart(canvas, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Planned',
            data: planned,
            borderColor: '#c7d2fe',
            borderDash: [6, 4],
            pointRadius: 0,
            tension: 0.2
          },
          {
            label: 'Saved',
            data: actual,
            borderColor: '#4f46e5',
            backgroundColor: 'rgba(79, 70, 229, .12)',
            fill: true,
            tension: 0.2
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom' },
          tooltip: {
            callbacks: {
              label: ctx => `${ctx.dataset.label}: ₹${Number(ctx.parsed.y).toLocaleString('en-IN')}`
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            ticks: { callback: v => '₹' + Number(v).toLocaleString('en-IN') }
          }
        }
      }
    });
  }

}
