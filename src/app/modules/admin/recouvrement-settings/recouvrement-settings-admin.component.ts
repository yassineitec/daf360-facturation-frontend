import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, CheckboxComponent, FieldMessageComponent, FormFieldComponent, ModalService, RadioGroupComponent,
  SectionCardComponent, SelectComponent, SelectOption,
} from '@khalilrebhiitec/daf360';
import type { RadioOption } from '@khalilrebhiitec/daf360';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { FinancePaths } from '../../../core/finance-paths';
import { ToastService } from '../../../core/toast.service';
import { formatDate } from '../../payments/payments-display';
import type { RecouvrementSettingsDto } from '../../payments/recouvrement-approvals/recouvrement-case.model';
import { injectAdminPaysScope } from '../admin-pays-scope';
import { RecouvrementAdminService } from './recouvrement-admin.service';
import {
  bucketPreview, checkBounds, nextBoundSuggestion, normalizeLanguage, parseThreshold,
} from './recouvrement-settings.logic';
import {
  MAX_DELTA_DAYS, MAX_GRACE_DAYS, MAX_OVERRIDE_DAYS, WEEK_DAYS, checkEscalation, escalationFormOf, toggleWeekDay,
} from './escalation-settings.logic';
import type { EscalationField, EscalationForm, EscalationSettingsDto } from './escalation-settings.logic';
import { ProvisionRatesComponent } from '../../payments/recouvrement-provisions/provision-rates.component';
import { McrService } from '../../payments/recouvrement-mcr/mcr.service';
import type { McrSettingsDto, McrWipComparisonDto } from '../../payments/recouvrement-mcr/mcr.model';
import { McrWipComparisonComponent } from '../../payments/recouvrement-mcr/mcr-wip-comparison.component';
import {
  MCR_WIP_SOURCES, normalizeWipSource, wipFallbackWarning, wipSourceView,
} from '../../payments/recouvrement-mcr/mcr-wip.logic';
import { serverMessage } from '../../payments/recouvrement-format';
import {
  MCR_GR1_MAX, MCR_LOOKBACK_MAX, MCR_THRESHOLD_MAX, MCR_WIP_FACTOR_MAX, checkMcrSettings, mcrSettingsFormOf,
} from './mcr-settings.logic';
import type { McrSettingsField, McrSettingsForm } from './mcr-settings.logic';

/**
 * Paramètres de recouvrement par entité — onglet « Recouvrement » de l'administration finance
 * (F.06 WP1F.6), permission FACT_MANAGE_RECOUVREMENT_SETTINGS.
 *
 * Une entité à la fois : bornes d'ancienneté (liste d'entiers strictement croissants, aperçu des
 * tranches qui en résultent), seuil de validation des encaissements manuels (EUR) et langue par
 * défaut des brouillons client. Enregistrement = remplacement complet (`PUT /settings/{paysId}`),
 * le message du serveur s'affiche s'il refuse. « Recalculer les tranches » relance le calcul des
 * créances de l'entité, après confirmation.
 */
@Component({
  selector: 'app-recouvrement-settings-admin',
  imports: [
    TranslatePipe, ButtonComponent, CheckboxComponent, FieldMessageComponent, FormFieldComponent,
    SectionCardComponent, SelectComponent, ProvisionRatesComponent, RadioGroupComponent, McrWipComparisonComponent,
  ],
  host: { class: 'block' },
  templateUrl: './recouvrement-settings-admin.component.html',
})
export class RecouvrementSettingsAdminComponent implements OnInit {
  private readonly svc       = inject(RecouvrementAdminService);
  private readonly translate = inject(TranslateService);
  private readonly modals    = inject(ModalService);
  private readonly toast     = inject(ToastService);
  private readonly header    = inject(HeaderPaysService);
  readonly paysScope = injectAdminPaysScope();

  readonly loading  = signal(true);
  readonly error    = signal<string | null>(null);
  readonly entities = signal<RecouvrementSettingsDto[]>([]);
  readonly selectedPaysId = signal<number | null>(null);

  // ── Formulaire (l'entité choisie) ─────────────────────────────────────────
  /** Bornes telles que saisies (texte ou nombre), validées à la volée. */
  readonly bounds    = signal<(string | number | null)[]>([]);
  readonly threshold = signal<string | number | null>(null);
  readonly language  = signal<'FR' | 'EN'>('FR');
  readonly saving    = signal(false);
  readonly resyncing = signal(false);
  readonly saveError = signal<string | null>(null);
  readonly dirty     = signal(false);

  readonly current = computed(() => this.entities().find(e => e.paysId === this.selectedPaysId()) ?? null);

  readonly entityOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return this.entities().map(e => ({
      value: String(e.paysId),
      label: [this.paysScope.name(e.paysId), e.isoCode].filter(Boolean).join(' · '),
    }));
  });

  readonly languageOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return [
      { value: 'FR', label: this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.LANG_FR') },
      { value: 'EN', label: this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.LANG_EN') },
    ];
  });

  readonly boundsCheck = computed(() => checkBounds(this.bounds()));
  readonly preview = computed(() => bucketPreview(this.bounds(), this.translate.currentLang()));
  readonly thresholdValue = computed(() => parseThreshold(this.threshold()));

  readonly updatedLabel = computed(() => {
    const c = this.current();
    if (!c) return '';
    if (c.defaults) return this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.DEFAULTS');
    return c.updatedAt
      ? this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.UPDATED_AT', { at: formatDate(c.updatedAt, this.translate.currentLang()) })
      : '';
  });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.svc.entities().subscribe({
      next: list => {
        this.entities.set(list ?? []);
        this.loading.set(false);
        // Entité par défaut : le drapeau coché s'il est unique et administrable, sinon la première.
        const flags = (this.header.paysList() ?? '').split(',').map(Number).filter(n => n > 0);
        const keep = this.selectedPaysId();
        const pick = (keep != null && list.some(e => e.paysId === keep)) ? keep
          : (flags.length === 1 && list.some(e => e.paysId === flags[0])) ? flags[0]
          : list[0]?.paysId ?? null;
        this.select(pick);
      },
      error: e => {
        this.loading.set(false);
        this.error.set(serverMessage(e, this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.ERRORS.LOAD')));
      },
    });
  }

  /** Charge l'entité dans le formulaire (abandonne les modifications non enregistrées). */
  select(paysId: number | null): void {
    if (paysId !== this.selectedPaysId() || this.escalation()?.paysId !== paysId) this.loadEscalation(paysId);
    if (paysId !== this.selectedPaysId() || this.mcr()?.paysId !== paysId) this.loadMcr(paysId);
    this.selectedPaysId.set(paysId);
    const c = this.current();
    this.bounds.set(c ? [...(c.agingBounds ?? [])] : []);
    this.threshold.set(c?.manualReceiptThresholdEur ?? null);
    this.language.set(normalizeLanguage(c?.defaultLanguage) ?? 'FR');
    this.saveError.set(null);
    this.dirty.set(false);
  }

  onEntityChange(values: string[]): void {
    const id = Number(values[values.length - 1]);
    if (Number.isInteger(id) && id > 0 && id !== this.selectedPaysId()) this.select(id);
  }

  setBound(index: number, value: unknown): void {
    this.bounds.update(list => list.map((v, i) => (i === index ? (value as string | number | null) : v)));
    this.touch();
  }

  addBound(): void {
    this.bounds.update(list => [...list, nextBoundSuggestion(list)]);
    this.touch();
  }

  removeBound(index: number): void {
    this.bounds.update(list => list.filter((_, i) => i !== index));
    this.touch();
  }

  setThreshold(value: unknown): void {
    this.threshold.set(value as string | number | null);
    this.touch();
  }

  setLanguage(values: string[]): void {
    this.language.set(normalizeLanguage(values[values.length - 1]) ?? this.language());
    this.touch();
  }

  private touch(): void {
    this.dirty.set(true);
    this.saveError.set(null);
  }

  reset(): void { this.select(this.selectedPaysId()); }

  save(): void {
    const paysId = this.selectedPaysId();
    if (paysId == null || this.saving()) return;
    const check = this.boundsCheck();
    if (check.errorKey || !check.bounds) {
      this.saveError.set(this.translate.instant(check.errorKey ?? 'ADMIN.RECOUVREMENT_SETTINGS.ERRORS.BOUNDS_REQUIRED',
        { n: (check.index ?? 0) + 1 }));
      return;
    }
    const threshold = this.thresholdValue();
    if (threshold == null) {
      this.saveError.set(this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.ERRORS.THRESHOLD'));
      return;
    }
    this.saving.set(true);
    this.saveError.set(null);
    this.svc.update(paysId, {
      agingBounds: check.bounds, manualReceiptThresholdEur: threshold, defaultLanguage: this.language(),
    }).subscribe({
      next: saved => {
        this.saving.set(false);
        this.entities.update(list => list.map(e => (e.paysId === paysId ? { ...e, ...saved } : e)));
        this.select(paysId);
        this.toast.success(this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.SAVED'));
      },
      error: e => {
        this.saving.set(false);
        this.saveError.set(serverMessage(e, this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.ERRORS.SAVE')));
      },
    });
  }

  // ═══ Escalade, calendrier et plans de paiement (F.06 phase 2, WP2F.5 — V195) ═══
  // Facteurs MCR, période d'observation et seuil de dérive : carte « Missing Cash Ratio » plus bas.

  readonly escalation  = signal<EscalationSettingsDto | null>(null);
  readonly escLoading  = signal(false);
  readonly escError    = signal<string | null>(null);
  readonly escForm     = signal<EscalationForm | null>(null);
  readonly escDirty    = signal(false);
  readonly escSaving   = signal(false);
  readonly escSaveError = signal<string | null>(null);
  readonly weekDays    = WEEK_DAYS;
  readonly maxDelta    = MAX_DELTA_DAYS;
  readonly maxOverride = MAX_OVERRIDE_DAYS;
  readonly maxGrace    = MAX_GRACE_DAYS;

  /** Le formulaire revérifié à chaque frappe (mêmes règles que le serveur). */
  readonly escCheck = computed(() => {
    const f = this.escForm();
    return f ? checkEscalation(f) : null;
  });

  readonly escUpdatedLabel = computed(() => {
    const e = this.escalation();
    if (!e) return '';
    if (e.defaults) return this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.DEFAULTS');
    return e.updatedAt
      ? this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.UPDATED_AT', { at: formatDate(e.updatedAt, this.translate.currentLang()) })
      : '';
  });

  /** L'erreur d'un champ (texte vide = état d'erreur sans message, celui-ci s'affiche sous le formulaire). */
  escFieldError(field: EscalationField): string | undefined {
    return this.escCheck()?.field === field ? ' ' : undefined;
  }

  private loadEscalation(paysId: number | null): void {
    this.escalation.set(null);
    this.escForm.set(null);
    this.escDirty.set(false);
    this.escSaveError.set(null);
    this.escError.set(null);
    if (paysId == null) return;
    this.escLoading.set(true);
    this.svc.escalation(paysId).subscribe({
      next: e => {
        if (paysId !== this.selectedPaysId()) return;
        this.escalation.set(e);
        this.escForm.set(escalationFormOf(e));
        this.escLoading.set(false);
      },
      error: err => {
        if (paysId !== this.selectedPaysId()) return;
        this.escLoading.set(false);
        this.escError.set(serverMessage(err, this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.ESCALATION.ERRORS.LOAD')));
      },
    });
  }

  setEsc(field: Exclude<EscalationField, 'weekendDays'>, value: unknown): void {
    this.escForm.update(f => (f ? { ...f, [field]: value as string | number | null } : f));
    this.escDirty.set(true);
    this.escSaveError.set(null);
  }

  toggleWeekend(day: string): void {
    this.escForm.update(f => (f ? { ...f, weekendDays: toggleWeekDay(f.weekendDays, day) } : f));
    this.escDirty.set(true);
    this.escSaveError.set(null);
  }

  isWeekend(day: string): boolean {
    return this.escForm()?.weekendDays.includes(day) ?? false;
  }

  resetEsc(): void {
    const e = this.escalation();
    if (e) this.escForm.set(escalationFormOf(e));
    this.escDirty.set(false);
    this.escSaveError.set(null);
  }

  saveEsc(): void {
    const paysId = this.selectedPaysId();
    const check = this.escCheck();
    if (paysId == null || !check || this.escSaving()) return;
    if (check.errorKey || !check.request) {
      this.escSaveError.set(this.translate.instant(check.errorKey ?? 'ADMIN.RECOUVREMENT_SETTINGS.ESCALATION.ERRORS.SAVE',
        { max: MAX_DELTA_DAYS, maxOverride: MAX_OVERRIDE_DAYS, maxGrace: MAX_GRACE_DAYS }));
      return;
    }
    this.escSaving.set(true);
    this.escSaveError.set(null);
    this.svc.updateEscalation(paysId, check.request).subscribe({
      next: saved => {
        this.escSaving.set(false);
        if (paysId !== this.selectedPaysId()) return;
        this.escalation.set(saved);
        this.escForm.set(escalationFormOf(saved));
        this.escDirty.set(false);
        this.toast.success(this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.ESCALATION.SAVED'));
      },
      error: e => {
        this.escSaving.set(false);
        this.escSaveError.set(serverMessage(e, this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.ESCALATION.ERRORS.SAVE')));
      },
    });
  }

  // ═══ Missing Cash Ratio (F.06 phase 2, WP2F.5 — V199) ═══
  // Seuil de dérive (vide = pas d'alerte), fenêtre du GR1 moyen, facteur WIP, profondeur du WIP.

  private readonly mcrSvc = inject(McrService);
  readonly mcr          = signal<McrSettingsDto | null>(null);
  readonly mcrLoading   = signal(false);
  readonly mcrError     = signal<string | null>(null);
  readonly mcrForm      = signal<McrSettingsForm | null>(null);
  readonly mcrDirty     = signal(false);
  readonly mcrSaving    = signal(false);
  readonly mcrSaveError = signal<string | null>(null);
  readonly mcrRunning   = signal(false);
  readonly mcrBounds    = { thresholdMax: MCR_THRESHOLD_MAX, gr1Max: MCR_GR1_MAX, factorMax: MCR_WIP_FACTOR_MAX, lookbackMax: MCR_LOOKBACK_MAX };

  /** Le formulaire revérifié à chaque frappe (mêmes règles que le serveur). */
  readonly mcrCheck = computed(() => {
    const f = this.mcrForm();
    return f ? checkMcrSettings(f) : null;
  });

  readonly mcrUpdatedLabel = computed(() => {
    const m = this.mcr();
    if (!m) return '';
    if (m.defaults) return this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.MCR.DEFAULTS');
    return m.updatedAt
      ? this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.UPDATED_AT', { at: formatDate(m.updatedAt, this.translate.currentLang()) })
      : '';
  });

  /** L'erreur d'un champ (texte vide = état d'erreur sans message, celui-ci s'affiche sous le formulaire). */
  mcrFieldError(field: McrSettingsField): string | undefined {
    return this.mcrCheck()?.field === field ? ' ' : undefined;
  }

  private loadMcr(paysId: number | null): void {
    this.mcr.set(null);
    this.mcrForm.set(null);
    this.mcrDirty.set(false);
    this.mcrSaveError.set(null);
    this.mcrError.set(null);
    this.mcrComparison.set(null);
    if (paysId == null) return;
    this.mcrLoading.set(true);
    this.mcrSvc.settings(paysId).subscribe({
      next: m => {
        if (paysId !== this.selectedPaysId()) return;
        this.mcr.set(m);
        this.mcrForm.set(mcrSettingsFormOf(m));
        this.mcrLoading.set(false);
      },
      error: err => {
        if (paysId !== this.selectedPaysId()) return;
        this.mcrLoading.set(false);
        this.mcrError.set(serverMessage(err, this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.MCR.ERRORS.LOAD')));
      },
    });
  }

  setMcr(field: McrSettingsField, value: unknown): void {
    this.mcrForm.update(f => (f ? { ...f, [field]: value as string | number | null } : f));
    this.mcrDirty.set(true);
    this.mcrSaveError.set(null);
  }

  setMcrDrift(enabled: boolean): void {
    this.mcrForm.update(f => (f ? { ...f, driftEnabled: enabled, driftThreshold: enabled ? (f.driftThreshold ?? 3) : f.driftThreshold } : f));
    this.mcrDirty.set(true);
    this.mcrSaveError.set(null);
  }

  // ── Source du WIP (F.06 phase 3, WP3.5 — V212) ────────────────────────────
  // PL_INTERIM (défaut) ou PM_TOOL ; l'outil PM étant indisponible, le MCR retombe alors sur le WIP du P&L
  // (approché). La comparaison (`GET /mcr/wip-comparison`) suit les paramètres ENREGISTRÉS.

  /** La dernière comparaison chargée pour l'entité (`null` : pas encore, refusée ou en erreur). */
  readonly mcrComparison = signal<McrWipComparisonDto | null>(null);

  readonly wipSourceOptions = computed<RadioOption[]>(() => {
    this.translate.currentLang();
    return MCR_WIP_SOURCES.map(s => {
      const v = wipSourceView(s);
      return { value: s, label: this.translate.instant(v.key), hint: this.translate.instant(v.hintKey) };
    });
  });

  /** La source montrée : celle du formulaire, sinon celle enregistrée, sinon le défaut (PL_INTERIM). */
  readonly mcrWipSelected = computed(() => normalizeWipSource(this.mcrForm()?.wipSource ?? this.mcr()?.wipSource));

  /** PM_TOOL choisi et outil PM pas déclaré disponible par le serveur : repli sur le WIP du P&L (approché). */
  readonly mcrWipWarning = computed(() => wipFallbackWarning(this.mcrWipSelected(), this.mcrComparison()));

  /** La source du formulaire diffère de celle enregistrée : la comparaison ne la reflète qu'après enregistrement. */
  readonly mcrWipUnsaved = computed(() => {
    const f = this.mcrForm()?.wipSource;
    return f != null && normalizeWipSource(f) !== normalizeWipSource(this.mcr()?.wipSource);
  });

  setMcrWipSource(value: string): void {
    const source = normalizeWipSource(value);
    if (source === this.mcrWipSelected() && this.mcrForm()?.wipSource != null) return;
    this.mcrForm.update(f => (f ? { ...f, wipSource: source } : f));
    this.mcrDirty.set(true);
    this.mcrSaveError.set(null);
  }

  resetMcr(): void {
    const m = this.mcr();
    if (m) this.mcrForm.set(mcrSettingsFormOf(m));
    this.mcrDirty.set(false);
    this.mcrSaveError.set(null);
  }

  saveMcr(): void {
    const paysId = this.selectedPaysId();
    const check = this.mcrCheck();
    if (paysId == null || !check || this.mcrSaving()) return;
    if (check.errorKey || !check.request) {
      this.mcrSaveError.set(this.translate.instant(check.errorKey ?? 'ADMIN.RECOUVREMENT_SETTINGS.MCR.ERRORS.SAVE', this.mcrBounds));
      return;
    }
    this.mcrSaving.set(true);
    this.mcrSaveError.set(null);
    this.mcrSvc.updateSettings(paysId, check.request).subscribe({
      next: saved => {
        this.mcrSaving.set(false);
        if (paysId !== this.selectedPaysId()) return;
        this.mcr.set(saved);
        this.mcrForm.set(mcrSettingsFormOf(saved));
        this.mcrDirty.set(false);
        this.toast.success(this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.MCR.SAVED'));
      },
      error: e => {
        this.mcrSaving.set(false);
        this.mcrSaveError.set(serverMessage(e, this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.MCR.ERRORS.SAVE')));
      },
    });
  }

  /** Recalcul du MCR du jour avec les paramètres enregistrés — après confirmation (il peut alerter). */
  confirmMcrRun(): void {
    const paysId = this.selectedPaysId();
    if (paysId == null || this.mcrRunning()) return;
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);
    this.modals.open({
      title: t('RECOUVREMENT.MCR.RUN'),
      icon: 'calculate',
      body: t('RECOUVREMENT.MCR.RUN_TEXT', { entity: this.paysScope.name(paysId) }),
      size: 'sm',
      closeOnBackdrop: false,
      buttons: [
        { label: t('ADMIN.COMMON.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: t('RECOUVREMENT.MCR.RUN'), variant: 'primary', icon: 'calculate', action: r => { r.close(); this.runMcr(paysId); } },
      ],
    });
  }

  private runMcr(paysId: number): void {
    this.mcrRunning.set(true);
    this.mcrSvc.run(paysId).subscribe({
      next: () => {
        this.mcrRunning.set(false);
        this.toast.success(this.translate.instant('RECOUVREMENT.MCR.RUN_DONE'));
      },
      error: e => {
        this.mcrRunning.set(false);
        this.toast.error(serverMessage(e, this.translate.instant('RECOUVREMENT.MCR.RUN_ERROR')));
      },
    });
  }

  // ═══ Import de reprise (F.06 phase 2, WP2F.7) : écran dédié Recouvrement › Reprise des données ═══
  private readonly router = inject(Router);
  private readonly paths  = inject(FinancePaths);

  openImport(): void {
    this.router.navigateByUrl(`${this.paths.root()}/recouvrement/import`);
  }

  /** Recalcul des créances de l'entité (statut, tranche) — après confirmation. */
  confirmResync(): void {
    const paysId = this.selectedPaysId();
    if (paysId == null) return;
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);
    this.modals.open({
      title: t('ADMIN.RECOUVREMENT_SETTINGS.RESYNC_TITLE'),
      icon: 'sync',
      body: t('ADMIN.RECOUVREMENT_SETTINGS.RESYNC_TEXT', { entity: this.paysScope.name(paysId) }),
      size: 'sm',
      closeOnBackdrop: false,
      buttons: [
        { label: t('ADMIN.COMMON.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: t('ADMIN.RECOUVREMENT_SETTINGS.RESYNC'), variant: 'primary', icon: 'sync',
          action: r => { r.close(); this.resync(paysId); } },
      ],
    });
  }

  private resync(paysId: number): void {
    this.resyncing.set(true);
    this.svc.resync(paysId).subscribe({
      next: res => {
        this.resyncing.set(false);
        this.toast.success(this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.RESYNC_DONE', { n: res?.receivables ?? 0 }));
      },
      error: e => {
        this.resyncing.set(false);
        this.toast.error(serverMessage(e, this.translate.instant('ADMIN.RECOUVREMENT_SETTINGS.ERRORS.RESYNC')));
      },
    });
  }
}
