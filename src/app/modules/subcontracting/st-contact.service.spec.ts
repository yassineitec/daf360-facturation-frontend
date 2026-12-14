import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { StContactService } from './st-contact.service';
import { ContactDraft } from '../clients/contacts/client-contact.model';

function draft(p: Partial<ContactDraft>): ContactDraft {
  return { firstName: '', lastName: '', fullName: '', fonction: '', email: '', phone: '', isPrimary: false, ...p };
}

describe('StContactService.sync', () => {
  let svc: StContactService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    svc = TestBed.inject(StContactService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('promotes the primary, updates the others with isPrimary null, creates new rows and deactivates removed ones', () => {
    const initial = [
      draft({ id: 1, fullName: 'Sami Ben', isPrimary: true }),
      draft({ id: 2, fullName: 'Ali Mrad' }),
      draft({ id: 3, fullName: 'Old One' }),
    ];
    const rows = [
      draft({ id: 1, fullName: 'Sami Ben' }),
      draft({ id: 2, fullName: 'Ali Mrad', isPrimary: true, email: ' ali@x.tn ' }),
      draft({ fullName: 'New Person', fonction: 'Admin' }),
      draft({ fullName: '   ' }),   // ligne vide ignorée
    ];
    let done = false;
    svc.sync(5, rows, initial).subscribe(() => (done = true));

    const promote = http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/sous-traitants/5/contacts/2'));
    expect(promote.request.body).toEqual(expect.objectContaining({ isPrimary: true, email: 'ali@x.tn' }));
    const keep = http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/sous-traitants/5/contacts/1'));
    expect(keep.request.body.isPrimary).toBeNull();
    const create = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/sous-traitants/5/contacts'));
    expect(create.request.body).toEqual(expect.objectContaining({ fullName: 'New Person', fonction: 'Admin', isPrimary: false }));
    const off = http.expectOne(r => r.method === 'DELETE' && r.url.endsWith('/sous-traitants/5/contacts/3'));

    promote.flush({}); keep.flush({}); create.flush({}); off.flush(null);
    expect(done).toBe(true);
  });

  it('emits immediately when nothing changed', () => {
    let done = false;
    svc.sync(5, [], []).subscribe(() => (done = true));
    expect(done).toBe(true);
  });
});
