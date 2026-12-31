import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { RecouvrementSettingsDto } from '../../payments/recouvrement-approvals/recouvrement-case.model';
import type { EscalationSettingsDto, UpdateEscalationSettingsRequest } from './escalation-settings.logic';

/** `PUT /recouvrement/settings/{paysId}` — remplacement complet, validé par le serveur. */
export interface UpdateRecouvrementSettingsRequest {
  agingBounds:               number[];
  manualReceiptThresholdEur: number;
  defaultLanguage:           'FR' | 'EN';
}

/** Un modèle de relance client (`DunningTemplateDto`). `scope` = GROUP (paysId null) ou ENTITY. */
export interface DunningTemplateDto {
  id:        number;
  paysId:    number | null;
  scope:     'GROUP' | 'ENTITY' | string;
  stepCode:  string;
  language:  'FR' | 'EN' | string;
  subject:   string;
  body:      string;
  isActive:  boolean | null;
  updatedBy: number | null;
  updatedAt: string | null;
}

/** `PUT /recouvrement/dunning/templates` — clé (paysId, stepCode, language) ; paysId null = groupe. */
export interface UpsertDunningTemplateRequest {
  paysId:   number | null;
  stepCode: string;
  language: 'FR' | 'EN';
  subject:  string;
  body:     string;
  isActive: boolean;
}

export interface DunningTemplatePreviewRequest {
  invoiceId: number;
  stepCode:  string;
  language?: 'FR' | 'EN' | null;
  subject?:  string | null;
  body?:     string | null;
}

/** `DunningTemplateService.DunningDraft` — `available = false` : pas de courriel client pour ce palier. */
export interface DunningTemplatePreview {
  available:  boolean;
  templateId: number | null;
  language:   string | null;
  subject:    string | null;
  body:       string | null;
}

/**
 * Administration du recouvrement (F.06 WP1F.6) : paramètres par entité, recalcul des tranches et
 * modèles de relance client. Écriture : FACT_MANAGE_RECOUVREMENT_SETTINGS (modèles du groupe :
 * FACT_SUPER_ADMIN), toujours dans le périmètre pays de l'appelant — le serveur en est juge.
 */
@Injectable({ providedIn: 'root' })
export class RecouvrementAdminService {
  private readonly rec  = `${environment.factApiUrl}/api/fact/recouvrement`;
  private readonly http = inject(HttpClient);

  /** Les entités ARX du périmètre, chacune avec ses paramètres (ou les valeurs par défaut). */
  entities(): Observable<RecouvrementSettingsDto[]> {
    return this.http.get<RecouvrementSettingsDto[]>(`${this.rec}/settings/entities`);
  }

  update(paysId: number, req: UpdateRecouvrementSettingsRequest): Observable<RecouvrementSettingsDto> {
    return this.http.put<RecouvrementSettingsDto>(`${this.rec}/settings/${paysId}`, req);
  }

  /**
   * Paramètres d'escalade de l'entité (F.06 phase 2, V195) : paliers d'encours, calendrier, délai
   * « sans réponse » du saut d'étape, délai de grâce des plans de paiement.
   */
  escalation(paysId: number): Observable<EscalationSettingsDto> {
    return this.http.get<EscalationSettingsDto>(`${this.rec}/settings/${paysId}/escalation`);
  }

  /** Remplacement complet (FACT_MANAGE_RECOUVREMENT_SETTINGS), validé par le serveur. */
  updateEscalation(paysId: number, req: UpdateEscalationSettingsRequest): Observable<EscalationSettingsDto> {
    return this.http.put<EscalationSettingsDto>(`${this.rec}/settings/${paysId}/escalation`, req);
  }

  /** Recalcule les créances (statut, tranche) de l'entité ; renvoie le nombre traité. */
  resync(paysId: number): Observable<{ paysId: number; receivables: number }> {
    return this.http.post<{ paysId: number; receivables: number }>(`${this.rec}/receivables/resync`, null,
      { params: new HttpParams().set('paysId', String(paysId)) });
  }

  /** Modèles de l'entité ET du groupe. */
  templates(paysId: number | null): Observable<DunningTemplateDto[]> {
    const params = paysId != null ? new HttpParams().set('paysId', String(paysId)) : undefined;
    return this.http.get<DunningTemplateDto[]>(`${this.rec}/dunning/templates`, { params });
  }

  saveTemplate(req: UpsertDunningTemplateRequest): Observable<DunningTemplateDto> {
    return this.http.put<DunningTemplateDto>(`${this.rec}/dunning/templates`, req);
  }

  /** Aperçu rendu pour une facture — rien n'est envoyé ni enregistré. */
  preview(req: DunningTemplatePreviewRequest): Observable<DunningTemplatePreview> {
    return this.http.post<DunningTemplatePreview>(`${this.rec}/dunning/templates/preview`, req);
  }
}
