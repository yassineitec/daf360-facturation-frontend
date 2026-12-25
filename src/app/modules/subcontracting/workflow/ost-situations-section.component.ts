import { Component, TemplateRef, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Observable } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ActionMenuComponent, ActionMenuItem, ButtonComponent, DafCellDirective, DataTableComponent, FileUploadComponent, FileUploadConfig, FormFieldComponent, ModalRef, ModalService,
  SectionCardComponent, StatusBadgeComponent,
  ModalButton, MultiDatePickerComponent, TableAction, TableColumn, TableConfig, TableRow, UploadedFile,
} from '@khalilrebhiitec/daf360';
import { StExecutionService } from '../st-execution.service';
import { StWorkflowService } from '../st-workflow.service';
import { stErrorText } from '../st-error';
import { SITUATION_BADGE_VARIANT } from '../subcontracting-display';
import { ModalButtonsMemo } from '../../../shared/modal-buttons';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { DatedAmount, sumInCurrency } from '../../../shared/display-sum';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { IsoDateCache, isoOf } from '../../../shared/iso-date';
import {
  fmtAmt, fmtPct, forfaitAmount, linesAmount, situationPeriodLabel,
  OSTDto, OstDetailDto, SaveStSituationRequest, StSituationDto, StSituationVersionDto, StTarifLigneDto,
} from '../subcontracting.model';

type SitAction = 'invoice' | 'pay' | 'delete' | 'versions';
type SitDialog = null
  | { kind: 'form'; situation: StSituationDto | null }
  | { kind: SitAction; situation: StSituationDto };

interface LineInput { tarifLigneId: number; libelle: string; unite: string | null; tarif: number; quantite: number | null; }

/** Situations de facturation d'une sous-traitance engagée : saisie (forfait : % du mois ; régie /
 *  livrable : quantités par ligne), soumission, correction après refus, facture, paiement, versions.
 *  Saisie : sous-traitance ACTIVE seulement [D5]. La validation et le refus d'une situation soumise
 *  se font uniquement dans « Validation des dépenses › Sous-traitance » (/finance/cost/approval
 *  ?tab=subcontracting, SituationApprovalQueueComponent). */
@Component({
  selector: 'app-ost-situations-section',
  imports: [DatePipe, TranslatePipe, StatusBadgeComponent, FileUploadComponent, ButtonComponent, FormFieldComponent,
            SectionCardComponent, DataTableComponent, DafCellDirective, MultiDatePickerComponent,
            ActionMenuComponent, DisplayCurrencyPipe],
  providers: [DisplayCurrencyPipe],
  templateUrl: './ost-situations-section.component.html',
})
export class OstSituationsSectionComponent {
  readonly ordre = input.required<OSTDto>();
  readonly canManage = input<boolean>(false);
  /** Une situation a changé : détail rechargé (budget, coûts réalisés, KPI de l'onglet). */
  readonly changed = output<OstDetailDto>();

  private readonly exec = inject(StExecutionService);
  private readonly wf = inject(StWorkflowService);
  private readonly translate = inject(TranslateService);
  private readonly modal = inject(ModalService);
  // Taux mensuels de la fiche affaire (MonthlyCurrencyRateService) : chaque situation au taux
  // moyen de son mois, comme le P&L.
  private readonly currency = inject(DisplayCurrencyPipe);
  private readonly rates = inject(CurrencyRateService);
  private readonly display = inject(CurrencyDisplayService);
  private readonly dlgTpl = viewChild<TemplateRef<unknown>>('dlgTpl');
  private modalRef: ModalRef | null = null;

  /** Dialogues de ligne (facture, paiement, supprimer, versions) dans la pop-up
   *  de la lib : ouverte quand dialog() en porte un, fermée quand il retombe à null. La croix de la
   *  pop-up remet dialog() à null (ModalRef n'a pas d'événement de fermeture : on enrobe sa
   *  fonction de destruction). */
  private readonly modalSync = effect(() => {
    const d = this.dialog();
    const tpl = this.dlgTpl();
    untracked(() => {
      const prev = this.modalRef;
      this.modalRef = null;
      prev?.close();
      if (!d || !tpl) return;
      // Saisie (nouvelle ligne de facturation / modification) : titre « Nouvelle ligne de facturation »
      // ou « Modifier » + mois ; les autres dialogues : action + mois de la ligne.
      const s = d.situation;
      const title = d.kind === 'form'
        ? this.translate.instant(s ? 'SUBCONTRACTING.SIT.ACTION.EDIT' : 'SUBCONTRACTING.SIT.NEW')
        : this.translate.instant('SUBCONTRACTING.SIT.ACTION.' + { pay: 'PAY', delete: 'DELETE', versions: 'VERSIONS',
            invoice: d.situation.statut === 'EN_ATTENTE_PAIEMENT' ? 'REPLACE_INVOICE' : 'INVOICE' }[d.kind]);
      // Getter : le pied relit les boutons à chaque rendu (disabled suit la saisie et busy()).
      const self = this;
      const ref = this.modal.open({
        title,
        subtitle: s ? situationPeriodLabel(s) : undefined,
        icon: d.kind === 'form' ? (s ? 'stylus' : 'add') : undefined,
        body: tpl, size: d.kind === 'form' ? 'lg' : 'md', closeOnBackdrop: false,
        // Comme les autres pop-ups de l'app (app-daf-modal) : redimensionnable et agrandissable.
        resizable: true, maximizable: true, minWidth: '360px', minHeight: '260px',
        get buttons() { return self.dlgButtons(); },
      });
      const r = ref as unknown as { _destroyFn: (() => void) | null };
      const destroy = r._destroyFn;
      r._destroyFn = () => {
        destroy?.();
        if (this.modalRef === ref) { this.modalRef = null; this.dialog.set(null); }
      };
      this.modalRef = ref;
    });
  });

  /** Pied de la pop-up (lib) : Fermer pour les versions ; sinon Annuler, puis Confirmer. */
  private readonly dlgButtonsMemo = new ModalButtonsMemo();
  dlgButtons(): ModalButton[] {
    const d = this.dialog();
    const t = (k: string) => this.translate.instant(k);
    if (!d) return this.dlgButtonsMemo.of([]);
    if (d.kind === 'form') {
      return this.dlgButtonsMemo.of([
        { label: t('SUBCONTRACTING.WF.ACTION.CANCEL'), variant: 'secondary', action: () => this.dialog.set(null) },
        { label: t('SUBCONTRACTING.WF.ACTION.SAVE'), variant: 'primary', icon: 'save',
          disabled: this.busy() || !this.hasPeriod(), action: () => this.saveForm() },
      ]);
    }
    if (d.kind === 'versions') {
      return this.dlgButtonsMemo.of([
        { label: t('SUBCONTRACTING.SIT.CLOSE'), variant: 'secondary', action: () => this.dialog.set(null) },
      ]);
    }
    return this.dlgButtonsMemo.of([
      { label: t('SUBCONTRACTING.WF.ACTION.CANCEL'), variant: 'secondary', action: () => this.dialog.set(null) },
      { label: t('SUBCONTRACTING.WF.ACTION.CONFIRM'), variant: 'primary', icon: 'check',
        disabled: this.busy() || !this.canConfirm(), action: () => this.confirm() },
    ]);
  }

  /** Dates (facture, paiement) pour le calendrier de la lib (même objet pour la même date). */
  readonly dates = new IsoDateCache();
  readonly isoOf = isoOf;

  readonly badge = SITUATION_BADGE_VARIANT;
  readonly fmtAmt = fmtAmt;
  readonly fmtPct = fmtPct;
  readonly situations = signal<StSituationDto[]>([]);
  readonly tarifs = signal<StTarifLigneDto[]>([]);
  /** Ordre dont le paramétrage est chargé (régie / livrable) : « Nouvelle situation » attend ce chargement. */
  private readonly tarifsFor = signal<number | null>(null);
  readonly dialog = signal<SitDialog>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly invoiceFiles = signal<UploadedFile[]>([]);
  /** 10 Mo : limite du serveur (RG_ST_FACTURE_SIZE). */
  readonly uploadConfig: FileUploadConfig = { accept: '.pdf,.doc,.docx,.png,.jpg,.jpeg', multiple: false, maxSizeMb: 10 };
  readonly today = new Date().toISOString().slice(0, 10);

  /** Régie / livrable : quantités par ligne ; sinon (forfait, ou type absent comme côté serveur) : un %. */
  readonly byLines = computed(() => this.ordre().typeContrat === 'REGIE' || this.ordre().typeContrat === 'LIVRABLE');
  readonly isActive = computed(() => this.ordre().statut === 'ACTIVE');
  readonly manage = computed(() => this.canManage() && this.isActive());
  readonly tarifsReady = computed(() => !this.byLines() || this.tarifsFor() === this.ordre().id);

  // formulaire de ligne de facturation
  /** Période saisie (V166) : [début, fin] du calendrier de la lib en mode plage ; vide tant qu'elle n'est pas choisie. */
  period: Date[] = [];
  hasPeriod(): boolean { return this.period.length === 2 && !!this.period[0] && !!this.period[1]; }
  onPeriod(v: Date | Date[] | null): void {
    this.period = Array.isArray(v) ? v.filter(Boolean) : v ? [v] : [];
  }
  /** Bornes du calendrier : dates de la sous-traitance (le serveur revérifie, RG_ST_SITUATION_HORS_PERIODE). */
  readonly periodMin = computed(() => this.dates.dateOf(this.ordre().dateDebut) ?? undefined);
  readonly periodMax = computed(() => this.dates.dateOf(this.ordre().dateFin) ?? undefined);
  /** Dates de la période au format de l'API. */
  private periodRequest(): { dateDebut: string; dateFin: string } {
    const [a, b] = this.period[0] <= this.period[1] ? this.period : [this.period[1], this.period[0]];
    return { dateDebut: isoOf(a), dateFin: isoOf(b) };
  }
  pct: number | null = null;
  /** Forfait : montant d'avancement du mois, lié au % (budget × %). L'un ou l'autre se saisit. */
  amt: number | null = null;
  /** Forfait : saisie directement dans le tableau (2026-12-15) — ligne nouvelle (situation null)
   *  ou ligne existante en édition. Régie / livrable gardent le formulaire (quantités par ligne). */
  readonly inline = signal<{ situation: StSituationDto | null } | null>(null);
  lines: LineInput[] = [];
  // dialogues
  invoice: { numero: string; date: string; montant: number | null } = { numero: '', date: this.today, montant: null };
  payment = { date: this.today, reference: '' };

  /** Champ numérique de la lib : vide → null. */
  optNum(v: unknown): number | null { return v == null || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null); }
  /** Comme optNum, mais une valeur négative (collée) est écartée. */
  nonNeg(v: unknown): number | null { const n = this.optNum(v); return n != null && n < 0 ? null : n; }
  /** Touches qui donneraient un nombre négatif ou en notation scientifique : ignorées. */
  blockSign(e: KeyboardEvent): void {
    if (e.key === '-' || e.key === '+' || e.key === 'e' || e.key === 'E') e.preventDefault();
  }


  readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { key: 'mois',    label: t('SUBCONTRACTING.SIT.COL.MOIS'), type: 'custom', sortable: true, sortAccessor: r => { const x = r['_raw'] as StSituationDto | null; return x ? (x.dateDebut ?? x.periode) : '9999'; } },
      ...(this.byLines() ? [] : [{ key: 'pct', label: t('SUBCONTRACTING.SIT.COL.PCT'), type: 'custom', align: 'right', sortable: true,
        sortAccessor: (r: TableRow) => (r['_raw'] as StSituationDto | null)?.pctAvancement ?? 0 } as TableColumn]),
      { key: 'initial', label: t('SUBCONTRACTING.SIT.COL.INITIAL'), type: 'custom', align: 'right', sortable: true,
        sortAccessor: r => (r['_raw'] as StSituationDto | null)?.montantInitial ?? 0 },
      { key: 'mode',    label: t('SUBCONTRACTING.SIT.COL.MODE'), type: 'text', sortable: true },
      { key: 'valide',  label: t('SUBCONTRACTING.SIT.COL.VALIDE'), type: 'text', align: 'right', sortable: true,
        sortAccessor: r => (r['_raw'] as StSituationDto).montantValide ?? 0 },
      { key: 'statut',  label: t('SUBCONTRACTING.SIT.COL.STATUT'), type: 'custom', sortable: true,
        sortAccessor: r => (r['_raw'] as StSituationDto).statut },
      // Actions : menu « ⋮ » (ou ✓ / ✕ sur la ligne en saisie).
      { key: '_menu', label: '', type: 'custom', align: 'right', width: '5.5rem' },
    ];
  });

  readonly rows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const dev = this.ordre().devise;
    const inl = this.inline();
    const draft: TableRow[] = inl && !inl.situation
      ? [{ id: -1, mois: '', pct: '', initial: '', mode: '—', valide: '—', statut: '', _raw: null, _edit: true }] : [];
    return [...draft, ...this.situations().map(s => ({
      id: s.id,
      _edit: !!inl?.situation && inl.situation.id === s.id,
      mois: situationPeriodLabel(s)
        + (this.byLines() && s.pctAvancement != null ? ' · ' + fmtPct(s.pctAvancement, 2) : ''),
      pct: s.pctAvancement != null ? fmtPct(s.pctAvancement, 2) : '—',
      initial: this.currency.transform(s.montantInitial, dev, s.periode),
      mode: (s.modeValidation ? this.translate.instant('SUBCONTRACTING.SIT.MODE.' + s.modeValidation) : '—')
        + (s.pctValide != null ? ` (${fmtPct(s.pctValide, 2)})` : ''),
      valide: this.currency.transform(s.montantValide, dev, s.periode),
      statut: s.statut,
      _raw: s,
    }))];
  });

  /** Actions de ligne de la lib, chacune visible selon le statut de la situation et les droits. */
  readonly actions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant('SUBCONTRACTING.SIT.ACTION.' + k);
    const sit = (r: TableRow) => r['_raw'] as StSituationDto;
    const st = (r: TableRow, ...xs: string[]) => xs.includes(sit(r).statut);
    const manage = () => this.manage(), can = () => this.canManage();
    const ed = (r: TableRow) => !!r['_edit'];
    // Ligne en saisie dans le tableau : seulement Enregistrer / Annuler.
    const inlineActions: TableAction[] = [
      { id: 'save-inline', icon: 'check', tooltip: this.translate.instant('SUBCONTRACTING.WF.ACTION.SAVE'),
        onClick: () => this.saveInline(), hidden: r => !ed(r),
        disabled: () => this.busy() || !this.hasPeriod() || this.pct == null },
      { id: 'cancel-inline', icon: 'close', tooltip: this.translate.instant('SUBCONTRACTING.WF.ACTION.CANCEL'),
        onClick: () => this.inline.set(null), hidden: r => !ed(r) },
    ];
    const rowActions: TableAction[] = [
      { id: 'edit-situation', icon: 'stylus', tooltip: t('EDIT'), onClick: r => this.openForm(sit(r)),
        hidden: r => !manage() || !st(r, 'BROUILLON', 'REFUSEE') },
      { id: 'submit-situation', icon: 'send', tooltip: t('SUBMIT'), onClick: r => this.submit(sit(r)),
        hidden: r => !manage() || !st(r, 'BROUILLON'), disabled: () => this.busy() },
      { id: 'correct-situation', icon: 'edit_note', tooltip: t('CORRECT'), onClick: r => this.correct(sit(r)),
        hidden: r => !manage() || !st(r, 'REFUSEE'), disabled: () => this.busy() },
      { id: 'invoice-situation', icon: 'receipt_long', tooltip: t('INVOICE'), onClick: r => this.open('invoice', sit(r)),
        hidden: r => !can() || !st(r, 'VALIDEE') },
      { id: 'replace-invoice-situation', icon: 'upload_file', tooltip: t('REPLACE_INVOICE'), onClick: r => this.open('invoice', sit(r)),
        hidden: r => !can() || !st(r, 'EN_ATTENTE_PAIEMENT') },
      { id: 'pay-situation', icon: 'payments', tooltip: t('PAY'), onClick: r => this.open('pay', sit(r)),
        hidden: r => !can() || !st(r, 'EN_ATTENTE_PAIEMENT') },
      { id: 'download-invoice', icon: 'download', tooltip: t('DOWNLOAD'), onClick: r => this.download(sit(r)),
        hidden: r => !sit(r).factureFileName },
      { id: 'versions-situation', icon: 'history', tooltip: t('VERSIONS'), onClick: r => this.open('versions', sit(r)),
        hidden: r => !sit(r).versions.length },
      { id: 'delete-situation', icon: 'delete', variant: 'danger', tooltip: t('DELETE'), onClick: r => this.open('delete', sit(r)),
        hidden: r => !manage() || !st(r, 'BROUILLON', 'REFUSEE') },
    ];
    return [...inlineActions, ...rowActions.map(a => ({ ...a, hidden: (r: TableRow) => ed(r) || !r['_raw'] || !!a.hidden?.(r) }))];
  });

  /** Menu « ⋮ » de chaque ligne (daf-action-menu) : les actions visibles de actions(), hors
   *  Enregistrer / Annuler de la saisie en ligne. Calculé une fois par ligne : même tableau
   *  d'entrées d'un rendu à l'autre tant que rien ne change. */
  readonly rowMenus = computed(() => {
    const defs = this.actions().filter(a => !a.id.endsWith('-inline'));
    return new Map(this.rows().map(r => [r['id'] as number, defs
      .filter(a => !a.hidden?.(r))
      .map(a => ({ id: a.id, icon: a.icon, label: a.tooltip ?? a.id, variant: a.variant,
                   disabled: !!a.disabled?.(r) }) satisfies ActionMenuItem)]));
  });

  onRowMenu(item: ActionMenuItem, row: TableRow): void {
    this.actions().find(a => a.id === item.id)?.onClick(row);
  }

  readonly tableConfig = computed<TableConfig>(() => ({
    showHeader: false,
    hoverable: true,
    rowId: r => r['id'] as number,
    emptyMessage: this.translate.instant('SUBCONTRACTING.SIT.EMPTY'),
  }));

  /** Ligne de total : montant initial (situations soumises ou au-delà), validé, payé — dans la
   *  devise d'affichage, chaque situation convertie au taux moyen de son mois (le payé, au mois du
   *  paiement) avant d'être additionnée, comme le P&L. Textes déjà formatés. */
  readonly totals = computed(() => {
    const l = this.situations();
    const dev = this.ordre().devise;
    const target = this.display.selectedCurrency();
    const sum = (xs: StSituationDto[], f: (s: StSituationDto) => number | null, at: (s: StSituationDto) => string) => {
      const r = sumInCurrency(this.rates, target, xs.map(s => ({ amount: Number(f(s)) || 0, currency: dev, at: at(s) }) satisfies DatedAmount));
      return this.currency.transform(r.amount, target, undefined, r.approximate);
    };
    return {
      initial: sum(l.filter(s => s.statut !== 'BROUILLON'), s => s.montantInitial, s => s.periode),
      valide: sum(l.filter(s => ['VALIDEE', 'EN_ATTENTE_PAIEMENT', 'PAYEE'].includes(s.statut)), s => s.montantValide, s => s.periode),
      paye: sum(l.filter(s => s.statut === 'PAYEE'), s => s.montantValide, s => s.datePaiement ?? s.periode),
    };
  });

  /** Date de paiement postérieure à aujourd'hui (refusée par le serveur). */
  payDateInFuture(): boolean { return !!this.payment.date && this.payment.date > this.today; }

  /** Rechargé à chaque nouvelle version du détail. */
  private readonly reload = effect(() => {
    const id = this.ordre().id;
    untracked(() => this.load(id));
  });

  // ── Pop-up régie / livrable : tableau Poste · Tarif · Quantité · Montant, total et repères budgétaires ──
  /** Montant d'une ligne (même arrondi que linesAmount et le serveur). */
  lineAmount(l: LineInput): number { return Math.round((Number(l.quantite) || 0) * l.tarif * 1000) / 1000; }

  /** Unité en clair, au singulier ou au pluriel : « 1 jour », « 4 heures », « 2 livrables ».
   *  Une unité saisie librement avant les listes Jour / Heure est gardée telle quelle (en minuscules). */
  unitLabel(l: LineInput, qty: number | null = 1): string {
    const plural = (Number(qty) || 0) > 1;
    const code = l.unite ?? (this.ordre().typeContrat === 'LIVRABLE' ? 'LIVRABLE' : null);
    if (code === 'JOUR' || code === 'HEURE' || code === 'LIVRABLE') {
      return this.translate.instant(`SUBCONTRACTING.SIT.UNIT.${code}_${plural ? 'OTHER' : 'ONE'}`);
    }
    return (code ?? '').toLowerCase();
  }

  /** « 650,00 € / jour ». */
  tarifLabel(l: LineInput): string {
    const u = this.unitLabel(l, 1);
    return fmtAmt(l.tarif, this.ordre().devise) + (u ? ' / ' + u : '');
  }

  /** Déjà validé sur les autres lignes (validées, en attente de paiement, payées) et reste du budget
   *  en vigueur après cette ligne. Le serveur refuse la validation au-delà du budget (RG-12). */
  budgetInfo(): { validated: number; remaining: number; over: number } {
    const d = this.dialog();
    const editedId = d?.kind === 'form' ? d.situation?.id : null;
    const validated = this.situations()
      .filter(s => s.id !== editedId && ['VALIDEE', 'EN_ATTENTE_PAIEMENT', 'PAYEE'].includes(s.statut))
      .reduce((sum, s) => sum + (Number(s.montantValide) || 0), 0);
    const remaining = Math.round(((Number(this.ordre().montantBudget) || 0) - validated - this.previewAmount()) * 1000) / 1000;
    return { validated, remaining, over: remaining < 0 ? -remaining : 0 };
  }

  /** Montant affiché pendant la saisie (le serveur recalcule à l'enregistrement). */
  previewAmount(): number {
    return this.byLines() ? linesAmount(this.lines) : forfaitAmount(this.ordre().montantBudget, this.pct);
  }

  openForm(s: StSituationDto | null): void {
    this.error.set(null);
    // Ligne existante : sa période ; nouvelle ligne : à choisir dans le calendrier.
    const from = s ? this.dates.dateOf(s.dateDebut ?? s.periode) : null;
    const to = s ? this.dates.dateOf(s.dateFin) : null;
    this.period = from && to ? [from, to] : [];
    this.pct = s?.pctAvancement ?? null;
    if (!this.byLines()) {
      this.amt = this.pct == null ? null : forfaitAmount(this.ordre().montantBudget, this.pct);
      this.dialog.set(null);
      this.inline.set({ situation: s });
      return;
    }
    const qty = new Map((s?.lignes ?? []).map(l => [l.tarifLigneId, l.quantite]));
    this.lines = this.tarifs().filter(t => t.isActive).map(t => ({
      tarifLigneId: t.id, libelle: t.libelle, unite: t.unite, tarif: t.tarif, quantite: qty.get(t.id) ?? null,
    }));
    this.dialog.set({ kind: 'form', situation: s });
  }

  open(kind: SitAction, s: StSituationDto): void {
    this.error.set(null);
    if (kind === 'invoice') {
      this.invoice = { numero: s.factureNumero ?? '', date: s.factureDate ?? this.today, montant: s.factureMontant };
      this.invoiceFiles.set([]);
    }
    if (kind === 'pay') this.payment = { date: this.today, reference: '' };
    this.dialog.set({ kind, situation: s });
  }

  /** Saisie du % : le montant suit (budget × %). */
  onPct(v: unknown): void {
    this.pct = this.optNum(v);
    this.amt = this.pct == null ? null : forfaitAmount(this.ordre().montantBudget, this.pct);
  }

  /** Saisie du montant : le % suit (montant ÷ budget, 4 décimales comme en base). */
  onAmt(v: unknown): void {
    this.amt = this.optNum(v);
    const b = Number(this.ordre().montantBudget) || 0;
    this.pct = this.amt == null || !b ? null : Math.round(this.amt / b * 1e6) / 1e4;
  }

  saveInline(): void {
    const inl = this.inline();
    if (!inl || !this.hasPeriod() || this.pct == null) return;
    const req: SaveStSituationRequest = { ...this.periodRequest(), pctAvancement: Number(this.pct) };
    this.run(inl.situation ? this.exec.updateSituation(inl.situation.id, req) : this.exec.createSituation(this.ordre().id, req));
  }

  saveForm(): void {
    const d = this.dialog();
    if (d?.kind !== 'form' || !this.hasPeriod()) return;
    const req: SaveStSituationRequest = this.byLines()
      ? { ...this.periodRequest(),
          lignes: this.lines.filter(l => Number(l.quantite) > 0)
                            .map(l => ({ tarifLigneId: l.tarifLigneId, quantite: Number(l.quantite) })) }
      : { ...this.periodRequest(), pctAvancement: Number(this.pct) };
    this.run(d.situation ? this.exec.updateSituation(d.situation.id, req) : this.exec.createSituation(this.ordre().id, req));
  }

  /** Bouton « Confirmer » : la facture exige un fichier valide, un numéro et une date. */
  canConfirm(): boolean {
    const d = this.dialog();
    if (d?.kind === 'pay') return !!this.payment.date && !this.payDateInFuture();
    if (d?.kind !== 'invoice') return true;
    return !!this.invoiceFiles().find(x => !x.error)?.file && !!this.invoice.numero.trim() && !!this.invoice.date;
  }

  submit(s: StSituationDto): void { this.run(this.exec.submitSituation(s.id)); }
  correct(s: StSituationDto): void { this.run(this.exec.correctSituation(s.id)); }

  confirm(): void {
    const d = this.dialog();
    if (!d || d.kind === 'form' || d.kind === 'versions') return;
    const s = d.situation;
    switch (d.kind) {
      case 'invoice': {
        const f = this.invoiceFiles().find(x => !x.error)?.file;
        if (!f || !this.invoice.numero.trim() || !this.invoice.date) return;
        const m = this.invoice.montant;
        return this.run(this.exec.attachInvoice(s.id, this.invoice.numero.trim(), this.invoice.date,
          m == null || String(m) === '' ? null : Number(m), f));
      }
      case 'pay':
        return this.run(this.exec.paySituation(s.id,
          { datePaiement: this.payment.date, referencePaiement: this.payment.reference.trim() || null }));
      case 'delete':
        return this.run(this.exec.deleteSituation(s.id));
    }
  }

  download(s: StSituationDto): void {
    this.exec.downloadInvoice(s.id).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = s.factureFileName ?? 'facture'; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
      },
      // 404 : corps blob illisible → message dédié plutôt que le texte générique.
      error: e => this.error.set((e as { status?: number })?.status === 404
        ? this.translate.instant('SUBCONTRACTING.SIT.NO_INVOICE')
        : stErrorText(this.translate, e)),
    });
  }

  /** Versions d'une situation (le dialogue « versions » porte toujours une situation). */
  /** Versions d'une situation, la plus récente (numéro le plus haut) en tête. */
  versionsOf(s: StSituationDto | null): StSituationVersionDto[] { return [...(s?.versions ?? [])].sort((a, b) => b.numero - a.numero); }

  /** Montant initial d'une version figée (JSON du serveur). */
  versionAmount(json: string): number | null {
    try { return (JSON.parse(json) as { montantInitial?: number }).montantInitial ?? null; } catch { return null; }
  }

  private run(obs: Observable<unknown>): void {
    this.busy.set(true);
    this.error.set(null);
    obs.subscribe({
      next: () => { this.busy.set(false); this.dialog.set(null); this.inline.set(null); this.refresh(); },
      error: e => { this.busy.set(false); this.error.set(stErrorText(this.translate, e)); },
    });
  }

  private load(id: number): void {
    this.exec.situations(id).subscribe({
      next: l => { if (this.ordre().id === id) this.situations.set(l); },
      error: e => this.error.set(stErrorText(this.translate, e)),
    });
    if (this.byLines()) {
      this.exec.tarifs(id).subscribe({
        next: t => { if (this.ordre().id === id) { this.tarifs.set(t); this.tarifsFor.set(id); } },
        error: e => { if (this.ordre().id === id) this.error.set(stErrorText(this.translate, e)); },
      });
    }
  }

  private refresh(): void {
    const id = this.ordre().id;
    this.wf.detail(id).subscribe({ next: d => this.changed.emit(d), error: () => this.load(id) });
  }
}
