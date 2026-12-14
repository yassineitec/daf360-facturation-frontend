import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonComponent, SkeletonComponent, StatusBadgeComponent } from '@khalilrebhiitec/daf360';
import { FinancePaths } from '../../../core/finance-paths';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { StExecutionService } from '../st-execution.service';
import { stErrorText } from '../st-error';
import { fmtAmt, fmtPct, StSyntheseDetailDto, StSyntheseDto, StSyntheseLigneDto } from '../subcontracting.model';

/** Chantier 3 — sous-traitants engagés : budget en vigueur, validé, payé, restes et avancement,
 *  dans la devise d'affichage [D12] ; dépliage par affaire et sous-traitance. Une sous-traitance
 *  sans taux de change est exclue des montants : badge sur ses lignes, bandeau des références. */
@Component({
  selector: 'app-st-synthese-tab',
  imports: [TranslatePipe, StatusBadgeComponent, ButtonComponent, SkeletonComponent],
  templateUrl: './st-synthese-tab.component.html',
})
export class StSyntheseTabComponent {
  /** Drapeaux de la barre (`178,63`) ; null = périmètre du rôle. */
  readonly listPays = input<string | null>(null);

  private readonly exec = inject(StExecutionService);
  private readonly displayCurrency = inject(CurrencyDisplayService);
  private readonly router = inject(Router);
  private readonly paths = inject(FinancePaths);
  private readonly translate = inject(TranslateService);

  readonly fmtAmt = fmtAmt;
  readonly fmtPct = fmtPct;
  readonly data = signal<StSyntheseDto | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly expanded = signal<number | null>(null);
  readonly detail = signal<StSyntheseDetailDto | null>(null);
  readonly currency = computed(() => this.displayCurrency.selectedCurrency());
  /** Réponses périmées ignorées (drapeaux / devise changés pendant un chargement). */
  private loadSeq = 0;

  /** Rechargé quand les drapeaux ou la devise d'affichage changent. */
  private readonly reload = effect(() => {
    const pays = this.listPays();
    const cur = this.currency();
    untracked(() => this.load(pays, cur));
  });

  /** « OST-12, OST-13 » — références exclues faute de taux de change. */
  missingRefs(refs: string[] | null | undefined): string {
    return (refs ?? []).join(', ');
  }

  toggle(r: StSyntheseLigneDto): void {
    if (this.expanded() === r.sousTraitantId) { this.expanded.set(null); this.detail.set(null); return; }
    this.expanded.set(r.sousTraitantId);
    this.detail.set(null);
    this.exec.syntheseDetail(r.sousTraitantId, this.currency()).subscribe({
      next: d => { if (this.expanded() === r.sousTraitantId) this.detail.set(d); },
      error: e => {
        if (this.expanded() !== r.sousTraitantId) return;
        this.expanded.set(null);
        this.error.set(stErrorText(this.translate, e));
      },
    });
  }

  openAffaire(affaireId: number): void {
    this.router.navigate(this.paths.affaire(affaireId) as string[], { queryParams: { tab: 'sous-traitance' } });
  }

  private load(pays: string | null, cur: string): void {
    this.loading.set(true);
    this.error.set(null);
    this.data.set(null);
    this.expanded.set(null);
    this.detail.set(null);
    const seq = ++this.loadSeq;
    this.exec.synthese(pays, cur).subscribe({
      next: d => { if (seq === this.loadSeq) { this.data.set(d); this.loading.set(false); } },
      error: e => { if (seq === this.loadSeq) { this.loading.set(false); this.error.set(stErrorText(this.translate, e)); } },
    });
  }
}
