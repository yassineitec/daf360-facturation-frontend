import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { AffaireOstComponent } from './affaire-ost.component';
import { UserStore } from '../../../core/user.store';
import { CurrencyContextService } from '../../../core/currency-context.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { SubcontractingService } from '../../subcontracting/subcontracting.service';
import { StWorkflowService } from '../../subcontracting/st-workflow.service';
import { StContactService } from '../../subcontracting/st-contact.service';
import { OSTDto, OstDetailDto } from '../../subcontracting/subcontracting.model';

const ordre = (currentStepLabel: string | null) => ({
  id: 7, affaireId: 25, sousTraitantId: 3, sousTraitantName: 'Acme', referenceOst: 'OST-AFF-1-001', perimetre: 'Voirie',
  montantBudget: 3300, montantRealise: 0, montantBudgetAffaireCcy: 3300, montantRealiseAffaireCcy: 0, devise: 'TND',
  statut: 'EN_NEGOCIATION', alerteDepassementPct: 10, createdBy: 42, createdAt: '2026-12-11T10:00:00Z', titre: 'Lot VRD',
  dateDebut: '2026-02-01', dateFin: '2026-06-30', typeContrat: 'FORFAIT', montantPropose: 3300, montantValide: null,
  currentStepLabel,
}) as OSTDto;

const detailOf = (o: OSTDto): OstDetailDto => ({ ordre: o, circuits: [], tours: [], contrat: null, actionableStepId: null });

describe('AffaireOstComponent', () => {
  const wf = { create: vi.fn(() => of(detailOf({ ...ordre('TOUR:0'), montantPropose: null }))),
               update: vi.fn(() => of(detailOf(ordre('TOUR:1')))) };
  beforeEach(() => {
    wf.create.mockClear(); wf.update.mockClear();
    TestBed.configureTestingModule({
      imports: [AffaireOstComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService(),
        { provide: UserStore, useValue: { user: signal({ userId: 42 }), permissions: signal(['FACT_MANAGE_ST']),
          hasPermission: () => true } },
        { provide: CurrencyContextService, useValue: { defaultCurrency: () => 'TND' } },
        { provide: CurrencyDisplayService, useValue: { selectedCurrency: signal('TND') } },
        { provide: CurrencyRateService, useValue: { convert: (v: number) => v, needsFallbackRate: () => false } },
        { provide: SubcontractingService, useValue: {
          listOSTByAffaire: () => of({ ordres: [ordre('TOUR:2'), { ...ordre('DAF (1/2)'), id: 8 }, { ...ordre('TOUR:0'), id: 9 }],
            kpi: { count: 2, totalRetenu: 0, totalRealise: 0, partBudgetPct: null, currency: 'TND' } }),
          listSousTraitantsForAffaire: () => of([]) } },
        { provide: StWorkflowService, useValue: wf },
        { provide: StContactService, useValue: { list: () => of([]) } },
      ],
    });
    const t = TestBed.inject(TranslateService);
    t.setTranslation('fr', { SUBCONTRACTING: {
      NEGO: { STEP: 'Tour {{n}} en cours', CREATE_AND_START: 'Créer et lancer la négociation',
              WAITING_REQUEST: 'En attente de la demande du sous-traitant' },
      WF: { ACTION: { SAVE: 'Enregistrer' } } } });
    t.use('fr');
  });

  function create() {
    const f = TestBed.createComponent(AffaireOstComponent);
    f.componentRef.setInput('affaireId', 25);
    f.componentRef.setInput('paysId', 179);
    f.componentRef.setInput('affaireStatut', 'EN_COURS');
    f.detectChanges();
    return f;
  }

  it('colonne étape : « TOUR:n » traduit, autre libellé inchangé', () => {
    const rows = create().componentInstance.rows();
    expect(rows.find(r => r['id'] === 7)?.['step']).toBe('Tour 2 en cours');
    expect(rows.find(r => r['id'] === 8)?.['step']).toBe('DAF (1/2)');
    expect(rows.find(r => r['id'] === 9)?.['step']).toBe('En attente de la demande du sous-traitant');
  });

  it('bouton du formulaire : « Créer et lancer la négociation » en création, « Enregistrer » en modification', () => {
    const f = create();
    // Bouton principal du pied de la modale de la lib (formButtons()).
    const label = () => f.componentInstance.formButtons()[1]?.label;
    f.componentInstance.openCreate();
    f.detectChanges();
    expect(label()).toContain('Créer et lancer la négociation');

    f.componentInstance.openEdit({ ordre: ordre('TOUR:1'), circuits: [], tours: [], contrat: null, actionableStepId: null } as OstDetailDto);
    f.detectChanges();
    expect(label()).toContain('Enregistrer');
  });

  it('création sans montant : autorisée, envoie montantPropose null', () => {
    const c = create().componentInstance;
    c.openCreate();
    Object.assign(c.form, { sousTraitantId: 3, titre: 'Lot VRD', perimetre: 'Voirie', dateDebut: '2026-02-01', dateFin: '2026-06-30' });
    expect(c.formValid()).toBe(true);
    c.save();
    expect(wf.create).toHaveBeenCalledWith(25, expect.objectContaining({ montantPropose: null }));
  });

  it('création avec montant demandé : envoyé ; modification : montant jamais renvoyé', () => {
    const c = create().componentInstance;
    c.openCreate();
    Object.assign(c.form, { sousTraitantId: 3, titre: 'Lot VRD', perimetre: 'Voirie', dateDebut: '2026-02-01',
      dateFin: '2026-06-30', montantPropose: 6000 });
    c.save();
    expect(wf.create).toHaveBeenCalledWith(25, expect.objectContaining({ montantPropose: 6000 }));

    c.openEdit(detailOf(ordre('TOUR:1')));
    c.save();
    expect(wf.update).toHaveBeenCalledWith(7, expect.objectContaining({ montantPropose: null }));
  });
});
