#!/usr/bin/env node
/**
 * Synchronize or verify the semantic version across `package.json` and `plugin/plugin.json`.
 *
 * Usage:
 *   node scripts/set-version.mjs 0.2.0
 *   node scripts/set-version.mjs v0.2.0
 *   node scripts/set-version.mjs --check
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const SEMVER_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const TARGET_FILES = [
  path.join(repoRoot, 'package.json'),
  path.join(repoRoot, 'plugin', 'plugin.json'),
];

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function updateVersionField(filePath, version) {
  const raw = fs.readFileSync(filePath, 'utf8');
  // Preserve surrounding JSON formatting (e.g. single-line arrays formatted by Oxfmt).
  const updated = raw.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${version}"`);
  if (updated === raw && readJson(filePath).version !== version) {
    throw new Error(
      `Could not locate top-level "version" field in ${path.relative(repoRoot, filePath)}`,
    );
  }
  fs.writeFileSync(filePath, updated, 'utf8');
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    process.stdout.write('Usage: node scripts/set-version.mjs <semver> | --check\n');
    process.exit(args.length === 0 ? 1 : 0);
  }

  if (args.includes('--check')) {
    const versions = TARGET_FILES.map((filePath) => {
      const json = readJson(filePath);
      const ver = typeof json.version === 'string' ? json.version.trim() : '';
      if (!SEMVER_RE.test(ver)) {
        throw new Error(`Invalid semver '${ver}' in ${path.relative(repoRoot, filePath)}`);
      }
      return { file: path.relative(repoRoot, filePath), version: ver };
    });

    const first = versions[0].version;
    const mismatch = versions.filter((v) => v.version !== first);
    if (mismatch.length > 0) {
      const summary = versions.map((v) => `${v.file}=${v.version}`).join(', ');
      throw new Error(`Version mismatch across manifests: ${summary}`);
    }
    process.stdout.write(`[set-version] OK: all manifests match version ${first}\n`);
    return;
  }

  const rawVersion = args.find((a) => !a.startsWith('-'));
  if (!rawVersion) {
    throw new Error('Missing semver version argument');
  }
  const version = rawVersion.replace(/^v/, '').trim();
  if (!SEMVER_RE.test(version)) {
    throw new Error(`Invalid semver version: '${rawVersion}'`);
  }

  for (const filePath of TARGET_FILES) {
    updateVersionField(filePath, version);
  }
  process.stdout.write(
    `[set-version] Synced version ${version} into ${TARGET_FILES.map((f) => path.relative(repoRoot, f)).join(', ')}\n`,
  );
}

try {
  main();
} catch (err) {
  process.stderr.write(`[set-version] ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
}
