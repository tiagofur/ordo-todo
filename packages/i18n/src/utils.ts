/**
 * Utility functions for translation format conversion
 */

import type { Translations, TranslationValue, InterpolationFormat } from './types.js';

interface IcuPluralBlock {
  start: number;
  end: number;
  variable: string;
  one?: string;
  other: string;
}

/**
 * Finds the first balanced `{var, plural, ...}` ICU block in a string.
 * Supports nested braces like `one {día} other {días}` that a naive `[^}]+`
 * regex truncates mid-block.
 */
function findIcuPluralBlock(text: string): IcuPluralBlock | null {
  const headerRe = /\{(\w+),\s*plural,\s*/g;
  const match = headerRe.exec(text);
  if (!match) return null;

  const start = match.index;
  const variable = match[1];
  if (!variable) return null;
  let depth = 1;
  let i = start + match[0].length;
  const bodyStart = i;

  while (i < text.length && depth > 0) {
    const ch = text.charAt(i);
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    i++;
  }
  if (depth !== 0) return null;

  const body = text.slice(bodyStart, i - 1);
  const forms: Record<string, string> = {};
  let pos = 0;
  while (pos < body.length) {
    while (pos < body.length && /\s/.test(body.charAt(pos))) pos++;
    const keyStart = pos;
    while (pos < body.length && !/[\s{]/.test(body.charAt(pos))) pos++;
    const formKey = body.slice(keyStart, pos);
    while (pos < body.length && /\s/.test(body.charAt(pos))) pos++;
    if (!formKey || body.charAt(pos) !== '{') break;

    let formDepth = 1;
    pos++;
    const valStart = pos;
    while (pos < body.length && formDepth > 0) {
      const ch = body.charAt(pos);
      if (ch === '{') formDepth++;
      else if (ch === '}') formDepth--;
      pos++;
    }
    if (formDepth !== 0) break;
    forms[formKey] = body.slice(valStart, pos - 1).replace(/#/g, `{{${variable}}}`);
  }

  const other = forms.other ?? forms['=0'] ?? Object.values(forms)[0];
  if (other === undefined) return null;

  return {
    start,
    end: i,
    variable,
    one: forms.one ?? forms['=1'],
    other,
  };
}

function replaceSimpleVarsToI18next(text: string): string {
  return text.replace(/(?<!\{)\{(\w+)\}(?!\})/g, '{{$1}}');
}

function expandIcuPluralsForI18next(
  text: string,
): { one?: string; other: string } | null {
  if (!findIcuPluralBlock(text)) return null;

  const resolveForm = (pick: 'one' | 'other'): string => {
    let out = text;
    let block = findIcuPluralBlock(out);
    while (block) {
      const replacement =
        pick === 'one' && block.one !== undefined ? block.one : block.other;
      out = out.slice(0, block.start) + replacement + out.slice(block.end);
      block = findIcuPluralBlock(out);
    }
    return replaceSimpleVarsToI18next(out);
  };

  return {
    one: resolveForm('one'),
    other: resolveForm('other'),
  };
}

/**
 * Convert interpolation syntax between next-intl and i18next formats
 *
 * next-intl: {variable}, {count, plural, ...}
 * i18next: {{variable}}, {{count}} with _one/_other suffixes
 */
export function convertInterpolation(text: string, targetFormat: InterpolationFormat): string {
  if (targetFormat === 'i18next') {
    const expanded = expandIcuPluralsForI18next(text);
    if (expanded) {
      return expanded.other;
    }
    return replaceSimpleVarsToI18next(text);
  } else {
    // Convert {{var}} to {var}
    return text.replace(/\{\{(\w+)\}\}/g, '{$1}');
  }
}

/**
 * Deep transform all string values in a translations object.
 * When targeting `i18next`, ICU plural strings also emit `<key>_one` and
 * `<key>_other` sibling keys so `t(key, { count, ... })` pluralizes natively.
 */
export function transformTranslations(
  translations: Translations,
  targetFormat: InterpolationFormat
): Translations {
  const transform = (value: TranslationValue): TranslationValue => {
    if (typeof value === 'string') {
      return convertInterpolation(value, targetFormat);
    }
    if (Array.isArray(value)) {
      return value.map(transform);
    }
    const result: { [key: string]: TranslationValue } = {};
    for (const [key, val] of Object.entries(value)) {
      if (typeof val === 'string' && targetFormat === 'i18next') {
        const expanded = expandIcuPluralsForI18next(val);
        if (expanded) {
          result[key] = expanded.other;
          if (expanded.one !== undefined) {
            result[`${key}_one`] = expanded.one;
          }
          result[`${key}_other`] = expanded.other;
          continue;
        }
      }
      result[key] = transform(val);
    }
    return result;
  };

  return transform(translations) as Translations;
}

/**
 * Flatten nested translation keys for i18next compatibility
 *
 * @example
 * flattenKeys({ Settings: { title: "Settings", theme: { light: "Light" } } })
 * // => { "Settings.title": "Settings", "Settings.theme.light": "Light" }
 */
export function flattenKeys(
  translations: Translations,
  prefix = '',
  separator = '.'
): Record<string, string> {
  const result: Record<string, string> = {};

  for (const [key, value] of Object.entries(translations)) {
    const newKey = prefix ? `${prefix}${separator}${key}` : key;

    if (typeof value === 'string') {
      result[newKey] = value;
    } else {
      Object.assign(result, flattenKeys(value as Translations, newKey, separator));
    }
  }

  return result;
}

/**
 * Get translation value by dot-notation key path
 *
 * @example
 * getByPath(translations, 'Settings.theme.light')
 * // => "Light"
 */
export function getByPath(translations: Translations, path: string): string | undefined {
  const keys = path.split('.');
  let current: TranslationValue | undefined = translations;

  for (const key of keys) {
    if (typeof current === 'string' || current === undefined) {
      return undefined;
    }
    if (Array.isArray(current)) {
      const index = parseInt(key, 10);
      if (isNaN(index)) {
        current = undefined;
      } else {
        current = current[index];
      }
    } else {
      current = current[key];
    }
  }

  return typeof current === 'string' ? current : undefined;
}
