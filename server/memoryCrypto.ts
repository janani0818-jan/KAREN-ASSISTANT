import crypto from 'node:crypto';

const CIPHER_PREFIX = 'enc:v1:';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const KEY_BYTES = 32;

export interface MemoryEncryptionStatus {
  enabled: boolean;
  algorithm: 'aes-256-gcm' | 'none';
  keySource: 'env' | 'none';
  honestDisclosure: string;
}

/**
 * Resolves a 32-byte AES-256 key strictly from process.env.KAREN_MEMORY_KEY.
 * Never hardcodes keys or stores keys inside the SQLite database.
 */
export function resolveMemoryEncryptionKey(rawOverride?: string): Buffer | null {
  const raw = (rawOverride ?? process.env.KAREN_MEMORY_KEY ?? '').trim();
  if (!raw || raw === 'MY_MEMORY_KEY') return null;

  // Support 64-char hex string
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }

  // Support base64-encoded 32-byte key
  try {
    const decoded = Buffer.from(raw, 'base64');
    if (decoded.byteLength === KEY_BYTES) {
      return decoded;
    }
  } catch {
    // ignore malformed base64
  }

  // Derive fixed 32-byte key from a non-empty passphrase only if sufficiently long (>= 16 chars)
  if (raw.length >= 16) {
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }

  return null;
}

export function getMemoryEncryptionStatus(): MemoryEncryptionStatus {
  const key = resolveMemoryEncryptionKey();
  if (key) {
    return {
      enabled: true,
      algorithm: 'aes-256-gcm',
      keySource: 'env',
      honestDisclosure:
        'Server-side AES-256-GCM encryption at rest is active using KAREN_MEMORY_KEY from environment (separated from SQLite). This is not client-only end-to-end encryption because the server decrypts approved memories to provide AI context.',
    };
  }
  return {
    enabled: false,
    algorithm: 'none',
    keySource: 'none',
    honestDisclosure:
      'KAREN_MEMORY_KEY is not configured in this environment, so local SQLite memory records are stored unencrypted (transport uses HTTPS/TLS). Set a 32-byte KAREN_MEMORY_KEY secret to enable AES-256-GCM encryption at rest.',
  };
}

export function isEncryptedMemoryPayload(value: string): boolean {
  return typeof value === 'string' && value.startsWith(CIPHER_PREFIX);
}

/**
 * Encrypts plaintext memory content with AES-256-GCM and a fresh random 96-bit IV.
 * Returns { stored, encrypted } without falsely marking unencrypted text as encrypted.
 */
export function encryptMemoryContent(
  plaintext: string,
  keyOverride?: Buffer | null,
): { stored: string; encrypted: boolean } {
  const key = keyOverride === undefined ? resolveMemoryEncryptionKey() : keyOverride;
  if (!key) {
    return { stored: plaintext, encrypted: false };
  }
  if (isEncryptedMemoryPayload(plaintext)) {
    return { stored: plaintext, encrypted: true };
  }

  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const payload = `${CIPHER_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${ciphertext.toString('base64')}`;
  return { stored: payload, encrypted: true };
}

/**
 * Decrypts an AES-256-GCM memory record payload. Throws on tampering or wrong key.
 */
export function decryptMemoryContent(
  stored: string,
  keyOverride?: Buffer | null,
): { plaintext: string; ok: boolean; error?: string } {
  if (!isEncryptedMemoryPayload(stored)) {
    return { plaintext: stored, ok: true };
  }
  const key = keyOverride === undefined ? resolveMemoryEncryptionKey() : keyOverride;
  if (!key) {
    return {
      plaintext: '[Encrypted memory — configure KAREN_MEMORY_KEY to decrypt]',
      ok: false,
      error: 'Missing KAREN_MEMORY_KEY environment secret.',
    };
  }

  const parts = stored.slice(CIPHER_PREFIX.length).split(':');
  if (parts.length !== 3) {
    return {
      plaintext: '[Encrypted memory could not be decoded]',
      ok: false,
      error: 'Malformed ciphertext envelope.',
    };
  }

  try {
    const [ivB64, tagB64, ctB64] = parts;
    const iv = Buffer.from(ivB64, 'base64');
    const authTag = Buffer.from(tagB64, 'base64');
    const ciphertext = Buffer.from(ctB64, 'base64');
    if (iv.byteLength !== IV_BYTES || authTag.byteLength !== 16) {
      return {
        plaintext: '[Encrypted memory could not be decoded]',
        ok: false,
        error: 'Invalid IV or authentication tag length.',
      };
    }

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return { plaintext: decrypted.toString('utf8'), ok: true };
  } catch {
    return {
      plaintext: '[Encrypted memory failed integrity check]',
      ok: false,
      error: 'Decryption failed (wrong key or tampered record).',
    };
  }
}
