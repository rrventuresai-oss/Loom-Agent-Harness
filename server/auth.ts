import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { createRemoteJWKSet, jwtVerify } from 'jose';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

let cachedProjectId: string | null = null;

export function getFirebaseProjectId(): string {
  const envProjectId = process.env.FIREBASE_PROJECT_ID?.trim();
  if (envProjectId) return envProjectId;
  if (cachedProjectId) return cachedProjectId;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf8');
  const parsed = JSON.parse(raw) as { projectId?: string };
  if (!parsed.projectId) {
    throw new Error('Missing projectId in firebase-applet-config.json or FIREBASE_PROJECT_ID.');
  }
  cachedProjectId = parsed.projectId;
  return cachedProjectId;
}

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

const DEFAULT_ALLOWED_EMAIL = 'joshjreed1@gmail.com';

export interface AccessPolicy {
  mode: 'allowlist' | 'any_verified';
  emails: string[];
}

export function getAccessPolicy(): AccessPolicy {
  const raw = (process.env.ALLOWED_EMAILS || process.env.ALLOWED_EMAIL || '').trim();
  if (raw === '*') {
    return { mode: 'any_verified', emails: [] };
  }
  if (raw.length > 0) {
    const emails = Array.from(
      new Set(
        raw
          .split(',')
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean)
      )
    );
    if (emails.length > 0) {
      return { mode: 'allowlist', emails };
    }
  }
  return { mode: 'allowlist', emails: [DEFAULT_ALLOWED_EMAIL] };
}

export function isSingleTenantLocked(): boolean {
  return getAccessPolicy().mode === 'allowlist';
}

export async function verifyFirebaseIdToken(idToken: string): Promise<AuthenticatedUser> {
  const projectId = getFirebaseProjectId();
  const { payload } = await jwtVerify(idToken, FIREBASE_JWKS, {
    issuer: `https://securetoken.google.com/${projectId}`,
    audience: projectId,
  });

  const uid = typeof payload.sub === 'string' ? payload.sub : '';
  const email = typeof payload.email === 'string' ? payload.email : '';
  const emailVerified = payload.email_verified === true;
  const name = typeof payload.name === 'string' ? payload.name : email;

  if (!uid || !email || !emailVerified) {
    throw new Error('Verified Google account required.');
  }

  const policy = getAccessPolicy();
  if (policy.mode === 'allowlist' && !policy.emails.includes(email.toLowerCase())) {
    throw new Error('Access denied. Your Google account is not authorized for this workspace.');
  }

  return { uid, email, emailVerified, name };
}

export async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required. Please sign in with Google.' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Missing authentication token.' });
      return;
    }

    req.user = await verifyFirebaseIdToken(token);
    next();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid authentication token';
    res.status(401).json({ error: `Authentication failed: ${message}` });
  }
}
