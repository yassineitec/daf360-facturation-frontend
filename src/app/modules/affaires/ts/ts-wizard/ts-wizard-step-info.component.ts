import { Component, EventEmitter, Input, OnInit, Output, computed, inject, signal } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { FormFieldComponent, SelectComponent } from '@khalilrebhiitec/daf360';
import type { SelectOption } from '@khalilrebhiitec/daf360';

import { FactListService } from '../../../../core/fact-list.service';
import { SUPPORTED_CURRENCIES } from '../../../../core/currency-display.service';
import { ListValueDto, localizedLabel } from '../../../cost/cost.model';
import { AffaireDraftState, BILLING_MODES, BillingMode } from '../../affaire-wizard.model';

/** Champs propres au TS, absents d'une affaire. */
export interface TsExtras {
  perimetre:        string;
  impactBudgetaire: string;
}

/** Les deux modes qu'un TS peut prendre — les cartes du mode d'affaire, sans LIVRABLE. */
const TS_MODES = BILLING_MODES.filter(m => m.code === 'FORFAIT' || m.code === 'REGIE');

/**
 * Étape 1 de la page TS — l'équivalent des « Infos générales » de l'affaire. Le client, le
 * pays et les contacts sont ceux de l'affaire parente (hérités, non ressaisis) ; on saisit
 * ici l'intitulé, le mode, le montant et sa devise, le périmètre, l'impact et la description.
 *
 * Mêmes cartes de mode et même encadré « montant » que l'assistant affaire : la feuille de
 * style est celle de `wizard-step-info`, pour que les deux pages se lisent pareil.
 */
@Component({
  selector: 'app-ts-wizard-step-info',
  standalone: true,
  imports: [TranslatePipe, FormFieldComponent, SelectComponent],
  templateUrl: './ts-wizard-step-info.component.html',
  styleUrl: '../../wizard/steps/wizard-step-info.component.scss',
})
export class TsWizardStepInfoComponent implements OnInit {
  @Input() draft!: AffaireDraftState;
  @Input() extras!: TsExtras;
  /** Erreurs « requis » montrées seulement après une tentative de passage à l'étape suivante. */
  @Input() showErrors = false;
  @Output() draftChange  = new EventEmitter<AffaireDraftState>();
  @Output() extrasChange = new EventEmitter<TsExtras>();

  private readonly listSvc   = inject(FactListService);
  private readonly translate = inject(TranslateService);

  readonly modes = TS_MODES;
  private readonly currencies = signal<ListValueDto[]>([]);

  ngOnInit(): void {
    // La liste CURRENCY de Finance → Admin est paramétrée par pays : celui de l'affaire parente.
    const paysId = Number(this.draft.paysId);
    if (paysId) {
      this.listSvc.getListValues('CURRENCY', paysId)
        .subscribe(v => this.currencies.set(v.filter(c => c.isActive)));
    }
  }

  readonly currencyOptions = computed<SelectOption[]>(() => {
    const lang = this.translate.currentLang();
    const list = this.currencies();
    if (list.length) {
      return list.map(c => ({ value: c.code, label: `${c.code} — ${localizedLabel(c.labelFr, c.labelEn, lang) ?? c.code}` }));
    }
    return SUPPORTED_CURRENCIES.map(c => ({ value: c, label: c }));
  });

  // ── Saisie ────────────────────────────────────────────────────────────────

  onIntitule(v: string | number | null): void {
    this.draft = { ...this.draft, intitule: v === null ? '' : String(v) };
    this.draftChange.emit(this.draft);
  }

  selectMode(code: BillingMode): void {
    this.draft = { ...this.draft, billingMode: code };
    this.draftChange.emit(this.draft);
  }

  onAmount(v: string | number | null): void {
    this.draft = { ...this.draft, budgetPrevisionnel: v === null || v === '' ? undefined : Number(v) };
    this.draftChange.emit(this.draft);
  }

  onCurrency(code: string | undefined): void {
    if (!code) return;
    this.draft = { ...this.draft, contractCurrency: code };
    this.draftChange.emit(this.draft);
  }

  onDescription(v: string | number | null): void {
    this.draft = { ...this.draft, notes: v === null ? '' : String(v) };
    this.draftChange.emit(this.draft);
  }

  onExtra(field: keyof TsExtras, v: string | number | null): void {
    this.extras = { ...this.extras, [field]: v === null ? '' : String(v) };
    this.extrasChange.emit(this.extras);
  }

  // ── Options des champs ────────────────────────────────────────────────────

  intituleOptions() {
    return {
      label: this.translate.instant('AFFAIRES.ts.form.intitule'),
      placeholder: this.translate.instant('AFFAIRES.ts.form.intitule_placeholder'),
      required: true, maxLength: 255, fullWidth: true,
      error: this.showErrors && !this.draft.intitule?.trim()
        ? this.translate.instant('AFFAIRES.ts.errors.required') : undefined,
    };
  }

  amountOptions() {
    const v = this.draft.budgetPrevisionnel ?? 0;
    return {
      type: 'number' as const,
      label: this.translate.instant('AFFAIRES.ts.form.montant'),
      placeholder: '0.00', required: true, fullWidth: true,
      error: this.showErrors && !(v > 0) ? this.translate.instant('AFFAIRES.ts.errors.min') : undefined,
    };
  }

  textOptions(labelKey: string, placeholderKey: string) {
    return {
      label: this.translate.instant(labelKey),
      placeholder: this.translate.instant(placeholderKey),
      maxLength: 500, fullWidth: true,
    };
  }

  descriptionOptions() {
    return {
      type: 'textarea' as const, rows: 3, maxLength: 1000, fullWidth: true,
      label: this.translate.instant('AFFAIRES.ts.form.description'),
      placeholder: this.translate.instant('AFFAIRES.ts.form.description_placeholder'),
    };
  }

  /** Le montant d'un TS au forfait est contractuel ; en régie c'est une enveloppe. */
  amountHintKey(): string {
    return this.draft.billingMode === 'REGIE'
      ? 'AFFAIRES.ts.wizard.info.amount_hint_regie'
      : 'AFFAIRES.ts.wizard.info.amount_hint_forfait';
  }
}
