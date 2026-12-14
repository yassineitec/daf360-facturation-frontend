import { Component, DestroyRef, OnInit, TemplateRef, ViewChild, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forkJoin } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  AccordionCardComponent, BulkAction, BulkActionBarComponent, ButtonComponent, ChipGroupComponent, ChipOption,
  DafCellDirective, DataTableComponent, FieldMessageComponent, FormFieldComponent,
  ModalRef, ModalService, RadioGroupComponent, RadioGroupConfig, RadioOption, SectionCardComponent,
  SelectComponent, TagInputComponent, SelectOption, SkeletonComponent, StatusBadgeComponent, TableColumn, TableConfig, TableRow,
  TimePickerComponent, TimePickerValue, ToggleComponent, ToggleOptions, formatTimePickerValue, parseTimePickerValue,
} from '@khalilrebhiitec/daf360';
import {
  ForexApiConfigService, ForexApiStatusDto, ForexAutoFrequency, ForexRefreshLogDto,
} from '../../../core/forex-api-config.service';
import { MonthCalendarComponent } from '../../../shared/month-calendar.component';
import { ParameterSetService } from '../../../core/parameter-set.service';
import { ToastService } from '../../../core/toast.service';
import { PlFxRateAdminService } from '../../reporting/pl-fx-rate-admin.service';
import { FxApiRefreshResult } from '../../reporting/pl-fx-rate.model';

type Provider = 'frankfurter' | 'fixer';
type RunMode = 'last' | 'current' | 'period';

/** Un taux écrit, cliquable vers « Par mois » : « TND/EUR 2026-11 » → { pair, month }. */
export interface ForexRateTarget { pair: string; month: string }

/** Une ligne du résumé « Prochains passages ». */
interface RunPreview { day: string; date: string; time: string }

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Onglet « API Forex » (Administration → Taux de change) : l'unique API de taux, qui remplit les
 * taux mensuels (confirmés tout de suite depuis le 2026-12-09 ; jamais d'écrasement d'un taux confirmé
 * par une personne, importé ou saisi).
 *
 * Une carte pleine hauteur (daf-section-card, aide daf-help-popover intégrée) et cinq sections
 * dépliables daf-accordion-card (fournisseur, devises suivies, planification, dernière mise à
 * jour, mettre à jour maintenant), accordéon exclusif. Uniquement des composants de la lib :
 * daf-radio-group (fournisseur), daf-badge + daf-tag-input (devises), daf-field-message (messages),
 * app-month-calendar (mois d'une période), pop-ups ModalService (planifier, confirmer, journal),
 * daf-bulk-action-bar (modifications non enregistrées). Seule entorse : la taille des
 * sections, agrandie par surcharge de style (la lib n'a pas d'option de taille).
 *
 * `canManagePeriod` : la mise à jour d'une période et les liens vers « Par mois » demandent
 * FACT_MANAGE_FX_RATES (revérifié côté serveur).
 */
@Component({
  selector: 'app-forex-api-panel',
  imports: [
    TranslatePipe, AccordionCardComponent, BulkActionBarComponent, ButtonComponent, ChipGroupComponent, DafCellDirective,
    DataTableComponent, FieldMessageComponent, FormFieldComponent, RadioGroupComponent, SectionCardComponent,
    SelectComponent, SkeletonComponent, StatusBadgeComponent, TagInputComponent, TimePickerComponent, ToggleComponent,
    MonthCalendarComponent,
  ],
  host: { '[class.has-bar]': 'dirty()' },
  templateUrl: './forex-api-panel.component.html',
  styleUrl: './forex-api-panel.component.scss',
})
export class ForexApiPanelComponent implements OnInit {
  private readonly api        = inject(ForexApiConfigService);
  private readonly fxSvc      = inject(PlFxRateAdminService);
  private readonly paramSvc   = inject(ParameterSetService);
  private readonly toast      = inject(ToastService);
  private readonly modal      = inject(ModalService);
  private readonly translate  = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  readonly canManagePeriod = input(false);
  /** Clic sur un taux écrit : ouvrir « Par mois » sur ce mois et cette paire. */
  readonly openRate = output<ForexRateTarget>();

  @ViewChild('scheduleTpl') scheduleTpl!: TemplateRef<unknown>;
  @ViewChild('confirmTpl') confirmTpl!: TemplateRef<unknown>;
  @ViewChild('historyTpl') historyTpl!: TemplateRef<unknown>;

  /** Accordéon exclusif : une seule section ouverte à la fois (aucune par défaut). */
  readonly openSection = signal<'provider' | 'currencies' | 'schedule' | 'last' | 'run' | null>(null);

  toggleSection(id: 'provider' | 'currencies' | 'schedule' | 'last' | 'run', open: boolean): void {
    this.openSection.set(open ? id : (this.openSection() === id ? null : this.openSection()));
  }


  // ── État serveur ─────────────────────────────────────────────────────────
  readonly status  = signal<ForexApiStatusDto | null>(null);
  readonly history = signal<ForexRefreshLogDto[]>([]);
  readonly loading = signal(true);
  readonly historyLoading = signal(true);

  // ── Brouillon de configuration (barre « modifications non enregistrées ») ─
  readonly provider    = signal<Provider>('frankfurter');
  readonly apiKey      = signal('');
  readonly added       = signal<string[]>([]);
  readonly autoRefresh = signal(false);
  readonly saving      = signal(false);

  readonly dirty = computed(() => {
    const s = this.status();
    if (!s) return false;
    return this.provider() !== s.provider
      || this.apiKey().trim() !== ''
      || this.autoRefresh() !== s.autoRefresh
      || this.added().join(',') !== (s.addedCurrencies ?? []).join(',');
  });

  /** Nombre de réglages modifiés, pour la barre daf-bulk-action-bar. */
  readonly changesCount = computed(() => {
    const s = this.status();
    if (!s) return 0;
    return [
      this.provider() !== s.provider,
      this.apiKey().trim() !== '',
      this.autoRefresh() !== s.autoRefresh,
      this.added().join(',') !== (s.addedCurrencies ?? []).join(','),
    ].filter(Boolean).length;
  });

  readonly saveActions = computed<BulkAction[]>(() => {
    this.translate.currentLang();
    return [{ id: 'save', label: this.translate.instant('ADMIN.FOREX_API.SAVE_CONFIG'), icon: 'save' }];
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.api.getStatus().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: s => {
        this.status.set(s);
        this.resetDraft();
        this.loading.set(false);
      },
      error: err => {
        this.loading.set(false);
        this.toast.error(err.error?.message ?? this.translate.instant('ADMIN.FOREX_API.ERR_LOAD'));
      },
    });
    this.loadHistory();
  }

  loadHistory(): void {
    this.historyLoading.set(true);
    this.api.history().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: h => { this.history.set(h); this.historyLoading.set(false); },
      error: () => this.historyLoading.set(false),
    });
  }

  resetDraft(): void {
    const s = this.status();
    if (!s) return;
    this.provider.set(s.provider === 'fixer' ? 'fixer' : 'frankfurter');
    this.apiKey.set('');
    this.added.set([...(s.addedCurrencies ?? [])]);
    this.autoRefresh.set(s.autoRefresh);
  }

  save(): void {
    if (this.saving()) return;
    const toSave = [
      { paramKey: 'FOREX_AUTO_REFRESH',      paramValue: this.autoRefresh() ? 'true' : 'false', description: 'API Forex : mise à jour automatique selon la planification (mois écoulé + mois en cours)' },
      { paramKey: 'FOREX_TARGET_CURRENCIES', paramValue: this.added().join(','),                 description: 'API Forex : devises ajoutées (séparées par des virgules), en plus de celles qui ont déjà un taux mensuel' },
      { paramKey: 'FOREX_API_PROVIDER',      paramValue: this.provider(),                         description: 'API Forex : fournisseur (frankfurter ou fixer)' },
    ];
    // La clé n'est envoyée que si une nouvelle valeur est saisie (jamais relue à l'écran).
    const key = this.apiKey().trim();
    if (key) toSave.push({ paramKey: 'FOREX_API_KEY', paramValue: key, description: 'API Forex : clé Fixer.io' });
    this.saving.set(true);
    forkJoin(toSave.map(dto => this.paramSvc.upsert(dto))).subscribe({
      next: () => {
        this.saving.set(false);
        this.toast.success(this.translate.instant('ADMIN.FOREX_API.SUCCESS_SAVED'));
        this.load();
      },
      error: err => {
        this.saving.set(false);
        this.toast.error(err.error?.message ?? this.translate.instant('ADMIN.FOREX_API.ERR_SAVE'));
      },
    });
  }

  // ── 1. Fournisseur ───────────────────────────────────────────────────────
  readonly providerOptions = computed<RadioOption[]>(() => {
    this.translate.currentLang();
    return [
      { value: 'frankfurter', label: 'Frankfurter v2', hint: this.translate.instant('ADMIN.FOREX_API.FRANKFURTER_HINT') },
      { value: 'fixer',       label: 'Fixer.io',       hint: this.translate.instant('ADMIN.FOREX_API.FIXER_HINT') },
    ];
  });
  readonly providerConfig = computed<RadioGroupConfig>(() => {
    this.translate.currentLang();
    return { label: this.translate.instant('ADMIN.FOREX_API.PROVIDER_LABEL') };
  });

  selectProvider(p: string): void {
    this.provider.set(p === 'fixer' ? 'fixer' : 'frankfurter');
  }

  /** « Frankfurter v2 · Gratuit » / « Fixer.io · Clé requise » (fournisseur du brouillon). */
  readonly providerSummary = computed(() => {
    this.translate.currentLang();
    return this.provider() === 'fixer'
      ? 'Fixer.io · ' + this.translate.instant('ADMIN.FOREX_API.BADGE_KEY')
      : 'Frankfurter v2 · ' + this.translate.instant('ADMIN.FOREX_API.BADGE_FREE');
  });

  // ── 2. Devises suivies ───────────────────────────────────────────────────
  /** Puces : devises d'office (taux mensuel existant) puis ajoutées, triées ; état publié ou non. */
  readonly currencyChips = computed(() => {
    const s = this.status();
    if (!s) return [];
    const auto = new Set(s.autoCurrencies ?? []);
    const available = s.availableCurrencies ? new Set(s.availableCurrencies) : null;
    const all = [...new Set([...(s.autoCurrencies ?? []), ...this.added()])].sort();
    return all.map(code => ({
      code,
      auto: auto.has(code),
      removable: !auto.has(code),
      unpublished: available != null && !available.has(code),
    }));
  });

  readonly unpublishedCount = computed(() => this.currencyChips().filter(c => c.unpublished).length);

  /** Devises suivies d'office (déjà un taux mensuel) : badges, non retirables. */
  readonly autoChips = computed(() => this.currencyChips().filter(c => c.auto));

  /** Devises ajoutées à la main, non publiées par le fournisseur (message sous le champ). */
  readonly unpublishedAdded = computed(() =>
    this.currencyChips().filter(c => !c.auto && c.unpublished).map(c => c.code));

  /** Suggestions du daf-tag-input : devises publiées pas encore suivies. */
  readonly tagSuggestions = computed(() => {
    const tracked = new Set(this.currencyChips().map(c => c.code));
    return (this.status()?.availableCurrencies ?? []).filter(c => !tracked.has(c));
  });

  /** Codes ISO à 3 lettres, en majuscules, sans doublon ni devise déjà suivie d'office. */
  onTagsChange(tags: string[]): void {
    const auto = new Set(this.status()?.autoCurrencies ?? []);
    const clean = [...new Set(tags.map(t => t.trim().toUpperCase()).filter(t => /^[A-Z]{3}$/.test(t) && !auto.has(t)))].sort();
    this.added.set(clean);
  }

  // ── 3. Planification ─────────────────────────────────────────────────────
  /** « chaque jour à 00:00 », « chaque lundi à 06:00 », « le 1 de chaque mois à 07:00 ». */
  readonly scheduleSummary = computed(() => {
    const s = this.status();
    if (!s) return '';
    const day = s.autoFrequency === 'WEEKLY'
      ? (this.dowOptions().find(o => o.value === String(s.autoDayOfWeek))?.label ?? '').toLowerCase()
      : String(s.autoDayOfMonth);
    return this.translate.instant('ADMIN.FOREX_API.SUMMARY_' + (s.autoFrequency ?? 'MONTHLY'), { time: s.autoTime, day });
  });

  readonly autoRefreshOptions = computed<ToggleOptions>(() => {
    this.translate.currentLang();
    return {
      label: this.translate.instant('ADMIN.FOREX_API.AUTO_REFRESH_LABEL'),
      hint:  this.translate.instant('ADMIN.FOREX_API.AUTO_REFRESH_HINT'),
    };
  });

  /** Sous-titres des sections repliées : l'essentiel se lit sans rien ouvrir. */
  readonly currenciesSummary = computed(() => {
    this.translate.currentLang();
    const n = this.unpublishedCount();
    return this.translate.instant('ADMIN.FOREX_API.CURRENCIES_COUNT', { n: this.currencyChips().length })
      + (n ? ' · ' + this.translate.instant('ADMIN.FOREX_API.UNPUBLISHED_COUNT', { n }) : '');
  });

  readonly scheduleSubtitle = computed(() => {
    const s = this.status();
    if (!s) return '';
    const sum = this.scheduleSummary();
    const head = sum ? sum.charAt(0).toUpperCase() + sum.slice(1) : '';
    return s.autoRefresh
      ? head + ' · ' + this.translate.instant('ADMIN.FOREX_API.NEXT_SHORT', { date: this.nextRunShort() })
      : head;
  });

  readonly lastSubtitle = computed(() => {
    this.translate.currentLang();
    const l = this.last();
    if (l) {
      return this.formatShort(l.runAt)
        + (l.success ? ' · ' + this.translate.instant('ADMIN.FOREX_API.WRITTEN_SHORT', { n: l.written.length }) : '');
    }
    const ll = this.legacyLast();
    return ll ? (ll.at ?? '') : this.translate.instant('ADMIN.FOREX_API.NO_REFRESH');
  });

  /** « mar. 9 déc., 00:00 » : prochain passage de la planification enregistrée. */
  readonly nextRunShort = computed(() => {
    const iso = this.status()?.nextAutoRunAt;
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleDateString(this.locale(), { weekday: 'short', day: 'numeric', month: 'short' })
      + ', ' + d.toLocaleTimeString(this.locale(), { hour: '2-digit', minute: '2-digit' });
  });

  // Brouillon de la pop-up « Planifier » : enregistré à part, par son propre bouton.
  readonly schedFrequency = signal<ForexAutoFrequency>('MONTHLY');
  readonly schedTime      = signal<TimePickerValue | null>({ hours: 7, minutes: 0, seconds: 0 });
  readonly schedDow       = signal('1');
  readonly schedDom       = signal('1');
  readonly schedSaving    = signal(false);
  private scheduleRef: ModalRef | null = null;

  readonly frequencyOptions = computed<RadioOption[]>(() => {
    this.translate.currentLang();
    return (['DAILY', 'WEEKLY', 'MONTHLY'] as const).map(f => ({
      value: f,
      label: this.translate.instant('ADMIN.FOREX_API.FREQ_' + f),
      hint:  this.translate.instant('ADMIN.FOREX_API.FREQ_' + f + '_HINT'),
    }));
  });
  readonly frequencyConfig = computed<RadioGroupConfig>(() => {
    this.translate.currentLang();
    return { label: this.translate.instant('ADMIN.FOREX_API.FREQ_LABEL') };
  });
  /** Lundi … dimanche dans la langue de l'écran (le 1/1/2024 est un lundi). */
  readonly dowOptions = computed<SelectOption[]>(() => {
    const lang = this.locale();
    return Array.from({ length: 7 }, (_, i) => ({
      value: String(i + 1),
      label: this.capitalize(new Date(2024, 0, 1 + i).toLocaleDateString(lang, { weekday: 'long' })),
    }));
  });
  readonly domOptions = computed<SelectOption[]>(() =>
    Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) })));

  readonly schedPreview = computed<RunPreview[]>(() =>
    this.previewRuns(this.schedFrequency(), this.schedTime() ?? { hours: 0, minutes: 0, seconds: 0 },
      +this.schedDow(), +this.schedDom()));

  openSchedule(): void {
    const s = this.status();
    this.schedFrequency.set(s?.autoFrequency ?? 'MONTHLY');
    this.schedTime.set(parseTimePickerValue(s?.autoTime ?? '07:00') ?? { hours: 7, minutes: 0, seconds: 0 });
    this.schedDow.set(String(s?.autoDayOfWeek ?? 1));
    this.schedDom.set(String(s?.autoDayOfMonth ?? 1));
    this.scheduleRef = this.modal.open({
      minWidth:  '360px',
      resizable: true,
      icon:  'event_repeat',
      title: this.translate.instant('ADMIN.FOREX_API.SCHEDULE_TITLE'),
      body:  this.scheduleTpl,
      size:  'md',
      closeOnBackdrop: false,
      buttons: [
        { label: this.translate.instant('ADMIN.COMMON.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: this.translate.instant('ADMIN.FOREX_API.SCHEDULE_SAVE'), variant: 'primary', action: () => this.saveSchedule() },
      ],
    });
  }

  saveSchedule(): void {
    if (this.schedSaving()) return;
    const time = formatTimePickerValue(this.schedTime() ?? { hours: 7, minutes: 0, seconds: 0 });
    const toSave = [
      { paramKey: 'FOREX_AUTO_FREQUENCY',    paramValue: this.schedFrequency(), description: 'API Forex : fréquence de la mise à jour automatique (DAILY, WEEKLY, MONTHLY)' },
      { paramKey: 'FOREX_AUTO_TIME',         paramValue: time,                  description: 'API Forex : heure de la mise à jour automatique (HH:mm, heure de Tunis)' },
      { paramKey: 'FOREX_AUTO_DAY_OF_WEEK',  paramValue: this.schedDow(),       description: 'API Forex : jour de la semaine (1 = lundi … 7), fréquence hebdomadaire' },
      { paramKey: 'FOREX_AUTO_DAY_OF_MONTH', paramValue: this.schedDom(),       description: 'API Forex : jour du mois (1 à 28), fréquence mensuelle' },
    ];
    this.schedSaving.set(true);
    forkJoin(toSave.map(dto => this.paramSvc.upsert(dto))).subscribe({
      next: () => {
        this.schedSaving.set(false);
        this.scheduleRef?.close();
        this.scheduleRef = null;
        this.toast.success(this.translate.instant('ADMIN.FOREX_API.SCHEDULE_SAVED'));
        // Recharge l'état sans perdre un brouillon de configuration en cours.
        this.api.getStatus().subscribe(s => this.status.update(old => old ? {
          ...old,
          autoFrequency: s.autoFrequency, autoTime: s.autoTime, autoDayOfWeek: s.autoDayOfWeek,
          autoDayOfMonth: s.autoDayOfMonth, nextAutoRunAt: s.nextAutoRunAt,
        } : s));
      },
      error: err => {
        this.schedSaving.set(false);
        this.toast.error(err.error?.message ?? this.translate.instant('ADMIN.FOREX_API.ERR_SAVE'));
      },
    });
  }

  // ── 4. Dernière mise à jour ──────────────────────────────────────────────
  readonly last = computed<ForexRefreshLogDto | null>(() => this.history()[0] ?? null);

  /** Ancien format (avant le journal) : « success:… » / « error:… » de FOREX_LAST_REFRESH_STATUS. */
  readonly legacyLast = computed(() => {
    const s = this.status();
    if (this.last() || !s?.lastRefreshStatus) return null;
    const ok = s.lastRefreshStatus.startsWith('success:');
    return { at: s.lastRefreshAt, ok, text: s.lastRefreshStatus.substring(ok ? 8 : 6) };
  });

  rateTarget(label: string): ForexRateTarget | null {
    const m = /^([A-Z]{3}\/[A-Z]{3})\s+(\d{4}-\d{2})$/.exec(label.trim());
    return m ? { pair: m[1], month: m[2] } : null;
  }

  /** « TND/EUR · nov. 2026 ». */
  rateLabel(label: string): string {
    const t = this.rateTarget(label);
    return t ? `${t.pair} · ${this.monthShort(t.month)}` : label;
  }

  goToRate(label: string): void {
    const t = this.rateTarget(label);
    if (t && this.canManagePeriod()) this.openRate.emit(t);
  }

  triggerBadge(t: string): { label: string; variant: 'teal' | 'info' | 'neutral'; icon: string } {
    const key = 'ADMIN.FOREX_API.TRIGGER_' + t;
    return {
      label: this.translate.instant(key),
      variant: t === 'AUTO' ? 'teal' : t === 'MANUAL' ? 'info' : 'neutral',
      icon: t === 'AUTO' ? 'event_repeat' : t === 'MANUAL' ? 'touch_app' : 'date_range',
    };
  }

  // ── 5. Mettre à jour maintenant ──────────────────────────────────────────
  readonly runMode   = signal<RunMode>('last');
  readonly fromMonth = signal(ForexApiPanelComponent.defaultRange().from);
  readonly toMonth   = signal(ForexApiPanelComponent.defaultRange().to);
  readonly running   = signal(false);
  readonly periodResult = signal<FxApiRefreshResult | null>(null);

  readonly runModeOptions = computed<ChipOption[]>(() => {
    this.translate.currentLang();
    return [
      { value: 'last', label: this.translate.instant('ADMIN.FOREX_API.MODE_LAST'), icon: 'event' },
      { value: 'current', label: this.translate.instant('ADMIN.FOREX_API.MODE_CURRENT'), icon: 'today' },
      ...(this.canManagePeriod()
        ? [{ value: 'period', label: this.translate.instant('ADMIN.FOREX_API.MODE_PERIOD'), icon: 'date_range' }]
        : []),
    ];
  });

  readonly lastFinishedMonth = computed(() => ForexApiPanelComponent.defaultRange().to);
  readonly currentMonth = computed(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });

  /** Calendrier de la période : les 36 derniers mois terminés sont cliquables. */
  readonly firstSelectableMonth = computed(() => {
    const [y, m] = this.lastFinishedMonth().split('-').map(Number);
    const d = new Date(y, m - 36, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });

  setPeriod([from, to]: string[]): void {
    if (from) this.fromMonth.set(from);
    if (to) this.toMonth.set(to);
  }

  /** Période valide : AAAA-MM, début ≤ fin ≤ dernier mois terminé, 24 mois au plus. */
  readonly periodError = computed<string | null>(() => {
    const f = this.fromMonth(), t = this.toMonth();
    if (!MONTH_PATTERN.test(f) || !MONTH_PATTERN.test(t)) return 'ADMIN.FOREX_API.PERIOD_ERR_FORMAT';
    if (f > t) return 'ADMIN.FOREX_API.PERIOD_ERR_ORDER';
    if (t > this.lastFinishedMonth()) return 'ADMIN.FOREX_API.PERIOD_ERR_FUTURE';
    if (this.monthCount() > 24) return 'ADMIN.FOREX_API.PERIOD_ERR_LONG';
    return null;
  });

  readonly monthCount = computed(() => {
    const f = this.fromMonth(), t = this.toMonth();
    if (!MONTH_PATTERN.test(f) || !MONTH_PATTERN.test(t)) return 0;
    const [fy, fm] = f.split('-').map(Number);
    const [ty, tm] = t.split('-').map(Number);
    return Math.max(0, (ty - fy) * 12 + (tm - fm) + 1);
  });

  /** Appels au fournisseur : 1 par mois (Frankfurter), 1 par jour ouvré (Fixer). */
  readonly estimatedCalls = computed(() => {
    if (this.periodError()) return 0;
    if (this.provider() !== 'fixer') return this.monthCount();
    const [fy, fm] = this.fromMonth().split('-').map(Number);
    const [ty, tm] = this.toMonth().split('-').map(Number);
    let n = 0;
    for (let d = new Date(fy, fm - 1, 1); d <= new Date(ty, tm, 0); d.setDate(d.getDate() + 1)) {
      if (d.getDay() !== 0 && d.getDay() !== 6) n++;
    }
    return n;
  });

  setRunMode(v: string | undefined): void {
    this.runMode.set(v === 'period' || v === 'current' ? v : 'last');
  }

  readonly trackedCount = computed(() => this.currencyChips().filter(c => !c.unpublished).length);

  run(): void {
    if (this.running()) return;
    if (this.runMode() === 'period') {
      if (this.periodError()) return;
      this.modal.open({
        icon:  'cloud_download',
        title: this.translate.instant('ADMIN.FOREX_API.CONFIRM_TITLE'),
        body:  this.confirmTpl,
        size:  'sm',
        buttons: [
          { label: this.translate.instant('ADMIN.COMMON.CANCEL'), variant: 'secondary', action: r => r.close() },
          { label: this.translate.instant('ADMIN.FOREX_API.CONFIRM_RUN'), variant: 'primary', action: r => { r.close(); this.runPeriod(); } },
        ],
      });
      return;
    }
    this.running.set(true);
    this.periodResult.set(null);
    const call = this.runMode() === 'current' ? this.api.refreshCurrent() : this.api.refresh();
    call.subscribe({
      next: result => {
        this.running.set(false);
        if (result.success) this.toast.success(result.message);
        else this.toast.error(result.message);
        this.load();
      },
      error: err => {
        this.running.set(false);
        this.toast.error(err.error?.message ?? this.translate.instant('ADMIN.FOREX_API.ERR_REFRESH'));
      },
    });
  }

  private runPeriod(): void {
    this.running.set(true);
    this.periodResult.set(null);
    this.fxSvc.refreshFromApi(this.fromMonth(), this.toMonth()).subscribe({
      next: r => {
        this.running.set(false);
        this.periodResult.set(r);
        this.toast.success(this.translate.instant('ADMIN.FOREX_API.PERIOD_DONE', { n: r.written.length }));
        this.load();
      },
      error: err => {
        this.running.set(false);
        this.toast.error(err.error?.detail ?? err.error?.message ?? this.translate.instant('ADMIN.FOREX_API.ERR_REFRESH'));
        this.loadHistory();
      },
    });
  }

  // ── 6. Journal ───────────────────────────────────────────────────────────
  readonly historyColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant('ADMIN.FOREX_API.' + k);
    return [
      { key: 'runAt',   label: t('COL_RUN_AT'),  type: 'custom', width: '170px' },
      { key: 'trigger', label: t('COL_TRIGGER'), type: 'custom', width: '130px' },
      { key: 'user',    label: t('COL_USER'),    width: '170px' },
      { key: 'months',  label: t('COL_MONTHS'),  width: '150px' },
      { key: 'result',  label: t('COL_RESULT'),  type: 'custom' },
    ];
  });

  readonly historyRows = computed<TableRow[]>(() => this.history().map(h => ({
    id: h.id,
    runAt: h.runAt,
    trigger: h.trigger,
    user: h.trigger === 'AUTO' ? this.translate.instant('ADMIN.FOREX_API.USER_SYSTEM') : (h.userName ?? '—'),
    months: h.fromMonth === h.toMonth
      ? this.monthLong(h.fromMonth)
      : `${this.monthShort(h.fromMonth)} → ${this.monthShort(h.toMonth)}`,
    _source: h,
  })));

  readonly historyConfig = computed<TableConfig>(() => ({
    showHeader: true,
    hoverable: true,
    loading: this.historyLoading(),
    emptyMessage: this.translate.instant('ADMIN.FOREX_API.HISTORY_EMPTY'),
  }));

  /** Journal dans une pop-up (ModalService) : rechargé à chaque ouverture. */
  openHistory(): void {
    this.loadHistory();
    this.modal.open({
      icon:     'history',
      title:    this.translate.instant('ADMIN.FOREX_API.HISTORY_TITLE'),
      subtitle: this.translate.instant('ADMIN.FOREX_API.HISTORY_SUBTITLE'),
      body:     this.historyTpl,
      size:     'lg',
      resizable:   true,
      maximizable: true,
      buttons: [
        { label: this.translate.instant('ADMIN.FOREX_API.CLOSE'), variant: 'secondary', action: r => r.close() },
      ],
    });
  }

  /** « 22 mai 2026, 17:43 » (ligne « Dernière mise à jour »). */
  formatShort(iso: string | null | undefined): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(this.locale(), { day: 'numeric', month: 'short', year: 'numeric' })
      + ', ' + d.toLocaleTimeString(this.locale(), { hour: '2-digit', minute: '2-digit' });
  }

  // ── Taux de l'API différents du taux en place : notés seulement, jamais appliqués ──
  /** Une ligne par taux différent : « TND/EUR déc. 2026 : 1,000000 (en place) → 3,412345 (API) ». */
  proposalTitle(h: ForexRefreshLogDto): string {
    const f = (v: number | null | undefined) => v == null ? '—'
      : v.toLocaleString(this.locale(), { minimumFractionDigits: 6, maximumFractionDigits: 6 });
    const lines = (h.proposed ?? []).map(p =>
      `${p.pair} ${this.monthShort(`${p.year}-${String(p.month).padStart(2, '0')}`)} : ${f(p.currentAvg)} → ${f(p.avg)}`);
    return [this.translate.instant('ADMIN.FOREX_API.APPLY_TITLE'), ...lines].join('\n');
  }

  logOf(row: TableRow): ForexRefreshLogDto {
    return row['_source'] as ForexRefreshLogDto;
  }

  // ── Formats ──────────────────────────────────────────────────────────────
  protected locale(): string {
    return this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
  }

  /** « lundi 7 décembre 2026, 17:43 ». */
  formatDateTime(iso: string | null | undefined): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return this.capitalize(d.toLocaleDateString(this.locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))
      + ', ' + d.toLocaleTimeString(this.locale(), { hour: '2-digit', minute: '2-digit' });
  }

  monthShort(ym: string): string {
    const [y, m] = ym.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString(this.locale(), { month: 'short', year: 'numeric' });
  }

  monthLong(ym: string): string {
    const [y, m] = ym.split('-').map(Number);
    return this.capitalize(new Date(y, m - 1, 1).toLocaleDateString(this.locale(), { month: 'long', year: 'numeric' }));
  }

  private previewRuns(freq: ForexAutoFrequency, t: TimePickerValue, dow: number, dom: number): RunPreview[] {
    const out: RunPreview[] = [];
    let c = new Date();
    for (let i = 0; i < 3; i++) {
      c = this.nextRun(c, freq, t, dow, dom);
      out.push({
        day:  this.capitalize(c.toLocaleDateString(this.locale(), { weekday: 'short' })),
        date: c.toLocaleDateString(this.locale(), { day: 'numeric', month: 'short', year: 'numeric' }),
        time: c.toLocaleTimeString(this.locale(), { hour: '2-digit', minute: '2-digit' }),
      });
    }
    return out;
  }

  /** Prochain passage strictement après `from` (même règle que le serveur). */
  private nextRun(from: Date, freq: ForexAutoFrequency, t: TimePickerValue, dow: number, dom: number): Date {
    const c = new Date(from.getFullYear(), from.getMonth(), from.getDate(), t.hours, t.minutes);
    if (c <= from) c.setDate(c.getDate() + 1);
    const ok = (d: Date) => freq === 'DAILY'
      || (freq === 'WEEKLY' && ((d.getDay() + 6) % 7) + 1 === dow)
      || (freq === 'MONTHLY' && d.getDate() === dom);
    for (let i = 0; i < 40 && !ok(c); i++) c.setDate(c.getDate() + 1);
    return c;
  }

  private capitalize(s: string): string {
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  }

  /** De janvier au dernier mois terminé. */
  private static defaultRange(): { from: string; to: string } {
    const now = new Date();
    const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const to = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}`;
    return { from: `${last.getFullYear()}-01`, to };
  }

  protected readonly String = String;
}
