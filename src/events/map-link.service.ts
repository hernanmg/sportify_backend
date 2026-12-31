import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { lookup } from 'dns/promises';
import { request } from 'https';
import { isIP } from 'net';
import { parseHttpUrl } from './location.util';

export interface ParsedMapLink {
  lat: number | null;
  lng: number | null;
  name: string | null;
}

export interface ResolvedMapLink extends ParsedMapLink {
  url: string;
  resolvedUrl: string | null;
}

export interface MapLinkHop {
  status: number;
  location?: string;
  bodySnippet?: string;
}

const MAX_HOPS = 5;
const HOP_TIMEOUT_MS = 4000;
const TOTAL_TIMEOUT_MS = 8000;

const SHORT_HOSTS = new Set(['maps.app.goo.gl', 'maps.apple']);

const GOOGLE_DOMAINS = [
  'com', 'com.ar', 'com.uy', 'com.py', 'com.bo', 'com.br', 'cl', 'com.pe',
  'com.co', 'com.ec', 'co.ve', 'com.mx', 'es', 'it', 'fr', 'de', 'co.uk',
  'pt', 'ca',
];
const GOOGLE_HOSTS = new Set(
  GOOGLE_DOMAINS.flatMap((d) => [`google.${d}`, `www.google.${d}`, `maps.google.${d}`]),
);
const APPLE_HOSTS = new Set(['maps.apple.com']);

const NUM = '(-?\\d{1,3}(?:\\.\\d+)?)';
const PAIR = `${NUM}\\s*,\\s*\\+?${NUM}`;

function toPair(lat: string, lng: string): { lat: number; lng: number } | null {
  const a = Number(lat);
  const b = Number(lng);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (Math.abs(a) > 90 || Math.abs(b) > 180) return null;
  return { lat: a, lng: b };
}

function pairFrom(value: string | null | undefined) {
  if (!value) return null;
  const m = value.trim().match(new RegExp(`^(?:loc:)?\\s*${PAIR}(?:\\s*\\(.*\\))?$`));
  return m ? toPair(m[1], m[2]) : null;
}

function decode(value: string): string {
  const spaced = value.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
}

function cleanName(value: string | null | undefined): string | null {
  const name = (value ?? '').replace(/\s+/g, ' ').trim();
  if (!name || pairFrom(name) || /^[\d°'"′″.,\s NSEWO+-]+$/i.test(name)) {
    return null;
  }
  return name.slice(0, 255);
}

function isSafeHttps(url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    (url.port === '' || url.port === '443') &&
    !isIP(url.hostname)
  );
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

function inCidr(ipInt: number, base: string, bits: number): boolean {
  const baseInt = ipv4ToInt(base);
  if (baseInt == null) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

/** Bloquea IPs privadas, loopback, link-local y metadata. */
export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase().replace(/^::ffff:/, '');
  if (isIP(normalized) === 4) {
    const n = ipv4ToInt(normalized);
    if (n == null) return true;
    return (
      inCidr(n, '0.0.0.0', 8) ||
      inCidr(n, '10.0.0.0', 8) ||
      inCidr(n, '127.0.0.0', 8) ||
      inCidr(n, '169.254.0.0', 16) ||
      inCidr(n, '172.16.0.0', 12) ||
      inCidr(n, '192.168.0.0', 16) ||
      inCidr(n, '100.64.0.0', 10) ||
      inCidr(n, '192.0.0.0', 24) ||
      inCidr(n, '192.0.2.0', 24) ||
      inCidr(n, '198.51.100.0', 24) ||
      inCidr(n, '203.0.113.0', 24) ||
      inCidr(n, '224.0.0.0', 4) ||
      inCidr(n, '240.0.0.0', 4)
    );
  }
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    return (
      v === '::1' ||
      v === '::' ||
      v.startsWith('fc') ||
      v.startsWith('fd') ||
      v.startsWith('fe80:') ||
      v.startsWith('ff')
    );
  }
  return true;
}

async function assertPublicHostname(hostname: string): Promise<void> {
  if (isIP(hostname)) {
    throw new Error('Host de mapa no permitido');
  }
  const records = await lookup(hostname, { all: true, verbatim: true });
  if (!records.length) {
    throw new Error('No se pudo resolver el host del mapa');
  }
  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error('El host del mapa resuelve a una red no permitida');
    }
  }
}

function extractUrlFromHtml(html: string, base: URL): URL | null {
  const patterns = [
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i,
    /<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i,
    /https:\/\/(?:www\.)?google\.[^"'\\\s]+\/maps[^"'\\\s]*/i,
    /https:\/\/maps\.apple\.com\/[^"'\\\s]*/i,
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    const raw = match?.[1] ?? match?.[0];
    if (!raw) continue;
    try {
      const next = unwrap(new URL(raw, base));
      if (isAllowedMapHost(next)) return next;
    } catch {
      // ignorar coincidencias inválidas
    }
  }
  const at = html.match(/@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/);
  if (at) {
    try {
      const synthetic = new URL(base.toString());
      synthetic.searchParams.set('q', `${at[1]},${at[2]}`);
      return synthetic;
    } catch {
      return null;
    }
  }
  return null;
}

export function isShortMapLink(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (SHORT_HOSTS.has(host)) return url.pathname.length > 1;
  return host === 'goo.gl' && /^\/maps\/.+/.test(url.pathname);
}

/** Solo se hacen requests a hosts de mapas conocidos. */
export function isAllowedMapHost(url: URL): boolean {
  if (!isSafeHttps(url)) return false;
  const host = url.hostname.toLowerCase();
  if (isShortMapLink(url) || APPLE_HOSTS.has(host)) return true;
  if (!GOOGLE_HOSTS.has(host)) return false;
  return host.startsWith('maps.') || /^\/maps(\/|$)/.test(url.pathname);
}

export function parseMapUrl(url: URL): ParsedMapLink {
  const full = decode(url.pathname + url.search);
  const q = url.searchParams;
  let coords: { lat: number; lng: number } | null = null;
  let name: string | null = null;

  const pin = full.match(new RegExp(`!3d${NUM}!4d${NUM}`));
  if (pin) coords = toPair(pin[1], pin[2]);

  const path = url.pathname.match(/\/maps\/(place|search|dir)\/([^/]+)/);
  if (path && !path[2].startsWith('@') && !path[2].startsWith('data=')) {
    let segment = decode(path[2]);
    if (path[1] === 'dir') {
      const parts = url.pathname
        .split('/maps/dir/')[1]
        .split('/')
        .filter((s) => s && !s.startsWith('@') && !s.startsWith('data='));
      segment = parts.length ? decode(parts[parts.length - 1]) : '';
    }
    coords = coords ?? pairFrom(segment);
    name = cleanName(segment);
  }

  for (const key of ['q', 'query', 'destination', 'daddr', 'coordinate', 'll', 'center', 'sll']) {
    const value = q.get(key);
    if (!value) continue;
    const pair = pairFrom(value);
    if (pair) {
      coords = coords ?? pair;
      const label = value.match(/\(([^)]+)\)\s*$/);
      if (label) name = name ?? cleanName(label[1]);
    } else if (['q', 'query', 'destination', 'daddr'].includes(key)) {
      name = name ?? cleanName(value);
    }
  }
  name = cleanName(q.get('name')) ?? name ?? cleanName(q.get('address'));

  if (!coords) {
    const at = full.match(new RegExp(`@${PAIR}`));
    if (at) coords = toPair(at[1], at[2]);
  }

  return { lat: coords?.lat ?? null, lng: coords?.lng ?? null, name };
}

/** Desenvuelve páginas intermedias (consentimiento, Firebase Dynamic Links). */
function unwrap(url: URL): URL {
  const host = url.hostname.toLowerCase();
  const inner =
    host === 'consent.google.com'
      ? url.searchParams.get('continue')
      : SHORT_HOSTS.has(host) || GOOGLE_HOSTS.has(host)
        ? url.searchParams.get('link')
        : null;
  if (!inner) return url;
  try {
    const parsed = new URL(inner);
    return isAllowedMapHost(parsed) ? parsed : url;
  } catch {
    return url;
  }
}

@Injectable()
export class MapLinkService {
  private readonly logger = new Logger(MapLinkService.name);

  async resolve(input: unknown): Promise<ResolvedMapLink> {
    const original = parseHttpUrl(input);
    if (!isShortMapLink(original)) {
      throw new BadRequestException(
        'Solo se pueden resolver links cortos de Google Maps o Apple Maps',
      );
    }
    if (original.protocol === 'http:') original.protocol = 'https:';
    if (!isAllowedMapHost(original)) {
      throw new BadRequestException('El link de la ubicación no es válido');
    }

    const result: ResolvedMapLink = {
      url: original.toString(),
      resolvedUrl: null,
      lat: null,
      lng: null,
      name: null,
    };
    const deadline = Date.now() + TOTAL_TIMEOUT_MS;
    let current = original;

    try {
      for (let hop = 0; hop < MAX_HOPS; hop++) {
        const remaining = deadline - Date.now();
        if (remaining <= 0 || !isAllowedMapHost(current)) break;

        const res = await this.fetchHop(
          current,
          Math.min(HOP_TIMEOUT_MS, remaining),
        );

        if (res.status >= 300 && res.status < 400 && res.location) {
          const next = unwrap(new URL(res.location, current));
          if (!isAllowedMapHost(next)) break;
          current = next;
          if (isShortMapLink(next)) continue;

          const parsed = parseMapUrl(next);
          result.resolvedUrl = next.toString();
          result.name = parsed.name;
          result.lat = parsed.lat;
          result.lng = parsed.lng;
          break;
        }

        if (res.status >= 200 && res.status < 300 && res.bodySnippet) {
          const fromHtml = extractUrlFromHtml(res.bodySnippet, current);
          if (fromHtml && isAllowedMapHost(fromHtml) && fromHtml.toString() !== current.toString()) {
            current = fromHtml;
            if (isShortMapLink(fromHtml)) continue;
          }
          const parsed = parseMapUrl(current);
          result.resolvedUrl = current.toString();
          result.name = parsed.name;
          result.lat = parsed.lat;
          result.lng = parsed.lng;
        }
        break;
      }
    } catch (error) {
      this.logger.warn(`No se pudo resolver link de mapa: ${error?.message}`);
    }

    return result;
  }

  protected async fetchHop(url: URL, timeoutMs: number): Promise<MapLinkHop> {
    await assertPublicHostname(url.hostname);
    return new Promise((resolve, reject) => {
      const req = request(
        {
          protocol: 'https:',
          hostname: url.hostname,
          port: 443,
          path: url.pathname + url.search,
          method: 'GET',
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; KeepSyncSports/1.0)',
            Accept: 'text/html',
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            if (size >= 65536) return;
            chunks.push(chunk);
            size += chunk.length;
          });
          res.on('end', () => {
            clearTimeout(timer);
            const locationHeader = res.headers.location;
            const location = Array.isArray(locationHeader)
              ? locationHeader[0]
              : locationHeader;
            resolve({
              status: res.statusCode ?? 0,
              location,
              bodySnippet: Buffer.concat(chunks).toString('utf8').slice(0, 65536),
            });
          });
          res.on('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
        },
      );
      const timer = setTimeout(() => {
        req.destroy(new Error('timeout'));
      }, timeoutMs);
      req.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      req.end();
    });
  }
}
