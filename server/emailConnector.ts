import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { validateOutboundHost, validateOutboundUrl } from './ssrf.ts';

export type EmailLoginAuthMode = 'basic' | 'json_login' | 'saved_only' | 'imap_smtp';

export interface EmailPasswordCredentialPayload {
  __loomAuthType: 'email_password';
  email: string;
  password: string;
  authMode: EmailLoginAuthMode;
  loginUrl?: string;
  imapHost?: string;
  imapPort?: number;
  smtpHost?: string;
  smtpPort?: number;
  secure?: boolean;
}

export interface EmailLoginBuildInput {
  email: string;
  password: string;
  authMode?: EmailLoginAuthMode;
  baseUrl?: string;
  loginUrl?: string;
  imapHost?: string;
  imapPort?: number;
  smtpHost?: string;
  smtpPort?: number;
  secure?: boolean;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function sanitizeHeaderValue(value: string): string {
  return String(value || '')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

function normalizePort(raw: unknown, fallback: number): number {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 65535) return fallback;
  return num;
}

export function buildEmailPasswordMaskedPreview(email: string): string {
  const cleanEmail = email.trim();
  const suffix = ' · ••••••••';
  const maxEmailLen = Math.max(8, 64 - suffix.length);
  const shown =
    cleanEmail.length > maxEmailLen
      ? `${cleanEmail.slice(0, maxEmailLen - 1)}…`
      : cleanEmail;
  return `${shown}${suffix}`.slice(0, 64);
}

export function buildEmailPasswordSecretPayload(input: EmailLoginBuildInput): {
  payload: EmailPasswordCredentialPayload;
  payloadJson: string;
  maskedPreview: string;
  normalizedBaseUrl: string;
  accountHandle: string;
} {
  const email = String(input.email || '').trim().slice(0, 120);
  const password = String(input.password || '').slice(0, 1000);

  if (!email || !EMAIL_REGEX.test(email)) {
    throw new Error('Please enter a valid login email address.');
  }
  if (!password.trim()) {
    throw new Error('Please enter a password or app password.');
  }

  const validModes: EmailLoginAuthMode[] = ['basic', 'json_login', 'saved_only', 'imap_smtp'];
  const authMode: EmailLoginAuthMode = validModes.includes(input.authMode as EmailLoginAuthMode)
    ? (input.authMode as EmailLoginAuthMode)
    : 'basic';

  const payload: EmailPasswordCredentialPayload = {
    __loomAuthType: 'email_password',
    email,
    password,
    authMode,
  };

  let normalizedBaseUrl = String(input.baseUrl || '').trim().slice(0, 300);

  if (authMode === 'imap_smtp') {
    const imapHost = String(input.imapHost || '').trim().toLowerCase().slice(0, 180);
    const smtpHost = String(input.smtpHost || '').trim().toLowerCase().slice(0, 180);
    if (!imapHost && !smtpHost) {
      throw new Error('Provide at least an IMAP or SMTP server hostname for this email account.');
    }
    if (imapHost) {
      payload.imapHost = imapHost;
      payload.imapPort = normalizePort(input.imapPort, 993);
    }
    if (smtpHost) {
      payload.smtpHost = smtpHost;
      payload.smtpPort = normalizePort(input.smtpPort, 465);
    }
    payload.secure = input.secure !== undefined ? Boolean(input.secure) : (payload.smtpPort ?? 465) === 465;

    if (imapHost) {
      normalizedBaseUrl = `imaps://${imapHost}:${payload.imapPort}`;
    } else if (smtpHost) {
      normalizedBaseUrl = `smtps://${smtpHost}:${payload.smtpPort}`;
    }
  } else {
    const cleanLoginUrl = String(input.loginUrl || '').trim().slice(0, 300);
    if (cleanLoginUrl) {
      payload.loginUrl = cleanLoginUrl;
    }
  }

  return {
    payload,
    payloadJson: JSON.stringify(payload),
    maskedPreview: buildEmailPasswordMaskedPreview(email),
    normalizedBaseUrl,
    accountHandle: email,
  };
}

export function parseEmailPasswordSecret(secret: string): EmailPasswordCredentialPayload | null {
  if (!secret || typeof secret !== 'string') return null;
  const trimmed = secret.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed) as Partial<EmailPasswordCredentialPayload>;
    if (
      parsed &&
      parsed.__loomAuthType === 'email_password' &&
      typeof parsed.email === 'string' &&
      typeof parsed.password === 'string'
    ) {
      return {
        __loomAuthType: 'email_password',
        email: parsed.email,
        password: parsed.password,
        authMode:
          parsed.authMode === 'basic' ||
          parsed.authMode === 'json_login' ||
          parsed.authMode === 'saved_only' ||
          parsed.authMode === 'imap_smtp'
            ? parsed.authMode
            : 'basic',
        loginUrl: typeof parsed.loginUrl === 'string' ? parsed.loginUrl : undefined,
        imapHost: typeof parsed.imapHost === 'string' ? parsed.imapHost : undefined,
        imapPort: typeof parsed.imapPort === 'number' ? parsed.imapPort : undefined,
        smtpHost: typeof parsed.smtpHost === 'string' ? parsed.smtpHost : undefined,
        smtpPort: typeof parsed.smtpPort === 'number' ? parsed.smtpPort : undefined,
        secure: typeof parsed.secure === 'boolean' ? parsed.secure : undefined,
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function buildBasicAuthHeader(email: string, password: string): string {
  return `Basic ${Buffer.from(`${email}:${password}`, 'utf8').toString('base64')}`;
}

export async function validateEmailPasswordHosts(payload: EmailPasswordCredentialPayload, baseUrl?: string) {
  if (payload.authMode === 'imap_smtp') {
    if (payload.imapHost) {
      await validateOutboundHost(payload.imapHost);
    }
    if (payload.smtpHost) {
      await validateOutboundHost(payload.smtpHost);
    }
    return;
  }

  if (baseUrl && baseUrl.trim()) {
    const parsedBase = await validateOutboundUrl(baseUrl.trim());
    if (payload.loginUrl && payload.loginUrl.trim()) {
      const parsedLogin = await validateOutboundUrl(payload.loginUrl.trim());
      if (parsedLogin.origin !== parsedBase.origin) {
        throw new Error('Login URL must share the same HTTPS origin as the connector Base Endpoint.');
      }
    }
  } else if (payload.loginUrl && payload.loginUrl.trim()) {
    await validateOutboundUrl(payload.loginUrl.trim());
  }
}

export async function exchangeEmailLoginForAuthHeaders(
  cred: EmailPasswordCredentialPayload,
  baseUrl: string
): Promise<Record<string, string>> {
  const targetLoginUrl = (cred.loginUrl || baseUrl || '').trim();
  if (!targetLoginUrl) {
    throw new Error('A login URL is required for JSON email login authentication.');
  }

  const parsedLogin = await validateOutboundUrl(targetLoginUrl);
  if (baseUrl && /^https:\/\//i.test(baseUrl.trim())) {
    const parsedBase = new URL(baseUrl.trim());
    if (parsedLogin.origin !== parsedBase.origin) {
      throw new Error(`Login credentials can only be posted to ${parsedBase.origin}.`);
    }
  }

  const response = await fetch(parsedLogin.toString(), {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'Loom-Agent-Harness/1.0',
    },
    body: JSON.stringify({
      email: cred.email,
      username: cred.email,
      password: cred.password,
    }),
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    throw new Error(`App email login failed with HTTP ${response.status}.`);
  }

  const rawCookie = response.headers.get('set-cookie');
  const cookieHeader = rawCookie
    ? rawCookie
        .split(/,(?=\s*[^;,\s]+=)/)
        .map((part) => part.split(';')[0]?.trim())
        .filter(Boolean)
        .join('; ')
    : '';

  const text = await response.text();
  let token = '';
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    const nested = (json.data && typeof json.data === 'object' ? json.data : {}) as Record<string, unknown>;
    const candidate =
      json.access_token ??
      json.accessToken ??
      json.token ??
      json.jwt ??
      nested.access_token ??
      nested.accessToken ??
      nested.token;
    if (typeof candidate === 'string' && candidate.trim()) {
      token = candidate.trim();
    }
  } catch {
    // Non-JSON response; fall back to cookie if present
  }

  if (token) {
    return { Authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}` };
  }
  if (cookieHeader) {
    return { Cookie: cookieHeader };
  }

  throw new Error('Login succeeded but did not return a recognizable bearer token or session cookie.');
}

function decodeQuotedPrintable(input: string): string {
  return input
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) => {
      try {
        return String.fromCharCode(parseInt(hex, 16));
      } catch {
        return '';
      }
    });
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function extractPlainTextFromRawEmail(raw: string): string {
  if (!raw) return '';
  const normalized = raw.replace(/\r\n/g, '\n');
  const headerEndIdx = normalized.indexOf('\n\n');
  if (headerEndIdx === -1) return normalized.slice(0, 8000);

  const headerSection = normalized.slice(0, headerEndIdx);
  const bodySection = normalized.slice(headerEndIdx + 2);

  const boundaryMatch = headerSection.match(/boundary=["']?([^"';\n]+)["']?/i);
  if (!boundaryMatch) {
    const isBase64 = /content-transfer-encoding:\s*base64/i.test(headerSection);
    const isQp = /content-transfer-encoding:\s*quoted-printable/i.test(headerSection);
    const isHtml = /content-type:\s*text\/html/i.test(headerSection);
    let decoded = bodySection;
    if (isBase64) {
      try {
        decoded = Buffer.from(bodySection.replace(/\s+/g, ''), 'base64').toString('utf8');
      } catch {
        decoded = bodySection;
      }
    } else if (isQp) {
      decoded = decodeQuotedPrintable(bodySection);
    }
    return (isHtml ? stripHtmlTags(decoded) : decoded).trim().slice(0, 8000);
  }

  const boundary = boundaryMatch[1].trim();
  const parts = bodySection.split(`--${boundary}`);
  let plainCandidate = '';
  let htmlCandidate = '';

  for (const part of parts) {
    const trimmedPart = part.trim();
    if (!trimmedPart || trimmedPart === '--') continue;
    const sep = trimmedPart.indexOf('\n\n');
    if (sep === -1) continue;
    const pHead = trimmedPart.slice(0, sep);
    const pBody = trimmedPart.slice(sep + 2);
    const isBase64 = /content-transfer-encoding:\s*base64/i.test(pHead);
    const isQp = /content-transfer-encoding:\s*quoted-printable/i.test(pHead);

    let decoded = pBody;
    if (isBase64) {
      try {
        decoded = Buffer.from(pBody.replace(/\s+/g, ''), 'base64').toString('utf8');
      } catch {
        decoded = pBody;
      }
    } else if (isQp) {
      decoded = decodeQuotedPrintable(pBody);
    }

    if (/content-type:\s*text\/plain/i.test(pHead) && !plainCandidate) {
      plainCandidate = decoded.trim();
    } else if (/content-type:\s*text\/html/i.test(pHead) && !htmlCandidate) {
      htmlCandidate = stripHtmlTags(decoded);
    }
  }

  const best = plainCandidate || htmlCandidate || bodySection.trim();
  return best.slice(0, 8000);
}

function createImapClient(cred: EmailPasswordCredentialPayload): ImapFlow {
  if (!cred.imapHost) {
    throw new Error('IMAP host is not configured for this email connection.');
  }
  const port = cred.imapPort || 993;
  return new ImapFlow({
    host: cred.imapHost,
    port,
    secure: port === 993 ? true : Boolean(cred.secure),
    auth: {
      user: cred.email,
      pass: cred.password,
    },
    logger: false,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

function createSmtpTransporter(cred: EmailPasswordCredentialPayload) {
  if (!cred.smtpHost) {
    throw new Error('SMTP host is not configured for this email connection.');
  }
  const port = cred.smtpPort || 465;
  const secure = port === 465 ? true : port === 587 ? false : Boolean(cred.secure);
  return nodemailer.createTransport({
    host: cred.smtpHost,
    port,
    secure,
    auth: {
      user: cred.email,
      pass: cred.password,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

export async function testEmailAccountConnection(
  cred: EmailPasswordCredentialPayload
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const start = Date.now();
  await validateEmailPasswordHosts(cred);

  const verifiedParts: string[] = [];

  if (cred.imapHost) {
    const client = createImapClient(cred);
    try {
      await client.connect();
      const lock = await client.getMailboxLock('INBOX');
      const total = client.mailbox && typeof client.mailbox === 'object' ? client.mailbox.exists : 0;
      lock.release();
      await client.logout();
      verifiedParts.push(`IMAP OK (${total} inbox messages)`);
    } catch (err) {
      try {
        client.close();
      } catch {
        // ignore close failure
      }
      const msg = err instanceof Error ? err.message : 'IMAP login failed';
      throw new Error(`IMAP error (${cred.imapHost}): ${msg}`);
    }
  }

  if (cred.smtpHost) {
    const transporter = createSmtpTransporter(cred);
    try {
      await transporter.verify();
      transporter.close();
      verifiedParts.push('SMTP OK');
    } catch (err) {
      try {
        transporter.close();
      } catch {
        // ignore close failure
      }
      const msg = err instanceof Error ? err.message : 'SMTP login failed';
      throw new Error(`SMTP error (${cred.smtpHost}): ${msg}`);
    }
  }

  return {
    ok: true,
    latencyMs: Date.now() - start,
    message: `Connected ${cred.email} (${verifiedParts.join(' · ') || 'Verified'})`,
  };
}

export async function listEmailMessages(
  cred: EmailPasswordCredentialPayload,
  options: {
    mailbox?: string;
    query?: string;
    unreadOnly?: boolean;
    maxResults?: number;
  }
): Promise<{
  email: string;
  mailbox: string;
  totalMatched: number;
  messages: Array<{
    uid: number;
    subject: string;
    from: string;
    to: string;
    date: string;
    seen: boolean;
  }>;
}> {
  await validateEmailPasswordHosts(cred);
  const mailbox = sanitizeHeaderValue(options.mailbox || 'INBOX').slice(0, 80) || 'INBOX';
  const maxResults = Math.min(20, Math.max(1, Math.round(Number(options.maxResults) || 10)));
  const searchQuery = String(options.query || '').trim().slice(0, 200);

  const client = createImapClient(cred);
  try {
    await client.connect();
    const lock = await client.getMailboxLock(mailbox, { readOnly: true });
    try {
      const criteria: Record<string, unknown> = {};
      if (options.unreadOnly) {
        criteria.seen = false;
      }
      if (searchQuery) {
        criteria.or = [
          { subject: searchQuery },
          { from: searchQuery },
          { body: searchQuery },
        ];
      }

      const matchedUids = await client.search(
        Object.keys(criteria).length > 0 ? criteria : { all: true },
        { uid: true }
      );
      const uidList = Array.isArray(matchedUids) ? matchedUids : [];
      const recentUids = uidList.slice(-maxResults).reverse();

      const messages: Array<{
        uid: number;
        subject: string;
        from: string;
        to: string;
        date: string;
        seen: boolean;
      }> = [];

      if (recentUids.length > 0) {
        for await (const msg of client.fetch(recentUids, { envelope: true, flags: true, uid: true }, { uid: true })) {
          const fromList = msg.envelope?.from || [];
          const toList = msg.envelope?.to || [];
          messages.push({
            uid: msg.uid,
            subject: msg.envelope?.subject || '(No subject)',
            from: fromList
              .map((a) => (a.name ? `${a.name} <${a.address || ''}>` : a.address || ''))
              .filter(Boolean)
              .join(', '),
            to: toList
              .map((a) => (a.name ? `${a.name} <${a.address || ''}>` : a.address || ''))
              .filter(Boolean)
              .join(', '),
            date: msg.envelope?.date ? new Date(msg.envelope.date).toISOString() : '',
            seen: Boolean(msg.flags?.has('\\Seen')),
          });
        }
      }

      messages.sort((a, b) => b.uid - a.uid);

      return {
        email: cred.email,
        mailbox,
        totalMatched: uidList.length,
        messages,
      };
    } finally {
      lock.release();
    }
  } finally {
    try {
      await client.logout();
    } catch {
      client.close();
    }
  }
}

export async function readEmailMessage(
  cred: EmailPasswordCredentialPayload,
  options: { mailbox?: string; uid: number }
): Promise<{
  email: string;
  mailbox: string;
  uid: number;
  subject: string;
  from: string;
  to: string;
  date: string;
  body: string;
}> {
  await validateEmailPasswordHosts(cred);
  const mailbox = sanitizeHeaderValue(options.mailbox || 'INBOX').slice(0, 80) || 'INBOX';
  const uid = Math.round(Number(options.uid));
  if (!Number.isInteger(uid) || uid <= 0) {
    throw new Error('A valid positive email UID is required.');
  }

  const client = createImapClient(cred);
  try {
    await client.connect();
    const lock = await client.getMailboxLock(mailbox, { readOnly: true });
    try {
      const msg = await client.fetchOne(String(uid), { envelope: true, source: true, uid: true }, { uid: true });
      if (!msg) {
        throw new Error(`Email UID ${uid} was not found in ${mailbox}.`);
      }
      const rawSource = msg.source ? msg.source.toString('utf8') : '';
      const fromList = msg.envelope?.from || [];
      const toList = msg.envelope?.to || [];

      return {
        email: cred.email,
        mailbox,
        uid: msg.uid,
        subject: msg.envelope?.subject || '(No subject)',
        from: fromList
          .map((a) => (a.name ? `${a.name} <${a.address || ''}>` : a.address || ''))
          .filter(Boolean)
          .join(', '),
        to: toList
          .map((a) => (a.name ? `${a.name} <${a.address || ''}>` : a.address || ''))
          .filter(Boolean)
          .join(', '),
        date: msg.envelope?.date ? new Date(msg.envelope.date).toISOString() : '',
        body: extractPlainTextFromRawEmail(rawSource),
      };
    } finally {
      lock.release();
    }
  } finally {
    try {
      await client.logout();
    } catch {
      client.close();
    }
  }
}

export async function sendOrDraftEmailMessage(
  cred: EmailPasswordCredentialPayload,
  options: {
    action: 'draft' | 'send';
    to: string;
    subject: string;
    body: string;
    cc?: string;
  }
): Promise<{ ok: boolean; action: 'draft' | 'send'; account: string; detail: string }> {
  await validateEmailPasswordHosts(cred);

  const to = sanitizeHeaderValue(options.to).slice(0, 300);
  const cc = options.cc ? sanitizeHeaderValue(options.cc).slice(0, 300) : '';
  const subject = sanitizeHeaderValue(options.subject).slice(0, 240);
  const body = String(options.body || '').slice(0, 20000);

  if (!to || !to.includes('@')) {
    throw new Error('A valid recipient email address (to) is required.');
  }
  if (!subject) {
    throw new Error('Email subject is required.');
  }

  if (options.action === 'draft') {
    const client = createImapClient(cred);
    try {
      await client.connect();
      const boxes = await client.list();
      const draftBox =
        boxes.find((b) => b.specialUse === '\\Drafts')?.path ||
        boxes.find((b) => /draft/i.test(b.path))?.path ||
        'Drafts';

      const headers = [
        `From: ${sanitizeHeaderValue(cred.email)}`,
        `To: ${to}`,
        ...(cc ? [`Cc: ${cc}`] : []),
        `Subject: ${subject}`,
        `Date: ${new Date().toUTCString()}`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=utf-8',
      ];
      const rfc2822 = `${headers.join('\r\n')}\r\n\r\n${body}`;
      await client.append(draftBox, rfc2822, ['\\Draft', '\\Seen']);
      return {
        ok: true,
        action: 'draft',
        account: cred.email,
        detail: `Saved draft "${subject}" in ${draftBox} for ${cred.email}.`,
      };
    } finally {
      try {
        await client.logout();
      } catch {
        client.close();
      }
    }
  }

  const transporter = createSmtpTransporter(cred);
  try {
    const info = await transporter.sendMail({
      from: cred.email,
      to,
      cc: cc || undefined,
      subject,
      text: body,
    });
    return {
      ok: true,
      action: 'send',
      account: cred.email,
      detail: `Sent email "${subject}" to ${to} (messageId: ${info.messageId || 'ok'}).`,
    };
  } finally {
    transporter.close();
  }
}
