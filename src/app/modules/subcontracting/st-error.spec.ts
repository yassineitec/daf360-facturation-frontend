import { TestBed } from '@angular/core/testing';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { stErrorText } from './st-error';

describe('stErrorText', () => {
  let t: TranslateService;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideTranslateService()] });
    t = TestBed.inject(TranslateService);
    t.setTranslation('fr', { SUBCONTRACTING: { WF: { ERR: {
      RG_12: 'Budget dépassé.', RG_ST_SITUATION_MOTIF: 'Motif obligatoire.' } } } });
    t.use('fr');
  });
  const err = (rule: string, detail: string) => ({ status: 422, error: { rule, detail } });

  it('RG-12 : libellé suivi du détail chiffré du serveur', () => {
    expect(stErrorText(t, err('RG_12', 'Le cumul validé (4000 TND) dépasserait le budget (3500 TND).')))
      .toBe('Budget dépassé. — Le cumul validé (4000 TND) dépasserait le budget (3500 TND).');
  });

  it('autre règle traduite : libellé seul (pas de doublon)', () => {
    expect(stErrorText(t, err('RG_ST_SITUATION_MOTIF', 'Le motif du refus est obligatoire.'))).toBe('Motif obligatoire.');
  });

  it('règle non traduite : détail du serveur', () => {
    expect(stErrorText(t, err('RG_INCONNUE', 'Détail serveur'))).toBe('Détail serveur');
  });
});
