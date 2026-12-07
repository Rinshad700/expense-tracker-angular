import { Injectable, computed, signal } from '@angular/core';
import {
  addDoc,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  writeBatch
} from 'firebase/firestore';

import { FinancialGoal, GoalContribution } from '../models/financial-goal';
import { db } from '../firebase';
import { stripUndefined } from '../utils/strip-undefined';
import { AuthService } from './auth.service';

@Injectable({
  providedIn: 'root'
})
export class GoalService {

  // Same signal-based pattern as TransactionService/IncomeService so raw
  // Firestore callbacks repaint the zoneless app safely.
  private goalsSignal = signal<FinancialGoal[]>([]);
  goals = this.goalsSignal.asReadonly();

  private loadingSignal = signal<boolean>(true);
  loading = this.loadingSignal.asReadonly();

  // Only one goal is tracked by the daily mentor at a time.
  activeGoal = computed(() => this.goalsSignal().find(g => g.status === 'active' && !!g.plan));

  private unsubscribeSnapshot: (() => void) | null = null;

  constructor(private authService: AuthService) {

    this.authService.user$.subscribe(user => {

      if (user === undefined) {
        return;
      }

      this.unsubscribeSnapshot?.();
      this.unsubscribeSnapshot = null;

      if (!user) {
        this.goalsSignal.set([]);
        this.loadingSignal.set(false);
        return;
      }

      this.loadingSignal.set(true);

      const q = query(
        collection(db, 'users', user.uid, 'goals'),
        orderBy('createdAt', 'desc')
      );

      this.unsubscribeSnapshot = onSnapshot(
        q,
        snapshot => {
          this.goalsSignal.set(snapshot.docs.map(d => ({ id: d.id, ...d.data() } as FinancialGoal)));
          this.loadingSignal.set(false);
        },
        error => {
          console.error('Goals listener failed', error);
          this.loadingSignal.set(false);
        }
      );

    });

  }

  getGoal(id: string): FinancialGoal | undefined {
    return this.goalsSignal().find(g => g.id === id);
  }

  async saveGoal(goal: FinancialGoal): Promise<string | undefined> {
    const uid = this.authService.currentUid;
    if (!uid) return undefined;

    const { id, ...data } = goal;
    // A JSON round trip drops undefined at every depth (e.g. inside
    // plan.options), which Firestore would otherwise reject.
    const payload = JSON.parse(JSON.stringify(data));

    if (id) {
      await updateDoc(doc(db, 'users', uid, 'goals', id), payload);
      return id;
    }

    const ref = await addDoc(collection(db, 'users', uid, 'goals'), payload);
    return ref.id;
  }

  // Accepting a plan makes this goal the one the mentor tracks; any other
  // active goal is paused (kept as a draft with its plan intact).
  async activateGoal(goal: FinancialGoal): Promise<string | undefined> {
    const uid = this.authService.currentUid;
    if (!uid) return undefined;

    const others = this.goalsSignal().filter(g => g.status === 'active' && g.id !== goal.id);
    if (others.length) {
      const batch = writeBatch(db);
      for (const g of others) {
        batch.update(doc(db, 'users', uid, 'goals', g.id), { status: 'draft' });
      }
      await batch.commit();
    }

    return this.saveGoal({ ...goal, status: 'active' });
  }

  addContribution(goalId: string, contribution: GoalContribution) {
    const uid = this.authService.currentUid;
    if (!uid) return Promise.resolve();

    return updateDoc(doc(db, 'users', uid, 'goals', goalId), {
      contributions: arrayUnion(stripUndefined(contribution))
    });
  }

  removeContribution(goal: FinancialGoal, index: number) {
    const uid = this.authService.currentUid;
    if (!uid) return Promise.resolve();

    const contributions = (goal.contributions ?? []).filter((_, i) => i !== index);
    return updateDoc(doc(db, 'users', uid, 'goals', goal.id), { contributions });
  }

  markAchieved(goal: FinancialGoal) {
    const uid = this.authService.currentUid;
    if (!uid) return Promise.resolve();

    return updateDoc(doc(db, 'users', uid, 'goals', goal.id), { status: 'achieved' });
  }

  deleteGoal(id: string) {
    const uid = this.authService.currentUid;
    if (!uid) return Promise.resolve();

    return deleteDoc(doc(db, 'users', uid, 'goals', id));
  }

}
