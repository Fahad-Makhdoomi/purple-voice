import { COUNTRY_CODES } from '@pv/shared';

const names = new Intl.DisplayNames(['en'], { type: 'region' });

export const countryName = (code: string | null | undefined) =>
  code ? (names.of(code) ?? code) : '—';

export const COUNTRIES = COUNTRY_CODES.map((code) => ({ code, name: countryName(code) })).sort(
  (a, b) => a.name.localeCompare(b.name, 'en'),
);

/** Every IANA time zone the browser knows, always including `current`. */
export function timeZones(current?: string): string[] {
  const known = Intl.supportedValuesOf('timeZone');
  return [...new Set(['UTC', ...(current ? [current] : []), ...known])].sort();
}
