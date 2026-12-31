import { formatNativeAmount, formatPercent, serverMessage } from './recouvrement-format';

/** Les espaces insécables d'Intl (U+00A0, U+202F) ramenés à une espace simple pour comparer. */
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

describe('recouvrement format', () => {
  it('formatNativeAmount uses the currency decimals: TND 3, others 2', () => {
    expect(plain(formatNativeAmount(1234.5, 'TND', 'fr'))).toBe('1 234,500 TND');
    expect(plain(formatNativeAmount(1234.5, 'EUR', 'fr'))).toBe('1 234,50 €');
    expect(plain(formatNativeAmount(1234.5, 'TND', 'en'))).toBe('TND 1,234.500');
  });

  it('formatNativeAmount: dash without amount, plain number without currency, raw for an invalid code', () => {
    expect(formatNativeAmount(null, 'EUR', 'fr')).toBe('—');
    expect(plain(formatNativeAmount(12, null, 'fr'))).toBe('12,00');
    expect(formatNativeAmount(12, 'EURO', 'fr')).toBe('12.00 EURO');
  });

  it('formatPercent keeps up to 4 decimals, French spacing', () => {
    expect(plain(formatPercent(12.5, 'fr'))).toBe('12,5 %');
    expect(formatPercent(25, 'en')).toBe('25%');
    expect(formatPercent(null, 'fr')).toBe('—');
  });

  it('serverMessage reads the ProblemDetail detail first, then message, else the fallback', () => {
    expect(serverMessage({ error: { detail: 'Règle fictive', message: 'autre' } }, 'repli')).toBe('Règle fictive');
    expect(serverMessage({ error: { message: 'Ancien format' } }, 'repli')).toBe('Ancien format');
    expect(serverMessage({ error: { detail: '  ' } }, 'repli')).toBe('repli');
    expect(serverMessage({ error: 'texte brut' }, 'repli')).toBe('repli');
    expect(serverMessage(null, 'repli')).toBe('repli');
  });
});
