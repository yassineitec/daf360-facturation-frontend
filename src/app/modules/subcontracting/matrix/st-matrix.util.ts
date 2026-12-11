import { StApprovalTierDto } from '../subcontracting.model';

export type MatrixWarning = { kind: 'gap'; from: number; to: number } | { kind: 'overlap'; a: string; b: string };

const label = (t: StApprovalTierDto) => `${t.minAmountEur} – ${t.maxAmountEur ?? '∞'}`;
/** Écart toléré entre deux tranches pour les considérer contiguës (montants à 3 décimales). */
const STEP = 0.001;

/** Trous et chevauchements entre tranches ACTIVES, triées par minimum. */
export function matrixWarnings(tiers: StApprovalTierDto[]): MatrixWarning[] {
  const active = tiers.filter(t => t.isActive).sort((a, b) => a.minAmountEur - b.minAmountEur);
  const out: MatrixWarning[] = [];
  if (active.length && active[0].minAmountEur > STEP + 1e-9) out.push({ kind: 'gap', from: 0, to: active[0].minAmountEur });
  for (let i = 1; i < active.length; i++) {
    const prev = active[i - 1], cur = active[i];
    if (prev.maxAmountEur === null || cur.minAmountEur <= prev.maxAmountEur) {
      out.push({ kind: 'overlap', a: label(prev), b: label(cur) });
    } else if (cur.minAmountEur - prev.maxAmountEur > STEP + 1e-9) {
      out.push({ kind: 'gap', from: prev.maxAmountEur, to: cur.minAmountEur });
    }
  }
  return out;
}
