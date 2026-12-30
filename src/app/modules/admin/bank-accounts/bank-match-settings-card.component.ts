import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonComponent, FieldMessageComponent, FormFieldComponent } from '@khalilrebhiitec/daf360';
import { BankMatchSettingsService } from '../../payments/bank-accounts/bank-match-settings.service';
import type { BankMatchSettingsDto } from '../../payments/bank-accounts/bank-account.model';
import { bankAccountsAccess } from '../../payments/bank-accounts/bank-account.logic';
import { formatPercent, serverMessage } from '../../payments/recouvrement-format';
import { formatDate } from '../../payments/payments-display';
import { ToastService } from '../../../core/toast.service';
import { UserStore } from '../../../core/user.store';
import {
  ENTITY_TOLERANCE_BOUNDS, checkEntityTolerance, matchSettingsUi, matchSettingsView, toleranceDirty,
} from './bank-match-settings.logic';

/**
 * Administration › Comptes bancaires — carte « Tolérance de rapprochement de l'entité » (F.06 phase 3, WP3.2 /
 * WP3.5, lot P3-F1b) : `GET|PUT /bank-reconciliation/admin/matching-settings?paysId=`.
 *
 * Écart de montant admis entre une opération et le RESTE DÛ d'une facture, en %, pour les relevés sans compte
 * et les comptes sans tolérance propre (celle d'un compte la remplace). Lecture : FACT_VIEW_PAYMENT ou
 * FACT_MANAGE_BANK_ACCOUNTS (valeur seule) ; écriture : FACT_MANAGE_BANK_ACCOUNTS. Le serveur revérifie
 * (entité ARX, périmètre, 0-100 / 4 décimales, audit) ; son message s'affiche s'il refuse.
 */
@Component({
  selector: 'app-bank-match-settings',
  imports: [TranslatePipe, ButtonComponent, FieldMessageComponent, FormFieldComponent],
  host: { class: 'block' },
  template: `
@if (ui().showCard) {
  <section class="flex flex-col gap-4 rounded-xl border border-outline-variant/40 px-5 py-4">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="flex flex-col gap-1">
        <p class="text-label-caps font-extrabold uppercase tracking-widest text-on-surface-variant">
          {{ 'ADMIN.BANK_ACCOUNTS.MATCHING.TITLE' | translate }}
        </p>
        <p class="text-body-sm text-on-surface-variant">{{ 'ADMIN.BANK_ACCOUNTS.MATCHING.INTRO' | translate }}</p>
      </div>
      @if (updatedLabel()) {
        <span class="text-[12px] text-on-surface-variant">{{ updatedLabel() }}</span>
      }
    </div>

    @if (loading()) {
      <div class="flex items-center gap-2 text-body-sm text-on-surface-variant">
        <span class="material-symbols-outlined animate-spin text-[18px]">progress_activity</span>
        {{ 'ADMIN.BANK_ACCOUNTS.MATCHING.LOADING' | translate }}
      </div>
    } @else if (error(); as err) {
      <daf-field-message [error]="err" />
    } @else if (view(); as v) {
      @if (ui().editable) {
        <div class="flex flex-wrap items-end gap-4">
          <div style="flex:0 1 260px; min-width:200px">
            <daf-form-field
              [value]="input()"
              (valueChange)="setInput($event)"
              [options]="{ type: 'number', label: ('ADMIN.BANK_ACCOUNTS.MATCHING.FIELD' | translate), align: 'end',
                           suffixText: '%', fullWidth: true, required: true,
                           hint: ('ADMIN.BANK_ACCOUNTS.MATCHING.FIELD_HINT' | translate: bounds),
                           error: fieldError() }" />
          </div>
          <div class="flex flex-wrap items-center gap-2 pb-1">
            <daf-button
              [options]="{ variant: 'ghost', size: 'sm', disabled: !dirty() || saving(), label: 'ADMIN.COMMON.CANCEL' | translate }"
              (onClick)="reset()" />
            <daf-button
              [options]="{ variant: 'primary', size: 'sm', iconStart: 'save', loading: saving(),
                           disabled: saving() || !dirty() || !!check().errorKey, label: 'ADMIN.COMMON.SAVE' | translate }"
              (onClick)="save()" />
          </div>
        </div>
      } @else {
        <p class="text-body-md text-on-surface">
          {{ 'ADMIN.BANK_ACCOUNTS.MATCHING.CURRENT' | translate: { value: percent(v.valuePct) } }}
        </p>
      }
      <p class="flex items-start gap-2 text-body-sm text-on-surface-variant">
        <span class="material-symbols-outlined text-base">account_balance</span>
        <span>{{ 'ADMIN.BANK_ACCOUNTS.MATCHING.OVERRIDE_HINT' | translate }}</span>
      </p>
      @if (v.isSystemDefault) {
        <p class="text-[12px] text-on-surface-variant">
          {{ 'ADMIN.BANK_ACCOUNTS.MATCHING.SYSTEM_DEFAULT' | translate: { value: percent(v.systemDefaultPct) } }}
        </p>
      }
      @if (saveError(); as err) {
        <daf-field-message [error]="err" />
      }
    }
  </section>
}
  `,
})
export class BankMatchSettingsCardComponent {
  private readonly svc       = inject(BankMatchSettingsService);
  private readonly translate = inject(TranslateService);
  private readonly userStore = inject(UserStore);
  private readonly toast     = inject(ToastService);

  /** Entité choisie dans l'onglet (une à la fois). */
  readonly paysId     = input<number | null>(null);
  /** Son nom (message de confirmation). */
  readonly entityName = input('');
  /** Paramètres lus / enregistrés (`null` : pas de droit, pas d'entité, ou échec) — la colonne « Tolérance » des comptes. */
  readonly loaded     = output<BankMatchSettingsDto | null>();

  readonly bounds = ENTITY_TOLERANCE_BOUNDS;

  /** Carte visible / modifiable selon les droits (`BankMatchSettingsController` READ / WRITE). */
  readonly ui = computed(() => {
    this.userStore.permissions();
    return matchSettingsUi(bankAccountsAccess(code => this.userStore.hasPermission(code)));
  });

  readonly settings  = signal<BankMatchSettingsDto | null>(null);
  readonly view      = computed(() => matchSettingsView(this.settings()));
  readonly input     = signal('');
  readonly loading   = signal(false);
  readonly error     = signal<string | null>(null);
  readonly saving    = signal(false);
  readonly saveError = signal<string | null>(null);

  readonly check = computed(() => checkEntityTolerance(this.input()));
  readonly dirty = computed(() => !!this.view() && toleranceDirty(this.input(), this.view()?.valuePct));

  readonly updatedLabel = computed(() => {
    const at = this.view()?.isSystemDefault ? null : this.view()?.updatedAt;
    return at ? this.translate.instant('ADMIN.BANK_ACCOUNTS.MATCHING.UPDATED', { date: this.day(at) }) : '';
  });

  private seq = 0;

  /** Entité ou droit de lecture changés : paramètres relus (une réponse d'une autre entité est ignorée). */
  private readonly follow = effect(() => {
    const paysId = this.paysId();
    const show = this.ui().showCard;
    untracked(() => this.load(paysId, show));
  });

  private load(paysId: number | null, show: boolean): void {
    const seq = ++this.seq;
    this.settings.set(null);
    this.error.set(null);
    this.saveError.set(null);
    if (!show || paysId == null) {
      this.loading.set(false);
      this.loaded.emit(null);
      return;
    }
    this.loading.set(true);
    this.svc.get(paysId).subscribe({
      next: dto => {
        if (seq !== this.seq) return;
        this.loading.set(false);
        this.apply(dto);
        this.loaded.emit(dto ?? null);
      },
      error: e => {
        if (seq !== this.seq) return;
        this.loading.set(false);
        this.error.set(serverMessage(e, this.translate.instant('ADMIN.BANK_ACCOUNTS.MATCHING.ERRORS.LOAD')));
        this.loaded.emit(null);
      },
    });
  }

  private apply(dto: BankMatchSettingsDto | null): void {
    this.settings.set(dto);
    const v = matchSettingsView(dto);
    this.input.set(v ? String(v.valuePct) : '');
  }

  /** Erreur sous le champ dès que la saisie diffère de la valeur enregistrée. */
  fieldError(): string | undefined {
    const key = this.check().errorKey;
    return this.dirty() && key ? this.translate.instant(key, this.bounds) : undefined;
  }

  setInput(value: unknown): void {
    this.input.set(value == null ? '' : String(value));
    this.saveError.set(null);
  }

  reset(): void {
    const v = this.view();
    this.input.set(v ? String(v.valuePct) : '');
    this.saveError.set(null);
  }

  save(): void {
    const paysId = this.paysId();
    const value = this.check().value;
    if (!this.ui().editable || paysId == null || value == null || !this.dirty() || this.saving()) return;
    this.saving.set(true);
    this.saveError.set(null);
    this.svc.update(paysId, value).subscribe({
      next: dto => {
        this.saving.set(false);
        if (paysId !== this.paysId()) return;
        this.apply(dto);
        this.loaded.emit(dto ?? null);
        this.toast.success(this.translate.instant('ADMIN.BANK_ACCOUNTS.MATCHING.SAVED',
          { value: this.percent(dto?.defaultTolerancePct ?? value), entity: this.entityName() }));
      },
      error: e => {
        this.saving.set(false);
        this.saveError.set(serverMessage(e, this.translate.instant('ADMIN.BANK_ACCOUNTS.MATCHING.ERRORS.SAVE')));
      },
    });
  }

  percent(v: number | null | undefined): string {
    return formatPercent(v ?? null, this.translate.currentLang());
  }

  private day(iso: string): string {
    return formatDate(iso, (this.translate.currentLang() ?? '').startsWith('en') ? 'en' : 'fr');
  }
}
