import { CostInvoiceDto, CostLineDto, costCategoryDisplay, localizedLabel } from '../cost.model';
import type { CurrencyRateService, FxAt } from '../../../core/currency-rate.service';

/**
 * Mois de conversion d'une facture de coût : sa période comptable (« YYYY-MM »), celle où le P&L
 * range la dépense — repli sur le mois de la date de facture.
 */
export function costPeriod(inv: Pick<CostInvoiceDto, 'periodYear' | 'periodMonth' | 'invoiceDate'>): string {
  if (inv.periodYear && inv.periodMonth) return `${inv.periodYear}-${String(inv.periodMonth).padStart(2, '0')}`;
  return (inv.invoiceDate ?? '').slice(0, 7);
}

/**
 * Montant en EUR (pas dans la devise d'affichage : la colonne s'appelle « EUR »), converti au taux
 * mensuel de `at` comme le P&L ; « ≈ » si ce taux est provisoire. Remplace l'EUR enregistré sur la
 * facture (taux Admin du jour de saisie).
 */
export function formatEurAt(rates: CurrencyRateService, amount: number | null | undefined,
                            currency: string | null | undefined, at: FxAt): string {
  if (amount == null) return '—';
  const cur = (currency || 'EUR').toUpperCase();
  const eur = rates.convert(amount, cur, 'EUR', at);
  const approx = cur !== 'EUR' && (rates.needsFallbackRate(cur, at) || rates.needsFallbackRate('EUR', at));
  return (approx ? '≈ ' : '') + new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(eur);
}

/**
 * How a cost INVOICE (V93) is summarised on the list page and in the approval queue.
 *
 * The invoice is the unit of entry, approval and payment, but its category lives on each
 * of its lines — so every screen that shows "the category" of an invoice goes through
 * `invoiceCategorySummary()` here, and every category filter through
 * `invoiceHasCategory()` / `invoiceHasSubCategory()` (an invoice matches when ANY line does).
 */

/** DRAFT and RETURNED only — same rule `cost-display.canEdit()` applies to a status. */
export function canEditInvoice(inv: Pick<CostInvoiceDto, 'status'>): boolean {
  return inv.status === 'DRAFT' || inv.status === 'RETURNED';
}
export const canSubmitInvoice = canEditInvoice;

/** APPROVED (nothing paid) or PARTIALLY_PAID, with something still owed (V116). */
export function canReglementInvoice(inv: Pick<CostInvoiceDto, 'status' | 'amountRemaining'>): boolean {
  return (inv.status === 'APPROVED' || inv.status === 'PARTIALLY_PAID') && (inv.amountRemaining ?? 0) > 0;
}

/** What a new règlement may pay: net à payer (TTC − retenue à la source) minus what is already paid. */
export function invoicePayableAmount(inv: CostInvoiceDto): number {
  return inv.amountRemaining ?? inv.netToPay ?? (inv.grossAmountLocal - (inv.rsAmount ?? 0));
}

/** Distinct categories of the invoice's lines, in line order, localized. */
export function invoiceCategories(
  inv: Pick<CostInvoiceDto, 'lines'>, lang: string | null | undefined,
): { id: number; label: string }[] {
  const seen = new Map<number, string>();
  for (const l of inv.lines ?? []) {
    if (l.costCategoryId != null && !seen.has(l.costCategoryId)) {
      seen.set(l.costCategoryId,
        localizedLabel(l.costCategoryLabel, l.costCategoryLabelEn, lang) ?? String(l.costCategoryId));
    }
  }
  return [...seen].map(([id, label]) => ({ id, label }));
}

/** Distinct sub-categories of the invoice's lines, localized. */
export function invoiceSubCategories(
  inv: Pick<CostInvoiceDto, 'lines'>, lang: string | null | undefined,
): { id: number; label: string }[] {
  const seen = new Map<number, string>();
  for (const l of inv.lines ?? []) {
    if (l.costSubCategoryId != null && !seen.has(l.costSubCategoryId)) {
      seen.set(l.costSubCategoryId,
        localizedLabel(l.costSubCategoryLabel, l.costSubCategoryLabelEn, lang) ?? String(l.costSubCategoryId));
    }
  }
  return [...seen].map(([id, label]) => ({ id, label }));
}

/**
 * One category for the whole invoice → that category (with the sub-category when every
 * line shares it); several → "first +N" (COST.LINES.CATEGORY_MORE); none → "—".
 */
export function invoiceCategorySummary(
  inv: Pick<CostInvoiceDto, 'lines'>,
  lang: string | null | undefined,
  t: (key: string, params?: Record<string, unknown>) => string,
): string {
  const cats = invoiceCategories(inv, lang);
  if (cats.length === 0) return '—';
  if (cats.length === 1) {
    const subs = invoiceSubCategories(inv, lang);
    const lines = inv.lines ?? [];
    const allShareSub = subs.length === 1 && lines.every(l => l.costSubCategoryId === subs[0].id);
    return allShareSub
      ? costCategoryDisplay({ costCategoryLabel: cats[0].label, costSubCategoryLabel: subs[0].label })
      : cats[0].label;
  }
  return t('COST.LINES.CATEGORY_MORE', { first: cats[0].label, count: cats.length - 1 });
}

export function invoiceHasCategory(inv: Pick<CostInvoiceDto, 'lines'>, categoryId: number): boolean {
  return (inv.lines ?? []).some((l: CostLineDto) => l.costCategoryId === categoryId);
}

export function invoiceHasSubCategory(inv: Pick<CostInvoiceDto, 'lines'>, subCategoryId: number): boolean {
  return (inv.lines ?? []).some((l: CostLineDto) => l.costSubCategoryId === subCategoryId);
}

/** Search haystack: reference, supplier, supplier invoice number, every line description. */
export function invoiceMatchesText(inv: CostInvoiceDto, q: string): boolean {
  if (!q) return true;
  return [
    inv.reference, inv.supplierName, inv.supplierInvoiceNumber, inv.notes,
    ...(inv.lines ?? []).map(l => l.label),
  ].some(v => (v ?? '').toLowerCase().includes(q));
}
