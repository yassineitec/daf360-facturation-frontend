import {
  Component, DestroyRef, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, inject, signal,
} from '@angular/core';
import { Observable, forkJoin } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  BadgeCell, ButtonComponent, CheckboxComponent, DataTableComponent, FilterField, FilterResult, LoadingComponent,
  SearchToolbarComponent, SelectComponent, SelectConfig, SelectOption, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { searchTableRows, tableTools } from '../../../shared/table-tools';
import {
  RegieTimesheetCollaborator, RegieTimesheetCollaborators, RegieTimesheetEntries, RegieTimesheetEntry,
} from './regie-timesheet.model';

/** Les entrées d'un document, tous collaborateurs choisis confondus. */
interface DocumentGroup {
  key: string;
  label: string;
  /** Entrées encore disponibles (non facturées). */
  ids: number[];
  available: number;
  billed: number;
  chosen: number;
}

/** Une entrée affichée, avec son collaborateur. */
interface ShownEntry extends RegieTimesheetEntry {
  userId: number;
  fullName: string;
}

/** Totaux d'une sélection — affichés dans le pied de la fenêtre et dans la carte. */
export interface WipHoursTotals {
  ids: number[];
  collaborators: number;
  documents: number;
  hours: number;
  amount: number;
}

/** État du sélecteur gardé à « Appliquer », remis en place sur « Annuler ». */
export interface WipHoursSnapshot {
  userIds: number[];
  picked: Map<number, ShownEntry>;
}

/**
 * Choix des heures d'un WIP régie — commun au WIP de l'affaire et à celui d'un TS en régie
 * (décision du 2026-12-14) : rien n'est coché d'avance. Le responsable choisit un ou
 * PLUSIEURS collaborateurs configurés ayant pointé pendant la période ; leurs entrées
 * timesheet s'affichent dans un même tableau, à cocher jour par jour ou d'un coup par document
 * (tous collaborateurs choisis confondus). Ce qu'il ne coche pas reste disponible pour l'autre
 * WIP (l'affaire ou un TS). Les entrées déjà facturées ailleurs ne sont pas cochables.
 *
 * Le composant ne connaît pas l'API : le parent lui passe ses deux lectures (affaire ou TS).
 * Il émet la liste des ids d'entrées choisies à chaque changement ; le parent relance son
 * calcul, que le serveur fait sur ces ids relus dans le timesheet.
 */
@Component({
  selector: 'app-wip-hours-picker',
  standalone: true,
  imports: [
    TranslatePipe, DisplayCurrencyPipe,
    ButtonComponent, CheckboxComponent, DataTableComponent, LoadingComponent, SelectComponent,
    SearchToolbarComponent,
  ],
  providers: [DisplayCurrencyPipe],
  host: { class: 'block' },
  template: `
    <div class="flex flex-col gap-3">
      @if (!embedded) {
        <p class="text-[11px] font-black uppercase tracking-widest text-on-surface-variant">
          {{ 'AFFAIRES.WIP.PICK.TITLE' | translate }}
        </p>
      }

      @if (loadingCollaborators()) {
        <daf-loading class="ts-loading" [message]="'AFFAIRES.WIP.PICK.LOADING' | translate" />
      } @else if (problem(); as message) {
        <p class="text-[12px] text-danger">{{ message }}</p>
      } @else if (collaborators(); as list) {
        @if (list.collaborators.length) {
          <div class="flex flex-col gap-1">
            <daf-select class="w-full sm:w-[32rem]"
              [options]="collaboratorOptions()" [config]="collaboratorConfig()"
              [selected]="selectedKeys()"
              (selectedChange)="onCollaboratorsChange($event)" />
            @if (!embedded && rateLines().length) {
              <span class="text-[12px] text-on-surface-variant">{{ rateLines().join(' · ') }}</span>
            }
          </div>

          <!-- Répartition par collaborateur choisi : taux, heures disponibles, heures cochées
               (barre), entrées et montant — lisible d'un coup d'œil avant d'appliquer. -->
          @if (embedded && collaboratorCards().length) {
            <div class="flex flex-col gap-2">
              <span class="text-[10px] font-semibold uppercase tracking-wider text-outline">
                {{ 'AFFAIRES.WIP.PICK.BREAKDOWN_TITLE' | translate }}
              </span>
              <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                @for (c of collaboratorCards(); track c.userId) {
                  <div class="flex flex-col gap-2 rounded-xl border border-outline-variant bg-surface p-3"
                    [class.border-success]="c.selectedHours > 0">
                    <div class="flex items-start gap-3">
                      <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-tertiary/10 text-[13px] font-bold text-tertiary">
                        {{ c.initials }}
                      </span>
                      <div class="flex min-w-0 flex-1 flex-col">
                        <span class="truncate text-[14px] font-semibold text-on-surface" [title]="c.fullName">{{ c.fullName }}</span>
                        <span class="text-[12px] text-on-surface-variant">{{ c.rate }}</span>
                      </div>
                      @if (c.selectedCount) {
                        <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'close',
                                                  title: ('AFFAIRES.WIP.PICK.SELECTION_REMOVE' | translate) }"
                          (onClick)="removeCollaboratorSelection(c.userId)" />
                      }
                    </div>
                    <div class="h-1.5 w-full overflow-hidden rounded-full bg-surface-container">
                      <div class="h-full rounded-full bg-success transition-all" [style.width.%]="c.percent"></div>
                    </div>
                    <div class="flex flex-wrap items-end justify-between gap-2 text-[12px]">
                      <span class="text-on-surface-variant">
                        <strong class="text-[14px] text-on-surface">{{ hoursText(c.selectedHours) }}</strong>
                        / {{ hoursText(c.availableHours) }} {{ 'AFFAIRES.WIP.PICK.CARD_AVAILABLE' | translate }}
                        · {{ 'AFFAIRES.WIP.PICK.CARD_ENTRIES' | translate: { count: c.selectedCount } }}
                      </span>
                      <span class="text-[14px] font-bold text-success">{{ c.amount | displayCurrency : devise : 'stock' }}</span>
                    </div>
                  </div>
                }
              </div>
            </div>
          }

          @if (selectedUserIds().length) {
            @if (loadingEntries()) {
              <daf-loading class="ts-loading" [message]="'AFFAIRES.WIP.PICK.LOADING' | translate" />
            } @else if (entryRows().length) {
              <!-- Tout un document d'un coup (tous collaborateurs choisis) : coché = toutes ses
                   entrées disponibles. Pas dans la fenêtre : le choix s'y fait dans le tableau seul. -->
              @if (!embedded) {
              <div class="flex flex-wrap gap-x-5 gap-y-2 rounded-lg bg-surface-variant/30 p-3">
                <span class="w-full text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
                  {{ 'AFFAIRES.WIP.PICK.BY_DOCUMENT' | translate }}
                </span>
                @for (d of documentGroups(); track d.key) {
                  <daf-checkbox [checked]="d.state === 'all'" [indeterminate]="d.state === 'some'"
                    [options]="{ label: d.label + ' · ' + hoursText(d.available) + (d.billed ? ' (' + hoursText(d.billed) + ' ' + ('AFFAIRES.WIP.PICK.BILLED_SHORT' | translate) + ')' : ''),
                                 disabled: d.available === 0 }"
                    (checkedChange)="toggleDocument(d.key, $event)" />
                }
              </div>
              }
              <!-- Recherche + un filtre par colonne. Cocher / décocher ne touche que les lignes
                   affichées : une entrée cochée puis masquée par un filtre reste choisie. -->
              <daf-search-toolbar [card]="false"
                [placeholder]="'COMMON.TABLE.SEARCH_PLACEHOLDER' | translate"
                [value]="search()" [debounce]="200"
                (valueChange)="onSearch($event)"
                [filterFields]="filterFields()"
                [filterConfig]="{ initialValues: filters() }"
                (filterApply)="onFilterApply($event)" (filterReset)="onFilterApply({})"
                [table]="entryTable" />
              <daf-data-table #entryTable [columns]="entryColumns()" [rows]="filteredRows()" [config]="entryTableConfig()"
                [selected]="entrySelection()" (selectedChange)="onEntrySelection($event)" />
            } @else {
              <p class="text-[12px] text-on-surface-variant">{{ 'AFFAIRES.WIP.PICK.NO_ENTRY' | translate }}</p>
            }
          }
        } @else {
          <p class="text-[12px] text-on-surface-variant">
            {{ 'AFFAIRES.WIP.PICK.NO_COLLABORATOR' | translate: { codes: list.codes.join(' / ') } }}
          </p>
        }
      }

      <!-- Récapitulatif de la sélection, par collaborateur (dans la fenêtre : son pied). -->
      @if (!embedded) {
      <div class="flex flex-col gap-2 rounded-lg border border-outline-variant p-3">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[12px] font-semibold">{{ 'AFFAIRES.WIP.PICK.SELECTION_TITLE' | translate }}</span>
          @if (selectionGroups().length) {
            <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'clear_all',
                                      label: ('AFFAIRES.WIP.PICK.SELECTION_CLEAR' | translate) }"
              (onClick)="clearSelection()" />
          }
        </div>
        @for (g of selectionGroups(); track g.userId) {
          <div class="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <span class="font-semibold">{{ g.fullName }}</span>
            <span class="text-on-surface-variant">
              {{ 'AFFAIRES.WIP.PICK.SELECTION_ROW' | translate: { count: g.count, hours: hoursText(g.hours) } }}
            </span>
            <span class="ml-auto font-semibold">{{ g.amount | displayCurrency : devise : 'stock' }}</span>
            <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'close',
                                      title: ('AFFAIRES.WIP.PICK.SELECTION_REMOVE' | translate) }"
              (onClick)="removeCollaboratorSelection(g.userId)" />
          </div>
        } @empty {
          <p class="text-[12px] text-on-surface-variant">{{ 'AFFAIRES.WIP.PICK.SELECTION_EMPTY' | translate }}</p>
        }
      </div>
      }
    </div>
  `,
})
export class WipHoursPickerComponent implements OnChanges {
  /** Période ISO (yyyy-MM-dd) — un changement vide la sélection et relit le timesheet. */
  @Input({ required: true }) dateFrom!: string | null;
  @Input({ required: true }) dateTo!: string | null;
  @Input({ required: true }) devise!: string;
  /** Les deux lectures du parent (affaire ou TS). */
  @Input({ required: true }) loadCollaborators!: (from: string, to: string) => Observable<RegieTimesheetCollaborators>;
  @Input({ required: true }) loadEntries!: (userId: number, from: string, to: string) => Observable<RegieTimesheetEntries>;
  /** Incrémenté par le parent après une validation : sélection vidée, tout relu. */
  @Input() resetKey = 0;
  /** Incrémenté par le parent après une annulation / réponse client : disponibilités relues. */
  @Input() reloadKey = 0;
  /** Dans la fenêtre « Choisir les heures » : sans titre ni récapitulatif (le pied les porte). */
  @Input() embedded = false;
  /** Hauteur max. du tableau des entrées. */
  @Input() tableMaxHeight = '360px';
  /** Ids des entrées choisies, à chaque changement. */
  @Output() readonly selectionChange = new EventEmitter<number[]>();

  private readonly translate = inject(TranslateService);
  private readonly currency  = inject(DisplayCurrencyPipe);

  collaborators        = signal<RegieTimesheetCollaborators | null>(null);
  loadingCollaborators = signal(false);
  /** Collaborateurs choisis dans la liste (plusieurs possibles). */
  selectedUserIds      = signal<number[]>([]);
  /** Entrées de tous les collaborateurs choisis. */
  entries              = signal<ShownEntry[]>([]);
  loadingEntries       = signal(false);
  private readonly entriesProblem = signal<string | null>(null);
  private readonly loadError = signal<string | null>(null);
  /** Sélection du tableau — toujours réécrite (nouveau tableau) pour que la lib décoche
   *  aussitôt une entrée déjà facturée. */
  entrySelection = signal<string[]>([]);
  /** Toute la sélection : recordId → entrée choisie (avec son collaborateur). */
  private readonly picked = signal<Map<number, ShownEntry>>(new Map());
  private entriesSeq = 0;

  /**
   * Case « tout cocher » de l'en-tête du tableau, prise en main ici (sans toucher la lib).
   * La lib compte « tout coché » sur toutes les lignes affichées, entrées déjà facturées
   * comprises ; or celles-ci ne sont jamais cochables : l'en-tête n'atteint jamais « tout
   * coché », et la daf-checkbox garde alors sa propre valeur interne, désynchronisée — après
   * un « Tout retirer », le clic suivant lançait « tout décocher » et rien ne se cochait.
   * Le clic (et la barre d'espace) sur cette case est donc arrêté en phase de capture, avant
   * le gestionnaire de la lib, et traité par toggleAllShown() d'après la sélection réelle.
   */
  constructor() {
    const host = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
    const isHeaderBox = (e: Event) =>
      !!(e.target as Element | null)?.closest?.('thead daf-checkbox');
    const onClick = (e: MouseEvent) => {
      if (!isHeaderBox(e)) return;
      e.stopPropagation();
      e.preventDefault();
      this.toggleAllShown();
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== ' ' && e.key !== 'Enter') || !isHeaderBox(e)) return;
      e.stopPropagation();
      e.preventDefault();
      this.toggleAllShown();
    };
    host.addEventListener('click', onClick, true);
    host.addEventListener('keydown', onKey, true);
    inject(DestroyRef).onDestroy(() => {
      host.removeEventListener('click', onClick, true);
      host.removeEventListener('keydown', onKey, true);
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    const period = changes['dateFrom'] || changes['dateTo'];
    const reset  = changes['resetKey'] && !changes['resetKey'].firstChange;
    const reload = changes['reloadKey'] && !changes['reloadKey'].firstChange;
    if (period || reset) {
      this.clearAll();
      this.loadCollaboratorList();
    } else if (reload) {
      this.loadCollaboratorList();
      this.loadEntryLists();
    }
  }

  // ── Affichage ────────────────────────────────────────────────────────────

  readonly problem = computed(() => {
    this.translate.currentLang();
    const p = this.collaborators()?.timesheetProblem ?? this.entriesProblem();
    if (p === 'NOT_CONFIGURED') return this.translate.instant('AFFAIRES.WIP.PICK.NOT_CONFIGURED');
    if (p) return this.translate.instant('AFFAIRES.WIP.PICK.UNREACHABLE');
    return this.loadError();
  });

  readonly selectedKeys = computed(() => this.selectedUserIds().map(String));

  private readonly selectedCollaborators = computed(() => {
    const ids = new Set(this.selectedUserIds());
    return (this.collaborators()?.collaborators ?? []).filter(c => ids.has(c.userId));
  });

  /** Le taux de chaque collaborateur choisi, sous la liste. */
  readonly rateLines = computed(() => this.selectedCollaborators().map(c => this.rateText(c)));

  readonly collaboratorOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return (this.collaborators()?.collaborators ?? []).map(c => ({
      value: String(c.userId),
      label: this.translate.instant('AFFAIRES.WIP.PICK.COLLABORATOR_OPTION', {
        name: c.fullName || c.email, hours: this.hoursText(c.hours), available: this.hoursText(c.hoursAvailable),
      }),
    }));
  });

  readonly collaboratorConfig = computed<SelectConfig>(() => {
    this.translate.currentLang();
    return {
      label:       this.translate.instant('AFFAIRES.WIP.PICK.COLLABORATOR'),
      placeholder: this.translate.instant('AFFAIRES.WIP.PICK.COLLABORATOR_PH'),
      multiple:    true,
      searchable:  true,
      fullWidth:   true,
    };
  });

  /** Un groupe par document (tous collaborateurs choisis) : heures disponibles / déjà
   *  facturées, et état de la case. */
  readonly documentGroups = computed(() => {
    const picked = this.picked();
    const groups = new Map<string, DocumentGroup>();
    for (const e of this.entries()) {
      const key = e.document ?? '';
      // Typé explicitement : instant() rend `any`, et l'objet littéral seul ferait de `ids` un never[].
      const label: string = e.document || this.translate.instant('AFFAIRES.WIP.PICK.NO_DOCUMENT');
      const g: DocumentGroup = groups.get(key) ?? { key, label, ids: [], available: 0, billed: 0, chosen: 0 };
      if (e.billed) {
        g.billed += e.hours;
      } else {
        g.ids.push(e.recordId);
        g.available += e.hours;
        if (picked.has(e.recordId)) g.chosen += 1;
      }
      groups.set(key, g);
    }
    return [...groups.values()]
      .map(g => ({ ...g, state: g.chosen === 0 ? 'none' : g.chosen === g.ids.length ? 'all' : 'some' }))
      .sort((a, b) => a.label.localeCompare(b.label));
  });

  readonly entryColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant('AFFAIRES.WIP.PICK.' + k);
    const entry = (row: TableRow) => row['_entry'] as ShownEntry;
    return [
      { key: 'collaborateur', label: t('COL_COLLABORATOR'), sortable: true },
      { key: 'date',       label: t('COL_DATE'), sortable: true, sortAccessor: r => entry(r).date },
      { key: 'document',   label: t('COL_DOCUMENT'), sortable: true },
      { key: 'discipline', label: t('COL_DISCIPLINE'), sortable: true },
      { key: 'wbs',        label: t('COL_WBS'), sortable: true },
      { key: 'tache',      label: t('COL_TASK'), sortable: true },
      { key: 'categorie',  label: t('COL_CATEGORY'), sortable: true },
      { key: 'type',       label: t('COL_TYPE'), sortable: true },
      { key: 'heures',     label: t('COL_HOURS'), align: 'right', sortable: true, sortAccessor: r => entry(r).hours },
      { key: 'montant',    label: t('COL_AMOUNT'), align: 'right', sortable: true, sortAccessor: r => entry(r).sellAmount },
      { key: 'etat',       label: t('COL_STATE'), type: 'badge', sortable: true },
    ];
  });

  readonly entryRows = computed<TableRow[]>(() => {
    const en = (this.translate.currentLang() || 'fr').startsWith('en');
    const t = (k: string, p?: object) => this.translate.instant('AFFAIRES.WIP.PICK.' + k, p);
    return this.entries().map(e => ({
      id:            String(e.recordId),
      collaborateur: e.fullName,
      date:          this.dayText(e.date),
      document:      e.document ?? '—',
      discipline:    e.discipline ?? '—',
      wbs:           e.wbsName ?? e.codeWbs ?? '—',
      tache:         e.tache ?? '—',
      categorie:     (en ? e.categorieEn : e.categorie) ?? e.categorie ?? '—',
      type:          (en ? e.typeEn : e.type) ?? e.type ?? '—',
      heures:        this.hoursText(e.hours),
      montant:       this.currency.transform(e.sellAmount, this.devise, 'stock'),
      etat:          (e.billed
        ? { label: e.billedBy ? t('STATE_BILLED_TS', { ts: e.billedBy }) : t('STATE_BILLED_AFFAIRE'),
            options: { variant: 'neutral', dot: true } }
        : { label: t('STATE_AVAILABLE'), options: { variant: 'success', dot: true } }) satisfies BadgeCell,
      _entry:        e,
    }));
  });

  readonly entryTableConfig = computed<TableConfig>(() => ({
    selectable:   true,
    hoverable:    false,
    stickyHeader: true,
    maxHeight:    this.tableMaxHeight,
    rowId:        (row: TableRow) => row['id'] as string,
    defaultSort:  { key: 'document', dir: 'asc' },
    emptyMessage: this.translate.instant('AFFAIRES.WIP.PICK.NO_ENTRY'),
    ...tableTools(this.translate),
  }));

  /** Récapitulatif par collaborateur : nombre d'entrées, heures, montant. */
  readonly selectionGroups = computed(() => {
    const groups = new Map<number, { userId: number; fullName: string; count: number; hours: number; amount: number }>();
    for (const e of this.picked().values()) {
      const g = groups.get(e.userId) ?? { userId: e.userId, fullName: e.fullName, count: 0, hours: 0, amount: 0 };
      g.count += 1;
      g.hours += e.hours;
      g.amount += e.sellAmount;
      groups.set(e.userId, g);
    }
    return [...groups.values()].sort((a, b) => a.fullName.localeCompare(b.fullName));
  });

  // ── Recherche + filtres du tableau ───────────────────────────────────────
  readonly search  = signal('');
  readonly filters = signal<FilterResult>({});

  /** Un filtre par colonne : liste des valeurs présentes, plage pour la date, min/max pour
   *  les heures. */
  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant('AFFAIRES.WIP.PICK.' + k);
    const rows = this.entryRows();
    const select = (name: string, label: string): FilterField => ({
      name, label, type: 'multiselect',
      options: [...new Set(rows.map(r => String(r[name] ?? '—')))].sort((a, b) => a.localeCompare(b))
        .map(v => ({ value: v, label: v })),
    });
    return [
      select('collaborateur', t('COL_COLLABORATOR')),
      { name: 'date', label: t('COL_DATE'), type: 'daterange' },
      select('document', t('COL_DOCUMENT')),
      select('discipline', t('COL_DISCIPLINE')),
      select('wbs', t('COL_WBS')),
      select('tache', t('COL_TASK')),
      select('categorie', t('COL_CATEGORY')),
      select('type', t('COL_TYPE')),
      { name: 'hoursMin', label: t('FILTER_HOURS_MIN'), type: 'text' },
      { name: 'hoursMax', label: t('FILTER_HOURS_MAX'), type: 'text' },
      { name: 'etat', label: t('COL_STATE'), type: 'select', options: [
        { value: 'AVAILABLE', label: t('STATE_AVAILABLE') },
        { value: 'BILLED',    label: t('FILTER_STATE_BILLED') },
      ] },
    ];
  });

  /** Lignes affichées : filtres puis recherche. */
  readonly filteredRows = computed<TableRow[]>(() => {
    const f = this.filters();
    const text = (k: string) => { const v = f[k]; return (Array.isArray(v) ? v[0] : v) as string | undefined || ''; };
    const range = Array.isArray(f['date']) && f['date'].length === 2 && f['date'][0] instanceof Date
      ? [this.isoOf(f['date'][0] as Date), this.isoOf(f['date'][1] as Date)] : null;
    const num = (k: string) => { const s = text(k).replace(',', '.').trim(); const n = Number(s); return s && Number.isFinite(n) ? n : null; };
    const min = num('hoursMin'), max = num('hoursMax');
    const etat = text('etat');
    const list = (k: string): string[] => { const v = f[k]; return Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? [v] : []; };
    const selects = ['collaborateur', 'document', 'discipline', 'wbs', 'tache', 'categorie', 'type'];
    const rows = this.entryRows().filter(r => {
      const e = r['_entry'] as ShownEntry;
      for (const k of selects) { const vals = list(k); if (vals.length && !vals.includes(String(r[k] ?? '—'))) return false; }
      if (range && (e.date.slice(0, 10) < range[0] || e.date.slice(0, 10) > range[1])) return false;
      if (min != null && e.hours < min) return false;
      if (max != null && e.hours > max) return false;
      if (etat === 'AVAILABLE' && e.billed) return false;
      if (etat === 'BILLED' && !e.billed) return false;
      return true;
    });
    return searchTableRows(rows, this.entryColumns(), this.search());
  });

  onSearch(value: string): void {
    this.search.set(value);
    queueMicrotask(() => this.syncTableSelection());
  }

  onFilterApply(result: FilterResult): void {
    this.filters.set(result);
    queueMicrotask(() => this.syncTableSelection());
  }

  /** Une carte par collaborateur choisi : taux, heures disponibles / cochées, montant. */
  readonly collaboratorCards = computed(() => {
    const picked = [...this.picked().values()];
    return this.selectedCollaborators().map(c => {
      const mine = picked.filter(e => e.userId === c.userId);
      const selectedHours = mine.reduce((s, e) => s + e.hours, 0);
      const name = c.fullName || c.email;
      return {
        userId:         c.userId,
        fullName:       name,
        initials:       name.split(/[\s.@]+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join(''),
        rate:           this.rateText(c).slice(name.length + 3),
        availableHours: c.hoursAvailable,
        selectedHours,
        selectedCount:  mine.length,
        amount:         mine.reduce((s, e) => s + e.sellAmount, 0),
        percent:        c.hoursAvailable > 0 ? Math.min(100, (selectedHours / c.hoursAvailable) * 100) : 0,
      };
    });
  });

  /** Totaux de toute la sélection (tous collaborateurs). */
  readonly totals = computed<WipHoursTotals>(() => {
    const picked = [...this.picked().values()];
    return {
      ids:           [...this.picked().keys()].sort((a, b) => a - b),
      collaborators: new Set(picked.map(e => e.userId)).size,
      documents:     new Set(picked.map(e => e.document ?? '')).size,
      hours:         picked.reduce((s, e) => s + e.hours, 0),
      amount:        picked.reduce((s, e) => s + e.sellAmount, 0),
    };
  });

  /** État courant (collaborateurs choisis + entrées cochées), pour « Annuler ». */
  snapshot(): WipHoursSnapshot {
    return { userIds: [...this.selectedUserIds()], picked: new Map(this.picked()) };
  }

  /** Remet un état gardé par snapshot() ; les entrées des collaborateurs sont relues. */
  restore(state: WipHoursSnapshot): void {
    this.selectedUserIds.set([...state.userIds]);
    this.picked.set(new Map(state.picked));
    this.loadEntryLists();
    this.emit();
  }

  // ── Actions ──────────────────────────────────────────────────────────────

  /** Liste des collaborateurs choisis : un collaborateur retiré de la liste sort aussi de la
   *  sélection d'heures ; un collaborateur ajouté voit ses entrées chargées. */
  onCollaboratorsChange(values: string[]): void {
    const ids = values.map(Number);
    const kept = new Set(ids);
    this.selectedUserIds.set(ids);
    const before = this.picked();
    const after = new Map([...before].filter(([, e]) => kept.has(e.userId)));
    if (after.size !== before.size) { this.picked.set(after); this.emit(); }
    this.loadEntryLists();
  }

  /** Coche / décoche dans le tableau : une entrée déjà facturée n'est jamais retenue. */
  onEntrySelection(keys: string[]): void {
    // Seules les lignes affichées (filtres / recherche) changent : une entrée cochée puis
    // masquée reste choisie.
    const visible = new Set(this.filteredRows().map(r => Number(r['id'])));
    const shown = new Map(this.entries().map(e => [e.recordId, e]));
    const chosen = keys.map(Number).filter(id => visible.has(id) && shown.get(id) && !shown.get(id)!.billed);
    this.picked.update(m => {
      const next = new Map([...m].filter(([id]) => !visible.has(id)));
      for (const id of chosen) next.set(id, shown.get(id)!);
      return next;
    });
    this.syncTableSelection();
    this.emit();
  }

  /** En-tête du tableau : si toutes les entrées disponibles affichées sont cochées, elles sont
   *  toutes décochées ; sinon toutes cochées. Seules les lignes affichées (filtres / recherche)
   *  bougent ; les entrées déjà facturées ne sont jamais retenues. */
  toggleAllShown(): void {
    const shown = this.filteredRows().map(r => r['_entry'] as ShownEntry).filter(e => !e.billed);
    if (!shown.length) return;
    const picked = this.picked();
    const allTicked = shown.every(e => picked.has(e.recordId));
    this.picked.update(m => {
      const next = new Map(m);
      for (const e of shown) allTicked ? next.delete(e.recordId) : next.set(e.recordId, e);
      return next;
    });
    this.syncTableSelection();
    this.emit();
  }

  /** Coche / décoche toutes les entrées disponibles d'un document (tous collaborateurs choisis). */
  toggleDocument(key: string, checked: boolean): void {
    const group = this.documentGroups().find(d => d.key === key);
    if (!group) return;
    const current = new Set(this.entrySelection().map(Number));
    group.ids.forEach(id => checked ? current.add(id) : current.delete(id));
    this.setShownSelection(current);
  }

  /** Retire du récapitulatif les heures cochées d'un collaborateur (il reste dans la liste). */
  removeCollaboratorSelection(userId: number): void {
    this.picked.update(m => new Map([...m].filter(([, e]) => e.userId !== userId)));
    this.syncTableSelection();
    this.emit();
  }

  clearSelection(): void {
    this.picked.set(new Map());
    this.entrySelection.set([]);
    this.emit();
  }

  rateText(c: RegieTimesheetCollaborator): string {
    const rate = this.currency.transform(c.rateAmount, this.devise, 'stock');
    const key = c.rateType === 'HOURLY' ? 'RATE_HOURLY' : 'RATE_DAILY';
    return (c.fullName || c.email) + ' : ' + this.translate.instant('AFFAIRES.WIP.PICK.' + key, { rate });
  }

  hoursText(h: number): string {
    return (h ?? 0).toLocaleString(this.translate.currentLang() || 'fr', { maximumFractionDigits: 2 }) + ' h';
  }

  // ── Interne ──────────────────────────────────────────────────────────────

  /** Remplace la sélection des entrées affichées par ces ids (entrées disponibles seulement) ;
   *  les entrées choisies d'un collaborateur qui n'est plus affiché ne bougent pas. */
  private setShownSelection(ids: Set<number>): void {
    const shown = new Map(this.entries().map(e => [e.recordId, e]));
    const kept = [...ids].filter(id => shown.get(id) && !shown.get(id)!.billed);
    this.picked.update(m => {
      const next = new Map([...m].filter(([id]) => !shown.has(id)));
      for (const id of kept) next.set(id, shown.get(id)!);
      return next;
    });
    this.entrySelection.set(kept.map(String));
    this.emit();
  }

  /** Cases du tableau = entrées choisies parmi les lignes affichées. */
  private syncTableSelection(): void {
    const picked = this.picked();
    this.entrySelection.set(this.filteredRows().map(r => Number(r['id'])).filter(id => picked.has(id)).map(String));
  }

  private isoOf(d: Date): string {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  private clearAll(): void {
    const hadSelection = this.picked().size > 0;
    this.picked.set(new Map());
    this.selectedUserIds.set([]);
    this.entries.set([]);
    this.entrySelection.set([]);
    this.entriesProblem.set(null);
    this.loadError.set(null);
    // Rien à dire au parent si la sélection était déjà vide (premier rendu notamment).
    if (hadSelection) this.emit();
  }

  /** Émis hors du cycle de détection (un changement de période arrive par ngOnChanges) :
   *  le parent peut alors écrire ses propres signaux sans erreur « changed after checked ». */
  private emit(): void {
    const ids = [...this.picked().keys()].sort((a, b) => a - b);
    queueMicrotask(() => this.selectionChange.emit(ids));
  }

  private loadCollaboratorList(): void {
    const from = this.dateFrom, to = this.dateTo;
    if (!from || !to || !this.loadCollaborators) return;
    this.loadingCollaborators.set(true);
    this.loadError.set(null);
    this.loadCollaborators(from, to).subscribe({
      next: list => {
        if (from !== this.dateFrom || to !== this.dateTo) return;
        this.collaborators.set(list);
        this.loadingCollaborators.set(false);
      },
      error: err => {
        this.collaborators.set(null);
        this.loadingCollaborators.set(false);
        this.loadError.set(err?.error?.detail ?? this.translate.instant('AFFAIRES.WIP.PICK.UNREACHABLE'));
      },
    });
  }

  /** Entrées de tous les collaborateurs choisis (une lecture par collaborateur, en parallèle). */
  private loadEntryLists(): void {
    const from = this.dateFrom, to = this.dateTo;
    const userIds = this.selectedUserIds();
    const seq = ++this.entriesSeq;
    if (!userIds.length || !from || !to || !this.loadEntries) {
      this.entries.set([]);
      this.entrySelection.set([]);
      this.loadingEntries.set(false);
      return;
    }
    this.loadingEntries.set(true);
    forkJoin(userIds.map(id => this.loadEntries(id, from, to))).subscribe({
      next: lists => {
        if (seq !== this.entriesSeq || from !== this.dateFrom || to !== this.dateTo) return;
        const shown: ShownEntry[] = [];
        for (const list of lists) {
          const fullName = list.fullName
            || this.collaborators()?.collaborators.find(c => c.userId === list.userId)?.email || '';
          for (const e of list.entries) shown.push({ ...e, userId: list.userId, fullName });
        }
        this.entries.set(shown);
        this.entriesProblem.set(lists.find(l => l.timesheetProblem)?.timesheetProblem ?? null);
        this.loadingEntries.set(false);
        // Une entrée choisie puis facturée entre-temps (autre onglet, autre WIP) sort de la sélection.
        const billable = new Set(shown.filter(e => !e.billed).map(e => e.recordId));
        const shownUsers = new Set(userIds);
        const before = this.picked();
        const after = new Map([...before].filter(([id, e]) => !shownUsers.has(e.userId) || billable.has(id)));
        if (after.size !== before.size) { this.picked.set(after); this.emit(); }
        this.syncTableSelection();
      },
      error: err => {
        if (seq !== this.entriesSeq) return;
        this.entries.set([]);
        this.loadingEntries.set(false);
        this.loadError.set(err?.error?.detail ?? this.translate.instant('AFFAIRES.WIP.PICK.UNREACHABLE'));
      },
    });
  }

  private dayText(iso: string): string {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
  }
}
