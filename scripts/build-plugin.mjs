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

const EXTERNAL_ROOT_PACKAGES = [
  '@nanocell/core',
  '@nanocell/harness-runtime',
  '@nanocell/runtime-wasm-os',
];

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

function resolvePackageDir(pkgName, startDir) {
  const parts = pkgName.split('/');
  let dir = path.resolve(startDir);
  while (true) {
    const candidate =
      path.basename(dir) === 'node_modules'
        ? path.join(dir, ...parts)
        : path.join(dir, 'node_modules', ...parts);
    if (fs.existsSync(path.join(candidate, 'package.json'))) {
      return fs.realpathSync(candidate);
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Stage the minimal transitive closure of native/WASI external runtime packages
 * (`@nanocell/*` and optional `unkernel`) into `dist/plugin/node_modules/` so
 * `agy plugin install ./dist/plugin` produces a self-contained plugin directory.
 */
function stageRuntimeDependencies(targetPluginDir) {
  const rootNm = path.join(repoRoot, 'node_modules');
  const collected = new Map();

  function collect(pkgName, fromDir) {
    if (collected.has(pkgName)) return;
    const pkgDir = resolvePackageDir(pkgName, fromDir);
    if (!pkgDir) return;
    collected.set(pkgName, pkgDir);

    const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    const deps = [
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.optionalDependencies ?? {}),
    ];
    for (const dep of deps) {
      collect(dep, pkgDir);
    }
  }

  for (const rootPkg of EXTERNAL_ROOT_PACKAGES) {
    collect(rootPkg, rootNm);
  }

  const outNm = path.join(targetPluginDir, 'node_modules');
  fs.mkdirSync(outNm, { recursive: true });
  for (const [pkgName, srcDir] of collected.entries()) {
    const dstDir = path.join(outNm, ...pkgName.split('/'));
    fs.mkdirSync(path.dirname(dstDir), { recursive: true });
    fs.cpSync(srcDir, dstDir, { recursive: true, dereference: true });
  }

  return collected.size;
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
    target: 'node22',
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
    target: 'node22',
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
    target: 'node22',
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
      `Assembled lean Antigravity plugin bundle at ${outDir} (--no-stage-deps)\n`
    );
  } else {
    const stagedCount = stageRuntimeDependencies(outDir);
    process.stdout.write(
      `Assembled self-contained Antigravity plugin bundle at ${outDir} (${stagedCount} runtime packages staged)\n`
    );
  }
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
