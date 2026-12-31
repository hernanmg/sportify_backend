import { BadRequestException } from '@nestjs/common';

export interface LocationGeoFields {
  locationLat?: number | null;
  locationLng?: number | null;
  locationUrl?: string | null;
}

export const MAX_LOCATION_URL_LENGTH = 2048;

function isBlank(value: unknown): boolean {
  return value === null || value === undefined || value === '';
}

function parseCoordinate(
  value: unknown,
  limit: number,
  label: string,
): number | null {
  if (isBlank(value)) return null;
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())
        ? Number(value.trim())
        : NaN;
  if (!Number.isFinite(parsed) || parsed < -limit || parsed > limit) {
    throw new BadRequestException(
      `La ${label} debe ser un número entre -${limit} y ${limit}`,
    );
  }
  return parsed;
}

/** Devuelve la URL normalizada o lanza 400 si no es http(s). */
export function parseHttpUrl(value: unknown): URL {
  if (typeof value !== 'string') {
    throw new BadRequestException('El link de la ubicación no es válido');
  }
  const raw = value.trim();
  if (raw.length > MAX_LOCATION_URL_LENGTH) {
    throw new BadRequestException('El link de la ubicación es demasiado largo');
  }
  if (!/^https?:\/\//i.test(raw) || /[\s\u0000-\u001f]/.test(raw)) {
    throw new BadRequestException(
      'El link de la ubicación debe empezar con http:// o https://',
    );
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BadRequestException('El link de la ubicación no es válido');
  }
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    !url.hostname ||
    url.username ||
    url.password
  ) {
    throw new BadRequestException('El link de la ubicación no es válido');
  }
  return url;
}

/**
 * Valida los campos de mapa presentes en `input` y devuelve solo esos campos.
 * En actualizaciones, si cambia el texto de `location` sin enviar datos de
 * mapa (clientes viejos), se limpian las coordenadas anteriores.
 */
export function normalizeLocationGeo(
  input: LocationGeoFields & { location?: string | null },
  current?: LocationGeoFields & { location?: string | null },
): LocationGeoFields {
  const out: LocationGeoFields = {};
  if (!input) return out;

  const hasLat = input.locationLat !== undefined;
  const hasLng = input.locationLng !== undefined;
  const hasUrl = input.locationUrl !== undefined;

  if (hasLat || hasLng) {
    if (!hasLat || !hasLng) {
      throw new BadRequestException(
        'Indicá la latitud y la longitud de la ubicación',
      );
    }
    const lat = parseCoordinate(input.locationLat, 90, 'latitud');
    const lng = parseCoordinate(input.locationLng, 180, 'longitud');
    if ((lat === null) !== (lng === null)) {
      throw new BadRequestException(
        'Indicá la latitud y la longitud de la ubicación',
      );
    }
    out.locationLat = lat;
    out.locationLng = lng;
  }

  if (hasUrl) {
    const raw = input.locationUrl as unknown;
    out.locationUrl =
      isBlank(raw) || (typeof raw === 'string' && !raw.trim())
        ? null
        : parseHttpUrl(raw).toString();
  }

  if (current && !hasLat && !hasLng && !hasUrl) {
    const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    if (
      input.location !== undefined &&
      text(input.location) !== text(current.location)
    ) {
      out.locationLat = null;
      out.locationLng = null;
      out.locationUrl = null;
    }
  }

  return out;
}

export function pickLocationGeo(source: LocationGeoFields): LocationGeoFields {
  return {
    locationLat: source.locationLat ?? null,
    locationLng: source.locationLng ?? null,
    locationUrl: source.locationUrl ?? null,
  };
}
