import { getCachedDriveAccessToken, getFreshFirebaseIdToken } from './firebase';

export async function authenticatedApiFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    includeDriveToken?: boolean;
  } = {}
): Promise<T> {
  const idToken = await getFreshFirebaseIdToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (options.includeDriveToken) {
    const driveToken = getCachedDriveAccessToken();
    if (driveToken) {
      headers['X-Google-Drive-Token'] = driveToken;
    }
  }

  const res = await fetch(path, {
    method: options.method ?? (options.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}
