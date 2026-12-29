import type { AgingDistribution, AgingDistributionBucket } from '../payment.model';
import type { ReceivableStatus } from '../recouvrement-approvals/recouvrement-case.model';
import { agingBucketLabel } from '../recouvrement-queue/recouvrement-queue.logic';

/**
 * Distribution par tranche de la balance âgée (F.06 WP1F.5). Pures, testées seules.
 */

/** Anciennes tranches du filtre (avant WP1.7) — le serveur les accepte toujours. */
export const LEGACY_TRANCHES = ['NOT_DUE', 'D1_30', 'D31_60', 'D61_90', 'D90_PLUS'] as const;

/**
 * Échelle séquentielle à une teinte (clair → foncé) pour les tranches échues ; la tranche
 * « non échue » reste neutre. Classes littérales et complètes (UI-PLAYBOOK §3).
 */
const OVERDUE_SCALE = ['bg-danger/25', 'bg-danger/40', 'bg-danger/55', 'bg-danger/70', 'bg-danger/85', 'bg-danger'] as const;
const NOT_DUE_TONE = 'bg-teal/60';

export interface AgingSegment {
  code:    string;
  label:   string;
  count:   number;
  amount:  number;
  /** Part du montant total, 0–100. */
  pct:     number;
  /** Classe de fond du segment et de la pastille de la carte. */
  tone:    string;
}

/** Libellé d'une tranche dans la langue de l'écran : celui du serveur, sinon déduit du code. */
export function bucketLabel(b: Pick<AgingDistributionBucket, 'code' | 'labelFr' | 'labelEn'>, lang: string | null | undefined): string {
  const en = (lang ?? '').toLowerCase().startsWith('en');
  return (en ? b.labelEn : b.labelFr) || agingBucketLabel(b.code, lang);
}

/** Les segments, dans l'ordre de l'entité (vides compris), avec leur part du montant. */
export function toAgingSegments(dto: AgingDistribution | null | undefined, lang: string | null | undefined): AgingSegment[] {
  const buckets = dto?.buckets ?? [];
  const total = buckets.reduce((s, b) => s + Math.max(0, b.amount ?? 0), 0);
  let overdueIndex = 0;
  const overdueCount = buckets.filter(b => b.code !== 'NOT_DUE').length;
  return buckets.map(b => {
    const amount = b.amount ?? 0;
    let tone = NOT_DUE_TONE;
    if (b.code !== 'NOT_DUE') {
      // Étale les tranches échues sur l'échelle, la plus ancienne toujours au plus foncé.
      const step = overdueCount <= 1 ? OVERDUE_SCALE.length - 1
        : Math.round(overdueIndex * (OVERDUE_SCALE.length - 1) / (overdueCount - 1));
      tone = OVERDUE_SCALE[Math.min(OVERDUE_SCALE.length - 1, step)];
      overdueIndex++;
    }
    return {
      code: b.code,
      label: bucketLabel(b, lang),
      count: b.count ?? 0,
      amount,
      pct: total > 0 ? Math.round((Math.max(0, amount) / total) * 1000) / 10 : 0,
      tone,
    };
  });
}

/**
 * Options du filtre « Tranche de retard » : les tranches de l'entité quand la distribution est
 * connue, sinon les anciennes. Une valeur déjà choisie (état restauré, ancien code) reste
 * proposée pour ne pas disparaître du panneau.
 */
export function trancheOptions(
  dto: AgingDistribution | null | undefined, lang: string | null | undefined,
  legacyLabel: (code: string) => string, current?: string | null,
): { value: string; label: string }[] {
  const options = dto?.buckets?.length
    ? dto.buckets.map(b => ({ value: b.code, label: bucketLabel(b, lang) }))
    : LEGACY_TRANCHES.map(code => ({ value: code as string, label: legacyLabel(code) }));
  if (current && !options.some(o => o.value === current)) {
    options.push({
      value: current,
      label: (LEGACY_TRANCHES as readonly string[]).includes(current) ? legacyLabel(current) : agingBucketLabel(current, lang),
    });
  }
  return options;
}

/** Ordre fixe des statuts de créance non soldée (AgingDistributionDto.statusCounts). */
export const RECEIVABLE_OPEN_STATUSES: readonly ReceivableStatus[] = ['OPEN', 'PARTIALLY_PAID', 'DISPUTED', 'CONTENTIOUS', 'WRITTEN_OFF'];

/** Les statuts de créance présents (compte > 0), dans l'ordre fixe ; les inconnus à la suite. */
export function receivableStatusCounts(dto: AgingDistribution | null | undefined): { status: string; count: number }[] {
  const counts = dto?.statusCounts ?? {};
  const known = RECEIVABLE_OPEN_STATUSES.map(status => ({ status: status as string, count: counts[status] ?? 0 }));
  const extra = Object.keys(counts)
    .filter(k => !(RECEIVABLE_OPEN_STATUSES as readonly string[]).includes(k))
    .map(status => ({ status, count: counts[status] ?? 0 }));
  return [...known, ...extra].filter(s => s.count > 0);
}
