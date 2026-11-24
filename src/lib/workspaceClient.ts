import { onWorkspaceSessionClear } from './firebase';

export interface WorkspaceInMemoryToken {
  accessToken: string;
  email: string;
  scopes: string[];
  obtainedAt: number;
  expiresAt?: number;
}

const DEFAULT_TOKEN_TTL_MS = 55 * 60 * 1000;

// Strict in-memory ONLY map of connected Google Workspace OAuth access tokens (never persisted in storage)
const workspaceTokens = new Map<string, WorkspaceInMemoryToken>();

onWorkspaceSessionClear(() => {
  workspaceTokens.clear();
});

export function isWorkspaceTokenFresh(token: WorkspaceInMemoryToken | undefined): boolean {
  if (!token?.accessToken) return false;
  const expiresAt = token.expiresAt ?? token.obtainedAt + DEFAULT_TOKEN_TTL_MS;
  return Date.now() < expiresAt;
}

export function setWorkspaceTokenInMemory(key: string, value: WorkspaceInMemoryToken): void {
  workspaceTokens.set(key, {
    ...value,
    expiresAt: value.expiresAt ?? value.obtainedAt + DEFAULT_TOKEN_TTL_MS,
  });
}

export function getWorkspaceTokenInMemory(key: string): WorkspaceInMemoryToken | undefined {
  const tok = workspaceTokens.get(key);
  if (!tok) return undefined;
  if (!isWorkspaceTokenFresh(tok)) {
    workspaceTokens.delete(key);
    return undefined;
  }
  return tok;
}

export function removeWorkspaceTokenInMemory(key: string): void {
  workspaceTokens.delete(key);
}

export function clearAllWorkspaceTokens(): void {
  workspaceTokens.clear();
}

function toBase64UrlUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * IMPORTANT: Only call after explicit user confirmation in ConfirmActionModal.
 */
export async function createGmailDraft(params: {
  accessToken: string;
  to: string;
  subject: string;
  body: string;
}): Promise<{ id: string; messageId?: string }> {
  const safeTo = params.to.replace(/[\r\n]/g, '').trim();
  const safeSubject = params.subject.replace(/[\r\n]/g, ' ').trim();
  const rawMime = [
    `To: ${safeTo}`,
    `Subject: ${safeSubject}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'MIME-Version: 1.0',
    '',
    params.body,
  ].join('\r\n');

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        raw: toBase64UrlUtf8(rawMime),
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gmail draft creation failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as { id: string; message?: { id?: string } };
  return { id: data.id, messageId: data.message?.id };
}

/**
 * IMPORTANT: Only call after explicit user confirmation in ConfirmActionModal.
 */
export async function createCalendarEvent(params: {
  accessToken: string;
  summary: string;
  startIso: string;
  endIso: string;
  description?: string;
  location?: string;
  attendees?: string[];
}): Promise<{ id: string; htmlLink?: string }> {
  const eventPayload: Record<string, unknown> = {
    summary: params.summary,
    description: params.description || undefined,
    location: params.location || undefined,
    start: params.startIso.includes('T') ? { dateTime: params.startIso } : { date: params.startIso },
    end: params.endIso.includes('T') ? { dateTime: params.endIso } : { date: params.endIso },
  };

  if (params.attendees && params.attendees.length > 0) {
    eventPayload.attendees = params.attendees
      .map((email) => email.trim())
      .filter(Boolean)
      .map((email) => ({ email }));
  }

  const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(eventPayload),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Calendar event creation failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as { id: string; htmlLink?: string };
  return { id: data.id, htmlLink: data.htmlLink };
}
