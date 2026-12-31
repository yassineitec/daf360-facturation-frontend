import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslateService } from '@ngx-translate/core';
import { map } from 'rxjs';
import { ReconciliationService } from '../reconciliation.service';
import type { MatchReasonDto } from '../payment.model';
import { reasonCatalogue, reasonViews } from './match.logic';

/**
 * Raisons d'une proposition de rapprochement — ou de son absence — avec leur libellé dans la langue de
 * l'écran : catalogue `GET /match-reasons` (lu une fois, gardé par `ReconciliationService`), sinon le
 * libellé porté par la transaction, sinon le code (serveur plus récent). Icône et couleur selon le ton
 * (argument, à vérifier, bloquant, information). F.06 phase 3, WP3.5 (lot P3-F1b).
 */
@Component({
  selector: 'app-match-reasons',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (views().length) {
      <ul class="reasons" [class.compact]="compact()">
        @for (r of views(); track r.code) {
          <li [class]="'reason tone-' + r.tone" [attr.data-code]="r.code">
            <span class="material-symbols-outlined reason-icon" aria-hidden="true">{{ r.icon }}</span>
            <span class="reason-label">{{ r.label }}</span>
          </li>
        }
      </ul>
    } @else if (emptyText()) {
      <span class="reasons-empty">{{ emptyText() }}</span>
    }
  `,
  styles: [`
    :host { display: block; }
    .reasons { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.25rem; }
    .reasons.compact { flex-direction: row; flex-wrap: wrap; gap: 0.25rem 0.5rem; }
    .reason { display: flex; align-items: flex-start; gap: 0.3rem; font-size: 0.8rem; line-height: 1.35; color: #334155; }
    .reason-icon { font-size: 15px; line-height: 1.2; flex: none; }
    .tone-positive .reason-icon { color: #16a34a; }
    .tone-caution  .reason-icon { color: #d97706; }
    .tone-blocking .reason-icon { color: #dc2626; }
    .tone-info     .reason-icon { color: #64748b; }
    .reasons-empty { font-size: 0.8rem; color: #94a3b8; font-style: italic; }
  `],
})
export class MatchReasonsComponent {
  private readonly svc       = inject(ReconciliationService);
  private readonly translate = inject(TranslateService);

  /** Raisons telles que l'API les rend (`matchReasons` d'une ligne, `reasons` d'une candidate). */
  readonly reasons   = input<readonly (MatchReasonDto | string)[] | null | undefined>(null);
  /** Sur une ligne (puces côte à côte) plutôt qu'en liste. */
  readonly compact   = input(false);
  /** Texte quand il n'y a aucune raison (rien sinon). */
  readonly emptyText = input('');

  private readonly catalogue = toSignal(this.svc.matchReasons().pipe(map(list => reasonCatalogue(list))),
                                        { initialValue: reasonCatalogue([]) });

  readonly views = computed(() => reasonViews(this.reasons(), this.translate.currentLang(), this.catalogue()));
}
