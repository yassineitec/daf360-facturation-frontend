import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { StWorkflowService } from '../st-workflow.service';
import { OstDetailPanelComponent } from './ost-detail-panel.component';
import { UserStore } from '../../../core/user.store';
import { OstDetailDto, StNegociationTourDto } from '../subcontracting.model';

function detail(statut: string, actionableStepId: number | null = null, tours: StNegociationTourDto[] = []): OstDetailDto {
  return {
    ordre: { id: 7, affaireId: 25, sousTraitantId: 3, sousTraitantName: 'Acme', referenceOst: 'OST-AFF-1-001',
      perimetre: 'Voirie', montantBudget: 3500, montantRealise: 0, devise: 'TND', statut,
      alerteDepassementPct: 10, createdBy: 42, createdAt: '2026-12-11T10:00:00Z',
      montantBudgetAffaireCcy: 3500, montantRealiseAffaireCcy: 0, convertedCurrency: 'TND', fxApproximate: false,
      titre: 'Lot VRD', dateDebut: '2026-02-01', dateFin: '2026-06-30', typeContrat: 'FORFAIT',
      montantPropose: 3300, montantValide: 3300, currentStepLabel: null } as any,
    circuits: actionableStepId == null ? [] : [{
      id: 500, phase: 'FINALE', montant: 3300, devise: 'TND', montantEur: 1000, statut: 'EN_COURS',
      startedAt: '2026-12-11T10:00:00Z', closedAt: null,
      steps: [{ id: actionableStepId, stepOrder: 1, roleCode: 'DAF', statut: 'EN_ATTENTE', acteurId: null,
        acteurName: null, actedAt: null, commentaire: null, noRecipient: false }],
    }],
    tours, contrat: null, actionableStepId,
  };
}

describe('OstDetailPanelComponent', () => {
  const perms = signal<string[]>(['FACT_MANAGE_ST']);
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [OstDetailPanelComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService(),
        { provide: UserStore, useValue: { user: signal({ userId: 42 }), permissions: perms,
          hasPermission: (c: string) => perms().includes(c) } }],
    });
  });

  function render(d: OstDetailDto) {
    const f = TestBed.createComponent(OstDetailPanelComponent);
    f.componentRef.setInput('detail', d);
    f.detectChanges();
    return (f.nativeElement as HTMLElement);
  }
  // Une action est soit un bouton (data-action), soit une entrée du menu ⋮ de la carte (data-menu).
  const has = (el: HTMLElement, action: string) => !!el.querySelector(`[data-action="${action}"]`)
    || (el.querySelector('[data-menu]')?.getAttribute('data-menu') ?? '').split(' ').includes(action);

  it('en négociation sans réponse : modifier et supprimer, pas de soumission', () => {
    const el = render(detail('EN_NEGOCIATION'));
    expect(has(el, 'edit')).toBe(true);
    expect(has(el, 'delete')).toBe(true);
    expect(has(el, 'submit')).toBe(false);
    expect(has(el, 'approve')).toBe(false);
    expect(!!el.querySelector('app-ost-negociation-section')).toBe(true);
  });

  it('en négociation avec une réponse du sous-traitant : modifier mais plus supprimer', () => {
    const answered: StNegociationTourDto = { id: 1, numero: 1, initiateur: 'SOUS_TRAITANT', offreMontant: 3300, offreDate: '2026-12-11', offreCanal: null,
      offreCommentaire: null, offreParName: null, offreAt: '2026-12-11T10:00:00', reponse: 'CONTRE_PROPOSE', contreMontant: 3600,
      reponseDate: '2026-12-12', reponseCanal: 'EMAIL', reponseCommentaire: null, reponseParName: null, reponseAt: '2026-12-12T10:00:00',
      decision: null, decisionCommentaire: null, decisionParName: null, decisionAt: null, issue: 'EN_COURS', montantRetenu: null };
    const el = render(detail('EN_NEGOCIATION', null, [answered]));
    expect(has(el, 'edit')).toBe(true);
    expect(has(el, 'delete')).toBe(false);
  });

  it('libellé d\'étape « TOUR:n » traduit', () => {
    const t = TestBed.inject(TranslateService);
    t.setTranslation('fr', { SUBCONTRACTING: { NEGO: { STEP: 'Tour {{n}} en cours' } } });
    t.use('fr');
    const d = detail('EN_NEGOCIATION');
    d.ordre.currentStepLabel = 'TOUR:2';
    expect(render(d).textContent).toContain('Tour 2 en cours');
  });

  it('sans tour : « TOUR:0 » = attente de la demande, montant demandé « — »', () => {
    const t = TestBed.inject(TranslateService);
    t.setTranslation('fr', { SUBCONTRACTING: { NEGO: { WAITING_REQUEST: 'En attente de la demande du sous-traitant' } } });
    t.use('fr');
    const d = detail('EN_NEGOCIATION');
    d.ordre.currentStepLabel = 'TOUR:0';
    d.ordre.montantPropose = null;
    const el = render(d);
    expect(el.querySelector('[data-progress]')?.textContent).toContain('En attente de la demande du sous-traitant');
    expect(!!el.querySelector('[data-action="first-request"]')).toBe(true);
  });

  it('en validation : boutons de décision seulement pour l\'étape actionnable', () => {
    expect(has(render(detail('VALIDATION_FINALE', null)), 'approve')).toBe(false);
    const el = render(detail('VALIDATION_FINALE', 1000));
    expect(has(el, 'approve')).toBe(true);
    expect(has(el, 'reject')).toBe(true);
  });

  it('négociation : section des tours, plus de propositions ni de refus définitif', () => {
    const el = render(detail('EN_NEGOCIATION'));
    expect(!!el.querySelector('[data-section="negociation"]')).toBe(true);
    expect(has(el, 'refuse-def')).toBe(false);
    expect(has(el, 'st-reply')).toBe(false);
    expect(has(el, 'arx-counter')).toBe(false);
  });

  it('contrat en attente : formulaire de contrat', () => {
    expect(has(render(detail('CONTRAT_EN_ATTENTE')), 'attach')).toBe(true);
  });

  it('active : suspendre et clôturer', () => {
    const el = render(detail('ACTIVE'));
    expect(has(el, 'suspend')).toBe(true);
    expect(has(el, 'close')).toBe(true);
  });

  it('avenants et coûts réalisés : retirés de la fiche affaire', () => {
    const el = render(detail('ACTIVE'));
    expect(!!el.querySelector('[data-section="avenants"]')).toBe(false);
    expect(!!el.querySelector('[data-section="couts"]')).toBe(false);
  });

  /** Ouvre un onglet d'exécution (daf-tabs) et renvoie le panneau rendu. */
  function renderTab(d: OstDetailDto, tab?: string) {
    const f = TestBed.createComponent(OstDetailPanelComponent);
    f.componentRef.setInput('detail', d);
    f.detectChanges();
    if (tab) { f.componentInstance.execTab.set(tab); f.detectChanges(); }
    return { el: f.nativeElement as HTMLElement, tabs: f.componentInstance.execTabs().map(t => t.id) };
  }

  it('exécution : onglet situations, paramétrage seulement en régie / livrable', () => {
    const forfait = renderTab(detail('ACTIVE'));
    expect(forfait.tabs).toEqual(['situations']);

    const regie = detail('ACTIVE');
    regie.ordre.typeContrat = 'REGIE';
    const r = renderTab(regie, 'tarifs');
    expect(r.tabs).toEqual(['tarifs', 'situations']);
    expect(!!r.el.querySelector('[data-section="tarifs"]')).toBe(true);
    expect(has(r.el, 'add-tarif')).toBe(true);

    expect(renderTab(detail('EN_NEGOCIATION')).tabs).toEqual([]);
    expect(!!render(detail('EN_NEGOCIATION')).querySelector('[data-exec-tabs]')).toBe(false);
  });

  it('clôturée : onglet clôture en premier, situations consultables', () => {
    const c = renderTab(detail('CLOTUREE'));
    expect(c.tabs).toEqual(['cloture', 'situations']);
    expect(!!c.el.querySelector('[data-section="cloture"]')).toBe(true);
    expect(!!renderTab(detail('CLOTUREE'), 'situations').el.querySelector('[data-section="situations"]')).toBe(true);
  });

  it('refus d\'une proposition du sous-traitant (NEGOCIATION) : nouveau montant obligatoire, motif facultatif', () => {
    const t = TestBed.inject(TranslateService);
    t.setTranslation('fr', { SUBCONTRACTING: { NEGO: { CIRCUIT_TITLE: 'Validation de la proposition — tour {{n}}' } } });
    t.use('fr');
    const reject = vi.spyOn(TestBed.inject(StWorkflowService), 'reject').mockReturnValue(of(detail('EN_NEGOCIATION')));
    const d = detail('EN_NEGOCIATION', 1000);
    Object.assign(d.circuits[0], { phase: 'NEGOCIATION', tourId: 1, tourNumero: 2 });
    const f = TestBed.createComponent(OstDetailPanelComponent);
    f.componentRef.setInput('detail', d);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Validation de la proposition — tour 2');
    (el.querySelector('[data-action="reject"] button') as HTMLButtonElement).click();
    f.detectChanges();
    // Décision d'une étape de négociation : pop-up (app-daf-modal), rendue sous <body>.
    expect(document.querySelector('[data-field="new-amount"]')).not.toBeNull();
    f.componentInstance.confirm(); // Confirmer : pied de la pop-up de la lib
    f.detectChanges();
    expect(reject).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    f.componentInstance.newAmount = 5000;
    f.componentInstance.confirm(); // Confirmer : pied de la pop-up de la lib
    expect(reject).toHaveBeenCalledWith(7, 1000, null, 5000);
  });

  it('refus hors négociation : pas de nouveau montant, motif obligatoire', () => {
    const reject = vi.spyOn(TestBed.inject(StWorkflowService), 'reject').mockReturnValue(of(detail('VALIDATION_FINALE')));
    const f = TestBed.createComponent(OstDetailPanelComponent);
    f.componentRef.setInput('detail', detail('VALIDATION_FINALE', 1000));
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    (el.querySelector('[data-action="reject"] button') as HTMLButtonElement).click();
    f.detectChanges();
    // Pop-up de la lib, rendue sous <body>.
    expect(document.querySelector('[data-field="new-amount"]')).toBeNull();
    f.componentInstance.confirm();
    expect(reject).not.toHaveBeenCalled();
  });

  it("circuit d'avenant : libellé avec le numéro", () => {
    const t = TestBed.inject(TranslateService);
    t.setTranslation('fr', { SUBCONTRACTING: { WF: { PHASE: { AVENANT: 'Avenant' } }, AV: { NUMERO_SHORT: 'n°{{n}}' } } });
    t.use('fr');
    const f = TestBed.createComponent(OstDetailPanelComponent);
    f.componentRef.setInput('detail', detail('ACTIVE'));
    expect(f.componentInstance.circuitLabel({ id: 1, phase: 'AVENANT', montant: 4200, devise: 'TND', montantEur: 1270,
      statut: 'EN_COURS', startedAt: '', closedAt: null, steps: [], avenantId: 5, avenantNumero: 2 })).toBe('Avenant n°2');
  });

  it('sans FACT_MANAGE_ST : aucune action de gestion', () => {
    perms.set([]);
    const el = render(detail('EN_NEGOCIATION'));
    expect(has(el, 'submit')).toBe(false);
    expect(has(el, 'edit')).toBe(false);
    expect(has(el, 'delete')).toBe(false);
    perms.set(['FACT_MANAGE_ST']);
  });
});
