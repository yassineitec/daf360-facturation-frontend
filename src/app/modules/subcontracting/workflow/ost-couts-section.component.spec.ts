import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { OstCoutsSectionComponent } from './ost-couts-section.component';
import { CoutSTDto, OSTDto } from '../subcontracting.model';
import { environment } from '../../../../environments/environment';
import { signal } from '@angular/core';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { CurrencyContextService } from '../../../core/currency-context.service';

const base = `${environment.factApiUrl}/api/fact`;

function ordre(montantRealise = 0, id = 7): OSTDto {
  return { id, affaireId: 25, sousTraitantId: 3, sousTraitantName: 'Acme', referenceOst: 'OST-1', perimetre: 'x',
    montantBudget: 3500, montantRealise, montantBudgetAffaireCcy: 3500, montantRealiseAffaireCcy: montantRealise,
    devise: 'TND', statut: 'ACTIVE', alerteDepassementPct: 10, createdBy: 42, createdAt: '2026-12-11T10:00:00Z',
    titre: 'Lot', dateDebut: null, dateFin: null, typeContrat: 'FORFAIT', montantPropose: 3500, montantValide: 3500,
    currentStepLabel: null };
}

const cout = (id: number, situationId: number | null): CoutSTDto => ({
  id, ordreId: 7, dateCout: '2026-11-30', montant: 350, devise: 'TND', justificatifUrl: null, description: null,
  saisiePar: 42, saisieAt: '2026-12-01T10:00:00Z', costInvoiceId: null, costInvoiceReference: null, situationId });

describe('OstCoutsSectionComponent', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [OstCoutsSectionComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService(),
        // localStorage absent sous Vitest/Node : services de devise simulés (pipe displayCurrency).
        { provide: CurrencyDisplayService, useValue: { selectedCurrency: signal('TND') } },
        { provide: CurrencyRateService, useValue: { convert: (a: number) => a, needsFallbackRate: () => false } },
        { provide: CurrencyContextService, useValue: { defaultCurrency: () => 'TND' } }],
    });
    http = TestBed.inject(HttpTestingController);
  });

  it('recharge les coûts à chaque nouvelle version du même ordre (coût issu d\'une situation validée)', () => {
    const f = TestBed.createComponent(OstCoutsSectionComponent);
    f.componentRef.setInput('ordre', ordre(0));
    f.componentRef.setInput('canManage', true);
    f.detectChanges();
    http.expectOne(`${base}/ordres-st/7/couts`).flush([]);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-action="delete-cout"]')).toBeNull();

    // Situation validée : le panneau reçoit un nouveau détail (même id, réalisé mis à jour).
    f.componentRef.setInput('ordre', ordre(350));
    f.detectChanges();
    http.expectOne(`${base}/ordres-st/7/couts`).flush([cout(1, 9), cout(2, null)]);
    f.detectChanges();
    expect(f.componentInstance.couts().length).toBe(2);
    // Coût issu d'une situation : pas de suppression manuelle ; coût saisi à la main : supprimable.
    expect(el.querySelectorAll('[data-action="delete-cout"]').length).toBe(1);
  });

  it('réponse périmée ignorée quand deux rechargements se croisent', () => {
    const f = TestBed.createComponent(OstCoutsSectionComponent);
    f.componentRef.setInput('ordre', ordre(0));
    f.detectChanges();
    const first = http.expectOne(`${base}/ordres-st/7/couts`);
    f.componentRef.setInput('ordre', ordre(350));
    f.detectChanges();
    http.expectOne(`${base}/ordres-st/7/couts`).flush([cout(1, 9)]);
    first.flush([]);
    expect(f.componentInstance.couts().length).toBe(1);
  });
});
