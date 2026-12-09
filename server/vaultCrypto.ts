import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const LOCAL_KEY_FILE = path.join(WORKSPACE_ROOT, '.vault-local.key');

export type VaultKeySource =
  | 'env_vault_key'
  | 'derived_server_secret'
  | 'local_key_file'
  | 'ephemeral';

// Last-resort in-memory fallback only if neither env var exists and filesystem is read-only.
const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32);

let cachedWorkspaceSalt: string | null = null;
let cachedLocalFileKey: Buffer | null | undefined = undefined;

function getWorkspaceSalt(): string {
  if (cachedWorkspaceSalt) return cachedWorkspaceSalt;
  const envProjectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const envDbId = process.env.FIREBASE_DATABASE_ID?.trim();
  if (envProjectId) {
    cachedWorkspaceSalt = `loom-vault-salt:v1:${envProjectId}:${envDbId || '(default)'}`;
    return cachedWorkspaceSalt;
  }
  try {
    const configPath = path.join(WORKSPACE_ROOT, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
      };
      const projectId = (parsed.projectId || 'default-project').trim();
      const dbId = (parsed.firestoreDatabaseId || '(default)').trim();
      cachedWorkspaceSalt = `loom-vault-salt:v1:${projectId}:${dbId}`;
      return cachedWorkspaceSalt;
    }
  } catch {
    // Fall back to default workspace salt
  }
  cachedWorkspaceSalt = 'loom-vault-salt:v1:default';
  return cachedWorkspaceSalt;
}

function getLocalKeyFilePath(): string {
  const customDir = process.env.LOOM_DATA_DIR?.trim();
  if (customDir) {
    return path.join(path.resolve(customDir), '.vault-local.key');
  }
  return LOCAL_KEY_FILE;
}

function getEnvVaultKey(): Buffer | null {
  const configured = process.env.VAULT_ENCRYPTION_KEY?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }
  return null;
}

function getDerivedServerSecretKey(): Buffer | null {
  const serverSecret = process.env.GEMINI_API_KEY?.trim();
  if (!serverSecret || serverSecret.length < 12) return null;
  const derived = crypto.hkdfSync(
    'sha256',
    Buffer.from(serverSecret, 'utf8'),
    Buffer.from(getWorkspaceSalt(), 'utf8'),
    Buffer.from('loom-vault-master-key-v1', 'utf8'),
    32
  );
  return Buffer.from(derived);
}

function getOrCreateLocalFileKey(createIfMissing: boolean): Buffer | null {
  if (cachedLocalFileKey !== undefined && (cachedLocalFileKey !== null || !createIfMissing)) {
    return cachedLocalFileKey;
  }
  const keyFilePath = getLocalKeyFilePath();
  try {
    if (fs.existsSync(keyFilePath)) {
      const hex = fs.readFileSync(keyFilePath, 'utf8').trim();
      if (/^[0-9a-fA-F]{64}$/.test(hex)) {
        cachedLocalFileKey = Buffer.from(hex, 'hex');
        return cachedLocalFileKey;
      }
    }
    if (keyFilePath !== LOCAL_KEY_FILE && fs.existsSync(LOCAL_KEY_FILE)) {
      const hex = fs.readFileSync(LOCAL_KEY_FILE, 'utf8').trim();
      if (/^[0-9a-fA-F]{64}$/.test(hex)) {
        cachedLocalFileKey = Buffer.from(hex, 'hex');
        return cachedLocalFileKey;
      }
    }
    if (!createIfMissing) {
      return null;
    }
    fs.mkdirSync(path.dirname(keyFilePath), { recursive: true, mode: 0o700 });
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyFilePath, `${generated.toString('hex')}\n`, { mode: 0o600 });
    cachedLocalFileKey = generated;
    return cachedLocalFileKey;
  } catch {
    if (createIfMissing) {
      cachedLocalFileKey = null;
    }
    return null;
  }
}

export function getVaultKeySource(): VaultKeySource {
  if (getEnvVaultKey()) return 'env_vault_key';
  if (getDerivedServerSecretKey()) return 'derived_server_secret';
  if (getOrCreateLocalFileKey(true)) return 'local_key_file';
  return 'ephemeral';
}

export function isPersistentVaultKeyConfigured(): boolean {
  return getVaultKeySource() !== 'ephemeral';
}

function getPrimaryVaultMasterKey(): Buffer {
  const envKey = getEnvVaultKey();
  if (envKey) return envKey;

  const derivedKey = getDerivedServerSecretKey();
  if (derivedKey) return derivedKey;

  const fileKey = getOrCreateLocalFileKey(true);
  if (fileKey) return fileKey;

  return EPHEMERAL_FALLBACK_KEY;
}

export function deriveServerSubkey(purpose: string, context: string): Buffer {
  const master = getPrimaryVaultMasterKey();
  const derived = crypto.hkdfSync(
    'sha256',
    master,
    Buffer.from(getWorkspaceSalt(), 'utf8'),
    Buffer.from(`${purpose}:${context}`, 'utf8'),
    32
  );
  return Buffer.from(derived);
}

function getDecryptionCandidateKeys(): Buffer[] {
  const candidates: Buffer[] = [];
  const seen = new Set<string>();
  const add = (buf: Buffer | null) => {
    if (!buf) return;
    const hex = buf.toString('hex');
    if (seen.has(hex)) return;
    seen.add(hex);
    candidates.push(buf);
  };

  // Try highest-priority persistent keys first, then secondary persistent keys
  // so adding VAULT_ENCRYPTION_KEY later does not break previously saved credentials.
  add(getEnvVaultKey());
  add(getDerivedServerSecretKey());
  add(getOrCreateLocalFileKey(false));
  add(EPHEMERAL_FALLBACK_KEY);

  return candidates;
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
  const key = getPrimaryVaultMasterKey();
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
  const iv = Buffer.from(blob.iv, 'base64');
  const authTag = Buffer.from(blob.authTag, 'base64');
  const ciphertext = Buffer.from(blob.ciphertext, 'base64');
  const aad = Buffer.from(ownerUid, 'utf8');

  const candidates = getDecryptionCandidateKeys();
  for (const key of candidates) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(aad);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return decrypted.toString('utf8');
    } catch {
      // Try next candidate key
    }
  }

  throw new Error(
    'Unable to decrypt vault credential. This secret was encrypted with an older session key — re-save it once in Connector Vault so it persists across restarts.'
  );
}
