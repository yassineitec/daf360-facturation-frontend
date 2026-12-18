import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { EntityCardComponent, EntityCardOptions, SkeletonComponent } from '@khalilrebhiitec/daf360';
import { SousTraitantDto } from '../subcontracting.model';

/**
 * Card view of the Sous-traitants tab — one `daf-entity-card` per subcontractor.
 *
 * Stateless: list in, `(open)` out — comme les cartes clients : pas d'actions sur la carte,
 * Modifier et Désactiver sont sur la fiche (subcontracting/:id).
 */
@Component({
  selector: 'app-st-cards-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EntityCardComponent, SkeletonComponent],
  host: { class: 'block' },
  template: `
    <!-- Same flat 3-column grid as the other finance card sections. NB: never write a
         backtick inside this template literal (UI-PLAYBOOK §10f). -->
    <div class="grid grid-cols-3 gap-5">

      @if (loading()) {
        @for (i of skeletonSlots(); track i) {
          <daf-skeleton variant="block" radius="xl" width="100%" height="228px" />
        }
      } @else {
        @for (card of cards(); track card.id) {
          <daf-entity-card
            [options]="card.options"
            (cardClick)="open.emit(card.raw)"
            (viewClick)="open.emit(card.raw)" />
        } @empty {
          <div class="col-span-full flex flex-col items-center gap-2 rounded-xl
                      border border-dashed border-outline-variant/50 px-6 py-14
                      text-center text-on-surface-variant">
            <span class="material-symbols-outlined text-[40px] text-outline-variant">group_off</span>
            <p class="text-body-md">{{ emptyMessage() }}</p>
          </div>
        }
      }

    </div>
  `,
})
export class StCardsSectionComponent {
  private readonly translate = inject(TranslateService);

  list          = input.required<SousTraitantDto[]>();
  loading       = input(false);
  emptyMessage  = input('');
  skeletonCount = input(6);

  /** Clic sur la carte ou sur « Voir la fiche » : fiche sous-traitant (subcontracting/:id). */
  readonly open = output<SousTraitantDto>();

  protected readonly skeletonSlots = computed(() =>
    Array.from({ length: Math.max(1, this.skeletonCount()) }, (_, i) => i),
  );

  protected readonly cards = computed<{ id: number; raw: SousTraitantDto; options: EntityCardOptions }[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);

    return this.list().map(st => ({
      id:  st.id,
      raw: st,
      options: {
        variant: 'glass',
        // Cliquable : ouvre la fiche sous-traitant, comme une carte client.
        clickable: true,
        metadata: {
          title:       st.name,
          subtitle:    st.country ?? '—',
          status:      st.isActive ? 'active' : 'inactive',
          statusLabel: t(st.isActive ? 'SUBCONTRACTING.ST.ACTIVE' : 'SUBCONTRACTING.ST.INACTIVE'),
        },
        metricsColumns: 2,
        metrics: [
          { label: t('SUBCONTRACTING.ST.TABLE.EMAIL'),   value: st.contactEmail ?? '—' },
          { label: t('SUBCONTRACTING.ST.TABLE.PHONE'),   value: st.contactPhone ?? '—' },
          { label: t('SUBCONTRACTING.ST.TABLE.TAX_ID'),  value: st.taxId ?? '—' },
          { label: t('SUBCONTRACTING.ST.TABLE.COUNTRY'), value: st.country ?? '—' },
          { label: t('SUBCONTRACTING.ST.CITY'),          value: st.city ?? '—' },
          { label: t('SUBCONTRACTING.ST.TYPE.FILTER'),   value: t('SUBCONTRACTING.ST.TYPE.' + (st.stType === 'INTER_COMPANY' ? 'INTER_COMPANY' : 'THIRD_PARTY')) },
        ],
        viewLabel: t('SUBCONTRACTING.ST.SEE_FILE'),
      } satisfies EntityCardOptions,
    }));
  });
}
