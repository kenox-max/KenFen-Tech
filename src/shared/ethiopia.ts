export const ETHIOPIAN_CITIES = [
  'Addis Ababa',
  'Adama',
  'Adigrat',
  'Adola',
  'Adwa',
  'Agaro',
  'Alamata',
  'Aleta Wondo',
  'Ambo',
  'Arba Minch',
  'Areka',
  'Asella',
  'Assaita',
  'Assosa',
  'Awash',
  'Axum',
  'Bahir Dar',
  'Bedele',
  'Bishoftu',
  'Boditi',
  'Bonga',
  'Bule Hora',
  'Burayu',
  'Butajira',
  'Chagni',
  'Chencha',
  'Chiro',
  'Debre Birhan',
  'Debre Markos',
  'Debre Tabor',
  'Degehabur',
  'Dembi Dolo',
  'Dessie',
  'Dilla',
  'Dire Dawa',
  'Dukem',
  'Durame',
  'Finote Selam',
  'Fitche',
  'Gambela',
  'Gelan',
  'Gelemso',
  'Gimbi',
  'Goba',
  'Gode',
  'Gondar',
  'Halaba Kulito',
  'Harar',
  'Hawassa',
  'Hirna',
  'Holeta',
  'Hosanna',
  'Humera',
  'Injibara',
  'Jigjiga',
  'Jimma',
  'Jinka',
  'Kebri Dehar',
  'Kobo',
  'Kombolcha',
  'Lalibela',
  'Logiya',
  'Maichew',
  'Mekelle',
  'Meki',
  'Metema',
  'Metu',
  'Mizan Aman',
  'Modjo',
  'Moyale',
  'Negele Borana',
  'Nekemte',
  'Robe',
  'Sawla',
  'Sebeta',
  'Semera',
  'Sendafa',
  'Shakiso',
  'Shambu',
  'Shashamane',
  'Shire (Inda Selassie)',
  'Sululta',
  'Tepi',
  'Waliso',
  'Wolaita Sodo',
  'Woldiya',
  'Wolkite',
  'Worabe',
  'Wukro',
  'Yabelo',
  'Yirgalem',
  'Ziway / Batu',
] as const;

export type EthiopianCity = (typeof ETHIOPIAN_CITIES)[number];

/**
 * Normalizes Ethiopian mobile phone numbers to strict E.164 (+2519XXXXXXXX or +2517XXXXXXXX).
 * Returns null if the input is not a valid Ethiopian mobile number.
 */
export function normalizeEthiopianPhoneToE164(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\s\-().]/g, '');

  let national = '';
  if (cleaned.startsWith('+251')) {
    national = cleaned.slice(4);
  } else if (cleaned.startsWith('251')) {
    national = cleaned.slice(3);
  } else if (cleaned.startsWith('0')) {
    national = cleaned.slice(1);
  } else if (cleaned.startsWith('9') || cleaned.startsWith('7')) {
    national = cleaned;
  } else {
    return null;
  }

  // Ethiopian mobile numbers: 9 digits starting with 9 (Ethio Telecom) or 7 (Safaricom Ethiopia)
  if (!/^[79][0-9]{8}$/.test(national)) {
    return null;
  }

  return `+251${national}`;
}

export function maskPhoneNumber(e164: string): string {
  if (!e164) return 'Not provided';
  const normalized = normalizeEthiopianPhoneToE164(e164) ?? e164;
  if (normalized.length < 8) return '***';
  return `${normalized.slice(0, 6)} •••• ${normalized.slice(-3)}`;
}

export function maskAccountNumber(account: string): string {
  const trimmed = account.trim();
  if (trimmed.length <= 4) return '••••';
  return `•••• ${trimmed.slice(-4)}`;
}

/**
 * Normalizes a Commercial Bank of Ethiopia (CBE) account number (typically 13 digits starting with 1000,
 * accepting 10-16 digits after stripping spaces/hyphens). Returns null if invalid.
 */
export function normalizeCbeAccountNumber(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const digits = raw.replace(/[\s\-]/g, '').trim();
  if (!/^[0-9]{10,16}$/.test(digits)) {
    return null;
  }
  return digits;
}

/**
 * Formats integer cents in Ethiopian Birr (ETB) without floating-point arithmetic drift.
 */
export function formatEtbCents(cents: number, locale: 'en' | 'am' = 'en'): string {
  const safeCents = Number.isFinite(cents) ? Math.trunc(cents) : 0;
  const sign = safeCents < 0 ? '-' : '';
  const abs = Math.abs(safeCents);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const formattedWhole = whole.toLocaleString('en-US');
  return locale === 'am'
    ? `${sign}${formattedWhole}.${frac} ብር`
    : `${sign}ETB ${formattedWhole}.${frac}`;
}

/**
 * Parses a decimal ETB string (e.g. "150.25") into exact integer cents.
 */
export function parseEtbToCents(input: string): number | null {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [wholePart, fracPart = ''] = trimmed.split('.');
  const whole = Number.parseInt(wholePart, 10);
  const frac = Number.parseInt(fracPart.padEnd(2, '0'), 10);
  const total = whole * 100 + frac;
  return Number.isSafeInteger(total) ? total : null;
}
