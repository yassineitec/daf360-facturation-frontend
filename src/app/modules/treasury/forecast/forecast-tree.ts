import type { ForecastLine } from './forecast.model';

export interface StatementNode {
  id: string;
  labelKey?: string;
  label?: string;
  level: 0 | 1 | 2 | 3;
  values: number[];
  lineCode?: string;
  auto?: boolean;
  manualMask?: boolean[];
  children?: StatementNode[];
  tone: 'in' | 'out' | 'nonop' | 'neutral';
}

export interface StatementGroupDef {
  id: string;
  labelKey: string;
  /** Sous-groupes template (niveau 2). Vide = intercompany : une ligne par entité. */
  sub: string[];
}

export interface StatementSectionDef {
  id: string;
  tone: StatementNode['tone'];
  labelKey: string;
  groups: StatementGroupDef[];
}

/** Niveau 0 = section (template), 1 = sous-section Third Parties / Intercompany,
 *  2 = groupe template, 3 = ligne Excel (ou entité IC). */
export const STATEMENT_LAYOUT: StatementSectionDef[] = [
  { id: 'CASH_IN', tone: 'in', labelKey: 'TREASURY_FC.ROW.CASH_IN', groups: [
      { id: 'IN_TP', labelKey: 'TREASURY_FC.ROW.THIRD_PARTIES', sub: ['TP_IN_INVOICES', 'TP_IN_WIP', 'TP_IN_BACKLOG', 'TP_IN_OTHER'] },
      { id: 'IC_IN', labelKey: 'TREASURY_FC.ROW.INTERCO_IN', sub: [] } ] },
  { id: 'CASH_OUT', tone: 'out', labelKey: 'TREASURY_FC.ROW.CASH_OUT', groups: [
      { id: 'OUT_TP', labelKey: 'TREASURY_FC.ROW.THIRD_PARTIES', sub: ['TP_OUT_PAYROLL', 'TP_OUT_OPEX'] },
      { id: 'IC_OUT', labelKey: 'TREASURY_FC.ROW.INTERCO_OUT', sub: [] } ] },
  { id: 'NONOP', tone: 'nonop', labelKey: 'TREASURY_FC.ROW.NON_OPERATIVE', groups: [
      { id: 'NONOP_G', labelKey: 'TREASURY_FC.ROW.NON_OPERATIVE_DETAIL', sub: ['NONOP'] } ] },
];

const sum = (a: number[], b: number[]) => a.map((v, i) => v + (b[i] ?? 0));
const zeros = (n: number) => Array.from({ length: n }, () => 0);
const isEmpty = (l: ForecastLine) => l.values.every(v => !v) && l.manual.every(v => v == null);

/** Range les lignes Excel du DTO sous les groupes du template et calcule les sous-totaux. */
export function buildStatementTree(lines: ForecastLine[], n: number, opts: { showEmpty: boolean }): StatementNode[] {
  const leaf = (l: ForecastLine, tone: StatementNode['tone']): StatementNode => ({
    id: l.code, label: l.label, level: 3, values: zeros(n).map((_, i) => l.values[i] ?? 0), lineCode: l.code,
    auto: l.auto, manualMask: zeros(n).map((_, i) => l.manual[i] != null), tone });
  const byGroup = (g: string) => lines.filter(l => l.group === g).sort((a, b) => a.order - b.order);
  const total = (nodes: StatementNode[]) => nodes.reduce((acc, k) => sum(acc, k.values), zeros(n));

  return STATEMENT_LAYOUT.map(sec => {
    const groups: StatementNode[] = sec.groups.map(g => {
      let children: StatementNode[];
      if (g.sub.length === 0) {           // intercompany : une ligne par entité
        children = byGroup(g.id).filter(l => opts.showEmpty || !isEmpty(l)).map(l => leaf(l, sec.tone));
      } else {
        children = g.sub.map(sg => {
          const kids = byGroup(sg).map(l => leaf(l, sec.tone));
          return { id: sg, labelKey: `TREASURY_FC.GROUP.${sg}`, level: 2 as const, tone: sec.tone,
                   values: total(kids), children: kids };
        });
      }
      return { id: g.id, labelKey: g.labelKey, level: 1 as const, tone: sec.tone, values: total(children), children };
    });
    return { id: sec.id, labelKey: sec.labelKey, level: 0 as const, tone: sec.tone, values: total(groups), children: groups };
  });
}
