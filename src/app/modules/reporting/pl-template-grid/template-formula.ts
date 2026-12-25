/**
 * Minimal Excel formula evaluator for the P&L Template grid.
 * Tokenizer + recursive-descent parser. No eval / Function.
 */

export interface GridCell {
  address: string;
  value: number | null;
  formula: string | null;
  editable: boolean;
}

export interface GridRow {
  excelRow: number;
  label: string;
  bold: boolean;
  months: GridCell[];
  ytd: GridCell | null;
}

export interface RecalcResult {
  values: Map<string, number | null>;
  uncomputed: Set<string>;
}

class UnsupportedError extends Error {}
class EvalError extends Error {}

type Tok =
  | { t: 'num'; v: number }
  | { t: 'ref'; v: string }
  | { t: 'id'; v: string }
  | { t: 'op'; v: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new UnsupportedError('number');
      out.push({ t: 'num', v: parseFloat(m[0]) });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z$]/.test(c)) {
      const m = /^\$?[A-Za-z]+\$?\d+(?![A-Za-z0-9_(])/.exec(src.slice(i));
      if (m) {
        out.push({ t: 'ref', v: m[0].replace(/\$/g, '').toUpperCase() });
        i += m[0].length;
        continue;
      }
      const id = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i));
      if (!id) throw new UnsupportedError('token');
      out.push({ t: 'id', v: id[0].toUpperCase() });
      i += id[0].length;
      continue;
    }
    if ('+-*/(),:'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
    throw new UnsupportedError('char ' + c); // '!', '"', '<', '>', '=', '&', '%' ...
  }
  return out;
}

function colToIndex(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
function indexToCol(n: number): string {
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
function splitRef(ref: string): { col: string; row: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(ref)!;
  return { col: m[1], row: parseInt(m[2], 10) };
}

/** A parsed value: a scalar (null = blank) or a list of values from a range / ref */
type Val = { k: 'num'; v: number } | { k: 'blank' } | { k: 'list'; v: (number | null)[] };

export function evaluate(formula: string, lookup: (addr: string) => number | null): number | null {
  try {
    let src = formula.trim();
    if (src.startsWith('=')) src = src.slice(1);
    const toks = tokenize(src);
    let p = 0;
    const peek = () => toks[p];
    const isOp = (v: string) => peek()?.t === 'op' && (peek() as any).v === v;

    const scalar = (x: Val): number => {
      if (x.k === 'num') return x.v;
      if (x.k === 'blank') return 0;
      throw new UnsupportedError('range in arithmetic');
    };

    // Each arg in function context: ranges allowed
    const parseArg = (allowRange: boolean): Val => {
      const t = peek();
      if (allowRange && t?.t === 'ref' && toks[p + 1]?.t === 'op' && (toks[p + 1] as any).v === ':') {
        const a = splitRef((t as any).v);
        const t2 = toks[p + 2];
        if (t2?.t !== 'ref') throw new UnsupportedError('range');
        const b = splitRef((t2 as any).v);
        p += 3;
        const c1 = Math.min(colToIndex(a.col), colToIndex(b.col));
        const c2 = Math.max(colToIndex(a.col), colToIndex(b.col));
        const r1 = Math.min(a.row, b.row);
        const r2 = Math.max(a.row, b.row);
        const list: (number | null)[] = [];
        for (let r = r1; r <= r2; r++)
          for (let c = c1; c <= c2; c++) list.push(lookup(indexToCol(c) + r));
        return { k: 'list', v: list };
      }
      if (allowRange && t?.t === 'ref') {
        // single ref as aggregate argument: keep blank-ness
        const nxt = toks[p + 1];
        if (!(nxt?.t === 'op' && '+-*/'.includes((nxt as any).v))) {
          p++;
          return { k: 'list', v: [lookup((t as any).v)] };
        }
      }
      return { k: 'num', v: parseExpr() };
    };

    const parseFn = (name: string): number => {
      // '(' already consumed
      const args: Val[] = [];
      const aggregate = name === 'SUM' || name === 'AVERAGE';
      if (!isOp(')')) {
        for (;;) {
          args.push(parseArg(aggregate));
          if (isOp(',')) { p++; continue; }
          break;
        }
      }
      if (!isOp(')')) throw new UnsupportedError('expected )');
      p++;
      const nums = (): number[] => {
        const r: number[] = [];
        for (const a of args) {
          if (a.k === 'num') r.push(a.v);
          else if (a.k === 'list') for (const x of a.v) if (x !== null) r.push(x);
        }
        return r;
      };
      switch (name) {
        case 'SUM': return nums().reduce((s, x) => s + x, 0);
        case 'AVERAGE': {
          const n = nums();
          if (!n.length) throw new EvalError('#DIV/0!');
          return n.reduce((s, x) => s + x, 0) / n.length;
        }
        case 'ABS':
          if (args.length !== 1) throw new UnsupportedError('ABS arity');
          return Math.abs(scalar(args[0]));
        case 'ROUND': {
          if (args.length !== 2) throw new UnsupportedError('ROUND arity');
          const x = scalar(args[0]);
          const d = Math.trunc(scalar(args[1]));
          const f = Math.pow(10, d);
          const y = Math.abs(x) * f;
          // epsilon guards against 1.005*100 = 100.49999999999999
          const r = Math.floor(y + 0.5 + 1e-9 * Math.max(1, y) * 1e-3);
          return Math.sign(x) * r / f;
        }
        default: throw new UnsupportedError('fn ' + name);
      }
    };

    const parsePrimary = (): number => {
      const t = peek();
      if (!t) throw new UnsupportedError('eof');
      if (t.t === 'num') { p++; return t.v; }
      if (t.t === 'ref') {
        if (toks[p + 1]?.t === 'op' && (toks[p + 1] as any).v === ':') throw new UnsupportedError('range outside fn');
        p++;
        return lookup(t.v) ?? 0;
      }
      if (t.t === 'op' && t.v === '(') {
        p++;
        const v = parseExpr();
        if (!isOp(')')) throw new UnsupportedError('expected )');
        p++;
        return v;
      }
      if (t.t === 'id') {
        const name = t.v;
        if (!(toks[p + 1]?.t === 'op' && (toks[p + 1] as any).v === '(')) throw new UnsupportedError('identifier');
        if (!['SUM', 'AVERAGE', 'ABS', 'ROUND', 'IFERROR'].includes(name)) throw new UnsupportedError('fn ' + name);
        p += 2;
        if (name === 'IFERROR') {
          const start = p;
          let first: number | null = null;
          let failed = false;
          try { first = parseExpr(); } catch (e) {
            if (!(e instanceof EvalError)) throw e;
            failed = true;
            // skip to the matching comma at depth 0 to continue parsing syntactically
            p = start;
            skipArg();
          }
          if (!isOp(',')) throw new UnsupportedError('IFERROR arity');
          p++;
          // second arg is always parsed (unsupported syntax must propagate); its errors only matter if used
          let second: number | null = null;
          let secondErr: EvalError | null = null;
          try { second = parseExpr(); } catch (e) {
            if (e instanceof EvalError) secondErr = e; else throw e;
          }
          if (secondErr) {
            // resync to closing paren
            skipToClose();
          }
          if (!isOp(')')) throw new UnsupportedError('IFERROR arity');
          p++;
          if (failed) { if (secondErr) throw secondErr; return second as number; }
          return first as number;
        }
        return parseFn(name);
      }
      throw new UnsupportedError('token');
    };

    const skipArg = () => {
      let d = 0;
      while (p < toks.length) {
        const t = toks[p] as any;
        if (t.t === 'op') {
          if (t.v === '(') d++;
          else if (t.v === ')') { if (d === 0) return; d--; }
          else if (t.v === ',' && d === 0) return;
        }
        p++;
      }
    };
    const skipToClose = () => skipArg();

    const parseUnary = (): number => {
      if (isOp('-')) { p++; return -parseUnary(); }
      if (isOp('+')) { p++; return parseUnary(); }
      return parsePrimary();
    };
    const parseTerm = (): number => {
      let v = parseUnary();
      while (isOp('*') || isOp('/')) {
        const op = (peek() as any).v; p++;
        const r = parseUnary();
        if (op === '*') v *= r;
        else { if (r === 0) throw new EvalError('#DIV/0!'); v /= r; }
      }
      return v;
    };
    const parseExpr = (): number => {
      let v = parseTerm();
      while (isOp('+') || isOp('-')) {
        const op = (peek() as any).v; p++;
        const r = parseTerm();
        v = op === '+' ? v + r : v - r;
      }
      return v;
    };

    const result = parseExpr();
    if (p !== toks.length) throw new UnsupportedError('trailing');
    return Number.isFinite(result) ? result : null;
  } catch (e) {
    if (e instanceof UnsupportedError || e instanceof EvalError) return null;
    throw e;
  }
}

export function recalc(
  rows: GridRow[],
  refs: Record<string, number>,
  edits: Record<string, number | null>,
): RecalcResult {
  const values = new Map<string, number | null>();
  const formulaCells: GridCell[] = [];
  const formulaAddrs = new Set<string>();
  const cellsOf = (r: GridRow): GridCell[] => (r.ytd ? [...r.months, r.ytd] : r.months);

  for (const r of rows) {
    for (const c of cellsOf(r)) {
      values.set(c.address, c.value);
      if (c.formula) { formulaCells.push(c); formulaAddrs.add(c.address); }
    }
  }
  for (const [k, v] of Object.entries(refs)) values.set(k, v);
  for (const [k, v] of Object.entries(edits)) {
    if (!formulaAddrs.has(k)) values.set(k, v);
  }

  const uncomputed = new Set<string>();
  const lookup = (a: string) => values.get(a) ?? null;
  for (let pass = 0; pass < 10; pass++) {
    let changed = false;
    for (const c of formulaCells) {
      const res = evaluate(c.formula!, lookup);
      if (res === null) { uncomputed.add(c.address); continue; }
      uncomputed.delete(c.address);
      const old = values.get(c.address) ?? null;
      if (old === null || Math.abs(old - res) > 1e-9) { values.set(c.address, res); changed = true; }
    }
    if (!changed) break;
  }
  return { values, uncomputed };
}
