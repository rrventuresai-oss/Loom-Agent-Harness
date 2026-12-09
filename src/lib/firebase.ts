import { getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  type User,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { ALL_GOOGLE_WORKSPACE_SCOPES } from '../types/loom';

export const SCOPES = [...ALL_GOOGLE_WORKSPACE_SCOPES];

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

// Isolated secondary Firebase Auth instance solely for obtaining short-lived OAuth tokens
// for additional Google Workspace accounts without affecting the primary app owner session.
const WORKSPACE_CONNECTOR_APP_NAME = 'loom_workspace_connector';
function getWorkspaceConnectorAuth() {
  const existing = getApps().find((a) => a.name === WORKSPACE_CONNECTOR_APP_NAME);
  const secondaryApp = existing || initializeApp(firebaseConfig, WORKSPACE_CONNECTOR_APP_NAME);
  return getAuth(secondaryApp);
}

const googleProvider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  googleProvider.addScope(scope);
}
const optionalLoginHint = (import.meta.env.VITE_ALLOWED_EMAIL || '').trim();
if (optionalLoginHint && optionalLoginHint !== '*') {
  googleProvider.setCustomParameters({
    login_hint: optionalLoginHint,
  });
} else {
  googleProvider.setCustomParameters({
    prompt: 'select_account',
  });
}

// In-memory ONLY cache for primary Google OAuth access token (never stored in localStorage/sessionStorage)
let cachedDriveAccessToken: string | null = null;
let isSigningIn = false;
const clearListeners = new Set<() => void>();

export function onWorkspaceSessionClear(listener: () => void): () => void {
  clearListeners.add(listener);
  return () => {
    clearListeners.delete(listener);
  };
}

function notifyWorkspaceSessionClear() {
  for (const listener of clearListeners) {
    try {
      listener();
    } catch {
      // Ignore cleanup listener errors
    }
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

async function verifyServerWorkspaceAccess(user: User): Promise<{ ok: boolean; error?: string }> {
  if (!user.emailVerified || !user.email) {
    return { ok: false, error: 'A verified Google email address is required.' };
  }
  try {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/auth/verify', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (res.ok) {
      return { ok: true };
    }
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    return {
      ok: false,
      error: data?.error || 'Access denied. Your Google account is not authorized for this workspace.',
    };
  } catch {
    // Allow brief network startup retries rather than forcibly logging out on transient fetch errors
    return { ok: false, error: 'Unable to verify workspace access with the server. Please try again.' };
  }
}

export function subscribeAuthState(
  onChange: (state: { user: User | null; driveAccessToken: string | null; ready: boolean }) => void
) {
  let checkSeq = 0;
  return onAuthStateChanged(auth, (user) => {
    checkSeq += 1;
    const currentSeq = checkSeq;
    if (!user) {
      cachedDriveAccessToken = null;
      notifyWorkspaceSessionClear();
      onChange({ user: null, driveAccessToken: null, ready: true });
      return;
    }
    if (!isSigningIn) {
      void (async () => {
        const verdict = await verifyServerWorkspaceAccess(user);
        if (currentSeq !== checkSeq) return;
        if (!verdict.ok) {
          cachedDriveAccessToken = null;
          notifyWorkspaceSessionClear();
          await signOut(auth).catch(() => {});
          onChange({ user: null, driveAccessToken: null, ready: true });
          return;
        }
        onChange({ user, driveAccessToken: cachedDriveAccessToken, ready: true });
      })();
    }
  });
}

export async function signInWithGoogleWorkspace(): Promise<{
  user: User;
  driveAccessToken: string | null;
}> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, googleProvider);
    const verdict = await verifyServerWorkspaceAccess(result.user);
    if (!verdict.ok) {
      cachedDriveAccessToken = null;
      notifyWorkspaceSessionClear();
      await signOut(auth).catch(() => {});
      throw new Error(verdict.error || 'Access denied for this workspace.');
    }
    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedDriveAccessToken = credential?.accessToken ?? null;
    return { user: result.user, driveAccessToken: cachedDriveAccessToken };
  } finally {
    isSigningIn = false;
  }
}

/**
 * Authorizes an additional (or refreshed) Google Workspace account via popup without
 * replacing the primary Firebase App owner session. Access token stays in memory only.
 */
export async function authorizeAdditionalGoogleWorkspaceAccount(params: {
  scopes: string[];
  loginHint?: string;
  forceAccountChooser?: boolean;
}): Promise<{
  email: string;
  displayName: string;
  accessToken: string;
  scopes: string[];
}> {
  const requestedScopes =
    params.scopes.length > 0 ? Array.from(new Set(params.scopes)) : [...SCOPES];

  const provider = new GoogleAuthProvider();
  for (const scope of requestedScopes) {
    provider.addScope(scope);
  }
  const customParams: Record<string, string> = {};
  if (params.loginHint && !params.forceAccountChooser) {
    // Streamlined reconnect for an already-authorized Workspace account (no forced re-consent screen)
    customParams.login_hint = params.loginHint;
  } else {
    customParams.prompt = 'select_account';
    if (params.loginHint) {
      customParams.login_hint = params.loginHint;
    }
  }
  provider.setCustomParameters(customParams);

  const connectorAuth = getWorkspaceConnectorAuth();
  try {
    const result = await signInWithPopup(connectorAuth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken;
    if (!accessToken) {
      throw new Error('Google sign-in completed, but no Workspace access token was returned.');
    }
    const email = result.user.email || result.user.providerData?.[0]?.email || 'workspace-user';
    const displayName = result.user.displayName || email;
    return {
      email,
      displayName,
      accessToken,
      scopes: requestedScopes,
    };
  } finally {
    await signOut(connectorAuth).catch(() => {});
  }
}

export function getCachedDriveAccessToken(): string | null {
  return cachedDriveAccessToken;
}

export function clearCachedDriveAccessToken(): void {
  cachedDriveAccessToken = null;
}

export async function logoutUser(): Promise<void> {
  cachedDriveAccessToken = null;
  notifyWorkspaceSessionClear();
  await signOut(auth);
}

export async function getFreshFirebaseIdToken(forceRefresh = false): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google first.');
  }
  return user.getIdToken(forceRefresh);
}
