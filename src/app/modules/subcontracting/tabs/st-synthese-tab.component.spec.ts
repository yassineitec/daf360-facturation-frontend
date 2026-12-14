import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { StSyntheseTabComponent } from './st-synthese-tab.component';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { environment } from '../../../../environments/environment';

const base = `${environment.factApiUrl}/api/fact`;
const m = { budget: 3600, valide: 2100, paye: 1500, resteAFacturer: 1500, resteAPayer: 600, pctAvancement: 58.3 };

describe('StSyntheseTabComponent', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [StSyntheseTabComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService(), provideRouter([]),
        // localStorage absent sous Vitest/Node : devise d'affichage fixée.
        { provide: CurrencyDisplayService, useValue: { selectedCurrency: signal('EUR') } }],
    });
    http = TestBed.inject(HttpTestingController);
  });

  it('liste les sous-traitants puis déplie le détail par affaire', () => {
    const f = TestBed.createComponent(StSyntheseTabComponent);
    f.componentRef.setInput('listPays', '179');
    f.detectChanges();
    http.expectOne(r => r.url === `${base}/sous-traitants/synthese`
        && r.params.get('paysId') === '179' && r.params.get('currency') === 'EUR')
      .flush({ currency: 'EUR', fxApproximate: false, total: m, missingFxOrdres: [], sousTraitants: [
        { sousTraitantId: 1, name: 'Alpha', paysId: 179, isActive: true, nbAffaires: 2, nbSousTraitances: 2, montants: m,
          missingFx: false }] });
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Alpha');
    expect(el.querySelector('[data-missing-fx]')).toBeNull();

    (el.querySelector('[data-action="expand-st"]') as HTMLButtonElement).click();
    http.expectOne(`${base}/sous-traitants/1/synthese?currency=EUR`).flush({
      sousTraitantId: 1, name: 'Alpha', currency: 'EUR', fxApproximate: false, total: m, missingFxOrdres: [],
      affaires: [{ affaireId: 25, affaireReference: 'AFF-1', affaireIntitule: 'Pont', montants: m, missingFx: false,
        ordres: [{ ordreId: 11, referenceOst: 'OST-11', titre: 'Lot', statut: 'ACTIVE', typeContrat: 'FORFAIT',
                   devise: 'TND', montants: m, missingFx: false }] }] });
    f.detectChanges();
    expect(el.textContent).toContain('AFF-1');
    expect(el.textContent).toContain('OST-11');
    expect(el.querySelector('[data-action="open-affaire"]')).not.toBeNull();
  });

  it('aucun sous-traitant engagé : message', () => {
    const f = TestBed.createComponent(StSyntheseTabComponent);
    f.detectChanges();
    http.expectOne(r => r.url === `${base}/sous-traitants/synthese` && !r.params.has('paysId'))
      .flush({ currency: 'EUR', fxApproximate: false, total: m, sousTraitants: [], missingFxOrdres: [] });
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('[data-empty]')).not.toBeNull();
  });

  it('taux de change manquant : bandeau des références exclues et badges de ligne', () => {
    TestBed.inject(TranslateService).setTranslation('fr', { SUBCONTRACTING: { SYN: {
      MISSING_FX: 'Taux de change manquant', MISSING_FX_BANNER: 'Exclues : {{refs}}' } } });
    TestBed.inject(TranslateService).use('fr');
    const f = TestBed.createComponent(StSyntheseTabComponent);
    f.detectChanges();
    http.expectOne(r => r.url === `${base}/sous-traitants/synthese`)
      .flush({ currency: 'EUR', fxApproximate: false, total: m, missingFxOrdres: ['OST-12', 'OST-13'], sousTraitants: [
        { sousTraitantId: 1, name: 'Alpha', paysId: 179, isActive: true, nbAffaires: 1, nbSousTraitances: 2, montants: m,
          missingFx: true }] });
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-missing-fx-banner]')?.textContent).toContain('Exclues : OST-12, OST-13');
    expect(el.querySelector('[data-st-id="1"] [data-missing-fx]')?.textContent).toContain('Taux de change manquant');

    (el.querySelector('[data-action="expand-st"]') as HTMLButtonElement).click();
    http.expectOne(`${base}/sous-traitants/1/synthese?currency=EUR`).flush({
      sousTraitantId: 1, name: 'Alpha', currency: 'EUR', fxApproximate: false, total: m, missingFxOrdres: ['OST-12'],
      affaires: [{ affaireId: 25, affaireReference: 'AFF-1', affaireIntitule: 'Pont', montants: m, missingFx: true,
        ordres: [
          { ordreId: 11, referenceOst: 'OST-11', titre: 'Lot', statut: 'ACTIVE', typeContrat: 'FORFAIT',
            devise: 'TND', montants: m, missingFx: false },
          { ordreId: 12, referenceOst: 'OST-12', titre: 'Lot 2', statut: 'ACTIVE', typeContrat: 'REGIE',
            devise: 'SAR', montants: null, missingFx: true }] }] });
    f.detectChanges();
    const row12 = el.querySelector('[data-ordre-id="12"]') as HTMLElement;
    expect(row12.querySelector('[data-missing-fx]')).not.toBeNull();
    expect(row12.textContent).toContain('—');
    expect(el.querySelector('[data-ordre-id="11"] [data-missing-fx]')).toBeNull();
  });

  it('réponse périmée ignorée quand les drapeaux changent pendant le chargement', () => {
    const f = TestBed.createComponent(StSyntheseTabComponent);
    f.componentRef.setInput('listPays', '179');
    f.detectChanges();
    const first = http.expectOne(r => r.url === `${base}/sous-traitants/synthese` && r.params.get('paysId') === '179');
    f.componentRef.setInput('listPays', '63');
    f.detectChanges();
    http.expectOne(r => r.url === `${base}/sous-traitants/synthese` && r.params.get('paysId') === '63')
      .flush({ currency: 'EUR', fxApproximate: false, total: m, missingFxOrdres: [], sousTraitants: [
        { sousTraitantId: 2, name: 'Beta', paysId: 63, isActive: true, nbAffaires: 1, nbSousTraitances: 1, montants: m,
          missingFx: false }] });
    first.flush({ currency: 'EUR', fxApproximate: false, total: m, missingFxOrdres: [], sousTraitants: [
      { sousTraitantId: 1, name: 'Alpha', paysId: 179, isActive: true, nbAffaires: 1, nbSousTraitances: 1, montants: m,
        missingFx: false }] });
    f.detectChanges();
    const text = (f.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Beta');
    expect(text).not.toContain('Alpha');
  });

  it('détail en erreur : ligne repliée et message affiché', () => {
    const f = TestBed.createComponent(StSyntheseTabComponent);
    f.detectChanges();
    http.expectOne(r => r.url === `${base}/sous-traitants/synthese`)
      .flush({ currency: 'EUR', fxApproximate: false, total: m, missingFxOrdres: [], sousTraitants: [
        { sousTraitantId: 1, name: 'Alpha', paysId: 179, isActive: true, nbAffaires: 1, nbSousTraitances: 1, montants: m,
          missingFx: false }] });
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    (el.querySelector('[data-action="expand-st"]') as HTMLButtonElement).click();
    http.expectOne(`${base}/sous-traitants/1/synthese?currency=EUR`)
      .flush({ detail: 'boom' }, { status: 500, statusText: 'Server Error' });
    f.detectChanges();
    expect(f.componentInstance.expanded()).toBeNull();
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
  });
});
