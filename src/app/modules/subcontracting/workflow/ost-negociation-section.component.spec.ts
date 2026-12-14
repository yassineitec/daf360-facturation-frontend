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
  const text = (el: HTMLElement, a: string) => el.querySelector(`[data-action="${a}"]`)?.textContent?.trim() ?? '';

  it('une ligne par tour, avec l\'issue et l\'initiateur de chacun', () => {
    const { el } = render([
      tour(1, { reponse: 'CONTRE_PROPOSE', contreMontant: 5000, decision: 'RELANCE', issue: 'RELANCEE' }),
      tour(2, { reponse: 'CONTRE_PROPOSE', contreMontant: 5300, decision: 'RELANCE', issue: 'RELANCEE' }),
      tour(3, { initiateur: 'ARX', reponse: 'ACCEPTE', issue: 'ACCEPTEE', montantRetenu: 5400 }),
    ], false);
    expect(el.querySelectorAll('[data-tour-row]').length).toBe(3);
    expect(el.querySelector('[data-tour-row="3"]')?.getAttribute('data-issue')).toBe('ACCEPTEE');
    expect(el.querySelector('[data-tour-row="3"]')?.getAttribute('data-initiateur')).toBe('ARX');
    expect(has(el, 'resp-accept')).toBe(false);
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

  it('sans droit de gestion : pas de saisie de la demande', () => {
    const { el } = render([], true, false);
    expect(el.querySelector('[data-nego-empty]')).not.toBeNull();
    expect(has(el, 'first-request')).toBe(false);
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

  it('tour sans réponse : actions de réponse de l\'autre partie', () => {
    const { el } = render([tour(1)]);
    expect(has(el, 'resp-accept')).toBe(true);
    expect(has(el, 'resp-refuse')).toBe(true);
    expect(has(el, 'resp-counter')).toBe(true);
    expect(has(el, 'edit-offer')).toBe(true);
    expect(has(el, 'counter-accept')).toBe(false);
  });

  it('libellés selon l\'initiateur : ARX répond au sous-traitant, et inversement', () => {
    TestBed.inject(TranslateService).setTranslation('fr', { SUBCONTRACTING: { NEGO: { ACTION: {
      ACCEPT: { SOUS_TRAITANT: 'Le sous-traitant accepte', ARX: 'ARX accepte' } } } } });
    TestBed.inject(TranslateService).use('fr');
    expect(text(render([tour(1)]).el, 'resp-accept')).toContain('ARX accepte');
    expect(text(render([tour(1, { initiateur: 'ARX' })]).el, 'resp-accept')).toContain('Le sous-traitant accepte');
  });

  it('contre-proposition : accepter, refuser, relances des deux côtés', () => {
    const { el } = render([tour(1, { reponse: 'CONTRE_PROPOSE', contreMontant: 6000 })]);
    expect(has(el, 'counter-accept')).toBe(true);
    expect(has(el, 'counter-refuse')).toBe(true);
    expect(has(el, 'relaunch-st')).toBe(true);
    expect(has(el, 'relaunch-arx')).toBe(true);
    expect(has(el, 'resp-accept')).toBe(false);
    expect(has(el, 'edit-offer')).toBe(false);
  });

  it('accepter la proposition appelle respond(ACCEPTE)', () => {
    const { f, el } = render([tour(1)]);
    click(el, 'resp-accept');
    f.detectChanges();
    click(el, 'confirm-tour');
    expect(wf.respond).toHaveBeenCalledWith(7, 1, expect.objectContaining({ reponse: 'ACCEPTE' }));
  });

  it('date dans le futur refusée avant l\'appel', () => {
    const { f, el } = render([tour(1)]);
    click(el, 'resp-accept');
    f.detectChanges();
    f.componentInstance.form.date = '2999-01-01';
    click(el, 'confirm-tour');
    f.detectChanges();
    expect(wf.respond).not.toHaveBeenCalled();
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('refus définitif : confirmation en ligne avant l\'appel, sans confirm() natif', () => {
    const native = vi.spyOn(window, 'confirm');
    const { f, el } = render([tour(1, { reponse: 'CONTRE_PROPOSE', contreMontant: 6000 })]);
    click(el, 'counter-refuse');
    f.detectChanges();
    expect(wf.decide).not.toHaveBeenCalled();
    expect(el.querySelector('[data-nego-dialog]')).not.toBeNull();
    click(el, 'confirm-tour');
    expect(wf.decide).toHaveBeenCalledWith(7, 1, expect.objectContaining({ decision: 'REFUSE' }));
    expect(native).not.toHaveBeenCalled();
    native.mockRestore();
  });

  it('modifier la proposition : pré-remplie, appelle updateOffer', () => {
    const { f, el } = render([tour(1)]);
    click(el, 'edit-offer');
    f.detectChanges();
    expect(f.componentInstance.form.montant).toBe(5100);
    click(el, 'confirm-tour');
    expect(wf.updateOffer).toHaveBeenCalledWith(7, 1, expect.objectContaining({ montant: 5100, date: '2026-12-01', canal: 'EMAIL' }));
  });

  it('ARX relance : montant obligatoire, relancePar ARX', () => {
    const { f, el } = render([tour(1, { reponse: 'CONTRE_PROPOSE', contreMontant: 6000 })]);
    click(el, 'relaunch-arx');
    f.detectChanges();
    expect(f.componentInstance.form.montant).toBe(6000);
    f.componentInstance.form.montant = 0;
    click(el, 'confirm-tour');
    f.detectChanges();
    expect(wf.decide).not.toHaveBeenCalled();
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    f.componentInstance.form.montant = 5500;
    click(el, 'confirm-tour');
    expect(wf.decide).toHaveBeenCalledWith(7, 1, expect.objectContaining({
      decision: 'RELANCE', relancePar: 'ARX', nouvelleOffre: expect.objectContaining({ montant: 5500 }) }));
  });

  it('le sous-traitant relance : relancePar SOUS_TRAITANT', () => {
    const { f, el } = render([tour(1, { initiateur: 'ARX', reponse: 'CONTRE_PROPOSE', contreMontant: 6000 })]);
    click(el, 'relaunch-st');
    f.detectChanges();
    f.componentInstance.form.montant = 5700;
    click(el, 'confirm-tour');
    expect(wf.decide).toHaveBeenCalledWith(7, 1, expect.objectContaining({ decision: 'RELANCE', relancePar: 'SOUS_TRAITANT' }));
  });

  it('sans droit de gestion : historique seul', () => {
    const { el } = render([tour(1)], true, false);
    expect(has(el, 'resp-accept')).toBe(false);
    expect(el.querySelectorAll('[data-tour-row]').length).toBe(1);
  });
});
