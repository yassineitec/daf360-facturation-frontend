import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, forkJoin, of } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ContactDraft } from '../clients/contacts/client-contact.model';
import { SaveStContactRequest, StContactDto } from './subcontracting.model';

/**
 * Contacts d'un sous-traitant (V151) — même API et mêmes règles que les contacts client
 * (`ClientContactService`), sous `/sous-traitants/{id}/contacts`.
 */
@Injectable({ providedIn: 'root' })
export class StContactService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.factApiUrl}/api/fact/sous-traitants`;

  /** Actifs seulement par défaut : ce qu'on peut désigner sur une sous-traitance. */
  list(stId: number, includeInactive = false): Observable<StContactDto[]> {
    const params = new HttpParams().set('includeInactive', String(includeInactive));
    return this.http.get<StContactDto[]>(`${this.base}/${stId}/contacts`, { params });
  }

  create(stId: number, req: SaveStContactRequest): Observable<StContactDto> {
    return this.http.post<StContactDto>(`${this.base}/${stId}/contacts`, req);
  }

  update(stId: number, contactId: number, req: SaveStContactRequest): Observable<StContactDto> {
    return this.http.put<StContactDto>(`${this.base}/${stId}/contacts/${contactId}`, req);
  }

  /** Désactivation côté serveur, jamais une suppression. */
  deactivate(stId: number, contactId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/${stId}/contacts/${contactId}`);
  }

  /**
   * Rejoue la liste éditée dans la fiche : nouveaux en POST, modifiés en PUT, retirés en
   * désactivation — même diff que `ClientContactService.syncContacts`. Les lignes non
   * principales envoient `isPrimary: null` (« ne touche pas au drapeau ») : promouvoir le
   * nouveau principal suffit, le serveur déclasse l'ancien, et les appels restent
   * indépendants.
   */
  sync(stId: number, rows: ContactDraft[], initial: ContactDraft[]): Observable<unknown> {
    const kept    = rows.filter(c => c.fullName.trim());
    const keptIds = new Set(kept.map(c => c.id).filter((id): id is number => id != null));
    const calls: Observable<unknown>[] = [
      ...kept.filter(c => c.id != null && c.isPrimary).map(c => this.update(stId, c.id!, toRequest(c, true))),
      ...kept.filter(c => c.id != null && !c.isPrimary).map(c => this.update(stId, c.id!, toRequest(c, null))),
      ...kept.filter(c => c.id == null).map(c => this.create(stId, toRequest(c, c.isPrimary))),
      ...initial.filter(c => c.id != null && !keptIds.has(c.id)).map(c => this.deactivate(stId, c.id!)),
    ];
    // forkJoin([]) n'émet jamais : une liste inchangée bloquerait l'enregistrement.
    return calls.length ? forkJoin(calls) : of([]);
  }
}

/** Ligne de l'éditeur -> requête serveur ; `primary` null = drapeau inchangé. */
export function toRequest(c: ContactDraft, primary: boolean | null): SaveStContactRequest {
  return {
    fullName:  c.fullName.trim(),
    fonction:  c.fonction.trim() || null,
    email:     c.email.trim()    || null,
    phone:     c.phone.trim()    || null,
    isPrimary: primary,
    notes:     null,
  };
}
