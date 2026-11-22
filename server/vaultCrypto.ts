import crypto from 'crypto';

// Derive 32-byte AES-256 key from VAULT_ENCRYPTION_KEY env var if configured;
// otherwise use a process-scoped cryptographically random key in memory.
const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32);

export function isPersistentVaultKeyConfigured(): boolean {
  return Boolean(process.env.VAULT_ENCRYPTION_KEY && process.env.VAULT_ENCRYPTION_KEY.trim().length >= 16);
}

function getVaultMasterKey(): Buffer {
  const configured = process.env.VAULT_ENCRYPTION_KEY?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }
  return EPHEMERAL_FALLBACK_KEY;
}

export interface EncryptedBlob {
  ciphertext: string;
  iv: string;
  authTag: string;
  maskedPreview: string;
}

export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 8) {
    return '••••••••';
  }
  const prefix = trimmed.slice(0, Math.min(4, trimmed.length));
  const suffix = trimmed.slice(-4);
  return `${prefix}••••${suffix}`;
}

export function encryptVaultSecret(plaintext: string, ownerUid: string): EncryptedBlob {
  const key = getVaultMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(ownerUid, 'utf8'));

  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    maskedPreview: maskSecret(plaintext),
  };
}

export function decryptVaultSecret(
  blob: { ciphertext: string; iv: string; authTag: string },
  ownerUid: string
): string {
  const key = getVaultMasterKey();
  const iv = Buffer.from(blob.iv, 'base64');
  const authTag = Buffer.from(blob.authTag, 'base64');
  const ciphertext = Buffer.from(blob.ciphertext, 'base64');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(ownerUid, 'utf8'));
  decipher.setAuthTag(authTag);

  try {
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    throw new Error(
      'Unable to decrypt vault credential. If the server restarted without VAULT_ENCRYPTION_KEY configured, re-save this credential in Connector Vault.'
    );
  }
}
