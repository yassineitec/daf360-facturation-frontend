import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, OnInit, computed, inject, input, signal,
} from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DOCUMENT } from '@angular/common';
import { filter } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { RecouvrementNotification, RecouvrementNotificationsService } from './recouvrement-notifications.service';
import { notificationDeepLink, notificationText, notificationTypeView } from './notification-links.logic';
import { FinancePaths } from '../../../core/finance-paths';
import { UserStore } from '../../../core/user.store';

/** Rafraîchissement du compteur. */
export const BELL_POLL_MS = 60_000;
/** Une navigation ne relance pas d'appel si le dernier a moins de 10 s. */
const NAV_REFRESH_MIN_MS = 10_000;

/** « à l'instant », « il y a 5 min », « il y a 3 h », puis la date — dans la langue de l'écran. */
export function relativeTime(iso: string | null | undefined, lang: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const en = (lang ?? '').toLowerCase().startsWith('en');
  const diffMin = Math.round((now.getTime() - d.getTime()) / 60_000);
  const rtf = new Intl.RelativeTimeFormat(en ? 'en' : 'fr', { numeric: 'auto' });
  if (diffMin < 1) return rtf.format(0, 'minute');
  if (diffMin < 60) return rtf.format(-diffMin, 'minute');
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return rtf.format(-diffH, 'hour');
  const diffD = Math.round(diffH / 24);
  if (diffD < 7) return rtf.format(-diffD, 'day');
  return d.toLocaleDateString(en ? 'en-GB' : 'fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** Le badge : `99+` au-delà de 99, rien à zéro. */
export function badgeText(count: number): string {
  return count <= 0 ? '' : count > 99 ? '99+' : String(count);
}

/**
 * Cloche des notifications du RECOUVREMENT (F.06 WP1F.7).
 *
 * Elle vit dans le remote facturation : la cloche du shell est celle du RH (pas de pont entre
 * les deux boîtes, décision backend n° 9). Deux emplacements :
 * - `variant="row"` : une entrée du pied de la barre latérale (comme « Devise »), toujours
 *   visible sur bureau ; c'est elle qui interroge le serveur (`poll`, défaut vrai pour ce
 *   variant) — toutes les 60 s, à chaque navigation, en pause quand l'onglet est masqué ;
 * - `variant="icon"` : un bouton rond dans l'en-tête de la file, pour le mobile (la barre
 *   latérale y devient la barre du bas, sans pied). Il lit le même compteur.
 */
@Component({
  selector: 'app-recouvrement-bell',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'relative block',
    '(document:click)': 'onDocumentClick($event)',
    '(document:keydown.escape)': 'open.set(false)',
  },
  template: `
    @if (open()) {
      <div role="dialog" [attr.aria-label]="'RECOUVREMENT.NOTIFICATIONS.TITLE' | translate"
           class="absolute z-[42] flex w-[340px] max-w-[88vw] flex-col rounded-xl border border-surface-container shadow-lg"
           [class]="variant() === 'row' ? 'bottom-full left-0 mb-2' : 'right-0 top-full mt-2'"
           style="background: var(--color-surface, #fff)">
        <div class="flex items-center justify-between gap-2 border-b border-surface-container px-3 py-2">
          <span class="text-label-md font-semibold text-on-surface">{{ 'RECOUVREMENT.NOTIFICATIONS.TITLE' | translate }}</span>
          <button type="button" class="text-[12px] font-semibold text-teal hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-default"
                  [disabled]="!unread() || busy()" (click)="markAllRead()">
            {{ 'RECOUVREMENT.NOTIFICATIONS.MARK_ALL' | translate }}
          </button>
        </div>
        <div class="max-h-[60vh] overflow-y-auto py-1">
          @if (loading() && !items().length) {
            <p class="px-3 py-4 text-[13px] text-on-surface-variant">{{ 'RECOUVREMENT.NOTIFICATIONS.LOADING' | translate }}</p>
          } @else if (error()) {
            <p class="px-3 py-4 text-[13px] text-danger">{{ 'RECOUVREMENT.NOTIFICATIONS.ERROR' | translate }}</p>
          } @else if (!items().length) {
            <p class="px-3 py-4 text-[13px] text-on-surface-variant">{{ 'RECOUVREMENT.NOTIFICATIONS.EMPTY' | translate }}</p>
          } @else {
            @for (row of rows(); track row.n.id) {
              <!-- Libellé du type traduit (FR / EN) ; le texte du serveur dessous, dans la langue de l'écran
                   (anglais V213, sinon français) ; lien profond par la cible. -->
              <button type="button" (click)="openItem(row.n)" [attr.title]="row.text.title || null"
                      class="flex w-full items-start gap-2 px-3 py-2 text-start transition-colors hover:bg-surface-container/60 cursor-pointer">
                <span class="mt-1.5 h-2 w-2 shrink-0 rounded-full" [class]="row.n.isRead ? 'bg-transparent' : 'bg-teal'"></span>
                <span class="material-symbols-outlined mt-0.5 shrink-0 text-[16px] text-on-surface-variant" aria-hidden="true">{{ row.icon }}</span>
                <span class="flex min-w-0 flex-1 flex-col">
                  <span class="truncate text-[13px]" [class]="row.n.isRead ? 'text-on-surface-variant' : 'font-semibold text-on-surface'">{{ row.labelKey | translate }}</span>
                  @if (row.text.message || row.text.title) {
                    <span class="line-clamp-2 text-[12px] text-on-surface-variant">{{ row.text.message || row.text.title }}</span>
                  }
                  <span class="text-[11px] text-outline">{{ timeOf(row.n) }}</span>
                </span>
                @if (row.linked) {
                  <span class="material-symbols-outlined mt-0.5 shrink-0 text-[16px] text-outline" aria-hidden="true">chevron_right</span>
                }
              </button>
            }
          }
        </div>
      </div>
    }

    @if (variant() === 'row') {
      <!-- Même balisage qu'une entrée de premier niveau de daf-side-nav, comme « Devise ». -->
      <button type="button" [class]="rowClasses()" aria-haspopup="dialog" [attr.aria-expanded]="open()"
              [attr.aria-label]="ariaLabel()"
              (click)="toggle()" (mouseenter)="hovered.set(true)" (mouseleave)="hovered.set(false)">
        <span class="material-symbols-outlined shrink-0 transition-all duration-150"
              [style.font-variation-settings]="iconVariation()">notifications</span>
        <span class="flex-1 text-left truncate text-label-md font-semibold">{{ 'RECOUVREMENT.NOTIFICATIONS.SHORT' | translate }}</span>
        @if (badge(); as b) {
          <span class="rounded-full bg-danger px-2 py-0.5 text-[12px] font-bold text-white">{{ b }}</span>
        }
      </button>
    } @else {
      <button type="button" aria-haspopup="dialog" [attr.aria-expanded]="open()" [attr.aria-label]="ariaLabel()"
              class="relative flex h-10 w-10 items-center justify-center rounded-full border border-surface-container bg-white text-on-surface-variant transition-colors hover:bg-surface-container/60 cursor-pointer"
              (click)="toggle()">
        <span class="material-symbols-outlined text-[20px]">notifications</span>
        @if (badge(); as b) {
          <span class="absolute -right-1 -top-1 min-w-5 rounded-full bg-danger px-1 text-center text-[11px] font-bold leading-5 text-white">{{ b }}</span>
        }
      </button>
    }
  `,
})
export class RecouvrementBellComponent implements OnInit {
  private readonly svc        = inject(RecouvrementNotificationsService);
  private readonly router     = inject(Router);
  private readonly paths      = inject(FinancePaths);
  private readonly translate  = inject(TranslateService);
  private readonly host       = inject(ElementRef<HTMLElement>);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document   = inject(DOCUMENT);
  private readonly userStore  = inject(UserStore);

  readonly variant = input<'row' | 'icon'>('row');
  /** Interroge le serveur périodiquement. Défaut : oui pour `row`, non pour `icon`. */
  readonly poll = input<boolean | undefined>(undefined);

  readonly open    = signal(false);
  readonly hovered = signal(false);
  readonly loading = signal(false);
  readonly error   = signal(false);
  readonly busy    = signal(false);
  readonly items   = signal<RecouvrementNotification[]>([]);

  /**
   * Chaque ligne avec son libellé traduit, son icône, l'existence d'un lien profond (F.06 WP2F.8) et le texte du
   * serveur dans la langue de l'écran (F.06 phase 3 : titleEn / messageEn, repli français pour les lignes
   * anciennes).
   */
  readonly rows = computed(() => {
    this.userStore.permissions();
    const lang = this.translate.currentLang();
    return this.items().map(n => {
      const view = notificationTypeView(n.type);
      return { n, labelKey: view.key, icon: view.icon, linked: this.linkOf(n) != null, text: notificationText(n, lang) };
    });
  });

  readonly unread = this.svc.unreadCount;
  readonly badge  = computed(() => badgeText(this.unread()));

  readonly ariaLabel = computed(() => {
    this.translate.currentLang();
    return this.translate.instant('RECOUVREMENT.NOTIFICATIONS.ARIA', { n: this.unread() });
  });

  readonly rowClasses = computed(() => {
    const base = 'w-full flex items-center gap-3 rounded-md transition-all duration-150 cursor-pointer active:scale-95 px-3 py-3';
    if (this.open()) return `${base} bg-tertiary/50 text-teal`;
    return `${base} ${this.hovered() ? 'bg-surface-container/60 text-on-surface' : 'bg-transparent text-on-surface-variant'}`;
  });

  readonly iconVariation = computed(() =>
    `'FILL' ${this.open() || this.hovered() ? 1 : 0}, 'wght' 400, 'GRAD' 0, 'opsz' 24`);

  private lastRefresh = 0;

  ngOnInit(): void {
    const polls = this.poll() ?? this.variant() === 'row';
    if (!polls) {
      // Le compteur arrive de la cloche qui interroge ; un premier appel si personne ne l'a fait.
      if (this.svc.unreadCount() === 0) this.refresh();
      return;
    }
    this.refresh();
    const timer = setInterval(() => { if (!this.document.hidden) this.refresh(); }, BELL_POLL_MS);
    const onVisible = () => { if (!this.document.hidden) this.refresh(NAV_REFRESH_MIN_MS); };
    this.document.addEventListener('visibilitychange', onVisible);
    this.router.events.pipe(filter(e => e instanceof NavigationEnd), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => { if (!this.document.hidden) this.refresh(NAV_REFRESH_MIN_MS); });
    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      this.document.removeEventListener('visibilitychange', onVisible);
    });
  }

  /** `minGapMs` : ne rien faire si le dernier appel est plus récent. Les erreurs sont silencieuses. */
  private refresh(minGapMs = 0): void {
    const now = Date.now();
    if (minGapMs && now - this.lastRefresh < minGapMs) return;
    this.lastRefresh = now;
    this.svc.refreshUnreadCount().subscribe({ error: () => { /* cloche muette : pas de toast */ } });
  }

  toggle(): void {
    const next = !this.open();
    this.open.set(next);
    if (next) this.loadList();
  }

  private loadList(): void {
    this.loading.set(true);
    this.error.set(false);
    this.svc.list({ size: 20 }).subscribe({
      next:  list => { this.items.set(list ?? []); this.loading.set(false); },
      error: ()   => { this.error.set(true); this.loading.set(false); },
    });
    this.svc.refreshUnreadCount().subscribe({ error: () => {} });
  }

  timeOf(n: RecouvrementNotification): string {
    return relativeTime(n.createdAt, this.translate.currentLang());
  }

  /** Le lien profond d'une notification (cible V202, sinon l'ancienne route) ; `null` = rien à ouvrir. */
  private linkOf(n: RecouvrementNotification): string | null {
    return notificationDeepLink(n, { root: this.paths.root(), has: c => this.userStore.hasPermission(c) });
  }

  /** Marque lue (sans attendre la réponse pour naviguer) puis ouvre le lien ; sans lien, la liste reste ouverte. */
  openItem(n: RecouvrementNotification): void {
    if (!n.isRead) {
      this.items.update(list => list.map(i => i.id === n.id ? { ...i, isRead: true } : i));
      this.svc.markRead(n.id).subscribe({ error: () => {} });
    }
    const url = this.linkOf(n);
    if (!url) return;
    this.open.set(false);
    this.router.navigateByUrl(url);
  }

  markAllRead(): void {
    this.busy.set(true);
    this.svc.markAllRead().subscribe({
      next:  () => { this.items.update(list => list.map(i => ({ ...i, isRead: true }))); this.busy.set(false); },
      error: () => this.busy.set(false),
    });
  }

  /** Un clic ailleurs referme la liste. */
  onDocumentClick(e: MouseEvent): void {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.open.set(false);
  }
}
