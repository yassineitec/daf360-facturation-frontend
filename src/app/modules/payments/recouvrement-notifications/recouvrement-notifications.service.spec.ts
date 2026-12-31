import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { RecouvrementNotificationsService, notificationTarget } from './recouvrement-notifications.service';
import { badgeText, relativeTime } from './recouvrement-bell.component';

/** Boîte de notifications du recouvrement — URLs, paramètres, compteur partagé. Données fictives. */
describe('RecouvrementNotificationsService', () => {
  let service: RecouvrementNotificationsService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(RecouvrementNotificationsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('list sends unreadOnly, page and size (defaults false / 0 / 20)', () => {
    service.list().subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/notifications'));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('unreadOnly')).toBe('false');
    expect(req.request.params.get('page')).toBe('0');
    expect(req.request.params.get('size')).toBe('20');
    req.flush([]);

    service.list({ unreadOnly: true, page: 1, size: 5 }).subscribe();
    const req2 = http.expectOne(r => r.url.endsWith('/recouvrement/notifications'));
    expect(req2.request.params.get('unreadOnly')).toBe('true');
    expect(req2.request.params.get('page')).toBe('1');
    expect(req2.request.params.get('size')).toBe('5');
    req2.flush([]);
  });

  it('refreshUnreadCount GETs /unread-count and stores the count', () => {
    service.refreshUnreadCount().subscribe();
    const req = http.expectOne(r => r.url.endsWith('/recouvrement/notifications/unread-count'));
    expect(req.request.method).toBe('GET');
    req.flush({ count: 4 });
    expect(service.unreadCount()).toBe(4);
  });

  it('markRead POSTs /{id}/read and decrements the counter when updated', () => {
    service.unreadCount.set(2);
    service.markRead(9).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/recouvrement/notifications/9/read'));
    expect(req.request.method).toBe('POST');
    req.flush({ id: 9, updated: 1 });
    expect(service.unreadCount()).toBe(1);
  });

  it('markRead leaves the counter when nothing was updated, never below zero', () => {
    service.unreadCount.set(0);
    service.markRead(9).subscribe();
    http.expectOne(r => r.url.endsWith('/9/read')).flush({ id: 9, updated: 1 });
    expect(service.unreadCount()).toBe(0);
    service.unreadCount.set(3);
    service.markRead(10).subscribe();
    http.expectOne(r => r.url.endsWith('/10/read')).flush({ id: 10, updated: 0 });
    expect(service.unreadCount()).toBe(3);
  });

  it('markAllRead POSTs /read-all and resets the counter', () => {
    service.unreadCount.set(7);
    service.markAllRead().subscribe();
    const req = http.expectOne(r => r.url.endsWith('/recouvrement/notifications/read-all'));
    expect(req.request.method).toBe('POST');
    req.flush({ updated: 7 });
    expect(service.unreadCount()).toBe(0);
  });
});

describe('notificationTarget', () => {
  it('rebases stored /finance links on the real mount point', () => {
    expect(notificationTarget('/finance/recouvrement/12', '/finance')).toBe('/finance/recouvrement/12');
    expect(notificationTarget('/finance/recouvrement/queue?event=3', '/finance')).toBe('/finance/recouvrement/queue?event=3');
    // Remote servi seul : pas de préfixe.
    expect(notificationTarget('/finance/recouvrement/12', '')).toBe('/recouvrement/12');
  });

  it('ignores missing or foreign links', () => {
    expect(notificationTarget(null, '/finance')).toBeNull();
    expect(notificationTarget('', '/finance')).toBeNull();
    expect(notificationTarget('https://example.test/x', '/finance')).toBeNull();
    expect(notificationTarget('/hr/somewhere', '/finance')).toBeNull();
    expect(notificationTarget('/financeX/y', '/finance')).toBeNull();
  });
});

describe('bell helpers', () => {
  it('badgeText caps at 99+', () => {
    expect(badgeText(0)).toBe('');
    expect(badgeText(5)).toBe('5');
    expect(badgeText(120)).toBe('99+');
  });

  it('relativeTime gives minutes, hours, days, then a date', () => {
    const now = new Date('2026-06-10T12:00:00Z');
    expect(relativeTime('2026-06-10T11:55:00Z', 'en', now)).toBe('5 minutes ago');
    expect(relativeTime('2026-06-10T09:00:00Z', 'en', now)).toBe('3 hours ago');
    expect(relativeTime('2026-06-08T12:00:00Z', 'en', now)).toBe('2 days ago');
    expect(relativeTime('2026-05-01T12:00:00Z', 'en', now)).toContain('2026');
    expect(relativeTime(null, 'fr', now)).toBe('');
  });
});
