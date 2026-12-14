import { Injectable, inject } from '@angular/core';
import { HttpClient }         from '@angular/common/http';
import { Observable }         from 'rxjs';
import { environment }        from '../../environments/environment';

export interface ForexRefreshResultDto {
  success: boolean;
  ratesUpdated: number;
  message: string;
  refreshedAt: string;
}

/** État de l'unique API Forex : elle remplit les taux mensuels (Frankfurter v2 ou Fixer.io). */
export interface ForexApiStatusDto {
  /** Mise à jour automatique selon la planification (mois écoulé + mois en cours à date). */
  autoRefresh: boolean;
  /** Devises suivies saisies (FOREX_TARGET_CURRENCIES) ; vide = automatique. */
  targetCurrencies: string;
  /** Devises effectivement mises à jour. */
  trackedCurrencies: string[];
  /** Devises suivies que le fournisseur ne publie pas (import ou saisie) ; nul si l'API n'a pas répondu. */
  unsupportedCurrencies: string[] | null;
  lastRefreshAt: string | null;
  /** « success:… » ou « error:… ». */
  lastRefreshStatus: string | null;
  /** Fournisseur choisi : 'frankfurter' (v2, banques centrales) ou 'fixer'. */
  provider: 'frankfurter' | 'fixer';
  /** Une clé Fixer est enregistrée (sa valeur n'est jamais renvoyée). */
  hasApiKey: boolean;
  /** Planification de la mise à jour automatique (heure de Tunis). */
  autoFrequency: ForexAutoFrequency;
  /** « HH:mm ». */
  autoTime: string;
  /** 1 = lundi … 7 = dimanche (hebdomadaire). */
  autoDayOfWeek: number;
  /** 1 à 28 (mensuelle). */
  autoDayOfMonth: number;
  /** Prochain passage « yyyy-MM-ddTHH:mm ». */
  nextAutoRunAt: string;
  /** Devises suivies d'office : elles ont déjà un taux mensuel. */
  autoCurrencies: string[];
  /** Devises ajoutées à la main (FOREX_TARGET_CURRENCIES). */
  addedCurrencies: string[];
  /** Devises publiées par le fournisseur, triées ; nul si l'API n'a pas répondu. */
  availableCurrencies: string[] | null;
}

/** Un passage de l'API Forex (journal). */
export interface ForexRefreshLogDto {
  id: number;
  /** « yyyy-MM-ddTHH:mm », heure de Tunis. */
  runAt: string;
  trigger: 'AUTO' | 'MANUAL' | 'PERIOD';
  userId: number | null;
  userName: string | null;
  fromMonth: string;
  toMonth: string;
  provider: string | null;
  success: boolean;
  /** « TND/EUR 2026-11 », … */
  written: string[];
  skippedConfirmed: number;
  skippedManual: number;
  unsupported: string[];
  monthsWithoutData: string[];
  message: string | null;
  /** Taux de l'API gardés de côté (mois qui avaient déjà un taux), appliqués par « Mettre à jour ». */
  proposedCount: number;
  proposed: ForexProposedRate[];
  /** « yyyy-MM-ddTHH:mm » ; nul tant que le bouton « Mettre à jour » n'a pas servi. */
  appliedAt: string | null;
  appliedByName: string | null;
  appliedCount: number | null;
}

/** Taux de l'API en attente pour un mois (« 1 EUR = x devise »), et le taux en place au moment du passage. */
export interface ForexProposedRate {
  pair: string;
  year: number;
  month: number;
  avg: number;
  end: number | null;
  currentAvg: number | null;
  currentEnd: number | null;
  currentStatus: string | null;
  currentSource: string | null;
}

export type ForexAutoFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY';

@Injectable({ providedIn: 'root' })
export class ForexApiConfigService {
  private readonly base = `${environment.factApiUrl}/api/fact/admin/forex`;
  private readonly http = inject(HttpClient);

  refresh(): Observable<ForexRefreshResultDto> {
    return this.http.post<ForexRefreshResultDto>(`${this.base}/refresh`, {});
  }

  /** Mois en cours « à date » : taux provisoire, affiné aux passages suivants. */
  refreshCurrent(): Observable<ForexRefreshResultDto> {
    return this.http.post<ForexRefreshResultDto>(`${this.base}/refresh-current`, {});
  }

  history(): Observable<ForexRefreshLogDto[]> {
    return this.http.get<ForexRefreshLogDto[]>(`${this.base}/history`);
  }

  getStatus(): Observable<ForexApiStatusDto> {
    return this.http.get<ForexApiStatusDto>(`${this.base}/status`);
  }
}
