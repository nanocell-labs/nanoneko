import * as fs from 'node:fs';
import * as path from 'node:path';

export const NANONEKO_RUNTIME_ROOT_PACKAGES: readonly string[] = [
  '@nanocell/core',
  '@nanocell/harness-runtime',
];

function resolvePackageDir(pkgName: string, startDir: string): string | null {
  const parts = pkgName.split('/');
  let dir = path.resolve(startDir);
  while (true) {
    // Check both nested `<dir>/node_modules/<pkg>` and direct `<dir>/<pkg>` when `dir` is `node_modules`.
    const candidates =
      path.basename(dir) === 'node_modules'
        ? [path.join(dir, ...parts)]
        : [path.join(dir, 'node_modules', ...parts)];
    for (const candidate of candidates) {
      if (fs.existsSync(path.join(candidate, 'package.json'))) {
        return fs.realpathSync(candidate);
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Find the nearest `node_modules` directory containing `@nanocell/core` walking upward
 * from `startDir` (works both in a local repo checkout and inside an npm/npx global install).
 */
export function findRuntimeNodeModules(startDir: string): string | null {
  let dir = path.resolve(startDir);
  while (true) {
    const nm = path.basename(dir) === 'node_modules' ? dir : path.join(dir, 'node_modules');
    if (fs.existsSync(path.join(nm, '@nanocell', 'core', 'package.json'))) {
      return nm;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Copy the minimal transitive closure of `@nanocell/*` runtime packages (including
 * `@nanocell/native/wasm/brush.wasm` and `@nanocell/toolbox/nanocell-toolbox.toml`)
 * into `<targetPluginDir>/node_modules/` (dereferencing symlinks) so the installed
 * plugin directory is completely self-contained.
 */
export function stageRuntimeDependencies(
  sourceNodeModulesDir: string,
  targetPluginDir: string,
  rootPackages: readonly string[] = NANONEKO_RUNTIME_ROOT_PACKAGES,
): string[] {
  const collected = new Map<string, string>();

  function collect(pkgName: string, fromNmDir: string): void {
    if (collected.has(pkgName)) return;
    const pkgDir = resolvePackageDir(pkgName, fromNmDir);
    if (!pkgDir) return;
    collected.set(pkgName, pkgDir);

    const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };
    const deps = [
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.optionalDependencies ?? {}),
    ];
    for (const dep of deps) {
      collect(dep, pkgDir);
    }
  }

  for (const rootPkg of rootPackages) {
    collect(rootPkg, sourceNodeModulesDir);
  }

  const outNm = path.join(targetPluginDir, 'node_modules');
  fs.mkdirSync(outNm, { recursive: true });
  for (const [pkgName, srcDir] of collected.entries()) {
    const dstDir = path.join(outNm, ...pkgName.split('/'));
    fs.mkdirSync(path.dirname(dstDir), { recursive: true });
    fs.cpSync(srcDir, dstDir, { recursive: true, dereference: true });
  }

  return Array.from(collected.keys()).sort();
}
