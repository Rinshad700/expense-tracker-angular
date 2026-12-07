import { Component, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';

import { MentorService } from '../../services/mentor.service';

// One-line mentor nudge for the active goal. Shown on the Dashboard and
// Expenses pages; it reacts to every expense added, edited or deleted
// because MentorService reads the live transaction signal.
@Component({
  selector: 'app-mentor-banner',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
    <a class="mentor-banner" *ngIf="message() as m" [ngClass]="m.tone" [routerLink]="['/goals', goalId()]">
      <i class="bi" [ngClass]="m.icon"></i>
      <span class="text">{{ m.text }}</span>
      <i class="bi bi-chevron-right go"></i>
    </a>
  `,
  styles: [`
    .mentor-banner {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 12px 14px;
      margin-bottom: 16px;
      border-radius: var(--radius-md);
      background: var(--primary-soft);
      border: 1px solid #c7d2fe;
      color: var(--text);
      text-decoration: none;
      font-size: .86rem;
    }
    .mentor-banner > i:first-child { color: var(--primary); font-size: 1.1rem; }
    .mentor-banner.success { background: var(--success-soft); border-color: #a7f3d0; }
    .mentor-banner.success > i:first-child { color: var(--success); }
    .mentor-banner.warning { background: var(--warning-soft); border-color: #fde68a; }
    .mentor-banner.warning > i:first-child { color: var(--warning); }
    .text { flex: 1; }
    .go { color: var(--text-light); }
  `]
})
export class MentorBannerComponent {

  private mentor = inject(MentorService);

  goalId = computed(() => this.mentor.active()?.goal.id);

  // The first message is always about today's spending.
  message = computed(() => {
    const state = this.mentor.active();
    return state?.messages.find(m => m.icon !== 'bi-trophy') ?? state?.messages[0] ?? null;
  });

}
