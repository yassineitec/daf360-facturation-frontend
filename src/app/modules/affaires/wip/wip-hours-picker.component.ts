import {
  Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, inject, signal,
} from '@angular/core';
import { Observable, forkJoin } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  BadgeCell, ButtonComponent, CheckboxComponent, DataTableComponent, LoadingComponent,
  SelectComponent, SelectConfig, SelectOption, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { tableTools } from '../../../shared/table-tools';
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
  ],
  providers: [DisplayCurrencyPipe],
  host: { class: 'block' },
  template: `
    <div class="flex flex-col gap-3">
      <p class="text-[11px] font-black uppercase tracking-widest text-on-surface-variant">
        {{ 'AFFAIRES.WIP.PICK.TITLE' | translate }}
      </p>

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
            @if (rateLines().length) {
              <span class="text-[12px] text-on-surface-variant">{{ rateLines().join(' · ') }}</span>
            }
          </div>

          @if (selectedUserIds().length) {
            @if (loadingEntries()) {
              <daf-loading class="ts-loading" [message]="'AFFAIRES.WIP.PICK.LOADING' | translate" />
            } @else if (entryRows().length) {
              <!-- Tout un document d'un coup (tous collaborateurs choisis) : coché = toutes ses
                   entrées disponibles. -->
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
              <daf-data-table [columns]="entryColumns()" [rows]="entryRows()" [config]="entryTableConfig()"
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

      <!-- Récapitulatif de la sélection, par collaborateur. -->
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
    maxHeight:    '360px',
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
    this.setShownSelection(new Set(keys.map(Number)));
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

  private syncTableSelection(): void {
    const picked = this.picked();
    this.entrySelection.set(this.entries().filter(e => picked.has(e.recordId)).map(e => String(e.recordId)));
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
