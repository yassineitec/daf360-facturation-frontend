import { checkMcrSettings, mcrSettingsFormOf, parseDecimal } from './mcr-settings.logic';
import type { McrSettingsForm } from './mcr-settings.logic';

const form = (over: Partial<McrSettingsForm> = {}): McrSettingsForm => ({
  driftEnabled: true, driftThreshold: '3', gr1WindowMonths: 3, wipFactor: '1', wipLookbackMonths: '', ...over,
});

describe('mcr settings logic', () => {
  it('pre-fills the form: alert enabled only with a threshold', () => {
    const f = mcrSettingsFormOf({
      paysId: 53, isoCode: 'TN', driftThreshold: null, gr1WindowMonths: 3, wipFactor: 1, wipLookbackMonths: null,
      defaults: true, updatedAt: null, updatedBy: null,
    });
    expect(f.driftEnabled).toBe(false);
    expect(f.wipLookbackMonths).toBeNull();
  });

  it('parseDecimal accepts comma or dot, rejects garbage', () => {
    expect(parseDecimal('2,5')).toBe(2.5);
    expect(parseDecimal(' 1.25 ')).toBe(1.25);
    expect(parseDecimal(3)).toBe(3);
    expect(parseDecimal('')).toBeNull();
    expect(parseDecimal('3 mois')).toBeNull();
  });

  it('builds the full PUT body; empty look-back = since January, alert off = null threshold', () => {
    expect(checkMcrSettings(form())).toEqual({
      errorKey: null, field: null,
      request: { driftThreshold: 3, gr1WindowMonths: 3, wipFactor: 1, wipLookbackMonths: null },
    });
    const off = checkMcrSettings(form({ driftEnabled: false, driftThreshold: 'ignoré', wipLookbackMonths: '12', wipFactor: '0,5' }));
    expect(off.request).toEqual({ driftThreshold: null, gr1WindowMonths: 3, wipFactor: 0.5, wipLookbackMonths: 12 });
    expect(checkMcrSettings(form({ driftThreshold: '2,123456' })).request?.driftThreshold).toBe(2.1235);
  });

  it('applies the server bounds field by field', () => {
    expect(checkMcrSettings(form({ driftThreshold: '0' })).field).toBe('driftThreshold');
    expect(checkMcrSettings(form({ driftThreshold: '' })).field).toBe('driftThreshold');
    expect(checkMcrSettings(form({ driftThreshold: '100000' })).field).toBe('driftThreshold');
    expect(checkMcrSettings(form({ driftThreshold: '0.00001' })).field).toBe('driftThreshold');
    expect(checkMcrSettings(form({ gr1WindowMonths: 0 })).field).toBe('gr1WindowMonths');
    expect(checkMcrSettings(form({ gr1WindowMonths: 13 })).field).toBe('gr1WindowMonths');
    expect(checkMcrSettings(form({ gr1WindowMonths: '2.5' })).field).toBe('gr1WindowMonths');
    expect(checkMcrSettings(form({ wipFactor: '-0.1' })).field).toBe('wipFactor');
    expect(checkMcrSettings(form({ wipFactor: '10.01' })).field).toBe('wipFactor');
    expect(checkMcrSettings(form({ wipFactor: '' })).field).toBe('wipFactor');
    expect(checkMcrSettings(form({ wipLookbackMonths: '37' })).field).toBe('wipLookbackMonths');
    expect(checkMcrSettings(form({ wipLookbackMonths: 0 })).field).toBe('wipLookbackMonths');
    expect(checkMcrSettings(form({ wipFactor: 0, wipLookbackMonths: 36, gr1WindowMonths: 12 })).errorKey).toBeNull();
    expect(checkMcrSettings(form({ gr1WindowMonths: 0 })).errorKey).toBe('ADMIN.RECOUVREMENT_SETTINGS.MCR.ERRORS.GR1_WINDOW');
  });

  it('WIP source (phase 3): pre-filled from the settings, normalized; unknown when the server does not send it', () => {
    const dto = {
      paysId: 53, isoCode: 'TN', driftThreshold: 3, gr1WindowMonths: 3, wipFactor: 1, wipLookbackMonths: null,
      defaults: false, updatedAt: null, updatedBy: null,
    };
    expect(mcrSettingsFormOf({ ...dto, wipSource: 'PM_TOOL' }).wipSource).toBe('PM_TOOL');
    expect(mcrSettingsFormOf({ ...dto, wipSource: 'pl_interim' }).wipSource).toBe('PL_INTERIM');
    expect(mcrSettingsFormOf({ ...dto, wipSource: 'SOMETHING' }).wipSource).toBe('PL_INTERIM');
    expect(mcrSettingsFormOf(dto).wipSource).toBeNull();
  });

  it('WIP source is sent only when known — otherwise absent, so the server keeps its value', () => {
    expect(checkMcrSettings(form({ wipSource: 'PM_TOOL' })).request).toEqual(
      { driftThreshold: 3, gr1WindowMonths: 3, wipFactor: 1, wipLookbackMonths: null, wipSource: 'PM_TOOL' });
    expect(checkMcrSettings(form({ wipSource: 'PL_INTERIM' })).request?.wipSource).toBe('PL_INTERIM');
    const unknown = checkMcrSettings(form({ wipSource: null })).request!;
    expect('wipSource' in unknown).toBe(false);
    expect(JSON.parse(JSON.stringify(unknown))).toEqual(
      { driftThreshold: 3, gr1WindowMonths: 3, wipFactor: 1, wipLookbackMonths: null });
  });
});
