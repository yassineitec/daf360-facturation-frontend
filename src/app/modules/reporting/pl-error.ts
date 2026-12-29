import { TranslateService } from '@ngx-translate/core';

/** Body of a facturation-service error (Spring ProblemDetail + our extra properties). */
export interface PlErrorBody {
  detail?: string;
  message?: string;
  /** Business rule code (BusinessRuleException), e.g. RG_REPORT_SUBMIT. */
  rule?: string;
  /** Support reference of an unexpected (500) error, also written in the server log. */
  ref?: string;
  /** Spring validation errors (400): field -> message. */
  errors?: Record<string, string>;
  [extra: string]: unknown;
}

export interface PlErrorOptions {
  /** Message for a 404, by context (« Ce rapport n'existe plus… »). */
  notFoundKey?: string;
  /** Parameters of {@link notFoundKey} / the fallback key. */
  params?: Record<string, unknown>;
}

/** The ProblemDetail body of an HTTP error, when there is one. */
export function plErrorBody(err: unknown): PlErrorBody | undefined {
  const body = (err as { error?: unknown } | null | undefined)?.error;
  return body && typeof body === 'object' ? (body as PlErrorBody) : undefined;
}

/** HTTP status of an error (undefined when it is not an HTTP error). */
export function plErrorStatus(err: unknown): number | undefined {
  const status = (err as { status?: unknown } | null | undefined)?.status;
  return typeof status === 'number' ? status : undefined;
}

/**
 * The message shown for an error on the P&L screens (2026-12-29), the same way everywhere:
 *  - no answer from the server (status 0), session expired (401), missing right (403), not found
 *    (404, by context), changed meanwhile (409), timeout / unavailable (502-504);
 *  - a business rule (422): the server's message -- written in French for the user, with the
 *    period, the status... -- unless the screen language has its own text for that rule
 *    (REPORTING.ERRORS.RULES.<rule>, e.g. the English screens);
 *  - an unexpected error (500): a generic text with the support reference given by the server;
 *  - anything else: the screen's own fallback message ({@code fallbackKey}).
 */
export function plErrorMessage(err: unknown, translate: TranslateService, fallbackKey: string,
                               options: PlErrorOptions = {}): string {
  const t = (key: string, params?: Record<string, unknown>) => translate.instant(key, params);
  const status = plErrorStatus(err);
  const body = plErrorBody(err);

  if (status === 0) return t('REPORTING.ERRORS.NETWORK');
  if (status === 401) return t('REPORTING.ERRORS.SESSION');
  if (status === 403) return t('REPORTING.ERRORS.FORBIDDEN');
  if (status === 404) return t(options.notFoundKey ?? 'REPORTING.ERRORS.NOT_FOUND', options.params);
  if (status === 409) return t('REPORTING.ERRORS.CONFLICT');
  if (status === 502 || status === 503 || status === 504) return t('REPORTING.ERRORS.UNAVAILABLE');
  if (status != null && status >= 500) {
    return body?.ref ? t('REPORTING.ERRORS.SERVER_REF', { ref: body.ref }) : t('REPORTING.ERRORS.SERVER');
  }

  if (body?.rule) {
    const key = `REPORTING.ERRORS.RULES.${body.rule}`;
    const own = t(key, body as Record<string, unknown>);
    if (own && own !== key) return own;
  }
  if (status === 400 && body?.errors && Object.keys(body.errors).length) {
    return t('REPORTING.ERRORS.VALIDATION', { fields: Object.values(body.errors).join(' ; ') });
  }
  const detail = body?.detail ?? body?.message;
  if (typeof detail === 'string' && detail.trim()) return detail;
  return t(fallbackKey, options.params);
}
