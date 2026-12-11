import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { OstTarifsSectionComponent } from './ost-tarifs-section.component';
import { OSTDto, StTarifLigneDto } from '../subcontracting.model';
import { environment } from '../../../../environments/environment';

const base = `${environment.factApiUrl}/api/fact`;

const ordre: OSTDto = { id: 7, affaireId: 25, sousTraitantId: 3, sousTraitantName: 'Acme', referenceOst: 'OST-1',
  perimetre: 'x', montantBudget: 3500, montantRealise: 0, montantBudgetAffaireCcy: 3500, montantRealiseAffaireCcy: 0,
  devise: 'TND', statut: 'ACTIVE', alerteDepassementPct: 10, createdBy: 42, createdAt: '2026-12-11T10:00:00Z',
  titre: 'Lot', dateDebut: null, dateFin: null, typeContrat: 'REGIE', montantPropose: 3500, montantValide: 3500,
  currentStepLabel: null };

const ligne = (id: number, used: boolean): StTarifLigneDto => ({ id, typeLigne: 'POSITION', libelle: `L${id}`,
  unite: 'JOUR', tarif: 400, quantitePrevue: null, ordreAffichage: id, isActive: true, used });

describe('OstTarifsSectionComponent', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [OstTarifsSectionComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  function render() {
    const f = TestBed.createComponent(OstTarifsSectionComponent);
    f.componentRef.setInput('ordre', ordre);
    f.componentRef.setInput('canManage', true);
    f.detectChanges();
    http.expectOne(`${base}/ordres-st/7/tarifs`).flush([ligne(1, false), ligne(2, true)]);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  }
  const row = (el: HTMLElement, id: number) => el.querySelector(`[data-tarif-id="${id}"]`) as HTMLElement;

  it('ligne inutilisée : suppression après confirmation en ligne', () => {
    const { f, el } = render();
    (row(el, 1).querySelector('[data-action="delete-tarif"]') as HTMLButtonElement).click();
    f.detectChanges();
    http.expectNone(`${base}/ordres-st/7/tarifs/1`);
    (el.querySelector('[data-action="confirm-delete-tarif"] button') as HTMLButtonElement).click();
    expect(http.expectOne(`${base}/ordres-st/7/tarifs/1`).request.method).toBe('DELETE');
  });

  it('ligne utilisée : désactivation directe ; en édition, tarif et unité figés', async () => {
    const { f, el } = render();
    (row(el, 2).querySelector('[data-action="delete-tarif"]') as HTMLButtonElement).click();
    expect(http.expectOne(`${base}/ordres-st/7/tarifs/2`).request.method).toBe('DELETE');

    f.componentInstance.openEdit(ligne(2, true));
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    expect((el.querySelector('input[name="tTarif"]') as HTMLInputElement).disabled).toBe(true);
    expect((el.querySelector('input[name="tUnite"]') as HTMLInputElement).disabled).toBe(true);
    expect((el.querySelector('input[name="tLibelle"]') as HTMLInputElement).disabled).toBe(false);
  });
});
