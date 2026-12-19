// Chiffrement au repos des données locales : AES-GCM 256 bits, clé dérivée du code par PBKDF2-SHA256.
// La clé n'est jamais stockée ; elle reste en mémoire tant que l'app est déverrouillée.
// Limite assumée : un code court (6 chiffres) peut être retrouvé par force brute si le fichier chiffré est copié
// hors de l'appareil. Utilisez une phrase de passe longue pour une protection forte.

export const VAULT_KEY = 'freedom-os/vault/v1';
export const PBKDF2_ITERATIONS = 310_000;
export const MIN_SECRET_LENGTH = 6;

export interface VaultBlob {
  v: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string; // base64
  iv: string; // base64
  ct: string; // base64
}

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('WebCrypto indisponible (contexte non sécurisé ?)');
  return s;
};

const b64 = (u: Uint8Array) => {
  let bin = '';
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(bin);
};
const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n: number): Uint8Array<ArrayBuffer> => globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(n)));

export async function deriveKey(secret: string, salt: Uint8Array<ArrayBuffer>, iterations = PBKDF2_ITERATIONS): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export interface VaultSession {
  key: CryptoKey;
  salt: Uint8Array<ArrayBuffer>;
  iterations: number;
}

export async function createSession(secret: string): Promise<VaultSession> {
  if (secret.length < MIN_SECRET_LENGTH) throw new Error(`Code trop court (minimum ${MIN_SECRET_LENGTH} caractères).`);
  const salt = random(16);
  return { key: await deriveKey(secret, salt), salt, iterations: PBKDF2_ITERATIONS };
}

export async function seal(session: VaultSession, data: unknown): Promise<VaultBlob> {
  const iv = random(12); // IV unique à chaque écriture
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, session.key, new TextEncoder().encode(JSON.stringify(data))));
  return { v: 1, kdf: 'PBKDF2-SHA256', iterations: session.iterations, salt: b64(session.salt), iv: b64(iv), ct: b64(ct) };
}

/** Retourne null si le code est faux ou si les données ont été altérées (authentification GCM). */
export async function open<T>(blob: VaultBlob, secret: string): Promise<{ data: T; session: VaultSession } | null> {
  try {
    const salt = unb64(blob.salt);
    const key = await deriveKey(secret, salt, blob.iterations);
    const pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) }, key, unb64(blob.ct));
    return { data: JSON.parse(new TextDecoder().decode(pt)) as T, session: { key, salt, iterations: blob.iterations } };
  } catch {
    return null;
  }
}

export const isVaultBlob = (x: unknown): x is VaultBlob => !!x && typeof x === 'object' && (x as VaultBlob).v === 1 && typeof (x as VaultBlob).ct === 'string';

/** Délai imposé après des échecs successifs (anti-essais répétés dans l'app). */
export const lockoutMs = (failures: number) => (failures < 5 ? 0 : Math.min(15 * 60_000, 30_000 * 2 ** (failures - 5)));
