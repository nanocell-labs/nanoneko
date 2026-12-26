#!/usr/bin/env node
/**
 * Extract bilingual release notes for a specific version from `CHANGELOG.md` and `CHANGELOG.zh-CN.md`.
 *
 * Looks for an exact `## [<version>]` section first (e.g. `## [0.1.0] - 2026-12-24`).
 * When `--allow-unreleased` is set and the version heading does not exist yet
 * (e.g. prereleases like `0.2.0-rc.1`), falls back to `## [Unreleased]`.
 *
 * Usage:
 *   node scripts/extract-changelog.mjs --version 0.1.0 --out dist/release-notes.md
 *   node scripts/extract-changelog.mjs --allow-unreleased --verify-only
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const argv = process.argv.slice(2);
let changelogPath = path.join(repoRoot, 'CHANGELOG.md');
let customEnPath = false;
let changelogZhPath = path.join(repoRoot, 'CHANGELOG.zh-CN.md');
let customZhPath = false;
let disableZh = false;
let versionArg = '';
let outPath = '';
let allowUnreleased = false;
let verifyOnly = false;
let githubOutput = '';

for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === '--version' && i + 1 < argv.length) {
    versionArg = argv[++i];
  } else if (arg === '--changelog' && i + 1 < argv.length) {
    changelogPath = path.resolve(repoRoot, argv[++i]);
    customEnPath = true;
  } else if (arg === '--changelog-zh' && i + 1 < argv.length) {
    changelogZhPath = path.resolve(repoRoot, argv[++i]);
    customZhPath = true;
  } else if (arg === '--no-zh') {
    disableZh = true;
  } else if (arg === '--out' && i + 1 < argv.length) {
    outPath = path.resolve(repoRoot, argv[++i]);
  } else if (arg === '--allow-unreleased') {
    allowUnreleased = true;
  } else if (arg === '--verify-only') {
    verifyOnly = true;
  } else if (arg === '--github-output' && i + 1 < argv.length) {
    githubOutput = argv[++i];
  } else if (arg === '-h' || arg === '--help') {
    process.stdout.write(
      'Usage: node scripts/extract-changelog.mjs [--version <semver>] [--changelog <path>] [--changelog-zh <path>] [--no-zh] [--out <path>] [--allow-unreleased] [--verify-only] [--github-output <path>]\n',
    );
    process.exit(0);
  } else {
    process.stderr.write(`Unknown argument: ${arg}\n`);
    process.exit(2);
  }
}

if (!versionArg) {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  versionArg = rootPkg.version;
}
const version = versionArg.replace(/^v/, '');

function parseSections(markdown) {
  const lines = markdown.split('\n');
  const sections = [];
  let current = null;

  for (const line of lines) {
    const match = /^##\s+\[([^\]]+)\](.*)$/.exec(line);
    if (match) {
      if (current) {
        current.body = current.lines.join('\n').trim();
        sections.push(current);
      }
      current = {
        key: match[1].trim(),
        heading: line.trim(),
        lines: [],
        body: '',
      };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) {
    current.body = current.lines.join('\n').trim();
    sections.push(current);
  }
  return sections;
}

function extractFromFile(filePath, targetVersion, allowFallback) {
  if (!fs.existsSync(filePath)) {
    process.stderr.write(`[extract-changelog] Missing changelog file: ${filePath}\n`);
    process.exit(1);
  }
  const raw = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
  const sections = parseSections(raw);
  const exactSection = sections.find((s) => s.key === targetVersion);
  const unreleasedSection = sections.find((s) => s.key.toLowerCase() === 'unreleased');

  if (exactSection && exactSection.body.length > 0) {
    return { body: exactSection.body, source: 'version' };
  }
  if (allowFallback && unreleasedSection && unreleasedSection.body.length > 0) {
    return { body: unreleasedSection.body, source: 'unreleased' };
  }

  const available = sections.map((s) => `[${s.key}]`).join(', ') || '(none)';
  process.stderr.write(
    `[extract-changelog] No non-empty release notes found for version '${targetVersion}'` +
      (allowFallback ? " (or '[Unreleased]')" : '') +
      ` in ${path.relative(repoRoot, filePath)}. Available sections: ${available}\n`,
  );
  process.exit(1);
}

const en = extractFromFile(changelogPath, version, allowUnreleased);

const useZh = !disableZh && (customZhPath || (!customEnPath && fs.existsSync(changelogZhPath)));
const zh = useZh ? extractFromFile(changelogZhPath, version, allowUnreleased) : null;

const hasBreaking =
  /BREAKING\s*CHANGE:/i.test(en.body) || (zh ? /BREAKING\s*CHANGE:/i.test(zh.body) : false);

const notes = zh
  ? `[English](#english) | [简体中文](#简体中文)\n\n## English\n\n${en.body}\n\n---\n\n## 简体中文\n\n${zh.body}\n`
  : `${en.body}\n`;

if (githubOutput) {
  const lines = [
    `source=${en.source}`,
    `has_breaking=${hasBreaking ? 'true' : 'false'}`,
    `has_zh=${zh ? 'true' : 'false'}`,
  ];
  if (zh) {
    lines.push(`source_zh=${zh.source}`);
  }
  fs.appendFileSync(githubOutput, `${lines.join('\n')}\n`, 'utf8');
}

if (verifyOnly) {
  process.stdout.write(
    `[extract-changelog] OK: version=${version} source=${en.source}` +
      (zh ? ` source_zh=${zh.source}` : ' zh=disabled') +
      ` has_breaking=${hasBreaking} (${notes.length} bytes)\n`,
  );
  process.exit(0);
}

if (outPath) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, notes, 'utf8');
  process.stdout.write(
    `[extract-changelog] Wrote ${path.relative(repoRoot, outPath)} (version=${version}, source=${en.source}` +
      (zh ? `, source_zh=${zh.source}` : '') +
      `, has_breaking=${hasBreaking})\n`,
  );
} else {
  process.stdout.write(notes);
}
