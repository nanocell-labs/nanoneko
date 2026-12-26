#!/usr/bin/env node
/**
 * Cross-platform self-contained Antigravity plugin release archiver & checksum generator.
 *
 * Uses Node's built-in `node:zlib` (`deflateRawSync`) so ZIP archives are bit-clean across
 * Linux, macOS, and Windows with POSIX forward-slash paths and preserved 0755 mode bits on
 * `scripts/*`, requiring zero external zip CLI tools.
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

// Precomputed standard IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function collectFiles(rootDir) {
  const entries = [];
  function walk(dir, relPrefix) {
    const items = fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      const abs = path.join(dir, item.name);
      const rel = relPrefix ? `${relPrefix}/${item.name}` : item.name;
      if (item.isDirectory()) {
        walk(abs, rel);
      } else if (item.isFile()) {
        const stat = fs.statSync(abs);
        const isExecScript = rel.startsWith('scripts/') && rel.endsWith('.mjs');
        const mode = isExecScript ? 0o100755 : 0o100644;
        entries.push({ abs, rel, mode, mtime: stat.mtime });
      }
    }
  }
  walk(rootDir, '');
  return entries;
}

function toDosTimeDate(date) {
  const year = Math.max(1980, date.getUTCFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const dosTime =
    (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | Math.floor(date.getUTCSeconds() / 2);
  return { dosTime, dosDate };
}

function createZipArchive(sourceDir, outZipPath) {
  const files = collectFiles(sourceDir);
  if (files.length > 0xffff) {
    throw new Error(`Too many files for standard ZIP32 archive (${files.length} > 65535)`);
  }
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const raw = fs.readFileSync(file.abs);
    const compressed = zlib.deflateRawSync(raw, { level: 6 });
    const useStore = compressed.length >= raw.length;
    const payload = useStore ? raw : compressed;
    const method = useStore ? 0 : 8;
    const checksum = crc32(raw);
    const nameBuf = Buffer.from(file.rel, 'utf8');
    const { dosTime, dosDate } = toDosTimeDate(file.mtime);

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, payload);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // made by Unix (3) + spec 2.0
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE((file.mode << 16) >>> 0, 38); // POSIX mode in external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative local header offset

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
  fs.writeFileSync(outZipPath, Buffer.concat([...localParts, centralDirBuf, eocd]));
  return { fileCount: files.length, byteLength: offset + centralDirBuf.length + eocd.length };
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function parseFlag(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx < 0 || idx + 1 >= argv.length) return undefined;
  return argv[idx + 1];
}

function main() {
  const argv = process.argv.slice(2);
  const checksumsDir = parseFlag(argv, '--checksums-dir');

  if (checksumsDir) {
    const absDir = path.resolve(checksumsDir);
    const outFile = path.resolve(parseFlag(argv, '--out') ?? path.join(absDir, 'SHA256SUMS.txt'));
    const targets = fs
      .readdirSync(absDir)
      .filter(
        (name) => name !== path.basename(outFile) && fs.statSync(path.join(absDir, name)).isFile(),
      )
      .sort();
    const lines = targets.map((name) => `${sha256File(path.join(absDir, name))}  ${name}`);
    fs.writeFileSync(outFile, `${lines.join('\n')}\n`, 'utf8');
    process.stdout.write(`Wrote ${targets.length} SHA-256 checksum(s) to ${outFile}\n`);
    return;
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const version = parseFlag(argv, '--version') ?? pkg.version;
  const platformTag = parseFlag(argv, '--platform') ?? `${process.platform}-${process.arch}`;
  const pluginDir = path.resolve(
    parseFlag(argv, '--plugin-dir') ?? path.join(repoRoot, 'dist', 'plugin'),
  );
  const outDir = path.resolve(
    parseFlag(argv, '--out-dir') ?? path.join(repoRoot, 'dist', 'release'),
  );

  if (!fs.existsSync(path.join(pluginDir, 'plugin.json'))) {
    throw new Error(`Built plugin directory not found: ${pluginDir} (run pnpm build first)`);
  }
  if (!fs.existsSync(path.join(pluginDir, 'node_modules', '@nanocell', 'core', 'package.json'))) {
    throw new Error(
      `Staged runtime dependencies missing under ${pluginDir}/node_modules (build without --no-stage-deps)`,
    );
  }

  const zipName = `nanoneko-${version}-${platformTag}.zip`;
  const zipPath = path.join(outDir, zipName);
  const { fileCount, byteLength } = createZipArchive(pluginDir, zipPath);
  const digest = sha256File(zipPath);
  const sizeMiB = (byteLength / (1024 * 1024)).toFixed(2);
  process.stdout.write(
    `Packaged ${zipPath} (${fileCount} files, ${sizeMiB} MiB, sha256=${digest})\n`,
  );
}

main();
