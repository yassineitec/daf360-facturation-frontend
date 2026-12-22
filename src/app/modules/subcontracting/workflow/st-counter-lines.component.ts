import { Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { LowerCasePipe } from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';
import { FormFieldComponent } from '@khalilrebhiitec/daf360';
import { StExecutionService } from '../st-execution.service';
import { fmtAmt } from '../subcontracting.model';

interface CounterLine { id: number; libelle: string; unite: string | null; quantite: number | null; tarif: number | null; }

/**
 * Refus d'une proposition en livrable ou en régie : lignes du paramétrage (livrables ou postes, comme à la
 * création), quantité et tarif unitaire modifiables pour bâtir la contre-proposition d'ARX. Le total
 * (Σ quantité × tarif) est émis à chaque changement et sert de nouveau montant.
 * Livrable : quantité prévue reprise ; régie : quantité estimée vide au départ (jours / heures).
 * Ne s'affiche pas sans ligne active (forfait). Rien n'est enregistré sur les lignes.
 */
@Component({
  selector: 'app-st-counter-lines',
  standalone: true,
  imports: [TranslatePipe, LowerCasePipe, FormFieldComponent],
  template: `
    @if (lines().length) {
      <div data-section="counter-lines"
           class="flex flex-col gap-3 rounded-xl border border-tertiary/40 border-l-4 border-l-tertiary bg-tertiary/5 p-4">
        <div class="flex items-start gap-3">
          <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-tertiary/15 text-tertiary">
            <span class="material-symbols-outlined text-[18px]">{{ regie() ? 'badge' : 'inventory_2' }}</span>
          </span>
          <div class="flex min-w-0 flex-col">
            <span class="text-body-md font-bold text-on-surface">{{ (regie() ? 'SUBCONTRACTING.NEGO.COUNTER_POSTES_TITLE' : 'SUBCONTRACTING.NEGO.COUNTER_LINES_TITLE') | translate }}</span>
            <span class="text-body-sm text-on-surface-variant">{{ (regie() ? 'SUBCONTRACTING.NEGO.COUNTER_POSTES_HINT' : 'SUBCONTRACTING.NEGO.COUNTER_LINES_HINT') | translate }}</span>
          </div>
        </div>
        <div class="hidden grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] gap-3 md:grid">
          <span class="text-label-caps text-outline">{{ (regie() ? 'SUBCONTRACTING.TARIF.POSTE' : 'SUBCONTRACTING.TARIF.LIVRABLE') | translate }}</span>
          <span class="text-right text-label-caps text-outline">{{ (regie() ? 'SUBCONTRACTING.NEGO.QTE_ESTIMEE' : 'SUBCONTRACTING.TARIF.QTE_PREVUE') | translate }}</span>
          <span class="text-right text-label-caps text-outline">{{ 'SUBCONTRACTING.TARIF.TARIF_UNIT' | translate }}</span>
          <span class="text-right text-label-caps text-outline">{{ 'SUBCONTRACTING.TARIF.TOTAL_PREVU' | translate }}</span>
        </div>
        @for (l of lines(); track l.id) {
          <div data-counter-line class="grid grid-cols-1 items-center gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <div class="flex min-w-0 flex-col">
              <span class="truncate text-body-md font-semibold text-on-surface" [title]="l.libelle">{{ l.libelle }}</span>
              @if (unitKey(l); as u) { <span class="text-body-sm text-on-surface-variant">{{ 'SUBCONTRACTING.NEGO.PER_UNIT' | translate: { unit: (u | translate | lowercase) } }}</span> }
            </div>
            <daf-form-field [value]="l.quantite" (valueChange)="set(l, 'quantite', $event)"
              [options]="{ type: 'number', align: 'end', placeholder: ((regie() ? 'SUBCONTRACTING.NEGO.QTE_ESTIMEE' : 'SUBCONTRACTING.TARIF.QTE_PREVUE') | translate) }" />
            <daf-form-field [value]="l.tarif" (valueChange)="set(l, 'tarif', $event)"
              [options]="{ type: 'number', align: 'end', suffixText: devise() }" />
            <span class="text-right text-body-md font-bold tabular-nums text-on-surface">{{ fmt(lineTotal(l)) }}</span>
          </div>
        }
        <div class="flex items-center justify-end gap-2 border-t border-tertiary/30 pt-3 text-body-md font-bold text-on-surface">
          {{ 'SUBCONTRACTING.TARIF.TOTAL_PREVU' | translate }} : <span class="tabular-nums">{{ fmt(total()) }}</span>
        </div>
      </div>
    }
  `,
})
export class StCounterLinesComponent {
  readonly ordreId = input.required<number>();
  readonly devise = input<string>('EUR');
  /** Total de la contre-proposition (émis au chargement puis à chaque saisie). */
  readonly totalChange = output<number>();

  private readonly exec = inject(StExecutionService);
  readonly lines = signal<CounterLine[]>([]);
  /** Lignes de régie (postes) plutôt que de livrable. */
  readonly regie = signal(false);
  readonly total = signal(0);

  constructor() {
    effect(() => {
      const id = this.ordreId();
      untracked(() => this.exec.tarifs(id).subscribe({
        next: ls => {
          const active = ls.filter(l => l.isActive);
          this.regie.set(active.length > 0 && active.every(l => l.typeLigne === 'POSITION'));
          this.lines.set(active.map(l => ({ id: l.id, libelle: l.libelle, unite: l.unite,
            quantite: l.typeLigne === 'LIVRABLE' ? l.quantitePrevue : null, tarif: l.tarif })));
          this.emit();
        },
        error: () => this.lines.set([]),
      }));
    });
  }

  set(l: CounterLine, field: 'quantite' | 'tarif', v: unknown): void {
    const n = v === '' || v == null ? null : Number(v);
    l[field] = n == null || Number.isNaN(n) ? null : n;
    this.lines.update(ls => [...ls]);
    this.emit();
  }

  lineTotal(l: CounterLine): number | null {
    return l.quantite == null || l.tarif == null ? null : Math.round(l.quantite * l.tarif * 100) / 100;
  }

  /** Régie : « par jour » / « par heure » sous le poste. */
  unitKey(l: CounterLine): string | null {
    return l.unite === 'JOUR' || l.unite === 'HEURE' ? 'SUBCONTRACTING.TARIF.UNITE_OPT.' + l.unite : null;
  }

  fmt(v: number | null): string { return v == null ? '—' : fmtAmt(v, this.devise()); }

  private emit(): void {
    // Aucune ligne chiffrée (régie sans quantité) : le montant saisi à la main est gardé.
    if (!this.lines().some(l => this.lineTotal(l) != null)) { this.total.set(0); return; }
    const t = Math.round(this.lines().reduce((s, l) => s + (this.lineTotal(l) ?? 0), 0) * 100) / 100;
    this.total.set(t);
    this.totalChange.emit(t);
  }
}
