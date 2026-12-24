// @vitest-environment jsdom
// Runs under plain `npx vitest` (the `ng test` builder is currently broken in this repo). Plain
// JIT cannot see signal inputs, so the class is instantiated in an injection context and its
// inputs are fed through the input signal node -- the grid's state logic is what is tested.
import '@angular/compiler';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TestBed, getTestBed } from '@angular/core/testing';
import { BrowserTestingModule, platformBrowserTesting } from '@angular/platform-browser/testing';
import { SIGNAL } from '@angular/core/primitives/signals';
import { provideTranslateService } from '@ngx-translate/core';
import { PlTemplateGridComponent } from './pl-template-grid.component';
import { TemplateGridDto } from '../pl-reporting.model';

/** Rows 10 (value) and 12 (= C10 * 2, YTD = SUM) over Jan (closed) / Feb (open). */
const grid = (overrides: TemplateGridDto['overrides'] = []): TemplateGridDto => ({
  reportId: 1, year: 2026, reportMonth: 2,
  months: [{ month: 1, periodId: 11, status: 'CLOSED' }, { month: 2, periodId: 12, status: 'OPEN' }],
  rows: [
    { excelRow: 10, label: 'Revenue', bold: false,
      months: [{ address: 'C10', value: 100, formula: null, editable: true },
               { address: 'D10', value: 50, formula: null, editable: true }],
      ytd: { address: 'P10', value: 150, formula: '=SUM(C10:D10)', editable: false } },
    { excelRow: 12, label: 'Double', bold: true,
      months: [{ address: 'C12', value: 200, formula: '=C10*2', editable: false },
               { address: 'D12', value: 100, formula: '=D10*2', editable: false }],
      ytd: null },
  ],
  refs: {},
  overrides,
  canEdit: true,
});

const override = { month: 1, excelRow: 10, value: 300, systemValueAtSave: 100, comment: 'adj',
                   author: 'A', at: '2026-12-01T10:00:00Z', stale: false };

describe('PlTemplateGridComponent', () => {
  beforeAll(() => {
    try { getTestBed().initTestEnvironment(BrowserTestingModule, platformBrowserTesting()); } catch { /* already */ }
  });
  afterEach(() => TestBed.resetTestingModule());
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideTranslateService()] }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const setInput = (sig: unknown, value: unknown) => { const n = (sig as any)[SIGNAL]; n.applyValueToInputSignal(n, value); };

  function create(g: TemplateGridDto) {
    const c = TestBed.runInInjectionContext(() => new PlTemplateGridComponent());
    setInput(c.grid, g);
    setInput(c.canEdit, true);
    return c;
  }

  it('applies saved overrides as edits and recalcs formula cells', () => {
    const c = create(grid([override]));
    expect(c.result().values.get('C10')).toBe(300);
    expect(c.result().values.get('C12')).toBe(600);
    expect(c.result().values.get('P10')).toBe(350);
  });

  it('only closed months are editable', () => {
    const c = create(grid());
    const row = c.grid().rows[0];
    expect(c.isEditable(row.months[0], 0)).toBe(true);
    expect(c.isEditable(row.months[1], 1)).toBe(false);
  });

  it('an inline edit becomes a pending change; empty input on a new edit drops it', () => {
    const c = create(grid());
    const row = c.grid().rows[0];
    c.startEdit(row, row.months[0], 0);
    c.editText.set('1 234,5');
    expect(c.commitEdit()).toBe(true);
    expect(c.changes()).toEqual([{ month: 1, excelRow: 10, value: 1234.5, comment: null }]);
    expect(c.result().values.get('C12')).toBe(2469);
    c.startEdit(row, row.months[0], 0);
    c.editText.set('');
    c.commitEdit();
    expect(c.dirty()).toBe(false);
  });

  it('rejects invalid input and keeps the editor open', () => {
    const c = create(grid());
    const row = c.grid().rows[0];
    c.startEdit(row, row.months[0], 0);
    c.editText.set('abc');
    expect(c.commitEdit()).toBe(false);
    expect(c.editInvalid()).toBe(true);
    expect(c.editingKey()).toBe('1:10');
  });

  it('revert on a saved override sends a null change and shows the system value', () => {
    const c = create(grid([override]));
    c.revert('1:10');
    expect(c.changes()).toEqual([{ month: 1, excelRow: 10, value: null, comment: null }]);
    expect(c.result().values.get('C10')).toBe(100);
    expect(c.result().values.get('C12')).toBe(200);
  });

  it('a comment-only change on an override keeps its value; discard clears everything', () => {
    const c = create(grid([override]));
    c.onCommentInput('1:10', { target: { value: 'new reason' } } as unknown as Event);
    expect(c.changes()).toEqual([{ month: 1, excelRow: 10, value: 300, comment: 'new reason' }]);
    c.discard();
    expect(c.dirty()).toBe(false);
  });
});
