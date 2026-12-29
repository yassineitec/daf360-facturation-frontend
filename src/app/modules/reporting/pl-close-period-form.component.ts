import { ChangeDetectionStrategy, Component, WritableSignal, input, signal } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { FormFieldComponent } from '@khalilrebhiitec/daf360';
import { ClosePeriodRequest, PlPeriodDto } from './pl-reporting.model';

type CloseKey =
  | 'averageFte' | 'orderIntake' | 'intersedeInbound' | 'intersedeOutbound' | 'normalization'
  | 'salaryRecharges' | 'otherCostRecharges' | 'extraordinaryCosts' | 'extraordinaryRevenue'
  | 'wipClaimAtRisk' | 'payablesIco' | 'payablesVat' | 'payablesClaimAtRisk' | 'invoicesToReceive';

/**
 * The manual P&L inputs typed at the close (rule 2026-12-22), every one optional. Since the rule of
 * 2026-12-28 the month is closed from the report page (the report exists before the close), so the
 * close window lives here, shared, instead of in the reporting list.
 */
export class ClosePeriodModel {
  readonly values: Record<CloseKey, WritableSignal<number | null>> = {
    averageFte: signal(null), orderIntake: signal(null), intersedeInbound: signal(null),
    intersedeOutbound: signal(null), normalization: signal(null), salaryRecharges: signal(null),
    otherCostRecharges: signal(null), extraordinaryCosts: signal(null), extraordinaryRevenue: signal(null),
    wipClaimAtRisk: signal(null), payablesIco: signal(null), payablesVat: signal(null),
    payablesClaimAtRisk: signal(null), invoicesToReceive: signal(null),
  };

  /** The period whose inputs are being typed (kept after a refused close, for the next try). */
  periodId: number | null = null;

  /** Every field empty (a new month, « Nouvelle période »). */
  clear(): void {
    this.periodId = null;
    Object.values(this.values).forEach(v => v.set(null));
  }

  /** Pre-filled with what the month already holds -- since 2026-12-29 the values typed when the
   *  report was created, all of them (the intersede / recharge fields included). */
  reset(p: PlPeriodDto): void {
    this.periodId = p.id;
    const v = this.values;
    v.intersedeInbound.set(p.intersedeInbound ?? null);
    v.intersedeOutbound.set(p.intersedeOutbound ?? null);
    v.salaryRecharges.set(p.salaryRecharges ?? null);
    v.otherCostRecharges.set(p.otherCostRecharges ?? null);
    v.averageFte.set(p.averageFte ?? null);
    v.orderIntake.set(p.orderIntake ?? null);
    v.normalization.set(p.normalization ?? null);
    v.extraordinaryCosts.set(p.extraordinaryCosts ?? null);
    v.extraordinaryRevenue.set(p.extraordinaryRevenue ?? null);
    v.wipClaimAtRisk.set(p.wipClaimAtRisk ?? null);
    v.payablesIco.set(p.payablesIco ?? null);
    v.payablesVat.set(p.payablesVat ?? null);
    v.payablesClaimAtRisk.set(p.payablesClaimAtRisk ?? null);
    v.invoicesToReceive.set(p.invoicesToReceive ?? null);
  }

  request(): ClosePeriodRequest {
    const v = this.values;
    return {
      intersedeInbound:     v.intersedeInbound(),
      intersedeOutbound:    v.intersedeOutbound(),
      salaryRecharges:      v.salaryRecharges(),
      otherCostRecharges:   v.otherCostRecharges(),
      averageFte:           v.averageFte(),
      orderIntake:          v.orderIntake(),
      normalization:        v.normalization(),
      extraordinaryCosts:   v.extraordinaryCosts(),
      extraordinaryRevenue: v.extraordinaryRevenue(),
      wipClaimAtRisk:       v.wipClaimAtRisk(),
      payablesIco:          v.payablesIco(),
      payablesVat:          v.payablesVat(),
      payablesClaimAtRisk:  v.payablesClaimAtRisk(),
      invoicesToReceive:    v.invoicesToReceive(),
    };
  }
}

interface CloseField { key: CloseKey; label: string; hint?: string; }

/** Body of the « Clôturer la période » window: one number field per manual input. */
@Component({
  selector: 'app-pl-close-period-form',
  standalone: true,
  imports: [TranslatePipe, FormFieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pl-close-period-form.component.html',
})
export class PlClosePeriodFormComponent {
  readonly model = input.required<ClosePeriodModel>();

  protected readonly fields: CloseField[] = [
    { key: 'averageFte',           label: 'REPORTING.CLOSE_PERIOD_AVERAGE_FTE', hint: 'REPORTING.CLOSE_PERIOD_AVERAGE_FTE_HINT' },
    { key: 'orderIntake',          label: 'REPORTING.CLOSE_PERIOD_ORDER_INTAKE' },
    { key: 'intersedeInbound',     label: 'REPORTING.CLOSE_PERIOD_INTERSEDE_IN' },
    { key: 'intersedeOutbound',    label: 'REPORTING.CLOSE_PERIOD_INTERSEDE_OUT' },
    { key: 'normalization',        label: 'REPORTING.CLOSE_PERIOD_NORMALIZATION', hint: 'REPORTING.CLOSE_PERIOD_NORMALIZATION_HINT' },
    { key: 'salaryRecharges',      label: 'REPORTING.CLOSE_PERIOD_SALARY_RECHARGES', hint: 'REPORTING.CLOSE_PERIOD_POSITIVE_COST_HINT' },
    { key: 'otherCostRecharges',   label: 'REPORTING.CLOSE_PERIOD_OTHER_COST_RECHARGES', hint: 'REPORTING.CLOSE_PERIOD_POSITIVE_COST_HINT' },
    { key: 'extraordinaryCosts',   label: 'REPORTING.CLOSE_PERIOD_EXTRAORDINARY_COSTS', hint: 'REPORTING.CLOSE_PERIOD_POSITIVE_COST_HINT' },
    { key: 'extraordinaryRevenue', label: 'REPORTING.CLOSE_PERIOD_EXTRAORDINARY_REVENUE' },
    { key: 'wipClaimAtRisk',       label: 'REPORTING.CLOSE_PERIOD_WIP_CLAIM' },
    { key: 'payablesIco',          label: 'REPORTING.CLOSE_PERIOD_PAYABLES_ICO' },
    { key: 'payablesVat',          label: 'REPORTING.CLOSE_PERIOD_PAYABLES_VAT' },
    { key: 'payablesClaimAtRisk',  label: 'REPORTING.CLOSE_PERIOD_PAYABLES_CLAIM' },
    { key: 'invoicesToReceive',    label: 'REPORTING.CLOSE_PERIOD_INVOICES_TO_RECEIVE' },
  ];

  protected value(key: CloseKey): number | null {
    return this.model().values[key]();
  }

  protected set(key: CloseKey, raw: unknown): void {
    this.model().values[key].set(raw === null || raw === undefined || raw === '' ? null : +raw);
  }
}
