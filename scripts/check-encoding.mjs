#!/usr/bin/env node
/**
 * Verify that tracked text files use valid UTF-8 without BOM, LF line endings, and a trailing newline.
 *
 * Usage:
 *   node scripts/check-encoding.mjs
 *   node scripts/check-encoding.mjs <file1> <file2> ...
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.pdf',
  '.wasm',
  '.node',
  '.zip',
  '.gz',
  '.tgz',
  '.tar',
  '.br',
  '.db',
  '.sqlite',
]);

function listTargetFiles(explicitArgs) {
  if (explicitArgs.length > 0) {
    return explicitArgs;
  }
  try {
    const out = execFileSync('git', ['ls-files', '-z'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    return out.split('\0').filter((rel) => rel.length > 0);
  } catch {
    const results = [];
    function walk(dir, prefix) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === 'dist') {
          continue;
        }
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(abs, rel);
        } else if (entry.isFile()) {
          results.push(rel);
        }
      }
    }
    walk(repoRoot, '');
    return results;
  }
}

function main() {
  const explicitArgs = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  const files = listTargetFiles(explicitArgs);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const failures = [];
  let checked = 0;

  for (const rel of files) {
    const ext = path.extname(rel).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) continue;

    const abs = path.isAbsolute(rel) ? rel : path.join(repoRoot, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;

    const buf = fs.readFileSync(abs);
    if (buf.length === 0) continue;
    if (buf.includes(0)) continue;

    checked++;
    const issues = [];
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      issues.push('contains UTF-8 BOM');
    }
    try {
      decoder.decode(buf);
    } catch {
      issues.push('invalid UTF-8 sequence');
    }
    if (buf.includes(0x0d)) {
      issues.push('contains CR/CRLF line endings');
    }
    if (buf[buf.length - 1] !== 0x0a) {
      issues.push('missing trailing LF newline');
    }
    if (issues.length > 0) {
      failures.push(`${rel}: ${issues.join(', ')}`);
    }
  }

  if (failures.length > 0) {
    process.stderr.write(
      `[check-encoding] Failed (${failures.length} file(s)):\n${failures.map((f) => `  - ${f}`).join('\n')}\n`,
    );
    process.exit(1);
  }
  process.stdout.write(
    `[check-encoding] OK: verified ${checked} text file(s) (UTF-8 no BOM, LF, trailing newline)\n`,
  );
}

main();
