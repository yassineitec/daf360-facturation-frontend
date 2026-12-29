import { DestroyRef, Injectable, Signal, computed, effect, inject, signal } from '@angular/core';
import type { SideNavAction } from '@khalilrebhiitec/daf360';

/**
 * The sidebar's create button (`daf-side-nav [action]`, lib 5.33.0) — « Nouvelle période »
 * on the P&L list… The PAGE chooses it, the shell (`fact-shell`) only renders it and
 * forwards the click.
 *
 * Use {@link useSideNavAction} from a page's injection context: the button follows the
 * given signal (label re-translated, hidden without the right) and disappears when the
 * page is destroyed, so it never stays on the next screen.
 */
@Injectable({ providedIn: 'root' })
export class SideNavActionService {
  private readonly current = signal<{ owner: object; action: SideNavAction; run: () => void } | null>(null);

  /** What `daf-side-nav [action]` shows — `null` = no button. */
  readonly action = computed<SideNavAction | null>(() => this.current()?.action ?? null);

  set(owner: object, action: SideNavAction | null, run: () => void): void {
    this.current.set(action ? { owner, action, run } : null);
  }

  /** Clears only if `owner` still holds the button (the next page may already have set its own). */
  clear(owner: object): void {
    if (this.current()?.owner === owner) this.current.set(null);
  }

  click(): void {
    const cur = this.current();
    if (cur && !cur.action.disabled) cur.run();
  }
}

/**
 * Shows `action()` as the sidebar create button while the calling component lives.
 * `null` hides it (e.g. the user lacks the permission). Call in a field initializer or
 * constructor.
 */
export function useSideNavAction(action: Signal<SideNavAction | null>, run: () => void): void {
  const svc = inject(SideNavActionService);
  const owner = {};
  effect(() => svc.set(owner, action(), run));
  inject(DestroyRef).onDestroy(() => svc.clear(owner));
}
