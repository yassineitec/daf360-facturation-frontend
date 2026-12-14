import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { OstNegociationSectionComponent } from './ost-negociation-section.component';
import { StWorkflowService } from '../st-workflow.service';
import { StNegociationTourDto } from '../subcontracting.model';

function tour(numero: number, p: Partial<StNegociationTourDto> = {}): StNegociationTourDto {
  return { id: numero, numero, offreMontant: 5000 + numero * 100, offreDate: '2026-12-0' + numero, offreCanal: 'EMAIL',
    offreCommentaire: null, offreParName: 'A', offreAt: '2026-12-01T10:00:00',
    reponse: null, contreMontant: null, reponseDate: null, reponseCanal: null, reponseCommentaire: null,
    reponseParName: null, reponseAt: null, decisionArx: null, decisionCommentaire: null, decisionParName: null,
    decisionAt: null, issue: 'EN_COURS', montantRetenu: null, ...p };
}

describe('OstNegociationSectionComponent', () => {
  const wf = { respond: vi.fn(() => of({} as any)), decide: vi.fn(() => of({} as any)), updateOffer: vi.fn(() => of({} as any)) };
  beforeEach(() => {
    wf.respond.mockClear(); wf.decide.mockClear(); wf.updateOffer.mockClear();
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

  it('une ligne par tour, avec l\'issue de chacun', () => {
    const { el } = render([
      tour(1, { reponse: 'CONTRE_PROPOSE', contreMontant: 6000, decisionArx: 'RELANCE', issue: 'RELANCEE' }),
      tour(2, { reponse: 'CONTRE_PROPOSE', contreMontant: 5800, decisionArx: 'RELANCE', issue: 'RELANCEE' }),
      tour(3, { reponse: 'ACCEPTE', issue: 'ACCEPTEE', montantRetenu: 5300 }),
    ], false);
    expect(el.querySelectorAll('[data-tour-row]').length).toBe(3);
    expect(el.querySelector('[data-tour-row="3"]')?.getAttribute('data-issue')).toBe('ACCEPTEE');
    expect(has(el, 'st-accept')).toBe(false);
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

  it('date dans le futur refusée avant l\'appel', () => {
    const { f, el } = render([tour(1)]);
    click(el, 'st-accept');
    f.detectChanges();
    f.componentInstance.form.date = '2999-01-01';
    click(el, 'confirm-tour');
    f.detectChanges();
    expect(wf.respond).not.toHaveBeenCalled();
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('tour sans réponse : actions de réponse du sous-traitant', () => {
    const { el } = render([tour(1)]);
    expect(has(el, 'st-accept')).toBe(true);
    expect(has(el, 'st-refuse')).toBe(true);
    expect(has(el, 'st-counter')).toBe(true);
    expect(has(el, 'edit-offer')).toBe(true);
    expect(has(el, 'arx-accept')).toBe(false);
  });

  it('contre-proposition : actions de décision ARX', () => {
    const { el } = render([tour(1, { reponse: 'CONTRE_PROPOSE', contreMontant: 6000 })]);
    expect(has(el, 'arx-accept')).toBe(true);
    expect(has(el, 'arx-refuse')).toBe(true);
    expect(has(el, 'arx-relaunch')).toBe(true);
    expect(has(el, 'st-accept')).toBe(false);
    expect(has(el, 'edit-offer')).toBe(false);
  });

  it('accepter l\'offre appelle respond(ACCEPTE)', () => {
    const { f, el } = render([tour(1)]);
    click(el, 'st-accept');
    f.detectChanges();
    click(el, 'confirm-tour');
    expect(wf.respond).toHaveBeenCalledWith(7, 1, expect.objectContaining({ reponse: 'ACCEPTE' }));
  });

  it('refus : confirmation en ligne avant l\'appel, sans confirm() natif', () => {
    const native = vi.spyOn(window, 'confirm');
    const { f, el } = render([tour(1, { reponse: 'CONTRE_PROPOSE', contreMontant: 6000 })]);
    click(el, 'arx-refuse');
    f.detectChanges();
    expect(wf.decide).not.toHaveBeenCalled();
    expect(el.querySelector('[data-nego-dialog]')).not.toBeNull();
    click(el, 'confirm-tour');
    expect(wf.decide).toHaveBeenCalledWith(7, 1, expect.objectContaining({ decision: 'REFUSE' }));
    expect(native).not.toHaveBeenCalled();
    native.mockRestore();
  });

  it('modifier l\'offre : pré-remplie, appelle updateOffer', () => {
    const { f, el } = render([tour(1)]);
    click(el, 'edit-offer');
    f.detectChanges();
    expect(f.componentInstance.form.montant).toBe(5100);
    click(el, 'confirm-tour');
    expect(wf.updateOffer).toHaveBeenCalledWith(7, 1, expect.objectContaining({ montant: 5100, date: '2026-12-01', canal: 'EMAIL' }));
  });

  it('relancer : nouvelle offre obligatoire, pré-remplie avec la contre-proposition', () => {
    const { f, el } = render([tour(1, { reponse: 'CONTRE_PROPOSE', contreMontant: 6000 })]);
    click(el, 'arx-relaunch');
    f.detectChanges();
    f.componentInstance.form.montant = 0;
    click(el, 'confirm-tour');
    f.detectChanges();
    expect(wf.decide).not.toHaveBeenCalled();
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    f.componentInstance.form.montant = 5500;
    click(el, 'confirm-tour');
    expect(wf.decide).toHaveBeenCalledWith(7, 1, expect.objectContaining({
      decision: 'RELANCE', nouvelleOffre: expect.objectContaining({ montant: 5500 }) }));
  });

  it('sans droit de gestion : historique seul', () => {
    const { el } = render([tour(1)], true, false);
    expect(has(el, 'st-accept')).toBe(false);
    expect(el.querySelectorAll('[data-tour-row]').length).toBe(1);
  });
});
