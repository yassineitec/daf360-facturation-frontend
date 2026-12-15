import { Component, EventEmitter, Input, Output, viewChild } from '@angular/core';
import { Observable } from 'rxjs';
import { TranslatePipe } from '@ngx-translate/core';
import { ButtonComponent } from '@khalilrebhiitec/daf360';
import { DafModalComponent } from '../../../shared/daf-modal.component';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';
import { RegieTimesheetCollaborators, RegieTimesheetEntries } from './regie-timesheet.model';
import {
  WipHoursPickerComponent, WipHoursSnapshot, WipHoursTotals,
} from './wip-hours-picker.component';

/**
 * Fenêtre « Choisir les heures » d'un WIP régie (affaire et TS) : le sélecteur d'heures en
 * grand, avec en pied le total en direct et Annuler / Appliquer la sélection.
 *
 * Le sélecteur vit en permanence (contenu projeté : Angular le crée même fenêtre fermée) — il
 * garde donc sa sélection entre deux ouvertures. Rien ne part vers l'écran avant
 * « Appliquer » ; « Annuler » (ou ✕) remet la dernière sélection appliquée. Fenêtre fermée,
 * un vidage venu du sélecteur (nouvelle période, validation, entrée facturée ailleurs) est
 * appliqué tout de suite.
 */
@Component({
  selector: 'app-wip-hours-picker-modal',
  standalone: true,
  imports: [TranslatePipe, DisplayCurrencyPipe, ButtonComponent, DafModalComponent, WipHoursPickerComponent, ExcelExportButtonComponent],
  providers: [DisplayCurrencyPipe],
  template: `
    <app-daf-modal [title]="'AFFAIRES.WIP.PICK.MODAL_TITLE' | translate" [subtitle]="subtitle" icon="schedule"
      width="min(1400px, 92vw)" height="85vh"
      [visible]="open" (closed)="cancel()">
      <!-- Colonne de toute la hauteur de la fenêtre : la zone du haut défile, le pied reste
           en dessous — rien ne passe jamais sous le pied. -->
      <div class="wip-hours-modal-body">
        <div class="wip-hours-modal-scroll">
        <app-wip-hours-picker #hoursPicker
          [embedded]="true" tableMaxHeight="50vh"
          [dateFrom]="dateFrom" [dateTo]="dateTo" [devise]="devise"
          [loadCollaborators]="loadCollaborators" [loadEntries]="loadEntries"
          [resetKey]="resetKey" [reloadKey]="reloadKey"
          (selectionChange)="onPickerChange($event)" />
        </div>

        <!-- Pied : total en direct à gauche, actions à droite, toujours visible. -->
        <div class="wip-hours-modal-footer flex flex-wrap items-center justify-between gap-3 border-t border-outline-variant pt-4">
          @if (picker().totals(); as t) {
            @if (t.ids.length) {
              <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
                <span class="text-on-surface-variant">
                  {{ 'AFFAIRES.WIP.PICK.SUMMARY' | translate: { collaborators: t.collaborators, documents: t.documents, entries: t.ids.length } }}
                </span>
                <span class="font-bold">{{ hoursText(t.hours) }}</span>
                <span class="font-bold text-success">{{ t.amount | displayCurrency : devise : 'stock' }}</span>
              </div>
            } @else {
              <span class="text-[13px] text-on-surface-variant">{{ 'AFFAIRES.WIP.PICK.SELECTION_EMPTY' | translate }}</span>
            }
          }
          <div class="flex items-center gap-2">
            <!-- Export Excel des heures cochées (sélection en cours, même non appliquée). -->
            <app-excel-export-button [title]="'AFFAIRES.WIP.EXPORT_EXCEL' | translate"
              [disabled]="!picker().totals().ids.length" [loading]="exportLoading"
              (pressed)="exportClick.emit(picker().totals().ids)" />
            @if (picker().totals().ids.length) {
              <daf-button [options]="{ variant: 'ghost', size: 'md', iconStart: 'clear_all',
                                        label: ('AFFAIRES.WIP.PICK.SELECTION_CLEAR' | translate) }"
                (onClick)="picker().clearSelection()" />
            }
            <daf-button [options]="{ variant: 'secondary', size: 'md', label: ('AFFAIRES.WIP.PICK.CANCEL' | translate) }"
              (onClick)="cancel()" />
            <daf-button [options]="{ variant: 'primary', size: 'md', iconStart: 'check',
                                      label: ('AFFAIRES.WIP.PICK.APPLY' | translate) }"
              (onClick)="apply()" />
          </div>
        </div>
      </div>
    </app-daf-modal>
  `,
  // Global : le contenu est rendu dans la daf modal sous <body>.
  styles: [`
    /* Le corps de la daf modal (flex-1, overflow-y-auto) a une hauteur fixe : on la remplit
       exactement, et seule la zone du haut défile. */
    ::ng-deep .wip-hours-modal-body {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
    }
    ::ng-deep .wip-hours-modal-scroll {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      overflow-x: hidden;
      padding-bottom: 1rem;
    }
    ::ng-deep .wip-hours-modal-footer {
      flex: none;
    }
    /* Tous les boutons du pied à la même hauteur (export, Tout retirer, Annuler, Appliquer). */
    ::ng-deep .wip-hours-modal-footer button {
      height: 2.5rem;
    }
  `],
})
export class WipHoursPickerModalComponent {
  @Input({ required: true }) open = false;
  /** Sous-titre de la fenêtre : la période (et le TS le cas échéant). */
  @Input() subtitle = '';
  @Input({ required: true }) dateFrom!: string | null;
  @Input({ required: true }) dateTo!: string | null;
  @Input({ required: true }) devise!: string;
  @Input({ required: true }) loadCollaborators!: (from: string, to: string) => Observable<RegieTimesheetCollaborators>;
  @Input({ required: true }) loadEntries!: (userId: number, from: string, to: string) => Observable<RegieTimesheetEntries>;
  @Input() resetKey = 0;
  @Input() reloadKey = 0;
  @Input() exportLoading = false;

  /** Export Excel demandé, avec les ids des entrées cochées dans la fenêtre. */
  @Output() readonly exportClick = new EventEmitter<number[]>();
  /** La sélection appliquée (à « Appliquer », ou un vidage reçu fenêtre fermée). */
  @Output() readonly applied = new EventEmitter<WipHoursTotals>();
  /** La fenêtre se ferme (Annuler, ✕ ou Appliquer). */
  @Output() readonly closed = new EventEmitter<void>();

  readonly picker = viewChild.required<WipHoursPickerComponent>('hoursPicker');

  /** Dernière sélection appliquée — remise en place par « Annuler ». */
  private appliedState: WipHoursSnapshot = { userIds: [], picked: new Map() };
  private appliedIds: number[] = [];

  apply(): void {
    this.appliedState = this.picker().snapshot();
    this.publish(this.picker().totals());
    this.closed.emit();
  }

  cancel(): void {
    this.picker().restore(this.appliedState);
    this.closed.emit();
  }

  /** Fenêtre ouverte : brouillon, rien ne sort. Fermée : la sélection a été vidée ou
   *  réduite par le sélecteur lui-même — appliquée aussitôt. */
  onPickerChange(ids: number[]): void {
    if (this.open || this.sameIds(ids, this.appliedIds)) return;
    this.appliedState = this.picker().snapshot();
    this.publish(this.picker().totals());
  }

  hoursText(h: number): string {
    return this.picker().hoursText(h);
  }

  private publish(totals: WipHoursTotals): void {
    this.appliedIds = totals.ids;
    this.applied.emit(totals);
  }

  private sameIds(a: number[], b: number[]): boolean {
    return a.length === b.length && a.every((id, i) => id === b[i]);
  }
}
