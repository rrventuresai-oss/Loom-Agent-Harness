import dns from 'dns/promises';
import net from 'net';
import { validateOutboundUrl } from './ssrf.ts';

const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_REDIRECTS = 4;

const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
    return true;
  }
  if (normalized.startsWith('::ffff:')) {
    const mappedV4 = normalized.slice('::ffff:'.length);
    if (net.isIPv4(mappedV4)) return isPrivateIpv4(mappedV4);
  }
  return false;
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateIpv4(ip);
  if (net.isIPv6(ip)) return isPrivateIpv6(ip);
  return true;
}

/**
 * Validates public web URLs (allowing https: and http: for public unauthenticated browsing,
 * while strictly blocking all private, loopback, link-local, and metadata addresses).
 */
export async function validatePublicWebUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP and HTTPS URLs are supported for web browsing.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    BLOCKED_HOSTS.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    throw new Error('Target host is not permitted.');
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('Connections to private or loopback IP addresses are blocked.');
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true }).catch(() => []);
  if (!records.length) {
    throw new Error(`DNS lookup failed for ${host}.`);
  }
  for (const record of records) {
    if (isPrivateIp(record.address)) {
      throw new Error('Target host resolved to a restricted internal network address.');
    }
  }

  return parsed;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num: string) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function extractHtmlSummary(html: string, finalUrl: string, maxChars: number) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : '';

  const descMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["'][^>]*>/i) ||
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["'][^>]*>/i);
  const description = descMatch ? decodeHtmlEntities(descMatch[1].trim()) : '';

  const links: Array<{ text: string; url: string }> = [];
  const seenUrls = new Set<string>();
  const linkRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(html)) !== null && links.length < 25) {
    const rawHref = match[1].trim();
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:')) {
      continue;
    }
    try {
      const resolved = new URL(rawHref, finalUrl);
      if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') continue;
      const hrefStr = resolved.toString();
      if (seenUrls.has(hrefStr)) continue;
      seenUrls.add(hrefStr);
      const label = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
      if (label) {
        links.push({ text: label.slice(0, 120), url: hrefStr });
      }
    } catch {
      // Ignore malformed link
    }
  }

  const cleanedHtml = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h1|h2|h3|h4|h5|h6|tr|section|article|blockquote|br)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const text = decodeHtmlEntities(cleanedHtml)
    .replace(/[ \t\r]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxChars);

  return { title, description, text, links };
}

async function readBoundedText(response: globalThis.Response): Promise<string> {
  if (!response.body) {
    return (await response.text()).slice(0, MAX_RESPONSE_BYTES);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      const remaining = MAX_RESPONSE_BYTES - total;
      if (remaining <= 0) break;
      chunks.push(value.byteLength > remaining ? value.subarray(0, remaining) : value);
      total += Math.min(value.byteLength, remaining);
      if (total >= MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

async function fetchWithValidatedRedirects(params: {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  requireHttps: boolean;
}): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = params.url;
  let currentMethod = params.method;
  let currentBody = params.body;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (params.requireHttps) {
      await validateOutboundUrl(currentUrl);
    } else {
      await validatePublicWebUrl(currentUrl);
    }

    const res = await fetch(currentUrl, {
      method: currentMethod,
      headers: params.headers,
      body: currentMethod !== 'GET' && currentMethod !== 'HEAD' ? currentBody : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        return { response: res, finalUrl: currentUrl };
      }
      const nextUrl = new URL(location, currentUrl).toString();
      if (res.status === 301 || res.status === 302 || res.status === 303) {
        currentMethod = 'GET';
        currentBody = undefined;
      }
      currentUrl = nextUrl;
      continue;
    }

    return { response: res, finalUrl: currentUrl };
  }

  throw new Error('Exceeded maximum redirect hops.');
}

export async function fetchWebPage(params: {
  url: string;
  maxChars?: number;
}): Promise<{
  ok: boolean;
  status: number;
  finalUrl: string;
  contentType: string;
  title: string;
  description: string;
  text: string;
  links: Array<{ text: string; url: string }>;
}> {
  const maxChars = Math.min(20000, Math.max(500, Number(params.maxChars) || 10000));
  const { response, finalUrl } = await fetchWithValidatedRedirects({
    url: params.url,
    method: 'GET',
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.8',
      'User-Agent': 'Loom-Agent-Harness/1.0',
    },
    requireHttps: false,
  });

  const contentType = response.headers.get('content-type') || 'text/plain';
  const rawBody = await readBoundedText(response);

  if (contentType.toLowerCase().includes('html')) {
    const parsed = extractHtmlSummary(rawBody, finalUrl, maxChars);
    return {
      ok: response.ok,
      status: response.status,
      finalUrl,
      contentType,
      ...parsed,
    };
  }

  return {
    ok: response.ok,
    status: response.status,
    finalUrl,
    contentType,
    title: '',
    description: '',
    text: rawBody.slice(0, maxChars),
    links: [],
  };
}

export async function executeHttpRequest(params: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  requireHttps?: boolean;
  maxChars?: number;
}): Promise<{
  ok: boolean;
  status: number;
  finalUrl: string;
  contentType: string;
  body: string;
}> {
  const safeMethod = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(
    (params.method || 'GET').toUpperCase()
  )
    ? (params.method || 'GET').toUpperCase()
    : 'GET';

  const cleanHeaders: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    'User-Agent': 'Loom-Agent-Harness/1.0',
  };

  if (params.headers) {
    for (const [rawKey, rawVal] of Object.entries(params.headers)) {
      const key = String(rawKey).trim();
      const val = String(rawVal);
      if (!key || /[\r\n]/.test(key) || /[\r\n]/.test(val)) continue;
      const lower = key.toLowerCase();
      if (lower === 'host' || lower === 'content-length' || lower === 'connection') continue;
      cleanHeaders[key] = val.slice(0, 2000);
    }
  }

  const hasAuthHeader = Object.keys(cleanHeaders).some((k) => {
    const lower = k.toLowerCase();
    return lower === 'authorization' || lower.includes('key') || lower.includes('token') || lower === 'cookie';
  });

  const requireHttps = params.requireHttps ?? hasAuthHeader;

  if (params.body !== undefined && safeMethod !== 'GET' && safeMethod !== 'HEAD') {
    if (!Object.keys(cleanHeaders).some((k) => k.toLowerCase() === 'content-type')) {
      cleanHeaders['Content-Type'] = 'application/json';
    }
  }

  const { response, finalUrl } = await fetchWithValidatedRedirects({
    url: params.url,
    method: safeMethod,
    headers: cleanHeaders,
    body: params.body,
    requireHttps,
  });

  const maxChars = Math.min(20000, Math.max(500, Number(params.maxChars) || 10000));
  const contentType = response.headers.get('content-type') || 'text/plain';
  const rawBody = await readBoundedText(response);

  return {
    ok: response.ok,
    status: response.status,
    finalUrl,
    contentType,
    body: rawBody.slice(0, maxChars),
  };
}
