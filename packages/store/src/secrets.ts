import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const FORMAT = 'v1';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * AES-256-GCM encryption for provider credentials.
 *
 * The master key comes from SHIPYARD_MASTER_KEY (base64/hex 32 bytes, or a
 * passphrase derived with scrypt) or from `<dataDir>/master.key`, which is
 * generated with 0600 permissions on first use. Secrets are never written to
 * logs or returned by the API in plaintext.
 */
export class SecretsVault {
  private readonly key: Buffer;

  constructor(key: Buffer) {
    if (key.length !== KEY_BYTES) throw new Error(`vault key must be ${KEY_BYTES} bytes`);
    this.key = Buffer.from(key);
  }

  static open(dataDir: string, masterKey?: string): SecretsVault {
    const raw = masterKey ?? process.env.SHIPYARD_MASTER_KEY;
    if (raw && raw.trim().length > 0) return new SecretsVault(deriveKey(raw.trim()));
    fs.mkdirSync(dataDir, { recursive: true });
    const keyPath = path.join(dataDir, 'master.key');
    if (fs.existsSync(keyPath)) {
      const stored = Buffer.from(fs.readFileSync(keyPath, 'utf8').trim(), 'base64');
      if (stored.length !== KEY_BYTES) throw new Error(`${keyPath} does not contain a valid 32-byte key`);
      return new SecretsVault(stored);
    }
    const key = crypto.randomBytes(KEY_BYTES);
    fs.writeFileSync(keyPath, `${key.toString('base64')}\n`, { mode: 0o600 });
    try {
      fs.chmodSync(keyPath, 0o600);
    } catch {
      // non-POSIX filesystems may ignore mode
    }
    return new SecretsVault(key);
  }

  encrypt(plaintext: string): string {
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [FORMAT, iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join(':');
  }

  decrypt(payload: string): string {
    const parts = payload.split(':');
    if (parts.length !== 4 || parts[0] !== FORMAT) throw new Error('unsupported secret format');
    const [, ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, 'base64');
    const tag = Buffer.from(tagB64, 'base64');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('corrupt secret payload');
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
  }

  /** Safe display value for API responses. */
  mask(plaintext: string | null | undefined): string | null {
    if (!plaintext) return null;
    if (plaintext.length <= 8) return '••••••••';
    return `${plaintext.slice(0, 3)}••••••••${plaintext.slice(-2)}`;
  }

  encryptOptional(plaintext: string | null | undefined): string | null {
    return plaintext && plaintext.length > 0 ? this.encrypt(plaintext) : null;
  }

  decryptOptional(payload: string | null | undefined): string | null {
    if (!payload) return null;
    try {
      return this.decrypt(payload);
    } catch {
      return null;
    }
  }
}

function deriveKey(secret: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(secret)) return Buffer.from(secret, 'hex');
  const base64 = Buffer.from(secret, 'base64');
  if (base64.length === KEY_BYTES && base64.toString('base64').replace(/=+$/, '') === secret.replace(/=+$/, '')) {
    return base64;
  }
  return crypto.scryptSync(secret, 'shipyard-vault-v1', KEY_BYTES);
}
