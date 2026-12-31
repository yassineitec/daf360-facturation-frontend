import { isRoleToken, orphanRolesOf, ownerRolesLabel, roleLabel, roleTokenKey } from './role-tokens';

/** Jetons de rôle des paliers (@AFFAIRE_RESPONSABLE / @AFFAIRE_RESPONSABLES). */
describe('role tokens', () => {
  const t = (k: string) => `T(${k})`;

  it('recognises both affaire tokens and labels them', () => {
    expect(roleTokenKey('@AFFAIRE_RESPONSABLE')).toBe('ADMIN.REMINDERS.ROLE_TOKENS.AFFAIRE_RESPONSABLE');
    expect(roleTokenKey('@AFFAIRE_RESPONSABLES')).toBe('ADMIN.REMINDERS.ROLE_TOKENS.AFFAIRE_RESPONSABLES');
    expect(roleTokenKey('DAF')).toBeNull();
    expect(roleLabel('@AFFAIRE_RESPONSABLES', t)).toBe('T(ADMIN.REMINDERS.ROLE_TOKENS.AFFAIRE_RESPONSABLES)');
    expect(roleLabel('Directeur Administratif et Financier (DAF)', t)).toBe('Directeur Administratif et Financier (DAF)');
    expect(isRoleToken('@ANY')).toBe(true);
    expect(isRoleToken('DAF')).toBe(false);
  });

  it('never reports tokens as orphan roles; an empty directory concludes nothing', () => {
    const known = new Set(['DAF']);
    expect(orphanRolesOf(['DAF', '@AFFAIRE_RESPONSABLE', 'GHOST'], known)).toEqual(['GHOST']);
    expect(orphanRolesOf(['GHOST'], new Set())).toEqual([]);
  });

  it('ownerRolesLabel splits the comma list', () => {
    expect(ownerRolesLabel('DAF, @AFFAIRE_RESPONSABLE', t)).toBe('DAF, T(ADMIN.REMINDERS.ROLE_TOKENS.AFFAIRE_RESPONSABLE)');
    expect(ownerRolesLabel(null, t)).toBe('');
    // file de relance : jeton seul, casse ou espaces du serveur sans effet
    expect(ownerRolesLabel(' @affaire_responsables ', t)).toBe('T(ADMIN.REMINDERS.ROLE_TOKENS.AFFAIRE_RESPONSABLES)');
  });
});
