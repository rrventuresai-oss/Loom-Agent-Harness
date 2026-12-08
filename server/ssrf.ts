import dns from 'dns/promises';
import net from 'net';

const BLOCKED_HOSTNAMES = new Set([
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
  if (a === 169 && b === 254) return true; // link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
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

export async function validateOutboundHost(rawHost: string, allowedHosts?: string[]): Promise<string> {
  const host = (rawHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host.length > 253 ||
    /[\s/@:?#\\]/.test(host) ||
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    throw new Error('Target host is not permitted.');
  }

  if (allowedHosts && allowedHosts.length > 0) {
    const isAllowed = allowedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
    if (!isAllowed) {
      throw new Error(`Host ${host} is not in the permitted host list for this connector.`);
    }
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('Connections to private or loopback IP addresses are blocked.');
    }
    return host;
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length) {
      throw new Error('Unable to resolve endpoint hostname.');
    }
    for (const record of records) {
      if (isPrivateIp(record.address)) {
        throw new Error('Target endpoint resolved to a restricted internal network address.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('restricted')) {
      throw err;
    }
    throw new Error(`DNS lookup failed for ${host}.`);
  }

  return host;
}

export async function validateOutboundUrl(rawUrl: string, allowedHosts?: string[]): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS endpoints are permitted for outbound connections.');
  }

  await validateOutboundHost(parsed.hostname, allowedHosts);
  return parsed;
}
