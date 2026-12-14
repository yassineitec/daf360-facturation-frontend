import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { OstNegociationSectionComponent } from './ost-negociation-section.component';
import { StWorkflowService } from '../st-workflow.service';
import { StNegociationTourDto } from '../subcontracting.model';

function tour(numero: number, p: Partial<StNegociationTourDto> = {}): StNegociationTourDto {
  return { id: numero, numero, initiateur: 'SOUS_TRAITANT', offreMontant: 5000 + numero * 100, offreDate: '2026-12-0' + numero,
    offreCanal: 'EMAIL', offreCommentaire: null, offreParName: 'A', offreAt: '2026-12-01T10:00:00',
    reponse: null, contreMontant: null, reponseDate: null, reponseCanal: null, reponseCommentaire: null,
    reponseParName: null, reponseAt: null, decision: null, decisionCommentaire: null, decisionParName: null,
    decisionAt: null, issue: 'EN_COURS', montantRetenu: null, ...p };
}
/** Tour du sous-traitant refusé par un valideur, avec la contre-proposition d'ARX. */
const countered = (numero = 1, contre = 5000) =>
  tour(numero, { reponse: 'CONTRE_PROPOSE', contreMontant: contre, reponseParName: 'Valideur DAF' });

describe('OstNegociationSectionComponent', () => {
  const wf = {
    respond: vi.fn(() => of({} as any)), decide: vi.fn(() => of({} as any)),
    updateOffer: vi.fn(() => of({} as any)), openFirstRequest: vi.fn(() => of({} as any)),
  };
  beforeEach(() => {
    Object.values(wf).forEach(f => f.mockClear());
    TestBed.configureTestingModule({
      imports: [OstNegociationSectionComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService(),
        { provide: StWorkflowService, useValue: wf }],
    });
  });

  function render(tours: StNegociationTourDto[], negotiating = true, canManage = true) {
    const f = TestBed.createComponent(OstNegociationSectionComponent);
    f.componentRef.setInput('ordreId', 7);
    f.componentRef.setInput('devise', 'EUR');
    f.componentRef.setInput('tours', tours);
    f.componentRef.setInput('negotiating', negotiating);
    f.componentRef.setInput('canManage', canManage);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  }
  const has = (el: HTMLElement, a: string) => !!el.querySelector(`[data-action="${a}"]`);
  const click = (el: HTMLElement, a: string) => (el.querySelector(`[data-action="${a}"] button`) as HTMLButtonElement).click();
  const actions = (el: HTMLElement) => Array.from(el.querySelectorAll('[data-action]')).map(e => e.getAttribute('data-action'));

  it('une ligne par tour, avec l\'issue et l\'initiateur de chacun', () => {
    const { el } = render([
      tour(1, { reponse: 'CONTRE_PROPOSE', contreMontant: 5000, decision: 'RELANCE', issue: 'RELANCEE' }),
      tour(2, { reponse: 'CONTRE_PROPOSE', contreMontant: 5300, decision: 'ACCEPTE', issue: 'ACCEPTEE', montantRetenu: 5300 }),
    ], false);
    expect(el.querySelectorAll('[data-tour-row]').length).toBe(2);
    expect(el.querySelector('[data-tour-row="2"]')?.getAttribute('data-issue')).toBe('ACCEPTEE');
    expect(el.querySelector('[data-tour-row="1"]')?.getAttribute('data-initiateur')).toBe('SOUS_TRAITANT');
    expect(actions(el)).toEqual([]);
  });

  it('sans tour en négociation : attente de la demande du sous-traitant, saisie du premier montant', () => {
    const { f, el } = render([]);
    expect(el.querySelector('[data-nego-empty]')).not.toBeNull();
    expect(el.querySelector('table')).toBeNull();
    click(el, 'first-request');
    f.detectChanges();
    f.componentInstance.form.montant = 6000;
    click(el, 'confirm-tour');
    expect(wf.openFirstRequest).toHaveBeenCalledWith(7, expect.objectContaining({ montant: 6000 }));
  });

  it('aucun tour en cours (tours clos) : nouvelle demande du sous-traitant possible', () => {
    const { el } = render([tour(1, { reponse: 'ACCEPTE', initiateur: 'ARX', issue: 'ACCEPTEE' })]);
    expect(has(el, 'first-request')).toBe(true);
  });

  it('sans droit de gestion : pas de saisie de la demande', () => {
    const { el } = render([], true, false);
    expect(el.querySelector('[data-nego-empty]')).not.toBeNull();
    expect(has(el, 'first-request')).toBe(false);
  });

  it('proposition du sous-traitant sans réponse : « En validation », aucune action', () => {
    TestBed.inject(TranslateService).setTranslation('fr', { SUBCONTRACTING: { NEGO: { ISSUE_STATE: { EN_VALIDATION: 'En validation' } } } });
    TestBed.inject(TranslateService).use('fr');
    const { el } = render([tour(1)]);
    expect(el.querySelector('[data-tour-state]')?.getAttribute('data-tour-state')).toBe('EN_VALIDATION');
    expect(el.querySelector('[data-tour-row="1"]')?.textContent).toContain('En validation');
    expect(actions(el)).toEqual([]);
  });

  it('après la contre-proposition d\'un valideur : le sous-traitant accepte, refuse ou contre-propose', () => {
    const { el } = render([countered()]);
    expect(el.querySelector('[data-tour-state]')?.getAttribute('data-tour-state')).toBe('ATTENTE_ST');
    expect(actions(el).sort()).toEqual(['counter-accept', 'counter-refuse', 'relaunch-st']);
  });

  it('le sous-traitant accepte la contre-proposition : decide(ACCEPTE)', () => {
    const { f, el } = render([countered()]);
    click(el, 'counter-accept');
    f.detectChanges();
    click(el, 'confirm-tour');
    expect(wf.decide).toHaveBeenCalledWith(7, 1, expect.objectContaining({ decision: 'ACCEPTE' }));
  });

  it('refus définitif : confirmation en ligne avant l\'appel, sans confirm() natif', () => {
    const native = vi.spyOn(window, 'confirm');
    const { f, el } = render([countered()]);
    click(el, 'counter-refuse');
    f.detectChanges();
    expect(wf.decide).not.toHaveBeenCalled();
    expect(el.querySelector('[data-nego-dialog]')).not.toBeNull();
    click(el, 'confirm-tour');
    expect(wf.decide).toHaveBeenCalledWith(7, 1, expect.objectContaining({ decision: 'REFUSE' }));
    expect(native).not.toHaveBeenCalled();
    native.mockRestore();
  });

  it('le sous-traitant contre-propose : montant obligatoire, RELANCE par le sous-traitant', () => {
    const { f, el } = render([countered()]);
    click(el, 'relaunch-st');
    f.detectChanges();
    click(el, 'confirm-tour');
    f.detectChanges();
    expect(wf.decide).not.toHaveBeenCalled();
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    f.componentInstance.form.montant = 5700;
    click(el, 'confirm-tour');
    expect(wf.decide).toHaveBeenCalledWith(7, 1, expect.objectContaining({
      decision: 'RELANCE', relancePar: 'SOUS_TRAITANT', nouvelleOffre: expect.objectContaining({ montant: 5700 }) }));
  });

  it('date dans le futur refusée avant l\'appel', () => {
    const { f, el } = render([countered()]);
    click(el, 'relaunch-st');
    f.detectChanges();
    f.componentInstance.form.montant = 5700;
    f.componentInstance.form.date = '2999-01-01';
    click(el, 'confirm-tour');
    f.detectChanges();
    expect(wf.decide).not.toHaveBeenCalled();
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('tour ARX repris sans réponse : le sous-traitant accepte ou refuse seulement', () => {
    const { f, el } = render([tour(1, { initiateur: 'ARX' })]);
    expect(actions(el).sort()).toEqual(['resp-accept', 'resp-refuse']);
    click(el, 'resp-accept');
    f.detectChanges();
    click(el, 'confirm-tour');
    expect(wf.respond).toHaveBeenCalledWith(7, 1, expect.objectContaining({ reponse: 'ACCEPTE' }));
  });

  it('tour ARX repris contre-proposé : pas d\'acceptation directe', () => {
    const { el } = render([tour(1, { initiateur: 'ARX', reponse: 'CONTRE_PROPOSE', contreMontant: 6000 })]);
    expect(actions(el).sort()).toEqual(['counter-refuse', 'relaunch-st']);
  });

  it('clic sur une ligne : détail du tour (commentaires, auteurs)', () => {
    const { f, el } = render([tour(1, { offreCommentaire: 'Offre initiale lot VRD', reponse: 'CONTRE_PROPOSE', contreMontant: 6000,
      reponseCommentaire: 'Prix acier en hausse', reponseParName: 'Bob Martin', reponseAt: '2026-12-02T09:00:00' })]);
    expect(el.querySelector('[data-tour-detail="1"]')).toBeNull();
    (el.querySelector('[data-tour-row="1"]') as HTMLElement).click();
    f.detectChanges();
    const detail = el.querySelector('[data-tour-detail="1"]')!;
    expect(detail.textContent).toContain('Offre initiale lot VRD');
    expect(detail.textContent).toContain('Prix acier en hausse');
    expect(detail.textContent).toContain('Bob Martin');
  });

  it('clavier : Entrée et Espace ouvrent le détail', () => {
    const { f, el } = render([tour(1)]);
    const row = el.querySelector('[data-tour-row="1"]') as HTMLElement;
    const space = new KeyboardEvent('keydown', { key: ' ', cancelable: true });
    row.dispatchEvent(space);
    f.detectChanges();
    expect(space.defaultPrevented).toBe(true);
    expect(el.querySelector('[data-tour-detail="1"]')).not.toBeNull();
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    f.detectChanges();
    expect(el.querySelector('[data-tour-detail="1"]')).toBeNull();
  });

  it('sans droit de gestion : historique seul', () => {
    const { el } = render([countered()], true, false);
    expect(actions(el)).toEqual([]);
    expect(el.querySelectorAll('[data-tour-row]').length).toBe(1);
  });
});
