import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { RecouvrementImportService } from './recouvrement-import.service';

/** URLs, verbes et corps multipart de l'import de reprise — fichier fictif uniquement. */
describe('RecouvrementImportService', () => {
  let service: RecouvrementImportService;
  let http: HttpTestingController;
  const base = '/api/fact/recouvrement/import';
  const file = new File(['invoice_number;amount_due\n#exemple;0'], 'reprise-fictive.csv', { type: 'text/csv' });

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(RecouvrementImportService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('template GETs the .xlsx as a blob in the requested language', () => {
    service.template('en').subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/template.xlsx`));
    expect(req.request.method).toBe('GET');
    expect(req.request.responseType).toBe('blob');
    expect(req.request.params.get('lang')).toBe('en');
    req.flush(new Blob(['x']));
  });

  it('dryRun POSTs multipart file, type, paysId and cutover date', () => {
    service.dryRun({ file, type: 'RECEIVABLES', paysId: 53, cutoverDate: '2026-12-30' }).subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/dry-run`));
    expect(req.request.method).toBe('POST');
    const body = req.request.body as FormData;
    expect(body.get('file')).toBeInstanceOf(File);
    expect((body.get('file') as File).name).toBe('reprise-fictive.csv');
    expect(body.get('type')).toBe('RECEIVABLES');
    expect(body.get('paysId')).toBe('53');
    expect(body.get('cutoverDate')).toBe('2026-12-30');
    req.flush({ id: 1, status: 'DRY_RUN_OK' });
  });

  it('dryRun omits an absent entity / cutover date', () => {
    service.dryRun({ file, type: 'HISTORY', paysId: null, cutoverDate: null }).subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/dry-run`));
    const body = req.request.body as FormData;
    expect(body.has('paysId')).toBe(false);
    expect(body.has('cutoverDate')).toBe(false);
    req.flush({});
  });

  it('commit POSTs the same file to /{batchId}/commit', () => {
    service.commit(41, file).subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/41/commit`));
    expect(req.request.method).toBe('POST');
    const sent = (req.request.body as FormData).get('file') as File;
    expect(sent).toBeInstanceOf(File);
    expect(sent.name).toBe('reprise-fictive.csv');
    expect(sent.size).toBe(file.size);
    req.flush({ outcome: 'COMMITTED', batch: null, alreadyCommitted: false });
  });

  it('batches and batch detail', () => {
    service.batches(53).subscribe();
    const list = http.expectOne(r => r.url.endsWith(`${base}/batches`));
    expect(list.request.params.get('paysId')).toBe('53');
    list.flush([]);
    service.batch(41).subscribe();
    http.expectOne(r => r.url.endsWith(`${base}/batches/41`)).flush({});
  });
});
