import type { ModalButton } from '@khalilrebhiitec/daf360';

/**
 * Boutons du pied d'une modale de la lib (`app-daf-modal [buttons]` ou `ModalService`),
 * calculés depuis le gabarit : renvoie le même tableau tant que libellés, variantes, icônes
 * et `disabled` ne changent pas. Un tableau neuf à chaque vérification ferait échouer la
 * détection de changements en dev (NG0100) et redessinerait le pied pour rien.
 *
 * Convention de la lib : Annuler en `secondary` d'abord, l'action en `primary` ensuite.
 */
export class ModalButtonsMemo {
  private last: ModalButton[] = [];

  of(next: ModalButton[]): ModalButton[] {
    const same = next.length === this.last.length && next.every((b, i) => {
      const p = this.last[i];
      return p.label === b.label && p.variant === b.variant && p.icon === b.icon && !!p.disabled === !!b.disabled;
    });
    if (!same) this.last = next;
    return this.last;
  }
}
