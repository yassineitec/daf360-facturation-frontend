import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { OstNegociationSectionComponent } from './ost-negociation-section.component';
import { StWorkflowService } from '../st-workflow.service';
import { StCircuitDto, StNegociationTourDto } from '../subcontracting.model';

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

  function render(tours: StNegociationTourDto[], negotiating = true, canManage = true,
                  circuits: StCircuitDto[] = [], actionableStepId: number | null = null) {
    const f = TestBed.createComponent(OstNegociationSectionComponent);
    f.componentRef.setInput('circuits', circuits);
    f.componentRef.setInput('actionableStepId', actionableStepId);
    f.componentRef.setInput('ordreId', 7);
    f.componentRef.setInput('devise', 'EUR');
    f.componentRef.setInput('tours', tours);
    f.componentRef.setInput('negotiating', negotiating);
    f.componentRef.setInput('canManage', canManage);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  }
  const has = (el: HTMLElement, a: string) => !!el.querySelector(`[data-action="${a}"]`);
  /** Les pop-ups (app-daf-modal → ModalService) vivent sous <body> : on cherche aussi dans le document. */
  const click = (el: HTMLElement, a: string) => {
    const sel = `[data-action="${a}"] button`;
    ((el.querySelector(sel) ?? document.querySelector(sel)) as HTMLButtonElement).click();
  };
  const actions = (el: HTMLElement) => Array.from(el.querySelectorAll('[data-action]')).map(e => e.getAttribute('data-action'));

  it('historique : bouton à droite du titre, fil d\'activité dans un tiroir (un événement par fait)', () => {
    const { f, el } = render([
      tour(1, { reponse: 'CONTRE_PROPOSE', contreMontant: 5000, decision: 'RELANCE', issue: 'RELANCEE' }),
      tour(2, { reponse: 'CONTRE_PROPOSE', contreMontant: 5300, decision: 'ACCEPTE', issue: 'ACCEPTEE', montantRetenu: 5300 }),
    ], false);
    expect(actions(el)).toEqual([]);
    expect(document.querySelector('app-history-table')).toBeNull();
    const ids = f.componentInstance.historyEntries().map(e => e.id).sort();
    expect(ids).toEqual(['tour-1-decision', 'tour-1-offre', 'tour-1-reponse',
      'tour-2-decision', 'tour-2-offre', 'tour-2-reponse', 'tour-2-retenu']);
    expect(f.componentInstance.historyEntries().find(e => e.id === 'tour-1-decision')?.eventType).toBe('RELANCE_SOUS_TRAITANT');
    f.componentInstance.historyOpen.set(true);
    f.detectChanges();
    expect(document.querySelector('app-history-table')).not.toBeNull();
  });

  it('sans tour en négociation : attente de la demande du sous-traitant, saisie du premier montant', () => {
    const { f, el } = render([]);
    expect(el.querySelector('[data-nego-empty]')).not.toBeNull();
    expect(el.querySelector('table')).toBeNull();
    click(el, 'first-request');
    f.detectChanges();
    f.componentInstance.form.montant = 6000;
    f.componentInstance.confirm(); // Confirmer : pied de la pop-up de la lib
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
    TestBed.inject(TranslateService).setTranslation('fr', { SUBCONTRACTING: { NEGO: { TOUR_N: 'Tour {{n}}', ISSUE_STATE: { EN_VALIDATION: 'En validation' } } } });
    TestBed.inject(TranslateService).use('fr');
    const { el } = render([tour(1)]);
    expect(el.querySelector('[data-tour-state]')?.getAttribute('data-tour-state')).toBe('EN_VALIDATION');
    expect(el.querySelector('[data-next-action]')?.textContent).toContain('Tour 1');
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
    f.componentInstance.confirm(); // Confirmer : pied de la pop-up de la lib
    expect(wf.decide).toHaveBeenCalledWith(7, 1, expect.objectContaining({ decision: 'ACCEPTE' }));
  });

  it('refus définitif (bouton rouge) : confirmation en pop-up avant l\'appel, sans confirm() natif', () => {
    const native = vi.spyOn(window, 'confirm');
    const { f, el } = render([countered()]);
    click(el, 'counter-refuse');
    f.detectChanges();
    expect(wf.decide).not.toHaveBeenCalled();
    expect(document.querySelector('[data-nego-dialog]')).not.toBeNull();
    f.componentInstance.confirm(); // Confirmer : pied de la pop-up de la lib
    expect(wf.decide).toHaveBeenCalledWith(7, 1, expect.objectContaining({ decision: 'REFUSE' }));
    expect(native).not.toHaveBeenCalled();
    native.mockRestore();
  });

  it('le sous-traitant contre-propose : montant obligatoire, RELANCE par le sous-traitant', () => {
    const { f, el } = render([countered()]);
    click(el, 'relaunch-st');
    f.detectChanges();
    f.componentInstance.confirm(); // Confirmer : pied de la pop-up de la lib
    f.detectChanges();
    expect(wf.decide).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    f.componentInstance.form.montant = 5700;
    f.componentInstance.confirm(); // Confirmer : pied de la pop-up de la lib
    expect(wf.decide).toHaveBeenCalledWith(7, 1, expect.objectContaining({
      decision: 'RELANCE', relancePar: 'SOUS_TRAITANT', nouvelleOffre: expect.objectContaining({ montant: 5700 }) }));
  });

  it('date dans le futur refusée avant l\'appel', () => {
    const { f, el } = render([countered()]);
    click(el, 'relaunch-st');
    f.detectChanges();
    f.componentInstance.form.montant = 5700;
    f.componentInstance.form.date = '2999-01-01';
    f.componentInstance.confirm(); // Confirmer : pied de la pop-up de la lib
    f.detectChanges();
    expect(wf.decide).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('tour ARX repris sans réponse : le sous-traitant accepte ou refuse seulement', () => {
    const { f, el } = render([tour(1, { initiateur: 'ARX' })]);
    expect(actions(el).sort()).toEqual(['resp-accept', 'resp-refuse']);
    click(el, 'resp-accept');
    f.detectChanges();
    f.componentInstance.confirm(); // Confirmer : pied de la pop-up de la lib
    expect(wf.respond).toHaveBeenCalledWith(7, 1, expect.objectContaining({ reponse: 'ACCEPTE' }));
  });

  it('tour ARX repris contre-proposé : pas d\'acceptation directe', () => {
    const { el } = render([tour(1, { initiateur: 'ARX', reponse: 'CONTRE_PROPOSE', contreMontant: 6000 })]);
    expect(actions(el).sort()).toEqual(['counter-refuse', 'relaunch-st']);
  });

  it('fil : commentaires et auteurs de chaque fait, du plus récent au plus ancien', () => {
    const { f } = render([tour(1, { offreCommentaire: 'Offre initiale lot VRD', offreAt: '2026-12-01T10:00:00', reponse: 'CONTRE_PROPOSE',
      contreMontant: 6000, reponseCommentaire: 'Prix acier en hausse', reponseParName: 'Bob Martin', reponseAt: '2026-12-02T09:00:00' })]);
    const [first, second] = f.componentInstance.historyEntries();
    expect(first.id).toBe('tour-1-reponse');
    expect(first.userName).toBe('Bob Martin');
    expect(first.comment).toBe('Prix acier en hausse');
    expect(first.changes.map(c => c.field)).toContain('contreMontant');
    expect(second.comment).toBe('Offre initiale lot VRD');
  });


  it('étape de validation à décider : carte « À faire maintenant » avec Valider / Refuser, étapes dans le fil', () => {
    const circuit: StCircuitDto = { id: 50, phase: 'NEGOCIATION', montant: 5100, devise: 'EUR', montantEur: 5100, statut: 'EN_COURS',
      startedAt: '2026-12-01T10:00:00', closedAt: null, tourId: 1, tourNumero: 1,
      steps: [{ id: 900, stepOrder: 1, roleCode: 'DAF', statut: 'EN_ATTENTE', acteurId: null, acteurName: null,
        actedAt: null, commentaire: null, noRecipient: false }] };
    const { f, el } = render([tour(1)], true, true, [circuit], 900);
    const emitted: unknown[] = [];
    f.componentInstance.stepDecision.subscribe(e => emitted.push(e));
    expect(el.querySelector('[data-next-action]')).not.toBeNull();
    // Étape encore en attente : pas dans le fil (seules les décisions prises y figurent).
    expect(f.componentInstance.historyEntries().some(e => e.id === 'step-900')).toBe(false);
    click(el, 'reject');
    expect(emitted).toEqual([{ kind: 'reject', stepId: 900, devise: 'EUR' }]);
  });

  it('sans droit de gestion : historique seul', () => {
    const { el } = render([countered()], true, false);
    expect(actions(el)).toEqual([]);
    expect(el.querySelector('[data-open-history]')).not.toBeNull();
  });
});
