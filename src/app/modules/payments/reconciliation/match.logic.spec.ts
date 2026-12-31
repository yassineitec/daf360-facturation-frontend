import type { BankTransaction, MatchCandidateDto, MatchReasonDto } from '../payment.model';
import {
  CONFIDENCE_HIGH_MIN, CONFIDENCE_MEDIUM_MIN, REFUSAL_TITLES, TOP_CANDIDATES, candidateViews, checkCandidateSelection,
  clipText, confidenceBand, confidenceView, enteredByLabel, importMatchingView, initialCandidateSelection, isAmbiguous,
  isDebit, isManualLine, isOpenTx, mt103SourceKey, noProposalReason, normalizeScore, offerDocumentAfterConfirm, payerView,
  reasonCatalogue, reasonLabel, reasonTone, reasonViews, reconciliationAccess, refusalMessage, refusalView, rejectConfirmDialog,
  rowStrategyBadge, selfConfirmWarning, transferRefsView, txActions,
} from './match.logic';

/** Données fictives uniquement (aucun client, compte ou référence réels). */
function tx(over: Partial<BankTransaction> = {}): BankTransaction {
  return {
    id: 1, importId: 10, transactionDate: '2026-12-01', reference: 'REF-TEST-1', description: 'Virement test',
    montant: 1200, statut: 'PROPOSED', proposedInvoiceId: 501, proposedInvoiceNumber: 'FAC-TEST-0501',
    proposedClientNom: 'Client Alpha (fictif)', confidence: 95, devise: 'EUR', matchedAmount: null,
    remainingAmount: null, isPartialMatch: false, isAcompte: false,
    ...over,
  };
}

function candidate(id: number, over: Partial<MatchCandidateDto> = {}): MatchCandidateDto {
  return {
    invoiceId: id, invoiceNumber: `FAC-TEST-0${id}`, clientName: `Client ${id} (fictif)`, score: 80, reasons: [],
    amountDue: 1200, currency: 'EUR', dueDate: '2026-11-30', ...over,
  };
}

const reason = (code: string, labelFr: string | null = null, labelEn: string | null = null): MatchReasonDto => ({ code, labelFr, labelEn });

describe('match.logic — permissions', () => {
  it('acts with FACT_MANAGE_PAYMENT, attaches a document with it or with FACT_VALIDATE_MANUAL_RECEIPT', () => {
    expect(reconciliationAccess(c => c === 'FACT_MANAGE_PAYMENT')).toEqual({ canAct: true, canAttachDocument: true });
    expect(reconciliationAccess(c => c === 'FACT_VALIDATE_MANUAL_RECEIPT')).toEqual({ canAct: false, canAttachDocument: true });
    expect(reconciliationAccess(c => c === 'FACT_VIEW_PAYMENT' || c === 'FACT_BANK_RECONCILIATION'))
      .toEqual({ canAct: false, canAttachDocument: false });
  });
});

describe('match.logic — confidence bands', () => {
  it('normalizes the score to an integer 0..100 and ignores unreadable values', () => {
    expect(normalizeScore(95)).toBe(95);
    expect(normalizeScore('87.4')).toBe(87);
    expect(normalizeScore(130)).toBe(100);
    expect(normalizeScore(-5)).toBe(0);
    expect(normalizeScore(null)).toBeNull();
    expect(normalizeScore('')).toBeNull();
    expect(normalizeScore('abc')).toBeNull();
  });

  it('maps HIGH from 90, MEDIUM from 70, LOW below — on the displayed value', () => {
    expect(CONFIDENCE_HIGH_MIN).toBe(90);
    expect(CONFIDENCE_MEDIUM_MIN).toBe(70);
    expect(confidenceBand(100)).toBe('HIGH');
    expect(confidenceBand(90)).toBe('HIGH');
    expect(confidenceBand(89.6)).toBe('HIGH');
    expect(confidenceBand(89.4)).toBe('MEDIUM');
    expect(confidenceBand(70)).toBe('MEDIUM');
    expect(confidenceBand(69)).toBe('LOW');
    expect(confidenceBand(50)).toBe('LOW');
    expect(confidenceBand(0)).toBe('LOW');
    expect(confidenceBand(null)).toBeNull();
  });

  it('gives the band label key and chip class', () => {
    expect(confidenceView(95)).toEqual({ value: 95, band: 'HIGH', labelKey: 'PAYMENTS.RECON.MATCH.BAND.HIGH', cls: 'conf-high' });
    expect(confidenceView(75)?.cls).toBe('conf-medium');
    expect(confidenceView(45)?.labelKey).toBe('PAYMENTS.RECON.MATCH.BAND.LOW');
    expect(confidenceView(undefined)).toBeNull();
  });
});

describe('match.logic — reason labels', () => {
  const catalogue = reasonCatalogue([
    reason('AMOUNT_EXACT', 'Montant = reste dû', 'Amount = remaining due'),
    reason('amount_exact', 'doublon ignoré', 'ignored duplicate'),
    reason('CLIENT_NAME_MATCH', 'Donneur d\'ordre = client de la facture', null),
    null as unknown as MatchReasonDto,
    reason('  ', 'vide', 'blank'),
  ]);

  it('indexes the catalogue by upper-case code, first entry wins, blanks skipped', () => {
    expect(catalogue.size).toBe(2);
    expect(catalogue.get('AMOUNT_EXACT')?.labelFr).toBe('Montant = reste dû');
  });

  it('reads the catalogue label in the screen language', () => {
    expect(reasonLabel('AMOUNT_EXACT', 'fr', catalogue)).toBe('Montant = reste dû');
    expect(reasonLabel('amount_exact', 'en', catalogue)).toBe('Amount = remaining due');
    expect(reasonLabel(reason('AMOUNT_EXACT'), 'en-GB', catalogue)).toBe('Amount = remaining due');
  });

  it('falls back to the other language, then to the label carried by the transaction', () => {
    expect(reasonLabel('CLIENT_NAME_MATCH', 'en', catalogue)).toBe('Donneur d\'ordre = client de la facture');
    expect(reasonLabel(reason('DATE_NEAR_DUE', 'Date proche de l\'échéance', 'Date close to the due date'), 'en', catalogue))
      .toBe('Date close to the due date');
    expect(reasonLabel(reason('DATE_NEAR_DUE', 'Date proche de l\'échéance', null), 'en', new Map()))
      .toBe('Date proche de l\'échéance');
  });

  it('shows the raw code for an unknown reason (newer server), a dash without code', () => {
    expect(reasonLabel('SOMETHING_NEW', 'fr', catalogue)).toBe('SOMETHING_NEW');
    expect(reasonLabel(reason('something_new'), 'en', null)).toBe('SOMETHING_NEW');
    expect(reasonLabel(null, 'fr', catalogue)).toBe('—');
  });

  it('gives each reason a tone', () => {
    expect(reasonTone('MT103_REF_EQ_INVOICE')).toBe('positive');
    expect(reasonTone('amount_within_tolerance')).toBe('positive');
    expect(reasonTone('AMBIGUOUS')).toBe('caution');
    expect(reasonTone('AMOUNT_PARTIAL')).toBe('caution');
    expect(reasonTone('CURRENCY_MISMATCH')).toBe('blocking');
    expect(reasonTone('NOT_A_CREDIT')).toBe('blocking');
    expect(reasonTone('NO_CANDIDATE')).toBe('info');
    expect(reasonTone('MANUAL_MATCH_REQUIRED')).toBe('info');
    expect(reasonTone('SOMETHING_NEW')).toBe('info');
  });

  it('lists reasons in server order, without duplicates or blank codes, with an icon per tone', () => {
    const views = reasonViews([reason('AMOUNT_EXACT'), 'AMBIGUOUS', reason('amount_exact'), reason(''), 'CURRENCY_MISMATCH'], 'fr', catalogue);
    expect(views.map(v => v.code)).toEqual(['AMOUNT_EXACT', 'AMBIGUOUS', 'CURRENCY_MISMATCH']);
    expect(views.map(v => v.icon)).toEqual(['check_circle', 'warning', 'block']);
    expect(views[0].label).toBe('Montant = reste dû');
    expect(reasonViews(null, 'fr', catalogue)).toEqual([]);
  });

  it('explains an unmatched line by its blocking reason first, then an informative one', () => {
    const unmatched = tx({ statut: 'UNMATCHED', matchReasons: [reason('AMOUNT_PARTIAL'), reason('NO_CANDIDATE'), reason('CURRENCY_MISMATCH')] });
    expect(noProposalReason(unmatched, 'fr', catalogue)?.code).toBe('CURRENCY_MISMATCH');
    expect(noProposalReason(tx({ statut: 'UNMATCHED', matchReasons: [reason('AMOUNT_PARTIAL'), reason('MT103_NO_MATCH')] }), 'fr', catalogue)?.code)
      .toBe('MT103_NO_MATCH');
    expect(noProposalReason(tx({ statut: 'UNMATCHED', matchReasons: [] }), 'fr', catalogue)).toBeNull();
    expect(noProposalReason(tx({ statut: 'PROPOSED', matchReasons: [reason('NO_CANDIDATE')] }), 'fr', catalogue)).toBeNull();
  });
});

describe('match.logic — candidates and ambiguous selection rule', () => {
  const ambiguous = tx({
    confidence: 45, ambiguous: true, proposedInvoiceId: 501,
    matchReasons: [reason('AMOUNT_EXACT'), reason('AMBIGUOUS')],
    candidates: [candidate(501, { score: 65 }), candidate(502, { score: 63 }), candidate(503, { score: 61 }), candidate(504, { score: 60 })],
  });

  it('keeps the server ranking, caps to the top 3 and flags the proposed invoice', () => {
    const list = candidateViews(ambiguous);
    expect(TOP_CANDIDATES).toBe(3);
    expect(list.map(c => c.invoiceId)).toEqual([501, 502, 503]);
    expect(list.map(c => c.proposed)).toEqual([true, false, false]);
    expect(list[1].score).toBe(63);
  });

  it('drops duplicates and invalid ids', () => {
    const list = candidateViews(tx({ candidates: [candidate(501), candidate(501), { ...candidate(0) }, candidate(502)] }));
    expect(list.map(c => c.invoiceId)).toEqual([501, 502]);
  });

  it('marks an invoice in another currency as not selectable', () => {
    const list = candidateViews(tx({ devise: 'TND', candidates: [candidate(501, { currency: 'tnd' }), candidate(502, { currency: 'EUR' })] }));
    expect(list[0]).toMatchObject({ selectable: true, blockKey: null });
    expect(list[1]).toMatchObject({ selectable: false, blockKey: 'PAYMENTS.RECON.MATCH.SELECT.CURRENCY' });
  });

  it('falls back to the proposed invoice alone when the server sends no candidates', () => {
    const list = candidateViews(tx({ candidates: null }));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ invoiceId: 501, proposed: true, selectable: true, score: 95, invoiceNumber: 'FAC-TEST-0501' });
    expect(candidateViews(tx({ statut: 'UNMATCHED', proposedInvoiceId: null, candidates: [] }))).toEqual([]);
    expect(candidateViews(null)).toEqual([]);
  });

  it('detects ambiguity from the flag or the AMBIGUOUS reason', () => {
    expect(isAmbiguous(ambiguous)).toBe(true);
    expect(isAmbiguous(tx({ ambiguous: false, matchReasons: [reason('ambiguous')] }))).toBe(true);
    expect(isAmbiguous(tx({ ambiguous: null, matchReasons: [reason('AMOUNT_EXACT')] }))).toBe(false);
  });

  it('never preselects an invoice on an ambiguous proposal — the Finance Officer chooses', () => {
    expect(initialCandidateSelection(ambiguous, candidateViews(ambiguous))).toBeNull();
  });

  it('preselects the proposed invoice of a clear proposal, only if it is selectable', () => {
    const clear = tx({ candidates: [candidate(501, { score: 95 }), candidate(502, { score: 70 })] });
    expect(initialCandidateSelection(clear, candidateViews(clear))).toBe(501);
    const otherCurrency = tx({ devise: 'TND', candidates: [candidate(501, { currency: 'EUR' })] });
    expect(initialCandidateSelection(otherCurrency, candidateViews(otherCurrency))).toBeNull();
    const noProposal = tx({ proposedInvoiceId: null, candidates: [candidate(502)] });
    expect(initialCandidateSelection(noProposal, candidateViews(noProposal))).toBeNull();
  });

  it('lets the confirmation go only with a chosen, selectable candidate on an open credit line', () => {
    const list = candidateViews(ambiguous);
    expect(checkCandidateSelection(ambiguous, list, null)).toEqual({ ok: false, reasonKey: 'PAYMENTS.RECON.MATCH.SELECT.CHOOSE_AMBIGUOUS' });
    expect(checkCandidateSelection(tx({ candidates: [candidate(501)] }), candidateViews(tx({ candidates: [candidate(501)] })), null))
      .toEqual({ ok: false, reasonKey: 'PAYMENTS.RECON.MATCH.SELECT.CHOOSE' });
    expect(checkCandidateSelection(ambiguous, list, 999).ok).toBe(false);
    expect(checkCandidateSelection(ambiguous, list, 502)).toEqual({ ok: true, reasonKey: null });
    expect(checkCandidateSelection({ ...ambiguous, statut: 'CONFIRMED' }, list, 502).reasonKey).toBe('PAYMENTS.RECON.MATCH.SELECT.NOT_OPEN');
    expect(checkCandidateSelection({ ...ambiguous, montant: -1200 }, list, 502).reasonKey).toBe('PAYMENTS.RECON.MATCH.SELECT.DEBIT');
    const otherCurrency = tx({ devise: 'TND', candidates: [candidate(501, { currency: 'EUR' })] });
    expect(checkCandidateSelection(otherCurrency, candidateViews(otherCurrency), 501).reasonKey).toBe('PAYMENTS.RECON.MATCH.SELECT.CURRENCY');
  });
});

describe('match.logic — row actions (permission-driven)', () => {
  const act = { canAct: true, canAttachDocument: true };
  const readOnly = { canAct: false, canAttachDocument: false };

  it('offers nothing to act without FACT_MANAGE_PAYMENT', () => {
    expect(txActions(tx(), readOnly)).toEqual({ confirm: false, partial: false, reject: false, match: false, acompte: false, attach: false, fourEyes: false });
    expect(txActions(tx({ statut: 'CONFIRMED', paymentId: 77 }), { canAct: false, canAttachDocument: true }).attach).toBe(true);
  });

  it('confirms, splits or rejects a proposal; a debit proposal can only be rejected', () => {
    expect(txActions(tx(), act)).toMatchObject({ confirm: true, partial: true, reject: true, match: false, acompte: false });
    expect(txActions(tx({ montant: -50 }), act)).toMatchObject({ confirm: false, partial: false, reject: true });
  });

  it('matches, splits or books an advance on an unmatched credit line, never on a debit', () => {
    expect(txActions(tx({ statut: 'UNMATCHED' }), act)).toMatchObject({ match: true, partial: true, acompte: true, confirm: false });
    expect(txActions(tx({ statut: 'UNMATCHED', montant: -50 }), act))
      .toEqual({ confirm: false, partial: false, reject: false, match: false, acompte: false, attach: false, fourEyes: false });
    expect(isDebit(tx({ montant: 0 }))).toBe(true);
    expect(isDebit(tx({ montant: 0.01 }))).toBe(false);
  });

  it('only attaches a document on a processed line that created a receipt', () => {
    expect(txActions(tx({ statut: 'CONFIRMED', paymentId: 77 }), act)).toEqual(
      { confirm: false, partial: false, reject: false, match: false, acompte: false, attach: true, fourEyes: false });
    expect(txActions(tx({ statut: 'PARTIALLY_MATCHED', paymentId: 78 }), act).attach).toBe(true);
    expect(txActions(tx({ statut: 'CONFIRMED', paymentId: null }), act).attach).toBe(false);
    expect(txActions(tx({ statut: 'REJECTED' }), act).reject).toBe(false);
    expect(isOpenTx(tx({ statut: 'proposed' }))).toBe(true);
    expect(isOpenTx(tx({ statut: 'ACOMPTE' }))).toBe(false);
  });

  it('withholds the validations of a manual entry from its author (four eyes), keeps reject', () => {
    const ownUnmatched = tx({ statut: 'UNMATCHED', enteredBy: 42 });
    expect(txActions(ownUnmatched, act, 42))
      .toEqual({ confirm: false, partial: false, reject: false, match: false, acompte: false, attach: false, fourEyes: true });
    expect(txActions(tx({ statut: 'PROPOSED', enteredBy: 42 }), act, 42))
      .toMatchObject({ confirm: false, partial: false, reject: true, fourEyes: true });
    expect(txActions(ownUnmatched, act, 7)).toMatchObject({ match: true, partial: true, acompte: true, fourEyes: false });
    expect(txActions(tx({ statut: 'UNMATCHED', enteredBy: null }), act, 42)).toMatchObject({ match: true, fourEyes: false });
    expect(txActions(ownUnmatched, act, null)).toMatchObject({ match: true, fourEyes: false });
    expect(txActions(tx({ statut: 'CONFIRMED', enteredBy: 42, paymentId: 77 }), act, 42)).toMatchObject({ attach: true, fourEyes: false });
  });
});

describe('match.logic — server refusals', () => {
  const problem = (status: number, rule: string | null, detail: string | null) =>
    ({ status, error: { ...(rule ? { rule } : {}), ...(detail ? { detail } : {}) } });

  it('titles the known refusals and keeps the server detail', () => {
    const cases: [string, string][] = [
      ['RG_BANK_MATCH_OTHER_ENTITY', 'PAYMENTS.RECON.REFUSAL.OTHER_ENTITY'],
      ['RG_BANK_MATCH_CURRENCY_MISMATCH', 'PAYMENTS.RECON.REFUSAL.CURRENCY'],
      ['RG_BANK_TX_NOT_A_CREDIT', 'PAYMENTS.RECON.REFUSAL.DEBIT'],
      ['RG_BANK_TX_ALREADY_PROCESSED', 'PAYMENTS.RECON.REFUSAL.ALREADY_PROCESSED'],
    ];
    for (const [rule, key] of cases) {
      const v = refusalView(problem(422, rule, 'Texte du serveur.'), 'Erreur.');
      expect(v.titleKey, rule).toBe(key);
      expect(v.detail, rule).toBe('Texte du serveur.');
      expect(v.rule).toBe(rule);
    }
    expect(Object.keys(REFUSAL_TITLES)).toContain('RG_BANK_MANUAL_SOURCE_DOCUMENT');
  });

  it('reloads the list when the line was already processed, removed or changed', () => {
    expect(refusalView(problem(422, 'RG_BANK_TX_ALREADY_PROCESSED', 'Déjà traitée.'), 'x').refresh).toBe(true);
    expect(refusalView(problem(404, null, 'Introuvable.'), 'x').refresh).toBe(true);
    expect(refusalView(problem(409, 'CONFLICT_STALE', 'Conflit.'), 'x').refresh).toBe(true);
    expect(refusalView(problem(422, 'RG_BANK_MATCH_OTHER_ENTITY', 'Autre entité.'), 'x').refresh).toBe(false);
  });

  it('titles the four-eyes refusal (RG_BANK_MANUAL_FOUR_EYES, or any FOUR_EYES / SELF code) and a missing right, shows the detail of any other', () => {
    expect(REFUSAL_TITLES['RG_BANK_MANUAL_FOUR_EYES']).toBe('PAYMENTS.RECON.REFUSAL.FOUR_EYES');
    expect(refusalView(problem(422, 'RG_BANK_MANUAL_FOUR_EYES', 'Un autre FO doit confirmer.'), 'x'))
      .toMatchObject({ titleKey: 'PAYMENTS.RECON.REFUSAL.FOUR_EYES', detail: 'Un autre FO doit confirmer.', refresh: false });
    expect(refusalView(problem(422, 'RG_BANK_TX_SELF_CONFIRMATION', 'Pas vous.'), 'x').titleKey).toBe('PAYMENTS.RECON.REFUSAL.FOUR_EYES');
    expect(refusalView(problem(403, null, null), 'Accès refusé.')).toMatchObject({ titleKey: 'PAYMENTS.RECON.REFUSAL.FORBIDDEN', detail: 'Accès refusé.' });
    expect(refusalView(problem(422, 'RG_OTHER', 'Autre refus.'), 'x')).toMatchObject({ titleKey: null, detail: 'Autre refus.' });
    expect(refusalView(new Error('réseau'), 'Erreur générique.')).toMatchObject({ rule: null, titleKey: null, detail: 'Erreur générique.', refresh: false });
  });

  it('writes a refusal on one line for the other reconciliation dialogs', () => {
    const t = (k: string) => `[${k}]`;
    expect(refusalMessage(problem(422, 'RG_BANK_MATCH_CURRENCY_MISMATCH', 'Devises différentes.'), 'x', t))
      .toBe('[PAYMENTS.RECON.REFUSAL.CURRENCY] — Devises différentes.');
    expect(refusalMessage(problem(422, 'RG_OTHER', 'Autre refus.'), 'x', t)).toBe('Autre refus.');
    expect(refusalMessage(null, 'Erreur.', t)).toBe('Erreur.');
  });
});

describe('match.logic — transfer references, payer, remittance', () => {
  it('names the MT103 reference source, unknown sources generically', () => {
    expect(mt103SourceKey('INSTR_ID')).toEqual({ key: 'PAYMENTS.RECON.MT103_SOURCE.INSTR_ID', code: 'INSTR_ID' });
    expect(mt103SourceKey('ofx_refnum')?.key).toBe('PAYMENTS.RECON.MT103_SOURCE.OFX_REFNUM');
    expect(mt103SourceKey('NEW_FIELD')).toEqual({ key: 'PAYMENTS.RECON.MT103_SOURCE.UNKNOWN', code: 'NEW_FIELD' });
    expect(mt103SourceKey(null)).toBeNull();
  });

  it('clips long text on one line with an ellipsis and keeps the full text for the tooltip', () => {
    expect(clipText('  Paiement   facture\nde test  ', 40)).toEqual({ text: 'Paiement facture de test', full: 'Paiement facture de test', clipped: false });
    const c = clipText('Motif de virement fictif beaucoup trop long pour la cellule', 20)!;
    expect(c.clipped).toBe(true);
    expect(c.text.length).toBeLessThanOrEqual(20);
    expect(c.text.endsWith('…')).toBe(true);
    expect(c.full).toBe('Motif de virement fictif beaucoup trop long pour la cellule');
    expect(clipText('   ', 20)).toBeNull();
    expect(clipText(null, 20)).toBeNull();
  });

  it('shows the MT103 reference with its source and a short UETR; the bank reference only when different', () => {
    const v = transferRefsView(tx({
      mt103Reference: 'MT103-TEST-REF-0001', mt103ReferenceSource: 'END_TO_END_ID',
      uetr: '00000000-0000-4000-8000-000000000001', reference: 'mt103-test-ref-0001',
    }));
    expect(v.mt103?.text).toBe('MT103-TEST-REF-0001');
    expect(v.source?.key).toBe('PAYMENTS.RECON.MT103_SOURCE.END_TO_END_ID');
    expect(v.uetrShort).toBe('00000000…');
    expect(v.uetr).toBe('00000000-0000-4000-8000-000000000001');
    expect(v.bankReference).toBeNull();
    expect(transferRefsView(tx({ mt103Reference: 'MT103-TEST-REF-0001', reference: 'BANK-TEST-9' })).bankReference?.text).toBe('BANK-TEST-9');
    const plain = transferRefsView(tx({ mt103Reference: null, reference: 'BANK-TEST-9' }));
    expect(plain.mt103).toBeNull();
    expect(plain.source).toBeNull();
    expect(plain.bankReference?.text).toBe('BANK-TEST-9');
    expect(plain.uetrShort).toBeNull();
  });

  it('shows the payer and the remittance (else the description), never the same text twice', () => {
    expect(payerView(tx({ counterpartyName: 'Payeur Test SARL', remittanceInfo: 'Facture FAC-TEST-0501', description: 'VIR RECU' })))
      .toMatchObject({ payer: { text: 'Payeur Test SARL' }, text: { text: 'Facture FAC-TEST-0501' } });
    expect(payerView(tx({ counterpartyName: null, remittanceInfo: null, description: 'VIR RECU TEST' })).text?.text).toBe('VIR RECU TEST');
    expect(payerView(tx({ counterpartyName: 'Payeur Test', remittanceInfo: 'payeur test', description: 'VIR RECU' })).text?.text).toBe('VIR RECU');
    expect(payerView(tx({ counterpartyName: null, remittanceInfo: null, description: null }))).toEqual({ payer: null, text: null });
  });

  it('badges a line strategy only when it differs from the statement strategy', () => {
    expect(rowStrategyBadge('SWIFT_AUTO_MATCH', 'swift_auto_match')).toBeNull();
    expect(rowStrategyBadge('DOMESTIC_PROBABILISTIC', 'SWIFT_AUTO_MATCH')).toBe('DOMESTIC_PROBABILISTIC');
    expect(rowStrategyBadge('MANUAL_ONLY', null)).toBe('MANUAL_ONLY');
    expect(rowStrategyBadge(null, 'SWIFT_AUTO_MATCH')).toBeNull();
  });
});

describe('match.logic — manual entry: author, four eyes, document', () => {
  const names = new Map([[42, 'Agent Test']]);

  it('labels the author: you, the resolved name, or #id; nothing for an imported line', () => {
    expect(isManualLine(tx({ enteredBy: 42 }))).toBe(true);
    expect(isManualLine(tx({ enteredBy: null }))).toBe(false);
    expect(enteredByLabel(42, 42, names, 'Vous')).toBe('Vous');
    expect(enteredByLabel(42, 7, names, 'Vous')).toBe('Agent Test');
    expect(enteredByLabel(43, 7, names, 'Vous')).toBe('#43');
    expect(enteredByLabel(null, 7, names, 'Vous')).toBeNull();
  });

  it('warns (without blocking) when the author is about to confirm their own entry', () => {
    expect(selfConfirmWarning(tx({ statut: 'UNMATCHED', enteredBy: 42 }), 42)).toBe(true);
    expect(selfConfirmWarning(tx({ statut: 'UNMATCHED', enteredBy: 42 }), 7)).toBe(false);
    expect(selfConfirmWarning(tx({ statut: 'CONFIRMED', enteredBy: 42 }), 42)).toBe(false);
    expect(selfConfirmWarning(tx({ statut: 'UNMATCHED', enteredBy: null }), 42)).toBe(false);
    expect(selfConfirmWarning(tx({ statut: 'UNMATCHED', enteredBy: 42 }), null)).toBe(false);
  });

  it('offers the document upload after confirming a manual entry that created a receipt', () => {
    expect(offerDocumentAfterConfirm(tx({ enteredBy: 42 }), 77, true)).toBe(true);
    expect(offerDocumentAfterConfirm(tx({ enteredBy: null, sourceDocumentRef: 'AVIS-TEST-1' }), 77, true)).toBe(true);
    expect(offerDocumentAfterConfirm(tx({ enteredBy: null, sourceDocumentRef: null }), 77, true)).toBe(false);
    expect(offerDocumentAfterConfirm(tx({ enteredBy: 42 }), null, true)).toBe(false);
    expect(offerDocumentAfterConfirm(tx({ enteredBy: 42 }), 77, false)).toBe(false);
  });
});

describe('match.logic — « Rejeter » needs a confirmation (irreversible, P3-F1c)', () => {
  const ctx = {
    lang: 'fr',
    t: (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key),
    formatDate: (iso: string | null) => `date(${iso})`,
    formatAmount: (amount: number | null, currency: string | null) => `${amount} ${currency}`,
  };
  const ref = () => ({ closed: 0, close() { this.closed++; } });

  it('opening the dialog sends nothing; « Annuler » only closes', () => {
    const onConfirm = vi.fn();
    const d = rejectConfirmDialog(tx(), ctx, onConfirm);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(d.closeOnBackdrop).toBe(false);
    expect(d.buttons.map(b => b.label)).toEqual(['PAYMENTS.COMMON.CANCEL', 'PAYMENTS.TX_TABLE.BTN.REJECT']);
    const r = ref();
    d.buttons[0].action(r);
    expect(r.closed).toBe(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('« Rejeter » in the dialog closes it and rejects once (a second click does nothing)', () => {
    const onConfirm = vi.fn();
    const d = rejectConfirmDialog(tx(), ctx, onConfirm);
    const r = ref();
    d.buttons[1].action(r);
    d.buttons[1].action(r);
    expect(r.closed).toBe(2);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(d.buttons[1].variant).toBe('primary');
  });

  it('the text names the line (date, amount in its currency, reference), the proposed invoice and says it is final', () => {
    const d = rejectConfirmDialog(tx({ mt103Reference: 'MT-TEST-9' }), ctx, () => {});
    expect(d.title).toBe('PAYMENTS.RECON.TX.REJECT_TITLE');
    expect(d.body).toContain('PAYMENTS.RECON.TX.REJECT_TEXT');
    expect(d.body).toContain('"date":"date(2026-12-01)"');
    expect(d.body).toContain('"amount":"1200 EUR"');
    expect(d.body).toContain('"reference":"MT-TEST-9"');
    expect(d.body).toContain('PAYMENTS.RECON.TX.REJECT_PROPOSED {"invoice":"FAC-TEST-0501"}');
    expect(d.body).toContain('PAYMENTS.RECON.TX.REJECT_FINAL');
    const plain = rejectConfirmDialog(tx({ proposedInvoiceNumber: null }), ctx, () => {});
    expect(plain.body).toContain('"reference":"REF-TEST-1"');
    expect(plain.body).not.toContain('REJECT_PROPOSED');
    expect(rejectConfirmDialog(tx({ reference: null, mt103Reference: ' ' }), ctx, () => {}).body).toContain('"reference":"—"');
  });
});

describe('match.logic — statement strategy and tolerance', () => {
  it('reads the applied strategy and tolerance, with or without an account', () => {
    expect(importMatchingView({ bankAccountId: 3, bankAccountLabel: 'Compte test', bankAccountStrategy: 'SWIFT_AUTO_MATCH',
                                effectiveStrategy: 'SWIFT_AUTO_MATCH', effectiveTolerancePct: 0.25 }))
      .toEqual({ strategy: 'SWIFT_AUTO_MATCH', tolerancePct: 0.25, withoutAccount: false, accountLabel: 'Compte test' });
    expect(importMatchingView({ bankAccountId: null, effectiveStrategy: 'domestic_probabilistic', effectiveTolerancePct: 0.5 }))
      .toEqual({ strategy: 'DOMESTIC_PROBABILISTIC', tolerancePct: 0.5, withoutAccount: true, accountLabel: null });
  });

  it('falls back to the account strategy (older server) and tolerates missing or textual values', () => {
    expect(importMatchingView({ bankAccountId: 3, bankAccountLabel: ' ', bankAccountStrategy: 'MANUAL_ONLY' }))
      .toEqual({ strategy: 'MANUAL_ONLY', tolerancePct: null, withoutAccount: false, accountLabel: '#3' });
    expect(importMatchingView({ bankAccountId: null, effectiveTolerancePct: '0.5000' as unknown as number })?.tolerancePct).toBe(0.5);
    expect(importMatchingView({ bankAccountId: null })).toEqual({ strategy: null, tolerancePct: null, withoutAccount: true, accountLabel: null });
    expect(importMatchingView(null)).toBeNull();
  });
});
