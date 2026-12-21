import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { OstSituationsSectionComponent } from './ost-situations-section.component';
import { OSTDto, StSituationDto, StSituationStatut, StStatut } from '../subcontracting.model';
import { environment } from '../../../../environments/environment';

const base = `${environment.factApiUrl}/api/fact`;

function ordre(statut: StStatut, typeContrat: 'FORFAIT' | 'REGIE' = 'FORFAIT'): OSTDto {
  return { id: 7, affaireId: 25, sousTraitantId: 3, sousTraitantName: 'Acme', referenceOst: 'OST-1', perimetre: 'x',
    montantBudget: 3500, montantRealise: 0, montantBudgetAffaireCcy: 3500, montantRealiseAffaireCcy: 0, devise: 'TND',
    statut, alerteDepassementPct: 10, createdBy: 42, createdAt: '2026-12-11T10:00:00Z', titre: 'Lot', dateDebut: null,
    dateFin: null, typeContrat, montantPropose: 3500, montantValide: 3500, currentStepLabel: null };
}

function sit(id: number, statut: StSituationStatut, extra: Partial<StSituationDto> = {}): StSituationDto {
  return { id, ordreId: 7, periode: '2026-11-01', dateDebut: '2026-11-01', dateFin: '2026-11-30', statut, pctAvancement: 10, montantInitial: 350,
    modeValidation: null, pctValide: null, montantValide: null, motifRefus: null, budgetReference: null,
    factureNumero: null, factureDate: null, factureMontant: null, factureFileName: null, datePaiement: null,
    referencePaiement: null, validatedByName: null, validatedAt: null, createdByName: null,
    createdAt: '2026-12-01T10:00:00', version: 0, lignes: [], versions: [], ...extra };
}

describe('OstSituationsSectionComponent', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [OstSituationsSectionComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  function render(o: OSTDto, rows: StSituationDto[], canManage = true) {
    const f = TestBed.createComponent(OstSituationsSectionComponent);
    f.componentRef.setInput('ordre', o);
    f.componentRef.setInput('canManage', canManage);
    f.detectChanges();
    http.expectOne(`${base}/ordres-st/7/situations`).flush(rows);
    if (o.typeContrat === 'REGIE') http.expectOne(`${base}/ordres-st/7/tarifs`).flush([]);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  }
  type Comp = OstSituationsSectionComponent;
  /** Actions de la lib visibles sur la ligne d'une situation (config.actions + hidden). */
  // Actions de ligne : entrées du menu « ⋮ » de la ligne.
  const has = (c: Comp, id: number, action: string) =>
    (c.rowMenus().get(id) ?? []).some(i => i.id === action);
  const hasButton = (el: HTMLElement, action: string) => !!el.querySelector(`[data-action="${action}"]`);

  it('actions par statut sur une sous-traitance active', () => {
    const { f, el } = render(ordre('ACTIVE'), [
      sit(1, 'BROUILLON'), sit(2, 'EN_VALIDATION'),
      sit(3, 'EN_ATTENTE_PAIEMENT', { factureNumero: 'F-1', factureFileName: 'f.pdf' }),
      sit(4, 'REFUSEE', { motifRefus: 'non' })]);
    const c = f.componentInstance;
    expect(hasButton(el, 'new-situation')).toBe(true);
    expect(has(c, 1, 'submit-situation')).toBe(true);
    expect(has(c, 1, 'delete-situation')).toBe(true);
    // Valider / refuser : uniquement dans /finance/cost/approval?tab=subcontracting.
    expect(has(c, 2, 'validate-situation')).toBe(false);
    expect(has(c, 2, 'refuse-situation')).toBe(false);
    expect(has(c, 2, 'submit-situation')).toBe(false);
    expect(has(c, 3, 'pay-situation')).toBe(true);
    expect(has(c, 3, 'download-invoice')).toBe(true);
    expect(has(c, 4, 'correct-situation')).toBe(true);
  });

  it('sous-traitance suspendue : lecture seule, sauf facture et paiement', () => {
    const { f, el } = render(ordre('SUSPENDUE'), [sit(1, 'BROUILLON'), sit(3, 'VALIDEE')]);
    const c = f.componentInstance;
    expect(hasButton(el, 'new-situation')).toBe(false);
    expect(has(c, 1, 'submit-situation')).toBe(false);
    expect(has(c, 3, 'invoice-situation')).toBe(true);
  });

  it('ligne de total : initial soumis, validé, payé', () => {
    const { f, el } = render(ordre('ACTIVE'), [
      sit(1, 'BROUILLON', { montantInitial: 100 }),
      sit(2, 'VALIDEE', { montantInitial: 400, montantValide: 380 }),
      sit(3, 'PAYEE', { montantInitial: 500, montantValide: 500 })]);
    // Textes formatés dans la devise d'affichage (chaque situation au taux de son mois).
    const t = f.componentInstance.totals();
    expect(t.initial.replace(/\s/g, '')).toContain('900');
    expect(t.valide.replace(/\s/g, '')).toContain('880');
    expect(t.paye.replace(/\s/g, '')).toContain('500');
    expect(!!el.querySelector('[data-totals]')).toBe(true);
  });

  it('paiement : date future refusée', () => {
    const { f } = render(ordre('ACTIVE'), [sit(3, 'EN_ATTENTE_PAIEMENT')]);
    const c = f.componentInstance;
    c.open('pay', sit(3, 'EN_ATTENTE_PAIEMENT'));
    c.payment.date = '2999-01-01';
    expect(c.canConfirm()).toBe(false);
    c.payment.date = c.today;
    expect(c.canConfirm()).toBe(true);
  });

  it('aperçu du montant au forfait : budget × %', () => {
    const { f } = render(ordre('ACTIVE'), []);
    const c = f.componentInstance;
    c.openForm(null);
    c.pct = 12.5;
    expect(c.previewAmount()).toBe(437.5);
  });

  it('régie : « Nouvelle situation » désactivée tant que le paramétrage n’est pas chargé', () => {
    const f = TestBed.createComponent(OstSituationsSectionComponent);
    f.componentRef.setInput('ordre', ordre('ACTIVE', 'REGIE'));
    f.componentRef.setInput('canManage', true);
    f.detectChanges();
    http.expectOne(`${base}/ordres-st/7/situations`).flush([]);
    f.detectChanges();
    const btn = () => (f.nativeElement as HTMLElement).querySelector('[data-action="new-situation"] button') as HTMLButtonElement;
    expect(btn().disabled).toBe(true);
    http.expectOne(`${base}/ordres-st/7/tarifs`).flush([]);
    f.detectChanges();
    expect(btn().disabled).toBe(false);
  });

  it('facture : « Confirmer » désactivé sans fichier ni numéro', () => {
    const { f, el } = render(ordre('ACTIVE'), [sit(3, 'VALIDEE')]);
    const c = f.componentInstance;
    c.open('invoice', sit(3, 'VALIDEE'));
    f.detectChanges();
    const confirmBtn = () => el.querySelector('[data-action="confirm-situation"] button') as HTMLButtonElement;
    expect(confirmBtn().disabled).toBe(true);
    c.invoice.numero = 'F-9';
    c.invoiceFiles.set([{ file: new File(['x'], 'f.pdf'), name: 'f.pdf', size: 1, type: 'application/pdf' }]);
    f.detectChanges();
    expect(confirmBtn().disabled).toBe(false);
  });

  it('téléchargement de facture en 404 : message « aucune facture »', () => {
    const { f } = render(ordre('ACTIVE'), []);
    const c = f.componentInstance;
    c.download(sit(3, 'EN_ATTENTE_PAIEMENT', { factureFileName: 'f.pdf' }));
    http.expectOne(`${base}/situations-st/3/facture`).flush(new Blob(['']), { status: 404, statusText: 'Not Found' });
    expect(c.error()).toBe('SUBCONTRACTING.SIT.NO_INVOICE');
  });
});
