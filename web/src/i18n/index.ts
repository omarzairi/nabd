import fr from './fr.json';

/**
 * Minimal typed i18n: every user-facing string lives in `fr.json`; keys are checked at compile time, so a
 * missing translation is a type error rather than a blank label during the demo.
 */
type Messages = typeof fr;

type LeafPaths<T, Prefix extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${Prefix}${K}` : LeafPaths<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

export type MessageKey = LeafPaths<Messages>;

/** French typography and 24-hour clock for dates; Tunisian conventions (dinar, three decimals) for money. */
const DATE_LOCALE = 'fr-FR';
const MONEY_LOCALE = 'fr-TN';

function lookup(key: string): string | undefined {
  let node: unknown = fr;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** Translates a key, replacing `{name}` placeholders. */
export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const template = lookup(key) ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value === undefined ? match : String(value);
  });
}

/** Translates `prefix.VALUE` for contract enums; falls back to the raw value for unknown members. */
export function tEnum(prefix: string, value: string | null | undefined): string {
  if (!value) return '—';
  return lookup(`${prefix}.${value}`) ?? value;
}

const dateTime = new Intl.DateTimeFormat(DATE_LOCALE, { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' });
const dateOnly = new Intl.DateTimeFormat(DATE_LOCALE, { dateStyle: 'long' });
const dayAndTime = new Intl.DateTimeFormat(DATE_LOCALE, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const timeOnly = new Intl.DateTimeFormat(DATE_LOCALE, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const dinars = new Intl.NumberFormat(MONEY_LOCALE, { style: 'currency', currency: 'TND', minimumFractionDigits: 3 });

const parse = (value: string | Date): Date | null => {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const formatDateTime = (value: string | Date | null | undefined): string => {
  const date = value ? parse(value) : null;
  return date ? dateTime.format(date) : '—';
};

export const formatDate = (value: string | null | undefined): string => {
  // Civil dates (YYYY-MM-DD) are anchored at noon so no timezone can shift the day.
  const date = value ? parse(value.length === 10 ? `${value}T12:00:00` : value) : null;
  return date ? dateOnly.format(date) : '—';
};

export const formatSlot = (value: string | null | undefined): string => {
  const date = value ? parse(value) : null;
  return date ? dayAndTime.format(date) : '—';
};

export const formatTime = (value: string | Date | null | undefined): string => {
  const date = value ? parse(value) : null;
  return date ? timeOnly.format(date) : '—';
};

/** CNAM amounts are integer millimes (1 dinar = 1000 millimes). */
export const formatMillimes = (millimes: number | null | undefined): string =>
  millimes === null || millimes === undefined ? '—' : dinars.format(millimes / 1000);

export const formatDinars = (amount: number | null | undefined): string =>
  amount === null || amount === undefined ? '—' : dinars.format(amount);
