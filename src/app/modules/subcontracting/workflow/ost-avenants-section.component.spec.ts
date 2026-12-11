import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { OstAvenantsSectionComponent } from './ost-avenants-section.component';
import { OSTDto } from '../subcontracting.model';
import { environment } from '../../../../environments/environment';

const base = `${environment.factApiUrl}/api/fact`;

const ordre: OSTDto = { id: 7, affaireId: 25, sousTraitantId: 3, sousTraitantName: 'Acme', referenceOst: 'OST-1',
  perimetre: 'x', montantBudget: 3500, montantRealise: 0, montantBudgetAffaireCcy: 3500, montantRealiseAffaireCcy: 0,
  devise: 'TND', statut: 'ACTIVE', alerteDepassementPct: 10, createdBy: 42, createdAt: '2026-12-11T10:00:00Z',
  titre: 'Lot', dateDebut: null, dateFin: null, typeContrat: 'FORFAIT', montantPropose: 3500, montantValide: 3500,
  currentStepLabel: null };

describe('OstAvenantsSectionComponent', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [OstAvenantsSectionComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  it('nouveau montant nul : enregistrement impossible, aucun appel', () => {
    const f = TestBed.createComponent(OstAvenantsSectionComponent);
    f.componentRef.setInput('ordre', ordre);
    f.componentRef.setInput('canManage', true);
    f.detectChanges();
    http.expectOne(`${base}/ordres-st/7/avenants`).flush([]);
    const c = f.componentInstance;
    c.openForm(null);
    c.form.motif = 'Travaux supplementaires';
    c.form.nouveauMontant = 0;
    expect(c.canSave()).toBe(false);
    c.save();
    http.expectNone(`${base}/ordres-st/7/avenants`);
    c.form.nouveauMontant = 4200;
    expect(c.canSave()).toBe(true);
  });
});
