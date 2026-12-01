import { BadRequestException } from '@nestjs/common';
import { lookup as dnsLookup } from 'dns/promises';
import { isIP } from 'net';

export type WebhookDnsLookup = (
  hostname: string,
) => Promise<Array<{ address: string }>>;

const defaultDnsLookup: WebhookDnsLookup = async (hostname) =>
  dnsLookup(hostname, { all: true, verbatim: true });

const FORBIDDEN_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

const FORBIDDEN_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.localdomain',
  '.home.arpa',
];

function parseIpv4(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const n = Number(part);
    if (n < 0 || n > 255) {
      return null;
    }
    nums.push(n);
  }
  return nums;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const octets = parseIpv4(ip);
  if (!octets) {
    return true;
  }
  const [a, b, c] = octets;

  // 0.0.0.0/8 (current network)
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC 1918)
  if (a === 10) return true;
  // 100.64.0.0/10 (CGNAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local & cloud metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC 1918)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 0) return true;
  // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 0 && c === 2) return true;
  // 192.168.0.0/16 (RFC 1918)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (benchmarking)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 198.51.100.0/24 (TEST-NET-2)
  if (a === 198 && b === 51 && c === 100) return true;
  // 203.0.113.0/24 (TEST-NET-3)
  if (a === 203 && b === 0 && c === 113) return true;
  // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved/broadcast)
  if (a >= 224) return true;

  return false;
}

function expandIpv6ToWords(ip: string): number[] | null {
  const withoutZone = ip.split('%')[0].toLowerCase();

  // Handle IPv4-embedded suffix (e.g. ::ffff:127.0.0.1)
  let normalized = withoutZone;
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4(normalized.slice(lastColon + 1));
    if (!v4) {
      return null;
    }
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const sides = normalized.split('::');
  if (sides.length > 2) {
    return null;
  }

  const left = sides[0] ? sides[0].split(':') : [];
  const right = sides.length === 2 && sides[1] ? sides[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (sides.length === 1 && missing !== 0) {
    return null;
  }
  if (sides.length === 2 && missing < 0) {
    return null;
  }

  const groups = [
    ...left,
    ...Array<string>(Math.max(0, missing)).fill('0'),
    ...right,
  ];
  if (groups.length !== 8) {
    return null;
  }

  const words: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) {
      return null;
    }
    words.push(parseInt(g, 16));
  }
  return words;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const words = expandIpv6ToWords(ip);
  if (!words) {
    return true;
  }

  // :: (unspecified) and ::1 (loopback)
  const firstSevenZero = words.slice(0, 7).every((w) => w === 0);
  if (firstSevenZero && (words[7] === 0 || words[7] === 1)) {
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  const isV4Mapped =
    words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff;
  if (isV4Mapped) {
    const v4 = `${words[6] >> 8}.${words[6] & 0xff}.${words[7] >> 8}.${words[7] & 0xff}`;
    return isPrivateOrReservedIpv4(v4);
  }

  // 64:ff9b::/96 (NAT64 well-known prefix embedding IPv4)
  if (
    words[0] === 0x0064 &&
    words[1] === 0xff9b &&
    words[2] === 0 &&
    words[3] === 0 &&
    words[4] === 0 &&
    words[5] === 0
  ) {
    const v4 = `${words[6] >> 8}.${words[6] & 0xff}.${words[7] >> 8}.${words[7] & 0xff}`;
    return isPrivateOrReservedIpv4(v4);
  }

  // fc00::/7 (Unique Local Addresses)
  if ((words[0] & 0xfe00) === 0xfc00) {
    return true;
  }

  // fe80::/10 (Link-local)
  if ((words[0] & 0xffc0) === 0xfe80) {
    return true;
  }

  // fec0::/10 (Deprecated site-local)
  if ((words[0] & 0xffc0) === 0xfec0) {
    return true;
  }

  // ff00::/8 (Multicast)
  if ((words[0] & 0xff00) === 0xff00) {
    return true;
  }

  // 2001:db8::/32 (Documentation)
  if (words[0] === 0x2001 && words[1] === 0x0db8) {
    return true;
  }

  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const cleaned = ip.replace(/^\[|\]$/g, '').split('%')[0];
  const version = isIP(cleaned);
  if (version === 4) {
    return isPrivateOrReservedIpv4(cleaned);
  }
  if (version === 6) {
    return isPrivateOrReservedIpv6(cleaned);
  }
  return true;
}

/**
 * Synchronous syntactic validation of a webhook URL against SSRF targets:
 * requires HTTPS, forbids credentials, internal hostnames, and private/reserved IPs.
 */
export function assertSafeWebhookUrlSyntax(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new BadRequestException('Invalid webhook URL');
  }

  if (parsed.protocol !== 'https:') {
    throw new BadRequestException('Webhook URL must use https');
  }

  if (parsed.username || parsed.password) {
    throw new BadRequestException('Webhook URL must not contain credentials');
  }

  const hostname = parsed.hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
    .toLowerCase();

  if (!hostname) {
    throw new BadRequestException('Invalid webhook URL');
  }

  if (
    FORBIDDEN_HOSTNAMES.has(hostname) ||
    FORBIDDEN_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) {
    throw new BadRequestException('Webhook URL points to a disallowed host');
  }

  if (isIP(hostname) !== 0 && isPrivateOrReservedIp(hostname)) {
    throw new BadRequestException(
      'Webhook URL points to a private or reserved IP address',
    );
  }

  return parsed;
}

/**
 * Full SSRF validation including DNS resolution.
 * When `requireDnsResolution` is true (used at delivery time), DNS lookup failures
 * also reject the request fail-closed.
 */
export async function assertSafeWebhookUrl(
  rawUrl: string,
  options?: {
    requireDnsResolution?: boolean;
    dnsLookup?: WebhookDnsLookup;
  },
): Promise<URL> {
  const parsed = assertSafeWebhookUrlSyntax(rawUrl);
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '');

  // IP literals were already validated synchronously above.
  if (isIP(hostname) !== 0) {
    return parsed;
  }

  const resolve = options?.dnsLookup ?? defaultDnsLookup;
  let addresses: Array<{ address: string }>;
  try {
    addresses = await resolve(hostname);
  } catch {
    if (options?.requireDnsResolution) {
      throw new BadRequestException('Webhook host could not be resolved');
    }
    return parsed;
  }

  if (!addresses || addresses.length === 0) {
    if (options?.requireDnsResolution) {
      throw new BadRequestException('Webhook host could not be resolved');
    }
    return parsed;
  }

  for (const entry of addresses) {
    if (isPrivateOrReservedIp(entry.address)) {
      throw new BadRequestException(
        'Webhook URL resolves to a private or reserved IP address',
      );
    }
  }

  return parsed;
}
