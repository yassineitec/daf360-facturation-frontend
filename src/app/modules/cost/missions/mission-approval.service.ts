import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';

/**
 * Les ordres de mission, lus **directement sur l'API RH** (`hrApiUrl`) — même montage que
 * {@link HiringCostApprovalService} pour l'approbation des coûts d'embauche.
 *
 * Rien n'est répliqué dans DAF360_FACT : la mission appartient au processus RH (V78), la
 * finance n'en prend que la décision finale. Une table jumelle ici imposerait une
 * synchronisation, et deux vérités possibles sur un même coût.
 */

export type MissionStatus = 'PENDING_VALIDATION' | 'VALIDATED' | 'REFUSED' | 'COMPLETED';

export type MissionScope = 'NATIONAL' | 'INTERNATIONAL';

export type MissionExpenseStatus = 'DRAFT' | 'PENDING_FINANCE' | 'FINANCE_VALIDATED';

/** Code d'un type de dépense, configurable côté RH depuis V156 (Admin › Listes de référence). */
export type MissionExpenseCategory = string;

/** Une ligne de frais — le chemin du fichier n'est jamais exposé, seulement `hasAttachment`. */
export interface MissionExpenseLineDto {
  id: number;
  category: MissionExpenseCategory;
  /** Libellés du type, envoyés par l'API RH (V156) : un type ajouté après coup s'affiche aussi. */
  categoryLabelFr?: string | null;
  categoryLabelEn?: string | null;
  /** Sous-dépense facultative (Hébergement › Hôtel…), V157. */
  subcategoryId?: number | null;
  subcategoryLabelFr?: string | null;
  subcategoryLabelEn?: string | null;
  description: string | null;
  amount: number;
  expenseDate: string | null;
  comment: string | null;
  attachmentName: string | null;
  hasAttachment: boolean;
}

export interface MissionDto {
  id: number;
  paysId: number | null;
  employeePaysName: string | null;
  employeeUserId: number;
  employeeName: string | null;
  employeeRoleName: string | null;
  createdByName: string | null;
  title: string;
  details: string | null;
  startDate: string;
  endDate: string;
  durationDays: number;
  scope: MissionScope;
  destinationPaysId: number | null;
  countryLabel: string | null;
  city: string;
  destinationLabel: string | null;
  status: MissionStatus;
  expenseStatus: MissionExpenseStatus | null;
  expenseCurrency: string | null;
  expenseTotal: number | null;
  expenseSubmittedBy: number | null;
  expenseSubmittedByName: string | null;
  expenseSubmittedAt: string | null;
  lastFinanceRefusal: string | null;
  financeDecidedByName: string | null;
  financeDecidedAt: string | null;
  financeNotes: string | null;
  createdAt: string;
  /** Présent dans le détail (`GET /{id}`) ; la file `pending-finance` peut ne pas les porter. */
  expenseLines?: MissionExpenseLineDto[] | null;
}

@Injectable({ providedIn: 'root' })
export class MissionApprovalService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.hrApiUrl}/api/hr/missions`;

  /** La file d'attente finance : les missions dont les frais sont soumis (PENDING_FINANCE). */
  /** `paysId` : ids RH des drapeaux (`179,64`) ; absent = tout le périmètre du rôle. */
  pending(paysId?: string | null): Observable<MissionDto[]> {
    return this.http.get<MissionDto[]>(`${this.base}/pending-finance`, {
      params: paysId ? { paysId } : {},
    });
  }

  /** Détail avec les lignes de frais (lisible par la finance tant que les frais sont à valider). */
  detail(id: number): Observable<MissionDto> {
    return this.http.get<MissionDto>(`${this.base}/${id}`);
  }

  /**
   * Le justificatif d'une ligne, en blob : passer par HttpClient (et non un lien direct) pour
   * que l'intercepteur d'auth ajoute le jeton.
   */
  attachment(id: number, lineId: number): Observable<Blob> {
    return this.http.get(`${this.base}/${id}/expenses/lines/${lineId}/attachment`,
      { responseType: 'blob' });
  }

  approve(id: number, notes: string | null): Observable<MissionDto> {
    return this.http.post<MissionDto>(`${this.base}/${id}/finance-approve`, { notes });
  }

  /** Le motif est **obligatoire** (≤ 900 caractères) ; les frais repartent en brouillon chez RH. */
  reject(id: number, notes: string): Observable<MissionDto> {
    return this.http.post<MissionDto>(`${this.base}/${id}/finance-reject`, { notes });
  }
}
