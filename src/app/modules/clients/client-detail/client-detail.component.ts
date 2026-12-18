import {
  Component, OnInit, TemplateRef, computed, effect, inject, signal, untracked, viewChild,
} from '@angular/core';
import { Router, ActivatedRoute } from '@angular/router';
import { forkJoin } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  AvatarComponent, ButtonComponent, ButtonOptions, DrawerComponent, FieldMessageComponent,
  CheckboxComponent, FormFieldComponent, MetricCardComponent, ModalRef, ModalService,
  PageComponent, PageHeaderComponent, ProgressBarComponent, SectionCardComponent,
  TabsComponent,
  tabParam,
} from '@khalilrebhiitec/daf360';
import type {
  AvatarData, BreadcrumbItem, DrawerConfig, MetricCardOptions, MetricDelta, PageHeaderBadge,
  ProgressBarOptions, TabItem,
} from '@khalilrebhiitec/daf360';

import { ClientService } from '../client.service';
import { ClientDetailDto, ClientStatsDto } from '../client.model';
import { CLIENT_STATE_BADGE, CLIENT_STATE_LABEL, clientState } from '../client-display';
import { ClientContactDto } from '../contacts/client-contact.model';
import { ClientContactService }   from '../contacts/client-contact.service';
import { PermissionDirective } from '../../../shared/permission.directive';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { ToastService } from '../../../core/toast.service';
import { CurrencyContextService } from '../../../core/currency-context.service';
import { ExportService } from '../../../core/export.service';
import { PageGuideComponent } from '../../../shared/guide/page-guide.component';
import type { GuideStep } from '../../../shared/guide/page-guide.types';
import { ClientHistoryTabComponent } from './client-history-tab.component';

/**
 * Une paire libellé/valeur en lecture seule. `label` est toujours une clé i18n.
 *
 * `href` renseigné ⇒ la valeur s'affiche en lien. Réservé aux champs qui SONT une
 * adresse à ouvrir (le site du client) : un lien sur un champ qui n'en est pas un
 * promet une navigation qui n'existe pas.
 */
interface DetailField { label: string; value: string; href?: string; }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Une tuile de la rangée d'indicateurs. `label` est une clé i18n. */
/** Guide de la fiche — `target` = un `data-guide` du gabarit, `tab` = l'onglet à ouvrir. */
const step = (key: string, icon: string, target?: string, tab?: string): GuideStep => ({
  icon, titleKey: `GUIDE.CLIENT_DETAIL.${key}_TITLE`, textKey: `GUIDE.CLIENT_DETAIL.${key}_TEXT`, target, tab,
});
const GUIDE_STEPS: GuideStep[] = [
  step('INTRO',    'person'),
  step('HEADER',   'label',            'client-header'),
  step('IDENTITY', 'badge',            'client-identity'),
  step('ACTIONS',  'bolt',             'client-actions'),
  step('KPIS',     'monitoring',       'client-kpis'),
  step('TABS',     'tab',              'client-tabs'),
  step('OVERVIEW', 'dashboard',        'client-panel', 'overview'),
  step('CONTACTS', 'contacts',         'client-panel', 'contact'),
  step('TRACE',    'event',            'client-panel', 'trace'),
  step('END',      'help'),
];

interface KpiTile {
  label:   string;
  value:   string;
  delta:   MetricDelta | null;
  options: MetricCardOptions;
}

/**
 * Fiche client — refondue sur le squelette de la fiche affaire.
 *
 * Ce que la version précédente portait et qui a disparu : une page `.detail-page` à la
 * main avec 337 lignes de SCSS, un spinner et un bouton retour maison, des cartes KPI
 * bricolées, des sections dépliantes, trois `confirm()` natifs, et une quarantaine de
 * chaînes françaises en dur. Tout passe par la lib et par i18n, comme la fiche affaire :
 * `daf-page`, `daf-page-header` (badges + fil d'Ariane), `daf-section-card`,
 * `daf-metric-card`, `daf-tabs`, `daf-progress-bar` et `ModalService`.
 */
@Component({
  selector: 'app-client-detail',
  imports: [
    TranslatePipe, PermissionDirective,
    PageComponent, PageHeaderComponent, SectionCardComponent, TabsComponent,
    MetricCardComponent, ProgressBarComponent, ButtonComponent, AvatarComponent,
    FieldMessageComponent, FormFieldComponent, CheckboxComponent, PageGuideComponent,
    ClientHistoryTabComponent, DrawerComponent,
  ],
  providers: [DisplayCurrencyPipe],
  templateUrl: './client-detail.component.html',
})
export class ClientDetailComponent implements OnInit {
  private readonly svc       = inject(ClientService);
  private readonly router    = inject(Router);
  private readonly route     = inject(ActivatedRoute);
  private readonly modal     = inject(ModalService);
  private readonly translate = inject(TranslateService);
  private readonly currency  = inject(DisplayCurrencyPipe);
  private readonly contactSvc = inject(ClientContactService);
  private readonly currencyContext = inject(CurrencyContextService);
  private readonly toast      = inject(ToastService);
  private readonly exportSvc  = inject(ExportService);

  /** Export Excel en cours — grise le bouton et ignore un double clic. */
  readonly exporting = signal(false);

  client      = signal<ClientDetailDto | null>(null);
  stats       = signal<ClientStatsDto | null>(null);

  private readonly displayCurrency = inject(CurrencyDisplayService);
  private statsCurrencyAsked: string | null = null;
  /** Les statistiques sont converties côté serveur (comme le P&L) : changer de devise les redemande. */
  private readonly reloadStatsOnCurrency = effect(() => {
    const cur = this.displayCurrency.selectedCurrency();
    const id = untracked(() => this.client()?.id);
    if (id == null || this.statsCurrencyAsked === null || cur === this.statsCurrencyAsked) return;
    this.statsCurrencyAsked = cur;
    untracked(() => this.svc.getClientStats(id, cur).subscribe({ next: s => this.stats.set(s) }));
  });
  isLoading   = signal(true);
  actionError = signal<string | null>(null);

  /** Adossé au paramètre d'URL — voir tabParam : survit au rechargement et au précédent. */
  /** Panneau « Activité » (journal du client, ex-onglet « Historique »). */
  readonly activityLogOpen = signal(false);
  readonly activityLogConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    return {
      title:      this.translate.instant('CLIENTS.DETAIL.ACTIONS.ACTIVITY_TITLE'),
      icon:       'history',
      side:       'right',
      width:      '760px',
      closeLabel: this.translate.instant('CLIENTS.DETAIL.ACTIONS.ACTIVITY'),
      showToggle: false,
    };
  });

  /** Contact cliqué dans le fil d'activité : ferme le panneau et affiche l'onglet « Contacts ». */
  openActivityLink(e: { linkType?: string | null; linkId?: number | null }): void {
    if (e.linkType !== 'CONTACT' || e.linkId == null) return;
    this.activityLogOpen.set(false);
    this.activeTab.set('contact');
  }

  activeTab = tabParam(computed(() => this.tabs().map(t => t.id)), 'overview');

  readonly guideSteps = GUIDE_STEPS;

  /** L'onglet de l'utilisateur, rendu à la fermeture du guide (qui ouvre ceux qu'il explique). */
  private tabBeforeGuide: string | null = null;

  onGuideTab(tab: string): void {
    this.tabBeforeGuide ??= this.activeTab();
    this.activeTab.set(tab);
  }

  onGuideClosed(): void {
    if (this.tabBeforeGuide) this.activeTab.set(this.tabBeforeGuide);
    this.tabBeforeGuide = null;
  }

  /**
   * Le corps de la modale de saisie d'un contact. `ModalConfig.body` accepte un
   * `TemplateRef`, ce qui laisse le formulaire s'écrire dans le gabarit de la page
   * avec les composants de la lib, au lieu d'une chaîne de HTML construite en code.
   */
  readonly contactFormTpl = viewChild.required<TemplateRef<unknown>>('contactFormTpl');

  private clientId = 0;

  ngOnInit(): void {
    const id = Number(this.route.snapshot.params['id']);
    this.clientId = id;
    // `?edit=true` renvoyait vers une modale ; la modification vit maintenant dans
    // l'assistant, donc l'ancien lien redirige plutôt que d'ouvrir un second formulaire.
    if (this.route.snapshot.queryParams['edit'] === 'true') {
      this.openEdit();
      return;
    }
    this.loadClient(id);
  }

  loadClient(id: number): void {
    this.isLoading.set(true);
    this.actionError.set(null);
    forkJoin({
      client: this.svc.getClient(id),
      stats:  this.svc.getClientStats(id, this.askStatsCurrency()),
    }).subscribe({
      next: ({ client, stats }) => {
        this.client.set(client);
        this.stats.set(stats);
        this.isLoading.set(false);
        // Hors du `forkJoin` : les contacts se rechargent seuls après chaque
        // enregistrement, et les remettre dans le chargement de la page ferait
        // clignoter tout l'écran à chaque sauvegarde de l'onglet.
        this.loadContacts(id);
      },
      error: () => {
        this.actionError.set(this.translate.instant('CLIENTS.DETAIL.LOAD_ERROR'));
        this.isLoading.set(false);
      },
    });
  }

  // ═══ En-tête ══════════════════════════════════════════════════════════════

  private readonly devise = computed(() =>
    this.client()?.defaultCurrency || this.currencyContext.defaultCurrency() || 'EUR');

  readonly headerSubtitle = computed(() => {
    const c = this.client();
    if (!c) return '';
    return [c.clientCode, c.countryLabel, c.sector].filter(Boolean).join(' · ');
  });

  /**
   * Statut du client d'abord (actif / KYC), puis le rappel du délai de paiement : c'est
   * la donnée qu'on cherche le plus souvent sur cette page après le nom.
   */
  readonly headerBadges = computed<PageHeaderBadge[]>(() => {
    const c = this.client();
    if (!c) return [];
    this.translate.currentLang();
    const state = clientState(c);

    const badges: PageHeaderBadge[] = [{
      label:   this.translate.instant(CLIENT_STATE_LABEL[state]),
      variant: CLIENT_STATE_BADGE[state],
      dot:     true,
    }];

    if (c.paymentTermsDays != null) {
      badges.push({
        label: this.translate.instant('CLIENTS.DETAIL.BADGE.PAYMENT_TERMS', { days: c.paymentTermsDays }),
        variant: 'neutral',
      });
    }
    return badges;
  });

  readonly breadcrumbs = computed<BreadcrumbItem[]>(() => {
    this.translate.currentLang();
    // Dernier fil = onglet daf-tabs actif ; le code client (sans lien → bouton de la lib)
    // ramène au premier onglet via onCrumb.
    const tab = this.tabs().find(t => t.id === this.activeTab());
    return [
      { label: this.translate.instant('CLIENTS.DETAIL.BACK_TO_LIST'), link: ['..'] },
      { label: this.client()?.clientCode ?? '' },
      ...(tab ? [{ label: tab.label }] : []),
    ];
  });

  onCrumb(crumb: BreadcrumbItem): void {
    const first = this.tabs()[0]?.id;
    if (!crumb.link && first) this.activeTab.set(first);
  }

  // ═══ Colonne identité ═════════════════════════════════════════════════════

  readonly identityLeadFields = computed<DetailField[]>(() => {
    const c = this.client();
    if (!c) return [];
    return [
      { label: 'CLIENTS.DETAIL.INFO.CODE',    value: c.clientCode },
      // Le pays du CLIENT, et plus `paysLabel ?? country` : ce repli affichait l'ENTITÉ
      // ITEC sous un libellé « Pays », d'où une carte annonçant la Tunisie et la fiche du
      // même client la France. Deux valeurs justes, un seul mot pour les dire.
      { label: 'CLIENTS.DETAIL.INFO.COUNTRY', value: c.countryLabel ?? '—' },
      { label: 'CLIENTS.DETAIL.INFO.ADDRESS', value: this.formattedAddress() || '—' },
    ];
  });

  readonly identityGridFields = computed<DetailField[]>(() => {
    const c = this.client();
    if (!c) return [];
    const fields: DetailField[] = [
      // Inter-company (entité du groupe) ou third party (client externe).
      {
        label: 'CLIENTS.FORM.CLIENT_TYPE_LABEL',
        value: this.translate.instant(c.clientType === 'INTER_COMPANY'
          ? 'CLIENTS.FORM.CLIENT_TYPE_INTER_COMPANY'
          : 'CLIENTS.FORM.CLIENT_TYPE_THIRD_PARTY'),
      },
      { label: 'CLIENTS.DETAIL.INFO.SECTOR',   value: c.sector ?? '—' },
      { label: 'CLIENTS.DETAIL.INFO.CURRENCY', value: this.devise() },
      {
        label: 'CLIENTS.DETAIL.INFO.PAYMENT_TERMS',
        value: c.paymentTermsDays != null
          ? this.translate.instant('CLIENTS.DETAIL.INFO.DAYS', { days: c.paymentTermsDays })
          : '—',
      },
    ];
    if (c.taxId) fields.push({ label: 'CLIENTS.DETAIL.INFO.TAX_ID', value: c.taxId });
    // Le site du client, cliquable. Il n'était affiché NULLE PART : la seule ligne qui le
    // mentionnait vivait dans `contactFields`, un bloc que le gabarit ne parcourait plus
    // depuis la refonte. On le saisit, on l'enregistre, et personne ne le voyait.
    if (c.website) {
      fields.push({
        label: 'CLIENTS.DETAIL.INFO.WEBSITE',
        value: c.website,                 // tel que saisi
        href:  this.websiteHref() ?? undefined,
      });
    }
    return fields;
  });

  /**
   * L'URL à ouvrir pour le site du client, ou `null` si la valeur saisie n'en donne pas
   * une utilisable.
   *
   * <p>Deux raisons de ne pas mettre `c.website` directement dans un `href` :
   *
   * <ul>
   *   <li><b>Le schéma.</b> Personne ne tape « https:// ». Un `href="acme.tn"` est une
   *       adresse RELATIVE : le clic naviguerait vers `/clients/12/acme.tn` à l'intérieur
   *       de l'application, ce qui a l'air d'un bug et non d'un lien.</li>
   *   <li><b>Le protocole.</b> La colonne est du texte libre. Angular assainit déjà les
   *       liaisons `[href]` et neutraliserait un `javascript:`, mais mieux vaut ne pas
   *       PROPOSER le lien du tout que d'offrir un lien inerte.</li>
   * </ul>
   */
  private readonly websiteHref = computed<string | null>(() => {
    const raw = this.client()?.website?.trim();
    if (!raw) return null;
    const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      const url = new URL(candidate);
      return (url.protocol === 'http:' || url.protocol === 'https:') ? url.href : null;
    } catch {
      // Saisie qui ne fait pas une URL (un espace, un mot seul) : on affiche la valeur
      // en texte, sans lien, plutôt que d'ouvrir un onglet sur une adresse inventée.
      return null;
    }
  });

  /**
   * L'adresse postale sur une ligne. Le pays en fait partie — c'est la décision qui a
   * motivé son passage en référence : il vivait dans la carte « Identification », à côté
   * du nom et du n° fiscal, alors qu'il complète la ville et le code postal.
   */
  readonly formattedAddress = computed(() => {
    const c = this.client();
    if (!c) return '';
    return [c.address, c.city, c.postalCode, c.countryLabel].filter(Boolean).join(', ');
  });

  // ═══ Boutons d'action ═════════════════════════════════════════════════════

  // ═══ Centre d'actions ═════════════════════════════════════════════════════
  //
  // Trois niveaux, comme la fiche affaire : l'action principale (facturer), l'action
  // opérationnelle (le KYC), puis la gestion (modifier, activer/désactiver) dans une
  // rangée de pied. Avant, les quatre étaient quatre boutons `sm` de même poids.

  /** L'action principale : `primary`, `lg`, pleine largeur, flèche de sortie. */
  readonly newInvoiceOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    return {
      variant:   'primary',
      size:      'lg',
      fullWidth: true,
      iconStart: 'add_card',
      iconEnd:   'arrow_forward',
      label:     this.translate.instant('CLIENTS.DETAIL.ACTIONS.NEW_INVOICE'),
    };
  });

  /**
   * Le KYC reste en `secondary` même quand il manque, alors qu'il passait en `primary`
   * avant : avec un appel à l'action principal juste au-dessus, deux boutons teintés
   * marque se disputaient le regard. L'urgence est portée par la carte « Validation KYC »,
   * qui passe en `warning` tant que la validation n'est pas faite.
   */
  readonly kycButtonOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    const done = this.client()?.isKycDone === true;
    return {
      variant:   'secondary',
      size:      'sm',
      fullWidth: true,
      iconStart: done ? 'lock_open' : 'verified_user',
      label: this.translate.instant(done
        ? 'CLIENTS.DETAIL.ACTIONS.REVOKE_KYC'
        : 'CLIENTS.DETAIL.ACTIONS.VALIDATE_KYC'),
    };
  });

  /**
   * L'action de blocage est NOMMÉE, pas déduite d'une pastille d'état : « Bloquer le
   * client » / « Réactiver le client ». L'état, lui, se lit déjà sur la pastille du titre
   * et sur la carte « Validation KYC ».
   */
  readonly activationTitle = computed(() => {
    this.translate.currentLang();
    return this.translate.instant(this.client()?.isActive
      ? 'CLIENTS.DETAIL.ACTIONS.DEACTIVATE'
      : 'CLIENTS.DETAIL.ACTIONS.REACTIVATE');
  });

  readonly activationIcon = computed(() => this.client()?.isActive ? 'block' : 'restart_alt');

  // ═══ Indicateurs ══════════════════════════════════════════════════════════

  readonly kpiTiles = computed<KpiTile[]>(() => {
    const s = this.stats();
    return [
      {
        label: 'CLIENTS.DETAIL.KPI.PROJECTS',
        value: String(s?.totalAffaires ?? 0),
        delta: s ? { value: this.translate.instant('CLIENTS.DETAIL.KPI.ACTIVE_COUNT',
                       { count: s.activeAffaires }), direction: 'neutral' } : null,
        options: { icon: 'business_center', iconColor: 'text-primary', iconBg: 'bg-primary/10' },
      },
      {
        label: 'CLIENTS.DETAIL.KPI.INVOICED',
        value: this.money(s?.totalInvoiced),
        delta: null,
        options: { icon: 'receipt_long', iconColor: 'text-secondary', iconBg: 'bg-secondary/10' },
      },
      {
        label: 'CLIENTS.DETAIL.KPI.PAID',
        value: this.money(s?.totalPaid),
        delta: null,
        options: { icon: 'payments', iconColor: 'text-teal', iconBg: 'bg-teal/10',
                   valueColor: 'text-primary' },
      },
      {
        label: 'CLIENTS.DETAIL.KPI.PENDING',
        value: this.money(s?.pendingAmount),
        delta: null,
        options: { icon: 'pending_actions', iconColor: 'text-warning', iconBg: 'bg-warning/10' },
      },
    ];
  });

  // ═══ Onglets ══════════════════════════════════════════════════════════════

  readonly tabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { id: 'overview', label: t('CLIENTS.DETAIL.TABS.OVERVIEW') },
      { id: 'contact',  label: t('CLIENTS.DETAIL.TABS.CONTACT') },
      // « Suivi » : les dates clés du client. Id `trace` gardé (liens déjà partagés).
      // Le journal détaillé (ex-« Historique ») est le panneau « Activité » (activityLogOpen).
      { id: 'trace',    label: t('CLIENTS.DETAIL.TABS.TRACE') },
    ];
  });

  /** Répartition des projets — trois chiffres, dont les terminés déduits. */
  readonly projectStats = computed(() => {
    const s = this.stats();
    const total  = s?.totalAffaires  ?? 0;
    const active = s?.activeAffaires ?? 0;
    return [
      { label: 'CLIENTS.DETAIL.PROJECTS.TOTAL',  value: String(total),          tone: 'text-on-surface' },
      { label: 'CLIENTS.DETAIL.PROJECTS.ACTIVE', value: String(active),         tone: 'text-success' },
      { label: 'CLIENTS.DETAIL.PROJECTS.DONE',   value: String(Math.max(0, total - active)), tone: 'text-on-surface-variant' },
    ];
  });

  /*
   * `contactFields` vivait ici : une carte « Contact » listant `clients.email`,
   * `clients.phone` et `website`. Supprimée, et non réécrite : le gabarit ne la rendait
   * PLUS DEPUIS LA REFONTE — aucune boucle `@for` ne la parcourait. Elle lisait donc
   * deux colonnes que V72 supprime, sans rien afficher à personne.
   *
   * Ce qu'elle prétendait montrer est déjà là, et mieux placé : l'adresse dans
   * `identityLeadFields`, et les interlocuteurs dans l'onglet Contacts, qui les affiche
   * tous avec leur fonction, leur téléphone et leur qualité de principal — au lieu d'un
   * seul e-mail « général » que rien n'utilisait pour écrire au client.
   */

  // ═══ Contacts ═════════════════════════════════════════════════════════════
  //
  // L'onglet est en LECTURE. Il portait un éditeur en permanence ouvert et un bouton
  // « Enregistrer les contacts » global : une fiche affiche, elle ne présente pas
  // quatre champs de saisie par interlocuteur à quelqu'un venu lire une adresse. La
  // modification passe par une modale, un contact à la fois, enregistré seul.

  /** Les contacts ACTIFS, en lecture seule. */
  readonly activeContacts = signal<ClientContactDto[]>([]);
  /**
   * Les DÉSACTIVÉS, à part : ils ne se modifient pas, ils se réactivent. Les mêler
   * aux actifs reviendrait à proposer de corriger un contact qu'on a justement
   * retiré de la circulation.
   */
  readonly inactiveContacts = signal<ClientContactDto[]>([]);

  private loadContacts(id: number): void {
    this.contactSvc.getContacts(id, true).subscribe(list => {
      this.activeContacts.set(list.filter(c => c.isActive));
      this.inactiveContacts.set(list.filter(c => !c.isActive));
    });
  }

  /** « Fonction · téléphone », en sautant ce qui manque — pas de séparateur orphelin. */
  contactMeta(c: ClientContactDto): string {
    return [c.fonction, c.phone].filter(Boolean).join(' · ');
  }

  /** `daf-form-field` émet `string | number | null` ; les signaux du formulaire sont des chaînes. */
  asStr(v: string | number | null): string { return v != null ? String(v) : ''; }

  // ── Modale de saisie ──────────────────────────────────────────────────────
  //
  // Les champs vivent dans des signaux du composant plutôt que dans un contexte de
  // gabarit : `ModalConfig.body` accepte un `TemplateRef` mais aucun contexte, donc
  // c'est le composant qui porte l'état du formulaire ouvert.

  /** `null` = création ; sinon l'id du contact modifié. */
  readonly editingContactId = signal<number | null>(null);
  readonly formName     = signal('');
  readonly formFonction = signal('');
  readonly formEmail    = signal('');
  readonly formPhone    = signal('');
  readonly formPrimary  = signal(false);
  readonly formError    = signal<string | null>(null);
  readonly formSaving   = signal(false);

  /**
   * `true` quand le contact édité est DÉJÀ le principal du client. Le serveur refuse
   * de retirer ce statut sans désigner un remplaçant (promouvoir l'autre suffit, il
   * déclasse celui-ci), donc la case est présentée cochée et désactivée plutôt que de
   * laisser décocher pour un refus.
   */
  readonly formPrimaryLocked = computed(() => {
    const id = this.editingContactId();
    return id != null && this.activeContacts().some(c => c.id === id && c.isPrimary);
  });

  openContactModal(existing?: ClientContactDto): void {
    this.editingContactId.set(existing?.id ?? null);
    this.formName.set(existing?.fullName ?? '');
    this.formFonction.set(existing?.fonction ?? '');
    this.formEmail.set(existing?.email ?? '');
    this.formPhone.set(existing?.phone ?? '');
    // Premier contact du client : principal d'office, comme le fait le serveur.
    this.formPrimary.set(existing?.isPrimary ?? this.activeContacts().length === 0);
    this.formError.set(null);

    const ref = this.modal.open({
      title: this.translate.instant(existing
        ? 'CLIENTS.CONTACTS.MODAL_EDIT_TITLE'
        : 'CLIENTS.CONTACTS.MODAL_NEW_TITLE'),
      subtitle: this.client()?.clientName,
      icon: 'contacts',
      size: 'md',
      body: this.contactFormTpl(),
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      buttons: [
        {
          label: this.translate.instant('CLIENTS.DETAIL.MODAL.CANCEL'),
          variant: 'secondary',
          action: r => r.close(),
        },
        {
          label: this.translate.instant('CLIENTS.CONTACTS.MODAL_SAVE'),
          variant: 'primary',
          icon: 'save',
          // Ne ferme QUE sur succès : refermer d'abord ferait disparaître la saisie
          // avec le message d'erreur qui explique pourquoi elle a été refusée.
          action: r => this.submitContact(r),
        },
      ],
    });
    void ref;
  }

  private submitContact(ref: ModalRef): void {
    const c = this.client();
    if (!c) return;
    const name = this.formName().trim();
    if (!name) {
      this.formError.set(this.translate.instant('CLIENTS.CONTACTS.NAME_REQUIRED'));
      return;
    }
    if (this.formEmail().trim() && !EMAIL_RE.test(this.formEmail().trim())) {
      this.formError.set(this.translate.instant('CLIENTS.FORM.EMAIL_INVALID'));
      return;
    }

    this.formSaving.set(true);
    this.formError.set(null);

    const payload = {
      fullName: name,
      fonction: this.formFonction().trim() || null,
      email:    this.formEmail().trim()    || null,
      phone:    this.formPhone().trim()    || null,
      // `null` et non `false` quand la case n'est pas cochée : c'est « ne touche pas
      // à ce drapeau ». Un `false` explicite sur le principal en place est refusé.
      isPrimary: this.formPrimary() ? true : null,
      notes:     null,
    };

    const id = this.editingContactId();
    const call$ = id != null
      ? this.contactSvc.updateContact(c.id, id, payload)
      : this.contactSvc.createContact(c.id, payload);

    call$.subscribe({
      next: () => {
        this.formSaving.set(false);
        ref.close();
        // Confirmation en notification : la modale se referme, un message inline
        // disparaîtrait avec elle.
        this.toast.success(this.translate.instant('CLIENTS.CONTACTS.TOAST_SAVED'));
        // Rechargement complet : le serveur a pu déclasser un autre principal et
        // recompter les affaires de chacun.
        this.loadContacts(c.id);
      },
      error: err => {
        this.formSaving.set(false);
        this.formError.set(err?.error?.detail ?? err?.error?.message
          ?? this.translate.instant('CLIENTS.CONTACTS.SAVE_ERROR'));
      },
    });
  }

  /**
   * Désactivation — jamais une suppression. Le serveur refuse si une affaire en cours
   * utilise le contact, et son message NOMME ces affaires ; on le remonte tel quel,
   * c'est la seule information actionnable.
   */
  deactivateContact(c: ClientContactDto): void {
    const client = this.client();
    if (!client) return;
    this.confirmThen('CLIENTS.CONTACTS.CONFIRM_DEACTIVATE_TITLE',
                     'CLIENTS.CONTACTS.CONFIRM_DEACTIVATE_BODY', () => {
      this.contactSvc.deactivateContact(client.id, c.id).subscribe({
        next: () => {
          this.toast.success(this.translate.instant(
            'CLIENTS.CONTACTS.TOAST_DEACTIVATED', { name: c.fullName }));
          this.loadContacts(client.id);
        },
        error: err => this.toastServerError(err),
      });
    });
  }

  reactivateContact(contactId: number): void {
    const c = this.client();
    if (!c) return;
    this.contactSvc.reactivateContact(c.id, contactId).subscribe({
      next: () => {
        this.toast.success(this.translate.instant('CLIENTS.CONTACTS.TOAST_REACTIVATED'));
        this.loadContacts(c.id);
      },
      error: err => this.toastServerError(err),
    });
  }

  /**
   * Les refus métier du serveur (422) partent dans les notifications de l'app, et NON
   * dans un bandeau propre à cet onglet : l'action est déclenchée depuis une ligne ou
   * une confirmation, et le message doit se voir sans avoir à chercher où la page l'a
   * affiché. Le texte du serveur est repris tel quel — c'est lui qui nomme la cause
   * (« Désignez d'abord un autre contact comme principal », les affaires qui bloquent
   * une désactivation) ; un libellé générique retirerait la seule information utile.
   */
  private toastServerError(err: unknown): void {
    const e = err as { error?: { detail?: string; message?: string } };
    this.toast.error(
      e?.error?.detail
      ?? e?.error?.message
      ?? this.translate.instant('CLIENTS.CONTACTS.SAVE_ERROR'));
  }

  /**
   * Le validateur KYC en données d'avatar, ou `null` quand le nom n'est pas résolu.
   *
   * `computed` et non un objet construit dans le gabarit : `data` est une entrée signal,
   * un littéral inline changerait d'identité à chaque cycle de détection.
   */
  readonly kycApprover = computed<AvatarData | null>(() => {
    const name = this.client()?.kycApprovedByName?.trim();
    return name ? { name } : null;
  });

  readonly traceFields = computed<DetailField[]>(() => {
    const c = this.client();
    const s = this.stats();
    if (!c) return [];
    const fields: DetailField[] = [
      { label: 'CLIENTS.DETAIL.TRACE.CREATED_AT', value: this.formatDate(c.createdAt) },
    ];
    if (c.updatedAt) {
      fields.push({ label: 'CLIENTS.DETAIL.TRACE.UPDATED_AT', value: this.formatDate(c.updatedAt) });
    }
    if (c.kycApprovedAt) {
      fields.push({ label: 'CLIENTS.DETAIL.TRACE.KYC_AT', value: this.formatDate(c.kycApprovedAt) });
    }
    if (c.kycApprovedByName) {
      fields.push({ label: 'CLIENTS.DETAIL.TRACE.KYC_BY', value: c.kycApprovedByName });
    }
    if (s?.lastActivityDate) {
      fields.push({ label: 'CLIENTS.DETAIL.TRACE.LAST_ACTIVITY', value: this.formatDate(s.lastActivityDate) });
    }
    return fields;
  });

  // ═══ Recouvrement ═════════════════════════════════════════════════════════
  //
  // Les deux barres se lisent sur le MÊME dénominateur, le total facturé : « encaissé »
  // et « en attente » sont deux parts d'un même tout, pas deux mesures indépendantes.

  private readonly invoiced = computed(() => this.stats()?.totalInvoiced ?? 0);

  readonly paidPct = computed(() => {
    const inv = this.invoiced();
    return inv > 0 ? ((this.stats()?.totalPaid ?? 0) / inv) * 100 : 0;
  });

  readonly pendingPct = computed(() => {
    const inv = this.invoiced();
    return inv > 0 ? ((this.stats()?.pendingAmount ?? 0) / inv) * 100 : 0;
  });

  readonly paidBarLabel = computed(() =>
    `${this.translate.instant('CLIENTS.DETAIL.COLLECTION.PAID')} — ${this.money(this.stats()?.totalPaid)}`);

  readonly pendingBarLabel = computed(() =>
    `${this.translate.instant('CLIENTS.DETAIL.COLLECTION.PENDING')} — ${this.money(this.stats()?.pendingAmount)}`);

  // `variant` et non `color`, `showPercent` et non `showValue` : ce sont les noms de
  // `ProgressBarOptions`. Et pas de teinte « success » dans la lib — la palette est
  // primary | secondary | tertiary | teal | danger | warning ; `teal` est déjà la couleur
  // de l'argent encaissé sur la fiche affaire, on garde la même lecture.
  readonly paidBarOptions: ProgressBarOptions    = { variant: 'teal',    size: 'sm', showPercent: true };
  readonly pendingBarOptions: ProgressBarOptions = { variant: 'warning', size: 'sm', showPercent: true };

  // ═══ Actions ══════════════════════════════════════════════════════════════

  /**
   * La modification ouvre l'assistant (`clients/:id/edit`), qui réutilise le formulaire de
   * création préremplli — comme pour les affaires. Elle vivait dans une modale `lg` : le
   * même formulaire y était comprimé sans progression par étapes, et la fiche devait
   * maintenir un `ng-template`, une `ModalRef` et trois gestionnaires pour l'accueillir.
   */
  openEdit(): void {
    this.router.navigate(['edit'], { relativeTo: this.route });
  }

  /**
   * KYC : valider n'appelle pas de confirmation, révoquer si — c'est le sens du
   * `confirm()` natif qui traînait ici, mais dans une `daf-modal` comme le reste.
   */
  toggleKyc(): void {
    const c = this.client();
    if (!c) return;
    if (!c.isKycDone) { this.runKyc(true); return; }

    this.confirmThen('CLIENTS.DETAIL.CONFIRM.REVOKE_KYC_TITLE',
                     'CLIENTS.DETAIL.CONFIRM.REVOKE_KYC_BODY',
                     () => this.runKyc(false));
  }

  private runKyc(validate: boolean): void {
    const c = this.client();
    if (!c) return;
    this.actionError.set(null);
    const call$ = validate ? this.svc.validateKyc(c.id) : this.svc.revokeKyc(c.id);
    call$.subscribe({
      next:  updated => this.client.set(updated),
      error: err => this.actionError.set(err?.error?.message ?? this.translate.instant(
        validate ? 'CLIENTS.DETAIL.ERR.KYC_VALIDATE' : 'CLIENTS.DETAIL.ERR.KYC_REVOKE')),
    });
  }

  toggleActivation(): void {
    const c = this.client();
    if (!c) return;

    if (!c.isActive) {
      this.actionError.set(null);
      this.svc.reactivate(c.id).subscribe({
        next:  () => this.loadClient(c.id),
        error: err => this.actionError.set(err?.error?.message
          ?? this.translate.instant('CLIENTS.DETAIL.ERR.REACTIVATE')),
      });
      return;
    }

    this.confirmThen('CLIENTS.DETAIL.CONFIRM.DEACTIVATE_TITLE',
                     'CLIENTS.DETAIL.CONFIRM.DEACTIVATE_BODY', () => {
      this.actionError.set(null);
      this.svc.deactivate(c.id).subscribe({
        // Un client désactivé n'a plus de fiche à montrer : retour à la liste.
        next:  () => this.router.navigate(['..'], { relativeTo: this.route }),
        error: err => this.actionError.set(err?.error?.message
          ?? this.translate.instant('CLIENTS.DETAIL.ERR.DEACTIVATE')),
      });
    });
  }

  /** Confirmation sur `daf-modal` — remplace les `confirm()` natifs de la page. */
  private confirmThen(titleKey: string, bodyKey: string, run: () => void): void {
    this.modal.open({
      title: this.translate.instant(titleKey),
      body:  this.translate.instant(bodyKey),
      size:  'sm',
      buttons: [
        { label: this.translate.instant('CLIENTS.DETAIL.MODAL.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: this.translate.instant('CLIENTS.DETAIL.MODAL.CONFIRM'),
          variant: 'primary',
          action: r => { r.close(); run(); },
        },
      ],
    });
  }

  /**
   * Export Excel de la fiche, généré par le backend (ClientExportController) : feuille
   * « Fiche client » (identité, indicateurs, traçabilité) + feuille « Contacts ».
   */
  exportClient(): void {
    const c = this.client();
    if (!c) return;
    this.exportSvc.download(
      this.exportSvc.clientDetail(c.id),
      `Client_${(c.clientCode || 'C-' + c.id).replace(/[^A-Za-z0-9-]+/g, '_')}.xlsx`,
      this.exporting);
  }

  /** `fromClient*` / `fromTab` ne servent qu'au fil d'Ariane de l'assistant
   * (« Clients › CLI-xxx › Nouvelle facture »), qui ramène sur l'onglet quitté. */
  goToInvoicing(): void {
    const c = this.client();
    this.router.navigate(['../../invoicing', 'new'], {
      relativeTo: this.route,
      queryParams: c ? { fromClient: c.id, fromClientRef: c.clientCode, fromTab: this.activeTab() } : undefined,
    });
  }

  /**
   * « Voir les affaires » ouvre la liste RESTREINTE à ce client — elle y arrivait sans
   * filtre, donc sur les affaires de tout le monde, ce qui n'avait rien à voir avec le
   * chiffre affiché juste au-dessus. Le nom accompagne l'id pour que le bandeau de
   * contexte de la liste puisse le nommer sans requête supplémentaire.
   */
  goToAffaires(): void {
    const c = this.client();
    if (!c) return;
    this.router.navigate(['../../affaires'], {
      relativeTo: this.route,
      queryParams: { clientId: c.id, client: c.clientName },
    });
  }

  // ═══ Rendu ════════════════════════════════════════════════════════════════

  private askStatsCurrency(): string {
    this.statsCurrencyAsked = this.displayCurrency.selectedCurrency();
    return this.statsCurrencyAsked;
  }

  /** Montants des statistiques : déjà convertis par le serveur dans `stats.currency`. */
  private money(v: number | null | undefined): string {
    const s = this.stats();
    return this.currency.transform(v ?? null, s?.currency ?? this.devise(), undefined, !!s?.fxApproximate);
  }

  formatDate(d?: string | null): string {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('fr-FR',
      { day: '2-digit', month: 'long', year: 'numeric' });
  }
}
