// Tests de sécurité du chiffrement local.
import { describe, expect, it } from 'vitest';
import { createSession, lockoutMs, open, seal } from './vault';

const DATA = { profile: { displayName: 'Test fictif' }, accounts: [{ balance: 12345 }], label: 'SECRET-MARQUEUR' };

describe('coffre chiffré', () => {
  it('chiffre et déchiffre (aller-retour)', async () => {
    const s = await createSession('phrase de passe test');
    const blob = await seal(s, DATA);
    const r = await open<typeof DATA>(blob, 'phrase de passe test');
    expect(r?.data).toEqual(DATA);
  });
  it('aucune donnée en clair dans le stockage', async () => {
    const blob = await seal(await createSession('phrase de passe test'), DATA);
    const stored = JSON.stringify(blob);
    expect(stored).not.toContain('SECRET-MARQUEUR');
    expect(stored).not.toContain('12345');
    expect(atob(blob.ct)).not.toContain('SECRET-MARQUEUR');
  });
  it('mauvais code → refus', async () => {
    const blob = await seal(await createSession('phrase de passe test'), DATA);
    expect(await open(blob, 'mauvais code')).toBeNull();
  });
  it('données altérées → refus (authentification GCM)', async () => {
    const blob = await seal(await createSession('phrase de passe test'), DATA);
    const ct = atob(blob.ct);
    const tampered = btoa(String.fromCharCode(ct.charCodeAt(0) ^ 1) + ct.slice(1));
    expect(await open({ ...blob, ct: tampered }, 'phrase de passe test')).toBeNull();
  });
  it('IV unique à chaque écriture', async () => {
    const s = await createSession('phrase de passe test');
    const a = await seal(s, DATA);
    const b = await seal(s, DATA);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });
  it('code trop court refusé', async () => {
    await expect(createSession('123')).rejects.toThrow(/trop court/);
  });
  it('délai croissant après des échecs répétés', () => {
    expect(lockoutMs(4)).toBe(0);
    expect(lockoutMs(5)).toBe(30_000);
    expect(lockoutMs(6)).toBe(60_000);
    expect(lockoutMs(30)).toBe(15 * 60_000);
  });
});
