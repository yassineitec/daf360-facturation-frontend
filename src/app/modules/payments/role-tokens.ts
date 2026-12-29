/**
 * Jetons de rôle des paliers de relance (F.06) : ce ne sont pas des `users_ref.role_name` mais des
 * destinataires résolus par facture côté serveur.
 *
 * - `@AFFAIRE_RESPONSABLE`  : le responsable de l'affaire de la facture (chef de projet) ;
 * - `@AFFAIRE_RESPONSABLES` : tous les responsables nommés de l'affaire (J+45, revue de compte).
 *
 * Ils figurent dans `available-roles` à côté des vrais rôles ; l'écran les affiche par un libellé
 * lisible et ne les signale jamais comme rôles « orphelins ».
 */
export const ROLE_TOKEN_KEYS: Record<string, string> = {
  '@AFFAIRE_RESPONSABLE':  'ADMIN.REMINDERS.ROLE_TOKENS.AFFAIRE_RESPONSABLE',
  '@AFFAIRE_RESPONSABLES': 'ADMIN.REMINDERS.ROLE_TOKENS.AFFAIRE_RESPONSABLES',
};

/** Un jeton (commence par `@`) plutôt qu'un rôle de l'annuaire. */
export function isRoleToken(role: string | null | undefined): boolean {
  return !!role && role.trim().startsWith('@');
}

/** Clé i18n d'un jeton connu, `null` pour un rôle ordinaire ou un jeton inconnu. */
export function roleTokenKey(role: string | null | undefined): string | null {
  return role ? ROLE_TOKEN_KEYS[role.trim().toUpperCase()] ?? null : null;
}

/** Libellé d'un rôle : le jeton traduit, sinon le nom du rôle tel quel. */
export function roleLabel(role: string, translate: (key: string) => string): string {
  const key = roleTokenKey(role);
  return key ? translate(key) : role;
}

/**
 * Rôles « orphelins » d'une règle : configurés mais absents de l'annuaire. Les jetons n'y sont
 * jamais comptés ; une liste connue vide (appel en échec) ne conclut rien.
 */
export function orphanRolesOf(roles: readonly string[], known: ReadonlySet<string>): string[] {
  if (!known.size) return [];
  return roles.filter(r => !isRoleToken(r) && !known.has(r));
}

/** Rôles d'un événement de relance (`ownerRoles`, liste séparée par des virgules), libellés. */
export function ownerRolesLabel(ownerRoles: string | null | undefined, translate: (key: string) => string): string {
  return (ownerRoles ?? '').split(',').map(r => r.trim()).filter(Boolean)
    .map(r => roleLabel(r, translate)).join(', ');
}
