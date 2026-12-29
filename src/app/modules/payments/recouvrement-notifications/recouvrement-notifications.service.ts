import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { environment } from '../../../../environments/environment';

/** Occasions de notification (RecouvrementNotificationType côté serveur). */
export type RecouvrementNotificationType =
  'DUE_TOMORROW' | 'STEP_DUE' | 'DISPUTE_OPENED' | 'DISPUTE_RESOLVED' | 'RECEIPT_RECORDED';

/** Une ligne de la boîte (RecouvrementNotificationDto). */
export interface RecouvrementNotification {
  id: number;
  paysId: number | null;
  type: RecouvrementNotificationType | string;
  invoiceId: number | null;
  dunningEventId: number | null;
  title: string | null;
  message: string | null;
  /** `/finance/recouvrement/{invoiceId}` ou `/finance/recouvrement/queue?event={id}`. */
  link: string | null;
  isRead: boolean;
  readAt: string | null;
  createdAt: string | null;
}

/** Préfixe des liens enregistrés par le serveur : le point de montage du remote sous le shell. */
const STORED_PREFIX = '/finance';

/**
 * Lien enregistré → URL de navigation, avec le VRAI point de montage du remote (`/finance` sous
 * le shell, vide en autonome — voir FinancePaths). Un lien hors `/finance` ou absent → null.
 */
export function notificationTarget(link: string | null | undefined, root: string): string | null {
  const l = (link ?? '').trim();
  if (!l.startsWith('/')) return null;
  if (l === STORED_PREFIX || l.startsWith(STORED_PREFIX + '/') || l.startsWith(STORED_PREFIX + '?')) {
    const rest = l.slice(STORED_PREFIX.length) || '/';
    return `${root}${rest.startsWith('/') ? rest : '/' + rest}`;
  }
  return null;
}

/**
 * Boîte de notifications du recouvrement (F.06 WP1F.7) — `/api/fact/recouvrement/notifications`.
 *
 * Accessible à tout utilisateur connecté (le serveur filtre sur le destinataire = l'appelant).
 * Le service garde le compteur de non-lues en signal : plusieurs cloches (barre latérale,
 * en-tête de la file) partagent le même chiffre et un seul appel.
 */
@Injectable({ providedIn: 'root' })
export class RecouvrementNotificationsService {
  private readonly base = `${environment.factApiUrl}/api/fact/recouvrement/notifications`;
  private readonly http = inject(HttpClient);

  /** Dernier compteur connu ; 0 tant que rien n'est chargé (ou si l'appel échoue). */
  readonly unreadCount = signal(0);

  list(opts: { unreadOnly?: boolean; page?: number; size?: number } = {}): Observable<RecouvrementNotification[]> {
    const params = new HttpParams()
      .set('unreadOnly', String(!!opts.unreadOnly))
      .set('page', String(opts.page ?? 0))
      .set('size', String(opts.size ?? 20));
    return this.http.get<RecouvrementNotification[]>(this.base, { params });
  }

  /** GET …/unread-count → `{ count }` ; met à jour {@link unreadCount}. */
  refreshUnreadCount(): Observable<{ count: number }> {
    return this.http.get<{ count: number }>(`${this.base}/unread-count`).pipe(
      tap(res => this.unreadCount.set(Math.max(0, Number(res?.count ?? 0)))),
    );
  }

  markRead(id: number): Observable<{ id: number; updated: number }> {
    return this.http.post<{ id: number; updated: number }>(`${this.base}/${id}/read`, {}).pipe(
      tap(res => { if ((res?.updated ?? 0) > 0) this.unreadCount.update(n => Math.max(0, n - 1)); }),
    );
  }

  markAllRead(): Observable<{ updated: number }> {
    return this.http.post<{ updated: number }>(`${this.base}/read-all`, {}).pipe(
      tap(() => this.unreadCount.set(0)),
    );
  }
}
