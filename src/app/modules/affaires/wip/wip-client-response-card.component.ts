import { Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonComponent, CardComponent, FormFieldComponent } from '@khalilrebhiitec/daf360';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { periodFxAt } from '../../../shared/display-sum';

/** Une ligne WIP en attente de la réponse du client (affaire ou TS en régie). */
export interface WipClientLine {
  id: number;
  periodDateFrom?: string | null;
  periodDateTo?: string | null;
  periodMonth?: number | null;
  periodYear?: number | null;
  montantHt: number;
}

/** Le montant que le client a confirmé pour une ligne. */
export interface WipClientAmount {
  lineId: number;
  amount: number;
}

/**
 * Carte « En attente de réponse client » — la même pour le WIP régie de l'affaire et pour le
 * WIP d'un TS en régie : la réponse arrive par email hors système, l'utilisateur saisit ici
 * ce que le client a réellement confirmé. Pas de plafond (le client peut confirmer plus que
 * le calculé) ; un montant vide ou négatif garde « Confirmer » désactivé. Le parent appelle
 * son propre endpoint (affaire ou TS) sur (confirm) et passe la ligne en cours dans
 * [submittingLineId].
 */
@Component({
  selector: 'app-wip-client-response-card',
  standalone: true,
  imports: [TranslatePipe, DisplayCurrencyPipe, ButtonComponent, CardComponent, FormFieldComponent],
  host: { class: 'block' },
  template: `
    @if (lines.length) {
      <daf-card [options]="{ variant: 'glass', radius: 'xl', padding: 'md', hoverable: true }">
        <div class="flex flex-col gap-3">
          <h3 class="flex items-center gap-2 text-[11px] font-black uppercase tracking-widest text-on-surface-variant">
            <span class="material-symbols-outlined text-[18px]">forward_to_inbox</span>
            {{ 'AFFAIRES.WIP.PENDING_CLIENT_TITLE' | translate }}
          </h3>
          <p class="text-[12px] text-on-surface-variant">{{ 'AFFAIRES.WIP.PENDING_CLIENT_EXPLAIN' | translate }}</p>

          @for (l of lines; track l.id) {
            <div class="rounded-lg bg-surface-variant/30 p-3 flex flex-col gap-2">
              <div class="flex items-center justify-between text-[12px]">
                <span>{{ periodLabel(l) }}</span>
                <span>{{ 'AFFAIRES.WIP.CALCULATED' | translate }}: <strong>{{ l.montantHt | displayCurrency : devise : fxAt(l) }}</strong></span>
              </div>
              <div class="flex items-end gap-2">
                <daf-form-field
                  [value]="input(l.id)"
                  (valueChange)="setInput(l.id, $event)"
                  [options]="{ label: ('AFFAIRES.WIP.CLIENT_AMOUNT_LABEL' | translate) + ' (' + devise + ')',
                               type: 'number', fullWidth: true }" />
                <daf-button [options]="{ variant: 'teal', label: ('AFFAIRES.WIP.CLIENT_AMOUNT_CONFIRM' | translate),
                                          loading: submittingLineId === l.id,
                                          disabled: input(l.id) === null || input(l.id)! < 0 || submittingLineId !== null }"
                  (onClick)="confirmLine(l)" />
              </div>
            </div>
          }

          @if (error) {
            <p class="text-[12px] text-danger">{{ error }}</p>
          }
        </div>
      </daf-card>
    }
  `,
})
export class WipClientResponseCardComponent {
  @Input({ required: true }) lines: WipClientLine[] = [];
  @Input({ required: true }) devise!: string;
  /** Ligne dont la confirmation est en cours (bouton en chargement, les autres désactivés). */
  @Input() submittingLineId: number | null = null;
  @Input() error: string | null = null;
  @Output() readonly confirm = new EventEmitter<WipClientAmount>();

  private readonly translate = inject(TranslateService);
  protected readonly fxAt = periodFxAt;
  private readonly inputs = signal<Map<number, number | null>>(new Map());

  input(lineId: number): number | null {
    return this.inputs().get(lineId) ?? null;
  }

  setInput(lineId: number, raw: unknown): void {
    const s = raw == null ? '' : String(raw).replace(/\s/g, '').replace(',', '.');
    const n = s === '' ? null : Number(s);
    this.inputs.update(m => new Map(m).set(lineId, n != null && Number.isFinite(n) ? n : null));
  }

  /** Vide le champ d'une ligne (après une confirmation réussie ou une annulation). */
  clear(lineId: number): void {
    this.inputs.update(m => { const next = new Map(m); next.delete(lineId); return next; });
  }

  confirmLine(l: WipClientLine): void {
    const amount = this.input(l.id);
    if (amount === null || amount < 0 || this.submittingLineId !== null) return;
    this.confirm.emit({ lineId: l.id, amount });
  }

  /** Mois calendaire complet → « Janvier 2026 », sinon « du → au » ; à défaut « MM/AAAA ». */
  periodLabel(l: WipClientLine): string {
    const from = l.periodDateFrom, to = l.periodDateTo;
    if (!from || !to) return `${l.periodMonth ?? ''}/${l.periodYear ?? ''}`;
    const f = new Date(from + 'T00:00:00'), t = new Date(to + 'T00:00:00');
    const fullMonth = f.getDate() === 1 && f.getFullYear() === t.getFullYear() && f.getMonth() === t.getMonth()
      && t.getDate() === new Date(f.getFullYear(), f.getMonth() + 1, 0).getDate();
    if (!fullMonth) return `${from} → ${to}`;
    const label = f.toLocaleDateString(this.translate.currentLang() || 'fr', { month: 'long', year: 'numeric' });
    return label.charAt(0).toLocaleUpperCase() + label.slice(1);
  }
}
