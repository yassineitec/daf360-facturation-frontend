import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { signal } from '@angular/core';
import { OstDetailPanelComponent } from './ost-detail-panel.component';
import { UserStore } from '../../../core/user.store';
import { OstDetailDto } from '../subcontracting.model';

function detail(statut: string, actionableStepId: number | null = null): OstDetailDto {
  return {
    ordre: { id: 7, affaireId: 25, sousTraitantId: 3, sousTraitantName: 'Acme', referenceOst: 'OST-AFF-1-001',
      perimetre: 'Voirie', montantBudget: 3500, montantRealise: 0, devise: 'TND', statut,
      alerteDepassementPct: 10, createdBy: 42, createdAt: '2026-12-11T10:00:00Z',
      montantBudgetAffaireCcy: 3500, montantRealiseAffaireCcy: 0, convertedCurrency: 'TND', fxApproximate: false,
      titre: 'Lot VRD', dateDebut: '2026-02-01', dateFin: '2026-06-30', typeContrat: 'FORFAIT',
      montantPropose: 3300, montantValide: 3300, currentStepLabel: null } as any,
    circuits: actionableStepId == null ? [] : [{
      id: 500, phase: 'INITIALE', montant: 3300, devise: 'TND', montantEur: 1000, statut: 'EN_COURS',
      startedAt: '2026-12-11T10:00:00Z', closedAt: null,
      steps: [{ id: actionableStepId, stepOrder: 1, roleCode: 'DAF', statut: 'EN_ATTENTE', acteurId: null,
        acteurName: null, actedAt: null, commentaire: null, noRecipient: false }],
    }],
    propositions: [], contrat: null, actionableStepId,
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
  const has = (el: HTMLElement, action: string) => !!el.querySelector(`[data-action="${action}"]`);

  it('brouillon : soumettre et supprimer', () => {
    const el = render(detail('BROUILLON'));
    expect(has(el, 'submit')).toBe(true);
    expect(has(el, 'delete')).toBe(true);
    expect(has(el, 'approve')).toBe(false);
  });

  it('en validation : boutons de décision seulement pour l\'étape actionnable', () => {
    expect(has(render(detail('VALIDATION_INITIALE', null)), 'approve')).toBe(false);
    const el = render(detail('VALIDATION_INITIALE', 1000));
    expect(has(el, 'approve')).toBe(true);
    expect(has(el, 'reject')).toBe(true);
  });

  it('négociation : saisie des propositions', () => {
    const el = render(detail('EN_NEGOCIATION'));
    expect(has(el, 'st-reply')).toBe(true);
    expect(has(el, 'arx-counter')).toBe(true);
    expect(has(el, 'refuse-def')).toBe(true);
  });

  it('contrat en attente : formulaire de contrat', () => {
    expect(has(render(detail('CONTRAT_EN_ATTENTE')), 'attach')).toBe(true);
  });

  it('active : suspendre et clôturer', () => {
    const el = render(detail('ACTIVE'));
    expect(has(el, 'suspend')).toBe(true);
    expect(has(el, 'close')).toBe(true);
  });

  it('coûts : section visible pour ACTIVE, masquée en négociation', () => {
    const active = render(detail('ACTIVE'));
    expect(!!active.querySelector('[data-section="couts"]')).toBe(true);
    expect(has(active, 'add-cout')).toBe(true);
    expect(has(active, 'link-invoice')).toBe(true);
    expect(!!render(detail('EN_NEGOCIATION')).querySelector('[data-section="couts"]')).toBe(false);
  });

  it('coûts : consultation seule pour SUSPENDUE', () => {
    const el = render(detail('SUSPENDUE'));
    expect(!!el.querySelector('[data-section="couts"]')).toBe(true);
    expect(has(el, 'add-cout')).toBe(false);
  });

  it('exécution : budget pour une sous-traitance active, paramétrage seulement en régie / livrable', () => {
    const forfait = render(detail('ACTIVE'));
    expect(!!forfait.querySelector('[data-section="budget"]')).toBe(true);
    expect(!!forfait.querySelector('[data-section="tarifs"]')).toBe(false);

    const regie = detail('ACTIVE');
    regie.ordre.typeContrat = 'REGIE';
    const el = render(regie);
    expect(!!el.querySelector('[data-section="tarifs"]')).toBe(true);
    expect(has(el, 'add-tarif')).toBe(true);

    expect(!!render(detail('EN_NEGOCIATION')).querySelector('[data-section="budget"]')).toBe(false);
  });

  it('situations : section visible dès que la sous-traitance est engagée', () => {
    expect(!!render(detail('ACTIVE')).querySelector('[data-section="situations"]')).toBe(true);
    expect(!!render(detail('CLOTUREE')).querySelector('[data-section="situations"]')).toBe(true);
    expect(!!render(detail('BROUILLON')).querySelector('[data-section="situations"]')).toBe(false);
  });

  it('avenants : section et bouton pour une sous-traitance active ou suspendue', () => {
    const el = render(detail('ACTIVE'));
    expect(!!el.querySelector('[data-section="avenants"]')).toBe(true);
    expect(has(el, 'new-avenant')).toBe(true);
    expect(has(render(detail('CLOTUREE')), 'new-avenant')).toBe(false);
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
    const el = render(detail('BROUILLON'));
    expect(has(el, 'submit')).toBe(false);
    perms.set(['FACT_MANAGE_ST']);
  });
});
