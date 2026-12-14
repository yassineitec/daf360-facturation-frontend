import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  BadgeCell, ButtonComponent, CheckboxComponent, DafCellDirective, DataTableComponent, FormFieldComponent,
  SelectComponent, SelectOption, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { TableActionComponent } from '../../../shared/table-action.component';
import { tableTools } from '../../../shared/table-tools';
import { StWorkflowService } from '../st-workflow.service';
import { StApprovalTierDto } from '../subcontracting.model';
import { matrixWarnings } from './st-matrix.util';

@Component({
  selector: 'app-st-matrix',
  imports: [NgTemplateOutlet, TranslatePipe, ButtonComponent, CheckboxComponent, DafCellDirective,
            DataTableComponent, FormFieldComponent, SelectComponent, TableActionComponent],
  templateUrl: './st-matrix.component.html',
})
export class StMatrixComponent {
  readonly paysId = input.required<number>();

  private readonly wf = inject(StWorkflowService);
  private readonly translate = inject(TranslateService);

  readonly tiers = signal<StApprovalTierDto[]>([]);
  readonly roles = signal<string[]>([]);
  readonly editing = signal<StApprovalTierDto | null>(null);
  readonly confirmDelete = signal<number | null>(null);
  readonly error = signal<string | null>(null);
  /** Avertissements sur la matrice telle qu'elle serait une fois la tranche en cours d'édition enregistrée. */
  readonly warnings = computed(() => {
    const e = this.editing();
    let list = this.tiers();
    if (e) {
      const draft = { ...e, minAmountEur: Number(e.minAmountEur ?? 0) };
      list = e.id != null ? list.map(t => t.id === e.id ? draft : t) : [...list, draft];
    }
    return matrixWarnings(list);
  });
  roleToAdd = '';

  /** Tranche dont la suppression attend confirmation (panneau au-dessus du tableau). */
  readonly confirmTier = computed(() => this.tiers().find(t => t.id === this.confirmDelete()) ?? null);

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { key: 'min',      label: t('SUBCONTRACTING.MATRIX.COL.MIN'),    type: 'text', align: 'right', sortable: true,
        sortAccessor: row => (row['_raw'] as StApprovalTierDto).minAmountEur },
      { key: 'max',      label: t('SUBCONTRACTING.MATRIX.COL.MAX'),    type: 'text', align: 'right', sortable: true,
        sortAccessor: row => (row['_raw'] as StApprovalTierDto).maxAmountEur },
      { key: 'roles',    label: t('SUBCONTRACTING.MATRIX.COL.ROLES'),  type: 'custom' },
      { key: 'active',   label: t('SUBCONTRACTING.MATRIX.COL.ACTIVE'), type: 'badge' },
      { key: '_actions', label: '', align: 'right', width: '7rem' },
    ];
  });

  protected readonly rows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return this.tiers().map(tier => ({
      id:     tier.id ?? '',
      min:    tier.minAmountEur,
      max:    tier.maxAmountEur ?? t('SUBCONTRACTING.MATRIX.NO_MAX'),
      active: {
        label:   tier.isActive ? '✓' : '—',
        options: { variant: tier.isActive ? 'success' : 'neutral', size: 'sm' },
      } satisfies BadgeCell,
      _raw:   tier,
    }));
  });

  protected readonly config = computed<TableConfig>(() => ({
    showHeader: false,
    hoverable:  true,
    ...tableTools(this.translate),
  }));

  /** Rôles encore ajoutables à la tranche éditée, pour le daf-select. */
  protected readonly roleOptions = computed<SelectOption[]>(() =>
    this.availableRoles().map(r => ({ value: r, label: r })));

  protected raw(row: TableRow): StApprovalTierDto { return row['_raw'] as StApprovalTierDto; }

  private readonly reload = effect(() => { this.paysId(); this.load(); });

  constructor() { this.wf.roles().subscribe({ next: r => this.roles.set(r), error: e => this.fail(e) }); }

  load(): void { this.wf.listTiers(this.paysId()).subscribe({ next: t => this.tiers.set(t), error: e => this.fail(e) }); }

  /** Modifie un champ de la tranche en cours d'édition (met à jour le signal, donc les avertissements). */
  patch(change: Partial<StApprovalTierDto>): void {
    const e = this.editing();
    if (e) this.editing.set({ ...e, ...change });
  }

  add(): void {
    const last = [...this.tiers()].filter(t => t.isActive).sort((a, b) => a.minAmountEur - b.minAmountEur).at(-1);
    const min = last?.maxAmountEur != null ? +(last.maxAmountEur + 0.001).toFixed(3) : 0;
    this.edit({ id: null, paysId: this.paysId(), minAmountEur: min, maxAmountEur: null, isActive: true, roles: [] });
  }
  edit(t: StApprovalTierDto): void { this.error.set(null); this.roleToAdd = ''; this.editing.set({ ...t, roles: [...t.roles] }); }

  addRole(): void {
    const e = this.editing();
    if (!e || !this.roleToAdd || e.roles.some(r => r.toLowerCase() === this.roleToAdd.toLowerCase())) return;
    this.editing.set({ ...e, roles: [...e.roles, this.roleToAdd] });
    this.roleToAdd = '';
  }
  move(i: number, delta: -1 | 1): void {
    const e = this.editing();
    if (!e) return;
    const r = [...e.roles];
    const j = i + delta;
    if (j < 0 || j >= r.length) return;
    [r[i], r[j]] = [r[j], r[i]];
    this.editing.set({ ...e, roles: r });
  }
  removeRole(i: number): void {
    const e = this.editing();
    if (e) this.editing.set({ ...e, roles: e.roles.filter((_, k) => k !== i) });
  }

  save(): void {
    const e = this.editing();
    if (!e || !e.roles.length) return;
    this.wf.saveTier(e).subscribe({
      next: () => { this.editing.set(null); this.load(); },
      error: err => this.fail(err),
    });
  }
  /** 422 → libellé de la règle s'il existe, sinon `detail` ; 403 → accès refusé. */
  private fail(e: unknown): void {
    const { key, detail } = StWorkflowService.errorKey(e);
    const translated = key ? this.translate.instant(key) : null;
    if (translated && translated !== key) { this.error.set(translated); return; }
    const status = (e as { status?: number })?.status;
    this.error.set(status === 403 ? this.translate.instant('ERRORS.FORBIDDEN')
      : detail || this.translate.instant('ERRORS.SERVER'));
  }
  remove(id: number): void {
    this.wf.deleteTier(id).subscribe({ next: () => { this.confirmDelete.set(null); this.load(); }, error: e => { this.confirmDelete.set(null); this.fail(e); } });
  }
  availableRoles(): string[] {
    const used = new Set((this.editing()?.roles ?? []).map(r => r.toLowerCase()));
    return this.roles().filter(r => !used.has(r.toLowerCase()));
  }
}
