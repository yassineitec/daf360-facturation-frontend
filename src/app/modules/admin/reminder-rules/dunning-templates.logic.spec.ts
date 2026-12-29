import {
  appendToken, canEditTemplateScope, hasClientTemplate, parseInvoiceId, resolveTemplate, templateError,
  templateTokenKey,
} from './dunning-templates.logic';
import { REMINDER_TEMPLATE_TOKENS } from '../../payments/reminder-rule.model';
import type { DunningTemplateDto } from '../recouvrement-settings/recouvrement-admin.service';

const tpl = (over: Partial<DunningTemplateDto>): DunningTemplateDto => ({
  id: 1, paysId: null, scope: 'GROUP', stepCode: 'J_PLUS_15', language: 'FR', subject: 'Objet fictif',
  body: 'Corps fictif', isActive: true, updatedBy: null, updatedAt: null, ...over,
});

/** Modèles de relance client par langue (F.06 WP1F.6) — données fictives. */
describe('dunning templates logic', () => {
  it('CONTENTIEUX and REVUE_COMPTE have no client template', () => {
    expect(hasClientTemplate('CONTENTIEUX')).toBe(false);
    expect(hasClientTemplate('revue_compte')).toBe(false);
    expect(hasClientTemplate('J_PLUS_15')).toBe(true);
    expect(hasClientTemplate('')).toBe(false);
  });

  it('every insertable token has a label', () => {
    for (const t of REMINDER_TEMPLATE_TOKENS) expect(templateTokenKey(t)).toMatch(/^ADMIN\.REMINDERS\.TEMPLATES\.TOKENS\./);
    expect(templateTokenKey('{unknown}')).toBeNull();
  });

  it('resolveTemplate: entity first, then group, inactive ignored', () => {
    const group = tpl({ id: 1 });
    const own = tpl({ id: 2, paysId: 7, scope: 'ENTITY' });
    const en = tpl({ id: 3, language: 'EN' });
    expect(resolveTemplate([group, own, en], 'J_PLUS_15', 'FR', 7)).toEqual({ own, group, source: 'ENTITY' });
    expect(resolveTemplate([group, own], 'J_PLUS_15', 'FR', 9).source).toBe('GROUP');
    expect(resolveTemplate([group, { ...own, isActive: false }], 'J_PLUS_15', 'FR', 7).source).toBe('GROUP');
    expect(resolveTemplate([group], 'J_PLUS_15', 'EN', 7).source).toBe('NONE');
    expect(resolveTemplate([en], 'j_plus_15', 'EN', null).group).toBe(en);
  });

  it('group templates need FACT_SUPER_ADMIN', () => {
    expect(canEditTemplateScope(null, false)).toBe(false);
    expect(canEditTemplateScope(null, true)).toBe(true);
    expect(canEditTemplateScope(7, false)).toBe(true);
  });

  it('templateError, appendToken, parseInvoiceId', () => {
    expect(templateError('', 'x')).toBe('ADMIN.REMINDERS.TEMPLATES.ERRORS.SUBJECT_REQUIRED');
    expect(templateError('x'.repeat(256), 'x')).toBe('ADMIN.REMINDERS.TEMPLATES.ERRORS.SUBJECT_MAX');
    expect(templateError('Objet', '  ')).toBe('ADMIN.REMINDERS.TEMPLATES.ERRORS.BODY_REQUIRED');
    expect(templateError('Objet', 'Corps')).toBeNull();
    expect(appendToken('', '{invoice}')).toBe('{invoice}');
    expect(appendToken('Facture', '{invoice}')).toBe('Facture {invoice}');
    expect(appendToken('Facture\n', '{invoice}')).toBe('Facture\n{invoice}');
    expect(parseInvoiceId('42')).toBe(42);
    expect(parseInvoiceId('0')).toBeNull();
    expect(parseInvoiceId('abc')).toBeNull();
  });
});
