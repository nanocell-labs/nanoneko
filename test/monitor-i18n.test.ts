import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import {
  BASE_LOCALE,
  createMonitorLocalizationService,
  extractTemplatePlaceholders,
  normalizeLocaleTag,
} from '../src/monitor/i18n.js';

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Sandbox Monitor i18n catalog integrity and BCP-47 resolution', () => {
  it('maintains identical keys, non-empty values, and matching placeholders across all built-in locales', () => {
    const i18n = createMonitorLocalizationService({ preferredLocale: BASE_LOCALE });
    const baseCatalog = i18n.catalogs[BASE_LOCALE];
    expect(baseCatalog).toBeDefined();
    const baseKeys = Object.keys(baseCatalog!).sort();
    expect(baseKeys.length).toBeGreaterThan(20);

    for (const lang of i18n.availableLanguages) {
      const catalog = i18n.catalogs[lang]!;
      const keys = Object.keys(catalog).sort();
      expect(keys, `key mismatch for locale ${lang}`).toEqual(baseKeys);

      for (const key of baseKeys) {
        const val = catalog[key];
        expect(typeof val).toBe('string');
        expect(val!.trim().length, `empty translation for ${lang}:${key}`).toBeGreaterThan(0);

        const basePlaceholders = extractTemplatePlaceholders(baseCatalog![key]!);
        const langPlaceholders = extractTemplatePlaceholders(val!);
        expect(langPlaceholders, `placeholder mismatch for ${lang}:${key}`).toEqual(
          basePlaceholders,
        );
      }
    }
  });

  it('normalizes BCP-47 variants, respects resolution precedence, and falls back safely', () => {
    const available = ['en-US', 'zh-CN'];
    expect(normalizeLocaleTag('zh_CN.UTF-8', available)).toBe('zh-CN');
    expect(normalizeLocaleTag('zh-Hans', available)).toBe('zh-CN');
    expect(normalizeLocaleTag('en-GB', available)).toBe('en-US');
    expect(normalizeLocaleTag('fr-FR', available)).toBeUndefined();
    expect(normalizeLocaleTag('auto', available)).toBeUndefined();

    // Precedence: explicit preferredLocale > env > config > system > en-US
    const fromEnv = createMonitorLocalizationService({
      env: { NANONEKO_LANG: 'zh-CN' },
      configLocale: 'en-US',
      systemLocale: 'en-US',
    });
    expect(fromEnv.currentLanguage).toBe('zh-CN');
    expect(fromEnv.getString('app.title')).toBe('沙箱监视器');

    const explicitWins = createMonitorLocalizationService({
      preferredLocale: 'en-GB',
      env: { NANONEKO_LANG: 'zh-CN' },
    });
    expect(explicitWins.currentLanguage).toBe('en-US');
    expect(explicitWins.getString('app.title')).toBe('Sandbox Monitor');

    // Unknown env value falls back cleanly without throwing
    const unknownFallback = createMonitorLocalizationService({
      env: { NANONEKO_LANG: 'xx-UNKNOWN', LANG: 'C' },
      systemLocale: 'zz-ZZ',
    });
    expect(unknownFallback.currentLanguage).toBe('en-US');
    expect(unknownFallback.getString('nonexistent.key')).toBe('nonexistent.key');
  });

  it('auto-discovers external locale JSON files and falls back missing keys to en-US', () => {
    const dir = makeTempDir('nanoneko-i18n-');
    fs.writeFileSync(
      path.join(dir, 'ja-JP.json'),
      JSON.stringify({
        _localeName: '日本語',
        'app.title': 'サンドボックスモニター',
        'ribbon.runningSingle': '{runtime} を実行中 ({elapsed})',
      }),
      'utf8',
    );

    const i18n = createMonitorLocalizationService({
      preferredLocale: 'ja',
      extraLocalesDir: dir,
    });

    expect(i18n.availableLanguages).toContain('ja-JP');
    expect(i18n.currentLanguage).toBe('ja-JP');
    expect(i18n.getString('app.title')).toBe('サンドボックスモニター');
    expect(i18n.format('ribbon.runningSingle', { runtime: 'ptc:ts', elapsed: '120ms' })).toBe(
      'ptc:ts を実行中 (120ms)',
    );
    // Missing key in ja-JP falls back to en-US baseline
    expect(i18n.getString('app.readOnlyBadge')).toBe('Read-only');
  });
});
