import * as fs from 'node:fs';
import * as path from 'node:path';
import enUS from './locales/en-US.json' with { type: 'json' };
import zhCN from './locales/zh-CN.json' with { type: 'json' };

export const BASE_LOCALE = 'en-US';

export type LocaleCatalog = Readonly<Record<string, string>>;

export interface LocalizationServiceOptions {
  readonly preferredLocale?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly configLocale?: string;
  readonly systemLocale?: string;
  readonly extraLocalesDir?: string;
}

const BUILTIN_CATALOGS: Readonly<Record<string, LocaleCatalog>> = Object.freeze({
  'en-US': Object.freeze({ ...enUS }),
  'zh-CN': Object.freeze({ ...zhCN }),
});

/**
 * Normalize a raw locale string (`zh_CN.UTF-8`, `zh-Hans`, `en_GB`, `ja-jp`)
 * into a canonical BCP-47 tag matched against available catalogs.
 */
export function normalizeLocaleTag(
  raw: string | undefined,
  availableLocales: readonly string[],
): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .trim()
    .replace(/\..*$/, '') // strip `.UTF-8`
    .replace(/@.*$/, '') // strip `@euro`
    .replace(/_/g, '-');
  if (!cleaned || cleaned.toLowerCase() === 'auto' || cleaned.toLowerCase() === 'c') {
    return undefined;
  }

  const lower = cleaned.toLowerCase();
  const exact = availableLocales.find((loc) => loc.toLowerCase() === lower);
  if (exact) return exact;

  // Match primary language subtag (e.g., `zh` / `zh-Hans` -> `zh-CN`, `en-GB` -> `en-US`)
  const primary = lower.split('-')[0] ?? '';
  if (!primary) return undefined;
  return availableLocales.find((loc) => loc.toLowerCase().split('-')[0] === primary);
}

function loadExternalCatalogs(dir: string): Record<string, LocaleCatalog> {
  const loaded: Record<string, LocaleCatalog> = {};
  try {
    if (!fs.existsSync(dir)) return loaded;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const tag = entry.name.slice(0, -'.json'.length).trim();
      if (!tag) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(dir, entry.name), 'utf8')) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
        const catalog: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === 'string') {
            catalog[k] = v;
          }
        }
        if (Object.keys(catalog).length > 0) {
          loaded[tag] = Object.freeze(catalog);
        }
      } catch {
        // Ignore malformed external locale files safely
      }
    }
  } catch {
    // Ignore unreadable external locale directory
  }
  return loaded;
}

/**
 * Extract all `{placeholder}` names present in a localized format template.
 */
export function extractTemplatePlaceholders(template: string): string[] {
  const names = new Set<string>();
  for (const match of template.matchAll(/\{([a-zA-Z0-9_]+)\}/g)) {
    if (match[1]) names.add(match[1]);
  }
  return Array.from(names).sort();
}

/**
 * Unified BCP-47 localization service for Sandbox Monitor.
 * Discovers built-in and optional external JSON catalogs, applies deterministic precedence
 * (explicit > env > config > system > en-US), and falls back missing keys safely.
 */
export class MonitorLocalizationService {
  readonly catalogs: Readonly<Record<string, LocaleCatalog>>;
  readonly availableLanguages: readonly string[];
  readonly currentLanguage: string;

  constructor(opts: LocalizationServiceOptions = {}) {
    const merged: Record<string, LocaleCatalog> = { ...BUILTIN_CATALOGS };
    if (opts.extraLocalesDir) {
      Object.assign(merged, loadExternalCatalogs(opts.extraLocalesDir));
    }
    this.catalogs = Object.freeze(merged);
    this.availableLanguages = Object.freeze(Object.keys(merged));
    this.currentLanguage = this.resolveLanguage(opts);
  }

  private resolveLanguage(opts: LocalizationServiceOptions): string {
    const env = opts.env ?? process.env;
    const candidates = [
      opts.preferredLocale,
      env.NANONEKO_LANG,
      env.LC_ALL,
      env.LC_MESSAGES,
      env.LANG,
      opts.configLocale,
      opts.systemLocale ?? Intl.DateTimeFormat().resolvedOptions().locale,
    ];
    for (const candidate of candidates) {
      const matched = normalizeLocaleTag(candidate, this.availableLanguages);
      if (matched) return matched;
    }
    return BASE_LOCALE;
  }

  getString(key: string, lang?: string): string {
    const resolvedLang =
      (lang ? normalizeLocaleTag(lang, this.availableLanguages) : undefined) ??
      this.currentLanguage;
    const primaryVal = this.catalogs[resolvedLang]?.[key];
    if (primaryVal !== undefined && primaryVal.length > 0) {
      return primaryVal;
    }
    const baseVal = this.catalogs[BASE_LOCALE]?.[key];
    if (baseVal !== undefined && baseVal.length > 0) {
      return baseVal;
    }
    return key;
  }

  format(
    key: string,
    params: Readonly<Record<string, string | number>> = {},
    lang?: string,
  ): string {
    const template = this.getString(key, lang);
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (full, name: string) => {
      const value = params[name];
      return value !== undefined ? String(value) : full;
    });
  }

  getAllCatalogs(): Readonly<Record<string, LocaleCatalog>> {
    return this.catalogs;
  }
}

export function createMonitorLocalizationService(
  opts: LocalizationServiceOptions = {},
): MonitorLocalizationService {
  return new MonitorLocalizationService(opts);
}
