#!/usr/bin/env node
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const pluginSrcDir = path.join(repoRoot, 'plugin');
const outDir = path.join(repoRoot, 'dist', 'plugin');
const scriptsOutDir = path.join(outDir, 'scripts');

const skipStageDeps = process.argv.includes('--no-stage-deps');

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function syncVersionIntoManifest(manifestPath) {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (typeof pkg.version === 'string' && pkg.version.trim()) {
    manifest.version = pkg.version.trim();
  }
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

async function main() {
  fs.rmSync(outDir, { recursive: true, force: true });
  copyDirRecursive(pluginSrcDir, outDir);
  syncVersionIntoManifest(path.join(outDir, 'plugin.json'));

  // Ship the primary README so Antigravity's plugin detail card renders documentation.
  fs.copyFileSync(path.join(repoRoot, 'README.md'), path.join(outDir, 'README.md'));
  fs.mkdirSync(scriptsOutDir, { recursive: true });

  const cjsRequireBanner = [
    "import { createRequire as __nanonekoCreateRequire } from 'node:module';",
    'const require = __nanonekoCreateRequire(import.meta.url);',
  ].join('\n');

  // 1. Self-contained, zero-external SessionStart hook for minimal synchronous latency.
  await build({
    entryPoints: [path.join(repoRoot, 'src', 'hooks', 'session-start.ts')],
    outfile: path.join(scriptsOutDir, 'session-start.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    minify: false,
    sourcemap: false,
  });

  // 2. MCP server entrypoint (native `.node` addons and WASI `.wasm` packages remain external).
  await build({
    entryPoints: [path.join(repoRoot, 'src', 'server', 'index.ts')],
    outfile: path.join(scriptsOutDir, 'mcp-server.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    banner: { js: cjsRequireBanner },
    external: ['@nanocell/*', 'unkernel'],
    minify: false,
    sourcemap: false,
  });

  // 3. Management CLI entrypoint (`nanoneko-ctl`).
  await build({
    entryPoints: [path.join(repoRoot, 'src', 'cli', 'nanoneko-ctl.ts')],
    outfile: path.join(scriptsOutDir, 'nanoneko-ctl.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    banner: { js: cjsRequireBanner },
    external: ['@nanocell/*', 'unkernel'],
    minify: false,
    sourcemap: false,
  });

  // Mark bundled scripts executable on POSIX platforms.
  for (const script of ['session-start.mjs', 'mcp-server.mjs', 'nanoneko-ctl.mjs']) {
    try {
      fs.chmodSync(path.join(scriptsOutDir, script), 0o755);
    } catch {
      // chmod is a no-op on Windows
    }
  }

  if (skipStageDeps) {
    process.stdout.write(
      `Assembled lean Antigravity plugin bundle at ${outDir} (--no-stage-deps)\n`,
    );
  } else {
    const { stageRuntimeDependencies } = await import('../dist/cli/stage-runtime-deps.js');
    const staged = stageRuntimeDependencies(path.join(repoRoot, 'node_modules'), outDir);
    process.stdout.write(
      `Assembled self-contained Antigravity plugin bundle at ${outDir} (${staged.length} runtime packages staged)\n`,
    );
  }
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exit(1);
});
