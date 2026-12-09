import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  decryptVaultSecret,
  encryptVaultSecret,
  isPersistentVaultKeyConfigured,
} from './vaultCrypto.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const RUNTIME_AAD = 'loom-runtime-state-v1';

interface EncryptedDiskEnvelope {
  version: 1;
  ciphertext: string;
  iv: string;
  authTag: string;
  updatedAt: string;
}

export function getRuntimeDataDir(): string {
  const configured = process.env.LOOM_DATA_DIR?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  return path.join(WORKSPACE_ROOT, '.loom-runtime');
}

function resolveSafeStatePath(fileName: string): string {
  if (!/^[a-zA-Z0-9._-]+$/.test(fileName)) {
    throw new Error('Invalid runtime state filename.');
  }
  const baseDir = getRuntimeDataDir();
  const resolved = path.resolve(baseDir, fileName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Runtime state path escapes configured data directory.');
  }
  return resolved;
}

export function saveEncryptedRuntimeState<T>(fileName: string, data: T): boolean {
  if (!isPersistentVaultKeyConfigured()) {
    return false;
  }
  try {
    const targetPath = resolveSafeStatePath(fileName);
    const dir = path.dirname(targetPath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

    const serialized = JSON.stringify(data);
    const encrypted = encryptVaultSecret(serialized, RUNTIME_AAD);
    const envelope: EncryptedDiskEnvelope = {
      version: 1,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      updatedAt: new Date().toISOString(),
    };

    const tempPath = `${targetPath}.${process.pid}.tmp`;
    if (!tempPath.startsWith(dir + path.sep)) {
      return false;
    }
    fs.writeFileSync(tempPath, JSON.stringify(envelope), { mode: 0o600 });
    fs.renameSync(tempPath, targetPath);
    return true;
  } catch (err) {
    console.warn(
      `[runtimeStateStore] Skipped saving ${fileName}:`,
      err instanceof Error ? err.message : String(err)
    );
    return false;
  }
}

export function loadEncryptedRuntimeState<T>(fileName: string): T | null {
  try {
    const targetPath = resolveSafeStatePath(fileName);
    if (!fs.existsSync(targetPath)) {
      return null;
    }
    const raw = fs.readFileSync(targetPath, 'utf8');
    const envelope = JSON.parse(raw) as Partial<EncryptedDiskEnvelope>;
    if (
      envelope.version !== 1 ||
      typeof envelope.ciphertext !== 'string' ||
      typeof envelope.iv !== 'string' ||
      typeof envelope.authTag !== 'string'
    ) {
      return null;
    }
    const plaintext = decryptVaultSecret(
      {
        ciphertext: envelope.ciphertext,
        iv: envelope.iv,
        authTag: envelope.authTag,
      },
      RUNTIME_AAD
    );
    return JSON.parse(plaintext) as T;
  } catch (err) {
    console.warn(
      `[runtimeStateStore] Unable to restore ${fileName}:`,
      err instanceof Error ? err.message : String(err)
    );
    return null;
  }
}

export function stripEphemeralOAuthTokens<T extends { googleWorkspaceConnections?: unknown[] }>(
  snapshot: T
): T {
  return {
    ...snapshot,
    googleWorkspaceConnections: [],
  };
}
