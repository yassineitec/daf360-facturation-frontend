import type { BankTransaction, ImportSummary, MatchCandidateDto, MatchReasonDto } from '../payment.model';
import { httpStatus, serverRule } from '../bank-accounts/bank-account.logic';
import { serverMessage } from '../recouvrement-format';

/**
 * Règles pures de l'écran de rapprochement (F.06 phase 3, WP3.5 — lot P3-F1b) : score de confiance,
 * raisons FR / EN, candidates d'une proposition ambiguë, gestes permis, refus du serveur, références du
 * virement (MT103 / UETR), donneur d'ordre et motif, saisie manuelle (auteur, quatre yeux), stratégie et
 * tolérance d'un relevé. Testées sans DOM.
 *
 * JAMAIS de confirmation automatique : rien ici ne choisit une facture à la place du Finance Officer —
 * une proposition ambiguë n'a aucune présélection, et la confirmation part toujours d'un clic dans la
 * fenêtre de confirmation. Le serveur reste juge (entité, devise, débit, ligne déjà traitée, quatre
 * yeux) ; son message (`ProblemDetail.detail`) s'affiche quand il refuse.
 */

const code = (v: unknown): string => (v == null ? '' : String(v)).trim().toUpperCase();
const isEnglish = (lang: string | null | undefined): boolean => (lang ?? '').toLowerCase().startsWith('en');

// ── Permissions (BankReconciliationController / ReceiptValidationController) ────

/** Confirmer, rapprocher, rejeter, acompte, saisie manuelle : `FACT_MANAGE_PAYMENT` côté serveur. */
export const RECON_ACT_PERMISSION = 'FACT_MANAGE_PAYMENT';
/** Dépôt de la pièce d'un encaissement (`POST /recouvrement/receipts/{paymentId}/document`). */
export const RECEIPT_DOCUMENT_PERMISSIONS: readonly string[] = ['FACT_MANAGE_PAYMENT', 'FACT_VALIDATE_MANUAL_RECEIPT'];

export interface ReconciliationAccess {
  /** Boutons de rapprochement (confirmer, partiel, rejeter, rapprocher, acompte) et saisie manuelle. */
  canAct:            boolean;
  /** « Joindre la pièce » sur l'encaissement créé par une confirmation. */
  canAttachDocument: boolean;
}

/** Ce que l'utilisateur peut faire sur l'écran — mêmes droits que le serveur (qui revérifie). */
export function reconciliationAccess(has: (permission: string) => boolean): ReconciliationAccess {
  return { canAct: has(RECON_ACT_PERMISSION), canAttachDocument: RECEIPT_DOCUMENT_PERMISSIONS.some(has) };
}

// ── Score de confiance (0-100) ──────────────────────────────────────────────

export type ConfidenceBand = 'HIGH' | 'MEDIUM' | 'LOW';
/** À partir de 90 : élevée (référence exacte, montant = reste dû…). */
export const CONFIDENCE_HIGH_MIN = 90;
/** De 70 à 89 : moyenne ; en dessous : faible (une proposition ambiguë est plafonnée à 50 par le serveur). */
export const CONFIDENCE_MEDIUM_MIN = 70;

/** Score affichable : entier de 0 à 100 ; `null` sans score ou valeur illisible. */
export function normalizeScore(v: unknown): number | null {
  if (v == null || (typeof v === 'string' && !v.trim())) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : null;
}

/** Bande de couleur du score, calculée sur la valeur AFFICHÉE (89,6 → 90 → élevée). */
export function confidenceBand(score: unknown): ConfidenceBand | null {
  const n = normalizeScore(score);
  if (n == null) return null;
  return n >= CONFIDENCE_HIGH_MIN ? 'HIGH' : n >= CONFIDENCE_MEDIUM_MIN ? 'MEDIUM' : 'LOW';
}

export interface ConfidenceView {
  value:    number;
  band:     ConfidenceBand;
  /** Clé i18n du libellé de la bande (« élevée »…). */
  labelKey: string;
  /** Classe CSS de la pastille (conf-high / conf-medium / conf-low). */
  cls:      string;
}

const BAND_CLASS: Record<ConfidenceBand, string> = { HIGH: 'conf-high', MEDIUM: 'conf-medium', LOW: 'conf-low' };

export function confidenceView(score: unknown): ConfidenceView | null {
  const value = normalizeScore(score);
  const band = confidenceBand(value);
  if (value == null || band == null) return null;
  return { value, band, labelKey: `PAYMENTS.RECON.MATCH.BAND.${band}`, cls: BAND_CLASS[band] };
}

// ── Raisons (codes stables, libellés FR / EN de GET /match-reasons) ─────────

/** positive = argument pour la facture ; caution = à vérifier ; blocking = empêche le rapprochement ; info = pas de proposition. */
export type ReasonTone = 'positive' | 'caution' | 'blocking' | 'info';

const POSITIVE = new Set([
  'MT103_REF_EQ_INVOICE', 'REFERENCE_EQ_INVOICE', 'REMITTANCE_HAS_INVOICE', 'INVOICE_NUMBER_IN_TEXT',
  'AMOUNT_EXACT', 'AMOUNT_WITHIN_TOLERANCE', 'CLIENT_NAME_MATCH', 'CLIENT_NAME_PARTIAL', 'CLIENT_NAME_IN_TEXT',
  'DATE_NEAR_DUE', 'DATE_AFTER_REMINDER',
]);
const CAUTION = new Set(['AMOUNT_PARTIAL', 'AMOUNT_EXCEEDS_DUE', 'CLIENT_NAME_MISMATCH', 'AMBIGUOUS']);
const BLOCKING = new Set(['CURRENCY_MISMATCH', 'NOT_A_CREDIT']);

/** Ton d'une raison ; code inconnu (serveur plus récent) → info. */
export function reasonTone(reasonCode: string | null | undefined): ReasonTone {
  const c = code(reasonCode);
  if (POSITIVE.has(c)) return 'positive';
  if (CAUTION.has(c)) return 'caution';
  if (BLOCKING.has(c)) return 'blocking';
  return 'info';
}

const TONE_ICON: Record<ReasonTone, string> = { positive: 'check_circle', caution: 'warning', blocking: 'block', info: 'info' };

/** Libellés connus, par code (majuscules) — la liste de `GET /bank-reconciliation/match-reasons`. */
export type ReasonCatalogue = ReadonlyMap<string, MatchReasonDto>;

export function reasonCatalogue(list: readonly (MatchReasonDto | null | undefined)[] | null | undefined): ReasonCatalogue {
  const map = new Map<string, MatchReasonDto>();
  for (const r of list ?? []) {
    const c = code(r?.code);
    if (r && c && !map.has(c)) map.set(c, r);
  }
  return map;
}

function pickLabel(fr: string | null | undefined, en: string | null | undefined, lang: string | null | undefined): string | null {
  const [first, second] = isEnglish(lang) ? [en, fr] : [fr, en];
  return (first ?? '').trim() || (second ?? '').trim() || null;
}

/**
 * Libellé d'une raison dans la langue de l'écran : celui du catalogue (`/match-reasons`), sinon celui que
 * la transaction porte, sinon — code inconnu de l'un comme de l'autre — le code lui-même.
 */
export function reasonLabel(reason: MatchReasonDto | string | null | undefined, lang: string | null | undefined,
                            catalogue: ReasonCatalogue | null | undefined): string {
  const own = reason && typeof reason === 'object' ? reason : null;
  const c = code(typeof reason === 'string' ? reason : reason?.code);
  const known = c ? catalogue?.get(c) : undefined;
  return (known ? pickLabel(known.labelFr, known.labelEn, lang) : null)
    ?? (own ? pickLabel(own.labelFr, own.labelEn, lang) : null)
    ?? (c || '—');
}

export interface ReasonView {
  code:  string;
  label: string;
  tone:  ReasonTone;
  icon:  string;
}

/** Les raisons à afficher, dans l'ordre du serveur, sans doublon ni code vide. */
export function reasonViews(reasons: readonly (MatchReasonDto | string | null | undefined)[] | null | undefined,
                            lang: string | null | undefined, catalogue: ReasonCatalogue | null | undefined): ReasonView[] {
  const seen = new Set<string>();
  const out: ReasonView[] = [];
  for (const r of reasons ?? []) {
    const c = code(typeof r === 'string' ? r : r?.code);
    if (!c || seen.has(c)) continue;
    seen.add(c);
    const tone = reasonTone(c);
    out.push({ code: c, label: reasonLabel(r, lang, catalogue), tone, icon: TONE_ICON[tone] });
  }
  return out;
}

/**
 * Ligne non rapprochée : la raison qui explique l'absence de proposition (bloquante d'abord, puis
 * informative, sinon la première), pour la cellule « Facture proposée ». `null` pour une autre ligne.
 */
export function noProposalReason(tx: Pick<BankTransaction, 'statut' | 'matchReasons'> | null | undefined,
                                 lang: string | null | undefined, catalogue: ReasonCatalogue | null | undefined): ReasonView | null {
  if (code(tx?.statut) !== 'UNMATCHED') return null;
  const views = reasonViews(tx?.matchReasons, lang, catalogue);
  return views.find(v => v.tone === 'blocking') ?? views.find(v => v.tone === 'info') ?? views[0] ?? null;
}

// ── Candidates (au plus 3) et choix de la facture ───────────────────────────

/** Le serveur garde les 3 meilleures candidates ; l'écran n'en montre jamais plus. */
export const TOP_CANDIDATES = 3;

export interface CandidateView {
  invoiceId:     number;
  invoiceNumber: string | null;
  clientName:    string | null;
  score:         number | null;
  amountDue:     number | null;
  currency:      string | null;
  dueDate:       string | null;
  reasons:       MatchReasonDto[];
  /** La facture proposée par le serveur (la mieux notée). */
  proposed:      boolean;
  /** Choisissable : même devise que l'opération (le serveur refuse une autre devise). */
  selectable:    boolean;
  /** Clé i18n de la raison d'un choix impossible. */
  blockKey:      string | null;
}

function sameCurrency(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = code(a), y = code(b);
  return !x || !y || x === y;
}

function amountOf(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Les candidates de la transaction, dans l'ordre du serveur (score, écart de montant, échéance la plus
 * ancienne — la proposée en tête), sans doublon, 3 au plus. Ligne sans candidates mais avec une facture
 * proposée (serveur antérieur à WP3.2) : la proposée seule, toujours confirmable.
 */
export function candidateViews(tx: Pick<BankTransaction, 'candidates' | 'proposedInvoiceId' | 'proposedInvoiceNumber'
  | 'proposedClientNom' | 'confidence' | 'matchReasons' | 'devise'> | null | undefined): CandidateView[] {
  if (!tx) return [];
  const seen = new Set<number>();
  const out: CandidateView[] = [];
  for (const c of tx.candidates ?? []) {
    const id = Number((c as MatchCandidateDto | null)?.invoiceId);
    if (!c || !Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    const selectable = sameCurrency(c.currency, tx.devise);
    out.push({
      invoiceId: id, invoiceNumber: c.invoiceNumber ?? null, clientName: c.clientName ?? null,
      score: normalizeScore(c.score), amountDue: amountOf(c.amountDue), currency: c.currency ?? null,
      dueDate: c.dueDate ?? null, reasons: c.reasons ?? [], proposed: id === tx.proposedInvoiceId,
      selectable, blockKey: selectable ? null : 'PAYMENTS.RECON.MATCH.SELECT.CURRENCY',
    });
    if (out.length === TOP_CANDIDATES) break;
  }
  if (!out.length && tx.proposedInvoiceId != null) {
    out.push({
      invoiceId: tx.proposedInvoiceId, invoiceNumber: tx.proposedInvoiceNumber ?? null,
      clientName: tx.proposedClientNom ?? null, score: normalizeScore(tx.confidence), amountDue: null,
      currency: null, dueDate: null, reasons: tx.matchReasons ?? [], proposed: true, selectable: true, blockKey: null,
    });
  }
  return out;
}

/** Proposition ambiguë : drapeau du serveur, ou raison AMBIGUOUS. */
export function isAmbiguous(tx: Pick<BankTransaction, 'ambiguous' | 'matchReasons'> | null | undefined): boolean {
  return tx?.ambiguous === true || (tx?.matchReasons ?? []).some(r => code(r?.code) === 'AMBIGUOUS');
}

/**
 * Facture cochée à l'ouverture de la confirmation : AUCUNE pour une proposition ambiguë (le Finance
 * Officer choisit parmi les candidates) ; sinon la proposée si elle est choisissable ; sinon aucune.
 */
export function initialCandidateSelection(tx: Pick<BankTransaction, 'ambiguous' | 'matchReasons'> | null | undefined,
                                          candidates: readonly CandidateView[]): number | null {
  if (isAmbiguous(tx)) return null;
  return candidates.find(c => c.proposed && c.selectable)?.invoiceId ?? null;
}

/** Statuts sur lesquels une action de rapprochement est encore possible (serveur : `OPEN_STATUSES`). */
export const OPEN_STATUSES: readonly string[] = ['UNMATCHED', 'PROPOSED'];

export function isOpenTx(tx: Pick<BankTransaction, 'statut'> | null | undefined): boolean {
  return OPEN_STATUSES.includes(code(tx?.statut));
}

/** Opération au débit (montant ≤ 0) : jamais rapprochée d'une facture client ni enregistrée en acompte. */
export function isDebit(tx: Pick<BankTransaction, 'montant'> | null | undefined): boolean {
  const n = Number(tx?.montant);
  return Number.isFinite(n) && n <= 0;
}

export interface SelectionCheck {
  ok:        boolean;
  /** Clé i18n de ce qui manque, `null` si la confirmation peut partir. */
  reasonKey: string | null;
}

/**
 * La confirmation peut-elle partir avec la facture cochée ? Ligne encore ouverte, au crédit, facture
 * choisie parmi les candidates et dans la devise de l'opération. Le serveur revérifie tout.
 */
export function checkCandidateSelection(tx: Pick<BankTransaction, 'statut' | 'montant' | 'ambiguous' | 'matchReasons'> | null | undefined,
                                        candidates: readonly CandidateView[], selectedId: number | null | undefined): SelectionCheck {
  const KO = (reasonKey: string): SelectionCheck => ({ ok: false, reasonKey });
  if (!isOpenTx(tx)) return KO('PAYMENTS.RECON.MATCH.SELECT.NOT_OPEN');
  if (isDebit(tx)) return KO('PAYMENTS.RECON.MATCH.SELECT.DEBIT');
  const chosen = selectedId == null ? undefined : candidates.find(c => c.invoiceId === selectedId);
  if (!chosen) return KO(isAmbiguous(tx) ? 'PAYMENTS.RECON.MATCH.SELECT.CHOOSE_AMBIGUOUS' : 'PAYMENTS.RECON.MATCH.SELECT.CHOOSE');
  if (!chosen.selectable) return KO(chosen.blockKey ?? 'PAYMENTS.RECON.MATCH.SELECT.CHOOSE');
  return { ok: true, reasonKey: null };
}

// ── Gestes d'une ligne ──────────────────────────────────────────────────────

export interface TxActions {
  confirm: boolean;
  partial: boolean;
  reject:  boolean;
  /** Rapprochement manuel (recherche d'une facture). */
  match:   boolean;
  acompte: boolean;
  /** Joindre la pièce justificative à l'encaissement créé. */
  attach:  boolean;
  /**
   * Quatre yeux : saisie manuelle de l'utilisateur lui-même — ses validations (confirmer, partiel,
   * rapprocher, acompte) sont retirées, « à valider par un autre utilisateur » (le rejet reste permis).
   */
  fourEyes: boolean;
}

const NO_ACTION: TxActions = {
  confirm: false, partial: false, reject: false, match: false, acompte: false, attach: false, fourEyes: false,
};

/**
 * Boutons d'une ligne : rien sans `FACT_MANAGE_PAYMENT` (sauf la pièce, droit propre) ; une proposition
 * se confirme, se rapproche partiellement ou se rejette ; une ligne non rapprochée se rapproche (facture
 * cherchée), partiellement, ou devient un acompte ; un DÉBIT ne se rapproche jamais. Une ligne déjà
 * traitée n'a plus que « Joindre la pièce » quand la confirmation a créé un encaissement.
 *
 * Quatre yeux (serveur : 422 RG_BANK_MANUAL_FOUR_EYES) : l'auteur d'une saisie manuelle (`enteredBy` =
 * `me`) ne la valide pas — confirmer, partiel, rapprocher et acompte lui sont retirés ; il peut la rejeter.
 */
export function txActions(tx: Pick<BankTransaction, 'statut' | 'montant' | 'paymentId' | 'enteredBy'> | null | undefined,
                          access: ReconciliationAccess, me: number | null | undefined = null): TxActions {
  if (!tx) return NO_ACTION;
  const status = code(tx.statut);
  const credit = !isDebit(tx);
  const attach = access.canAttachDocument && tx.paymentId != null && (status === 'CONFIRMED' || status === 'PARTIALLY_MATCHED');
  if (!access.canAct) return { ...NO_ACTION, attach };
  const own = isManualLine(tx) && me != null && Number(tx.enteredBy) === Number(me);
  const validate = credit && !own;
  const fourEyes = own && credit && (status === 'PROPOSED' || status === 'UNMATCHED');
  if (status === 'PROPOSED') return { ...NO_ACTION, confirm: validate, partial: validate, reject: true, attach, fourEyes };
  if (status === 'UNMATCHED') return { ...NO_ACTION, match: validate, partial: validate, acompte: validate, attach, fourEyes };
  return { ...NO_ACTION, attach };
}

// ── Refus du serveur ────────────────────────────────────────────────────────

/** Titres localisés des refus connus ; le texte du serveur (`detail`, en français) s'affiche dessous. */
export const REFUSAL_TITLES: Readonly<Record<string, string>> = {
  RG_BANK_MATCH_OTHER_ENTITY:      'PAYMENTS.RECON.REFUSAL.OTHER_ENTITY',
  RG_BANK_MATCH_CURRENCY_MISMATCH: 'PAYMENTS.RECON.REFUSAL.CURRENCY',
  RG_BANK_TX_NOT_A_CREDIT:         'PAYMENTS.RECON.REFUSAL.DEBIT',
  RG_BANK_TX_ALREADY_PROCESSED:    'PAYMENTS.RECON.REFUSAL.ALREADY_PROCESSED',
  RG_BANK_MATCH_INVOICE_REQUIRED:  'PAYMENTS.RECON.REFUSAL.INVOICE_REQUIRED',
  RG_BANK_MANUAL_SOURCE_DOCUMENT:  'PAYMENTS.RECON.REFUSAL.SOURCE_DOCUMENT',
  RG_BANK_IMPORT_CURRENCY_MISMATCH: 'PAYMENTS.RECON.REFUSAL.ACCOUNT_CURRENCY',
  RG_BANK_ACCOUNT_MANUAL_ONLY:     'PAYMENTS.RECON.REFUSAL.MANUAL_ONLY',
  /** Quatre yeux (backend 233bc1b4) : l'auteur d'une saisie manuelle ne la confirme pas (ni partiel, ni acompte). */
  RG_BANK_MANUAL_FOUR_EYES:        'PAYMENTS.RECON.REFUSAL.FOUR_EYES',
};

export interface RefusalView {
  rule:     string | null;
  /** Titre localisé (refus connu, quatre yeux, droit manquant) ; `null` = le texte du serveur seul. */
  titleKey: string | null;
  /** `ProblemDetail.detail` du serveur, sinon le texte générique. */
  detail:   string;
  /** La ligne a changé côté serveur (déjà traitée, introuvable, conflit) : la liste se recharge. */
  refresh:  boolean;
}

/**
 * Refus d'une action de rapprochement. Quatre yeux : RG_BANK_MANUAL_FOUR_EYES (et, par prudence, tout code
 * contenant FOUR_EYES ou SELF) prend le titre « quatre yeux » ; dans tous les cas le texte du serveur
 * s'affiche.
 */
export function refusalView(err: unknown, fallback: string): RefusalView {
  const rule = serverRule(err);
  const r = code(rule);
  const status = httpStatus(err);
  let titleKey: string | null = r ? REFUSAL_TITLES[r] ?? null : null;
  if (!titleKey && r && /FOUR_EYES|SELF/.test(r)) titleKey = 'PAYMENTS.RECON.REFUSAL.FOUR_EYES';
  if (!titleKey && status === 403) titleKey = 'PAYMENTS.RECON.REFUSAL.FORBIDDEN';
  return {
    rule, titleKey, detail: serverMessage(err, fallback),
    refresh: r === 'RG_BANK_TX_ALREADY_PROCESSED' || status === 404 || status === 409,
  };
}

/**
 * Le refus sur une ligne de texte (fenêtres de rapprochement manuel, partiel, acompte) : « Titre — texte du
 * serveur », ou le texte seul quand le refus n'a pas de titre connu.
 */
export function refusalMessage(err: unknown, fallback: string, t: (key: string) => string): string {
  const v = refusalView(err, fallback);
  return v.titleKey ? `${t(v.titleKey)} — ${v.detail}` : v.detail;
}

// ── Rejet d'une ligne (irréversible) ────────────────────────────────────────

/** Une fenêtre de confirmation, de la forme qu'attend `ModalService.open` de la lib. */
export interface ConfirmDialogSpec {
  title:           string;
  icon:            string;
  body:            string;
  size:            'sm';
  closeOnBackdrop: false;
  buttons: { label: string; variant: 'primary' | 'secondary'; icon?: string; action: (ref: { close(): void }) => void }[];
}

/**
 * Confirmation de « Rejeter » (F.06 phase 3, P3-F1c) : un rejet est définitif — la ligne passe REJECTED, n'est
 * plus jamais proposée ni rapprochée, et le serveur refuse ensuite toute action sur elle. Rien ne part avant le
 * clic sur « Rejeter » : « Annuler » (et la fermeture) ne fait que refermer ; le clic de confirmation referme
 * puis appelle `onConfirm` une seule fois. Le texte rappelle la ligne (date, montant dans sa devise, référence)
 * et la facture proposée.
 */
export function rejectConfirmDialog(
  tx: Pick<BankTransaction, 'transactionDate' | 'montant' | 'devise' | 'reference' | 'mt103Reference' | 'proposedInvoiceNumber'>,
  ctx: { lang: string | null | undefined; t: (key: string, params?: Record<string, unknown>) => string;
         formatDate: (iso: string | null, lang: string | null | undefined) => string;
         formatAmount: (amount: number | null, currency: string | null, lang: string | null | undefined) => string },
  onConfirm: () => void,
): ConfirmDialogSpec {
  const reference = (tx.mt103Reference ?? '').trim() || (tx.reference ?? '').trim() || '—';
  const invoice = (tx.proposedInvoiceNumber ?? '').trim();
  const body = [
    ctx.t('PAYMENTS.RECON.TX.REJECT_TEXT', {
      date: ctx.formatDate(tx.transactionDate ?? null, ctx.lang),
      amount: ctx.formatAmount(tx.montant ?? null, tx.devise ?? null, ctx.lang),
      reference,
    }),
    invoice ? ctx.t('PAYMENTS.RECON.TX.REJECT_PROPOSED', { invoice }) : '',
    ctx.t('PAYMENTS.RECON.TX.REJECT_FINAL'),
  ].filter(Boolean).join(' ');
  let done = false;
  return {
    title: ctx.t('PAYMENTS.RECON.TX.REJECT_TITLE'),
    icon: 'block',
    body,
    size: 'sm',
    closeOnBackdrop: false,
    buttons: [
      { label: ctx.t('PAYMENTS.COMMON.CANCEL'), variant: 'secondary', action: ref => ref.close() },
      { label: ctx.t('PAYMENTS.TX_TABLE.BTN.REJECT'), variant: 'primary', icon: 'block',
        action: ref => {
          ref.close();
          if (done) return;
          done = true;
          onConfirm();
        } },
    ],
  };
}

// ── Références du virement, donneur d'ordre, motif ──────────────────────────

/** Champs d'origine de la référence MT103 (`ParsedTransaction.Mt103Source`). */
export const MT103_SOURCES: readonly string[] = ['INSTR_ID', 'END_TO_END_ID', 'CREDITOR_REF', 'ACCT_SVCR_REF', 'OFX_REFNUM', 'MANUAL'];

/** Clé i18n du champ d'origine (code inconnu → libellé générique avec le code) ; `null` sans source. */
export function mt103SourceKey(source: string | null | undefined): { key: string; code: string } | null {
  const c = code(source);
  if (!c) return null;
  return { key: MT103_SOURCES.includes(c) ? `PAYMENTS.RECON.MT103_SOURCE.${c}` : 'PAYMENTS.RECON.MT103_SOURCE.UNKNOWN', code: c };
}

export interface ClippedText {
  /** Le texte affiché (tronqué avec « … »). */
  text:    string;
  /** Le texte complet (info-bulle). */
  full:    string;
  clipped: boolean;
}

/** Texte sur une ligne (espaces regroupés), tronqué à `max` caractères ; `null` s'il est vide. */
export function clipText(value: string | null | undefined, max: number): ClippedText | null {
  const full = (value ?? '').toString().replace(/\s+/g, ' ').trim();
  if (!full) return null;
  if (max < 2 || full.length <= max) return { text: full, full, clipped: false };
  return { text: `${full.slice(0, max - 1).trimEnd()}…`, full, clipped: true };
}

/** Caractères de l'UETR montrés dans le tableau (le reste au survol et dans le détail). */
export const UETR_SHORT = 8;

export interface TransferRefsView {
  mt103:         ClippedText | null;
  /** Champ d'origine de la référence MT103. */
  source:        { key: string; code: string } | null;
  uetr:          string | null;
  uetrShort:     string | null;
  /** Référence bancaire de l'opération, seulement si elle diffère de la référence MT103. */
  bankReference: ClippedText | null;
}

export function transferRefsView(tx: Pick<BankTransaction, 'mt103Reference' | 'mt103ReferenceSource' | 'uetr' | 'reference'> | null | undefined,
                                 max = 28): TransferRefsView {
  const mt103 = clipText(tx?.mt103Reference, max);
  const ref = clipText(tx?.reference, max);
  const uetr = (tx?.uetr ?? '').trim() || null;
  return {
    mt103,
    source: mt103 ? mt103SourceKey(tx?.mt103ReferenceSource) : null,
    uetr,
    uetrShort: uetr ? (uetr.length > UETR_SHORT ? `${uetr.slice(0, UETR_SHORT)}…` : uetr) : null,
    bankReference: ref && (!mt103 || code(ref.full) !== code(mt103.full)) ? ref : null,
  };
}

export interface PayerView {
  /** Donneur d'ordre (crédit) / bénéficiaire (débit). */
  payer: ClippedText | null;
  /** Motif du virement, sinon le libellé — jamais le même texte que le donneur d'ordre. */
  text:  ClippedText | null;
}

export function payerView(tx: Pick<BankTransaction, 'counterpartyName' | 'remittanceInfo' | 'description'> | null | undefined,
                          payerMax = 40, textMax = 70): PayerView {
  const payer = clipText(tx?.counterpartyName, payerMax);
  for (const candidate of [tx?.remittanceInfo, tx?.description]) {
    const t = clipText(candidate, textMax);
    if (t && (!payer || code(t.full) !== code(payer.full))) return { payer, text: t };
  }
  return { payer, text: null };
}

/**
 * Pastille de stratégie d'une LIGNE : seulement quand la proposition a été faite sous une autre stratégie
 * que celle du relevé (compte modifié depuis l'import), ou quand le relevé n'en dit rien.
 */
export function rowStrategyBadge(txStrategy: string | null | undefined, importStrategy: string | null | undefined): string | null {
  const tx = code(txStrategy);
  if (!tx) return null;
  return code(importStrategy) === tx ? null : tx;
}

// ── Saisie manuelle : auteur, quatre yeux, pièce ────────────────────────────

/** Ligne saisie à la main (le serveur ne donne l'auteur que pour les saisies manuelles). */
export function isManualLine(tx: Pick<BankTransaction, 'enteredBy'> | null | undefined): boolean {
  return tx?.enteredBy != null;
}

/** « Vous », le nom résolu, sinon « #id » ; `null` pour une ligne de relevé importé. */
export function enteredByLabel(enteredBy: number | null | undefined, me: number | null | undefined,
                               names: ReadonlyMap<number, string> | null | undefined, youLabel: string): string | null {
  if (enteredBy == null) return null;
  if (me != null && Number(me) === Number(enteredBy)) return youLabel;
  const name = names?.get(Number(enteredBy))?.trim();
  return name || `#${enteredBy}`;
}

/**
 * L'utilisateur s'apprête à confirmer SA saisie : l'écran le prévient (quatre yeux — la confirmation
 * revient à un autre Finance Officer) sans bloquer ; le serveur décide et son refus s'affiche.
 */
export function selfConfirmWarning(tx: Pick<BankTransaction, 'enteredBy' | 'statut'> | null | undefined,
                                   me: number | null | undefined): boolean {
  return isManualLine(tx) && me != null && Number(tx?.enteredBy) === Number(me) && isOpenTx(tx);
}

/** Après la confirmation d'une saisie manuelle (encaissement créé) : proposer le dépôt de la pièce. */
export function offerDocumentAfterConfirm(tx: Pick<BankTransaction, 'enteredBy' | 'sourceDocumentRef'> | null | undefined,
                                          paymentId: number | null | undefined, canAttachDocument: boolean): boolean {
  return paymentId != null && canAttachDocument && (isManualLine(tx) || !!(tx?.sourceDocumentRef ?? '').trim());
}

// ── Relevé : stratégie et tolérance appliquées ──────────────────────────────

export interface ImportMatchingView {
  /** Stratégie appliquée (celle du compte, sinon DOMESTIC_PROBABILISTIC). */
  strategy:       string | null;
  /** Tolérance appliquée, en % du reste dû. */
  tolerancePct:   number | null;
  withoutAccount: boolean;
  accountLabel:   string | null;
}

export function importMatchingView(imp: Pick<ImportSummary, 'bankAccountId' | 'bankAccountLabel' | 'bankAccountStrategy'
  | 'effectiveStrategy' | 'effectiveTolerancePct'> | null | undefined): ImportMatchingView | null {
  if (!imp) return null;
  const strategy = code(imp.effectiveStrategy) || code(imp.bankAccountStrategy) || null;
  const withoutAccount = imp.bankAccountId == null;
  return {
    strategy,
    tolerancePct: amountOf(imp.effectiveTolerancePct),
    withoutAccount,
    accountLabel: withoutAccount ? null : ((imp.bankAccountLabel ?? '').trim() || `#${imp.bankAccountId}`),
  };
}
