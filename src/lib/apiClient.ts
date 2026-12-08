import { getCachedDriveAccessToken, getFreshFirebaseIdToken } from './firebase';

function isNetworkFetchError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'TypeError' ||
    /failed to fetch|networkerror|load failed|network request failed/i.test(err.message)
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function detectExpiredPreviewSession(): Promise<boolean> {
  try {
    const probe = await fetch('/api/health', {
      method: 'GET',
      credentials: 'same-origin',
      redirect: 'manual',
    });
    if (probe.type === 'opaqueredirect' || (probe.status >= 300 && probe.status < 400)) {
      return true;
    }
    const contentType = probe.headers.get('content-type') || '';
    if (probe.ok && !contentType.includes('application/json')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function authenticatedApiFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    includeDriveToken?: boolean;
  } = {}
): Promise<T> {
  const method = options.method ?? (options.body !== undefined ? 'POST' : 'GET');
  const serializedBody = options.body !== undefined ? JSON.stringify(options.body) : undefined;

  const executeAttempt = async (forceRefreshToken: boolean): Promise<Response> => {
    const idToken = await getFreshFirebaseIdToken(forceRefreshToken);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${idToken}`,
    };

    if (serializedBody !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    if (options.includeDriveToken) {
      const driveToken = getCachedDriveAccessToken();
      if (driveToken) {
        headers['X-Google-Drive-Token'] = driveToken;
      }
    }

    return fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      body: serializedBody,
    });
  };

  let res: Response;
  try {
    res = await executeAttempt(false);

    // Retry once on transient gateway / cold-start errors (502, 503, 504)
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      await delay(1200);
      res = await executeAttempt(false);
    } else if (res.status === 401) {
      // Retry once with a force-refreshed Firebase ID token if the cached JWT expired
      res = await executeAttempt(true);
    }
  } catch (firstErr) {
    if (!isNetworkFetchError(firstErr)) {
      throw firstErr;
    }
    // Wait briefly and retry once in case the server was waking up or restarting
    await delay(1200);
    try {
      res = await executeAttempt(false);
    } catch (retryErr) {
      if (isNetworkFetchError(retryErr)) {
        const sessionExpired = await detectExpiredPreviewSession();
        if (sessionExpired) {
          throw new Error(
            'Your preview session expired after idling. Please refresh the page to reconnect to Loom.'
          );
        }
        throw new Error(
          'Unable to reach the Loom server (your preview session may have expired after idling, or the server restarted). Please refresh the page and try again.'
        );
      }
      throw retryErr;
    }
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (res.redirected || res.status === 200) {
      throw new Error(
        'Your preview session expired after idling. Please refresh the page to reconnect to Loom.'
      );
    }
    throw new Error(`Request failed (${res.status}). Please refresh the page and try again.`);
  }

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}
