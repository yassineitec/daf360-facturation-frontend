import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SelectComponent, SelectOption, StatusBadgeComponent } from '@khalilrebhiitec/daf360';
import { PermissionDirective } from '../../../shared/permission.directive';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyContextService } from '../../../core/currency-context.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { SubcontractingService } from '../../subcontracting/subcontracting.service';
import { StWorkflowService } from '../../subcontracting/st-workflow.service';
import { StContactService } from '../../subcontracting/st-contact.service';
import { OST_BADGE_VARIANT, ostBudgetText, ostRealizedText } from '../../subcontracting/subcontracting-display';
import { OstDetailPanelComponent } from '../../subcontracting/workflow/ost-detail-panel.component';
import {
  fmtPct, AffaireStKpiDto, OSTDto, OstDetailDto, SaveSousTraitanceRequest, SousTraitantDto, StContactDto, StTypeContrat,
} from '../../subcontracting/subcontracting.model';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Onglet « Sous-traitance » de la fiche affaire : KPI, tableau, création/modification de brouillon
 *  et panneau de détail (circuit, négociation, contrat, actions). */
@Component({
  selector: 'app-affaire-ost',
  imports: [FormsModule, DatePipe, TranslatePipe, StatusBadgeComponent, SelectComponent,
            PermissionDirective, DisplayCurrencyPipe, OstDetailPanelComponent],
  templateUrl: './affaire-ost.component.html',
  styleUrls: ['../../subcontracting/st-buttons.scss', './affaire-ost.component.scss'],
  providers: [DisplayCurrencyPipe],
})
export class AffaireOstComponent {
  affaireId        = input.required<number>();
  paysId           = input.required<number>();
  devise           = input<string>(inject(CurrencyContextService).defaultCurrency() ?? 'EUR');
  affaireStatut    = input<string>('');
  affaireDateDebut = input<string | null>(null);
  affaireDateFin   = input<string | null>(null);

  private readonly svc = inject(SubcontractingService);
  private readonly wf = inject(StWorkflowService);
  private readonly contactSvc = inject(StContactService);
  private readonly displayCurrency = inject(CurrencyDisplayService);
  private readonly currencyPipe = inject(DisplayCurrencyPipe);
  private readonly translate = inject(TranslateService);

  readonly String = String;
  readonly badge = OST_BADGE_VARIANT;
  readonly fmtPct = fmtPct;
  readonly ordres = signal<OSTDto[]>([]);
  readonly kpi = signal<AffaireStKpiDto | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly selected = signal<OstDetailDto | null>(null);

  // formulaire création / modification (brouillon)
  readonly formOpen = signal(false);
  readonly editingId = signal<number | null>(null);
  readonly stList = signal<SousTraitantDto[]>([]);
  readonly stOptions = computed<SelectOption[]>(() => this.stList().map(s => ({ value: String(s.id), label: s.name })));
  readonly types: StTypeContrat[] = ['FORFAIT', 'REGIE', 'LIVRABLE'];
  form: SaveSousTraitanceRequest = this.emptyForm();
  readonly formError = signal<string | null>(null);
  readonly saving = signal(false);

  // ── Contact du sous-traitant (V151), comme le contact client de l'assistant d'affaire ──
  /** Contacts actifs du sous-traitant choisi. */
  readonly stContacts = signal<StContactDto[]>([]);
  readonly loadingContacts = signal(false);
  readonly contactOptions = computed<SelectOption[]>(() => this.stContacts().map(c => ({
    value: String(c.id),
    label: [c.fullName, c.fonction].filter(Boolean).join(' · ')
      + (c.isPrimary ? ` (${this.translate.instant('SUBCONTRACTING.ST.CONTACTS.PRIMARY_BADGE')})` : ''),
  })));
  /** Sous-traitant dont `stContacts` est la liste : ignore une réponse périmée. */
  private contactsFor: number | null = null;

  readonly newContactOpen = signal(false);
  readonly savingContact = signal(false);
  readonly newContactError = signal<string | null>(null);
  newContact = { fullName: '', fonction: '', email: '', phone: '' };

  /** Budget retenu et réalisé dans la devise d'affichage, convertis par le serveur (mêmes helpers
   *  que la page Sous-traitance et le P&L). */
  ostBudget(o: OSTDto): string { return ostBudgetText(this.currencyPipe, o); }
  ostRealized(o: OSTDto): string { return ostRealizedText(this.currencyPipe, o); }

  /** RG-01/02 en direct ; le serveur revérifie. */
  dateError(): string | null {
    const f = this.form, s = this.affaireDateDebut(), e = this.affaireDateFin();
    if (f.dateDebut && f.dateFin && f.dateFin < f.dateDebut) return 'SUBCONTRACTING.WF.ERR.RG_ST_DATES_ORDER';
    if (s && f.dateDebut && f.dateDebut < s.slice(0, 10)) return 'SUBCONTRACTING.WF.ERR.RG_01';
    if (e && f.dateFin && f.dateFin > e.slice(0, 10)) return 'SUBCONTRACTING.WF.ERR.RG_02';
    return null;
  }

  /** Affaire + devise d'affichage de la dernière demande : changer de devise redemande la liste
   *  (montants convertis côté serveur). */
  private asked: string | null = null;
  private readonly reload = effect(() => {
    const key = `${this.affaireId()}|${this.displayCurrency.selectedCurrency()}`;
    untracked(() => { if (this.asked !== key) this.load(); });
  });

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    const currency = this.displayCurrency.selectedCurrency();
    const key = `${this.affaireId()}|${currency}`;
    this.asked = key;
    this.svc.listOSTByAffaire(this.affaireId(), currency).subscribe({
      next: r => {
        if (this.asked !== key) return;
        this.ordres.set(r.ordres); this.kpi.set(r.kpi); this.loading.set(false);
      },
      error: () => {
        if (this.asked !== key) return;
        this.error.set(this.translate.instant('SUBCONTRACTING.OST.ERROR_LOAD')); this.loading.set(false);
      },
    });
  }

  select(o: OSTDto): void {
    if (this.selected()?.ordre.id === o.id) { this.selected.set(null); return; }
    this.wf.detail(o.id).subscribe({
      next: d => this.selected.set(d),
      error: e => this.error.set(this.errorText(e)),
    });
  }

  onPanelChanged(d: OstDetailDto | null): void {
    this.selected.set(d);
    this.load();
  }

  openCreate(): void {
    this.editingId.set(null);
    this.form = this.emptyForm();
    this.resetContacts();
    this.openForm();
  }

  openEdit(d: OstDetailDto): void {
    const o = d.ordre;
    this.editingId.set(o.id);
    this.form = { sousTraitantId: o.sousTraitantId, titre: o.titre ?? '', perimetre: o.perimetre ?? '',
      dateDebut: o.dateDebut ?? '', dateFin: o.dateFin ?? '', typeContrat: o.typeContrat ?? 'FORFAIT',
      montantPropose: o.montantPropose ?? o.montantBudget, devise: o.devise, alerteDepassementPct: o.alerteDepassementPct,
      contactId: o.contactId ?? null };
    this.resetContacts();
    this.loadContacts(o.sousTraitantId, false);
    this.openForm();
  }

  /** Changer de sous-traitant invalide le contact choisi : ceux du précédent ne lui appartiennent pas. */
  onStSelect(values: string[]): void {
    const id = values[0] ? Number(values[0]) : 0;
    if (id === this.form.sousTraitantId) return;
    this.form.sousTraitantId = id;
    this.form.contactId = null;
    this.resetContacts();
    if (id) this.loadContacts(id, true);
  }

  onContactSelect(values: string[]): void { this.form.contactId = values[0] ? Number(values[0]) : null; }

  /**
   * Contacts actifs du sous-traitant. `preselect` : à la création, le contact principal est
   * proposé d'office ; un sous-traitant sans contact ouvre directement la saisie rapide (rien à
   * choisir, un clic de plus serait inutile).
   */
  loadContacts(stId: number, preselect: boolean): void {
    this.contactsFor = stId;
    this.loadingContacts.set(true);
    this.contactSvc.list(stId).subscribe({
      next: list => {
        if (this.contactsFor !== stId) return;
        this.stContacts.set(list);
        this.loadingContacts.set(false);
        if (preselect && this.form.contactId == null) {
          this.form.contactId = list.find(c => c.isPrimary)?.id ?? list[0]?.id ?? null;
        }
        if (!list.length) this.newContactOpen.set(true);
      },
      error: e => {
        if (this.contactsFor !== stId) return;
        this.loadingContacts.set(false);
        this.formError.set(this.errorText(e));
      },
    });
  }

  newContactValid(): boolean {
    const c = this.newContact;
    return !!c.fullName.trim() && (!c.email.trim() || EMAIL_RE.test(c.email.trim()));
  }

  /** Saisie rapide d'un contact sans quitter le formulaire ; il est aussitôt sélectionné. */
  saveNewContact(): void {
    const stId = this.form.sousTraitantId;
    if (!stId || !this.newContactValid()) return;
    const c = this.newContact;
    this.savingContact.set(true);
    this.newContactError.set(null);
    this.contactSvc.create(stId, {
      fullName: c.fullName.trim(), fonction: c.fonction.trim() || null,
      email: c.email.trim() || null, phone: c.phone.trim() || null, isPrimary: null, notes: null,
    }).subscribe({
      next: created => {
        this.savingContact.set(false);
        if (this.form.sousTraitantId !== stId) return;
        this.stContacts.update(l => [...l.map(x => created.isPrimary ? { ...x, isPrimary: false } : x), created]);
        this.form.contactId = created.id;
        this.newContactOpen.set(false);
        this.newContact = { fullName: '', fonction: '', email: '', phone: '' };
      },
      error: e => { this.savingContact.set(false); this.newContactError.set(this.errorText(e)); },
    });
  }

  private resetContacts(): void {
    this.contactsFor = null;
    this.stContacts.set([]);
    this.loadingContacts.set(false);
    this.newContactOpen.set(false);
    this.newContactError.set(null);
    this.newContact = { fullName: '', fonction: '', email: '', phone: '' };
  }

  save(): void {
    if (this.dateError()) return;
    this.saving.set(true);
    this.formError.set(null);
    const id = this.editingId();
    const req: SaveSousTraitanceRequest = { ...this.form, montantPropose: Number(this.form.montantPropose) };
    (id ? this.wf.update(id, req) : this.wf.create(this.affaireId(), req)).subscribe({
      next: d => { this.saving.set(false); this.formOpen.set(false); this.selected.set(d); this.load(); },
      error: e => { this.saving.set(false); this.formError.set(this.errorText(e)); },
    });
  }

  /** 422 → libellé de la règle (`rule`) s'il existe, sinon `detail` ; 403 → accès refusé. */
  private errorText(e: unknown): string {
    const { key, detail } = StWorkflowService.errorKey(e);
    const t = key ? this.translate.instant(key) : null;
    if (t && t !== key) return t;
    if ((e as { status?: number })?.status === 403) return this.translate.instant('ERRORS.FORBIDDEN');
    return detail || this.translate.instant('ERRORS.SERVER');
  }

  private openForm(): void {
    this.formError.set(null);
    this.formOpen.set(true);
    if (!this.stList().length) this.svc.listSousTraitantsForAffaire(this.affaireId()).subscribe({ next: l => this.stList.set(l), error: e => this.formError.set((e as { error?: { detail?: string } })?.error?.detail ?? null) });
  }

  private emptyForm(): SaveSousTraitanceRequest {
    return { sousTraitantId: 0, titre: '', perimetre: '', dateDebut: '', dateFin: '', typeContrat: 'FORFAIT',
             montantPropose: 0, devise: this.devise(), alerteDepassementPct: 10, contactId: null };
  }
}
