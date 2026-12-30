import { spawnSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { formatAutoOsSandboxStatus, runNanonekoCtl } from '../src/cli/nanoneko-ctl.js';
import { findRuntimeNodeModules, stageRuntimeDependencies } from '../src/cli/stage-runtime-deps.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('release packaging and install-time dependency staging', () => {
  it('stages minimal @nanocell/* runtime dependencies into a lean plugin dir during `nanoneko-ctl install` and cleans up', () => {
    const builtPluginDir = path.resolve('dist/plugin');
    expect(fs.existsSync(path.join(builtPluginDir, 'plugin.json'))).toBe(true);

    // Create a lean plugin copy without node_modules (simulating an npm/npx install)
    const leanDir = makeTempDir('nanoneko-lean-plugin-');
    for (const entry of fs.readdirSync(builtPluginDir, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      fs.cpSync(path.join(builtPluginDir, entry.name), path.join(leanDir, entry.name), {
        recursive: true,
      });
    }
    expect(fs.existsSync(path.join(leanDir, 'node_modules'))).toBe(false);

    let capturedStagedDir = '';
    let hadCoreDuringInstall = false;
    let hadManifestDuringInstall = false;

    const res = runNanonekoCtl(['install', '--plugin-dir', leanDir], {
      runAgy: (args) => {
        expect(args[0]).toBe('plugin');
        expect(args[1]).toBe('install');
        capturedStagedDir = args[2] ?? '';
        hadManifestDuringInstall = fs.existsSync(path.join(capturedStagedDir, 'plugin.json'));
        hadCoreDuringInstall = fs.existsSync(
          path.join(capturedStagedDir, 'node_modules', '@nanocell', 'core', 'package.json'),
        );
        return { status: 0, stdout: 'Installed ok\n', stderr: '' };
      },
    });

    expect(res.exitCode, res.stderr).toBe(0);
    expect(capturedStagedDir).not.toBe('');
    expect(capturedStagedDir).not.toBe(leanDir);
    expect(hadManifestDuringInstall).toBe(true);
    expect(hadCoreDuringInstall).toBe(true);
    // Temporary staging directory must be removed after install finishes
    expect(fs.existsSync(capturedStagedDir)).toBe(false);
  });

  it('finds repo runtime node_modules and stages dereferenced @nanocell packages (incl. brush.wasm & toolbox manifest)', () => {
    const nm = findRuntimeNodeModules(path.resolve('src/cli'));
    expect(nm).not.toBeNull();

    const targetDir = makeTempDir('nanoneko-stage-direct-');
    const staged = stageRuntimeDependencies(nm!, targetDir);
    expect(staged).toContain('@nanocell/core');
    expect(staged).toContain('@nanocell/harness-runtime');
    expect(staged).toContain('@nanocell/native');
    expect(staged).toContain('@nanocell/toolbox');
    expect(staged).not.toContain('@nanocell/runtime-wasm-os');
    expect(
      fs.existsSync(path.join(targetDir, 'node_modules', '@nanocell', 'core', 'package.json')),
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(targetDir, 'node_modules', '@nanocell', 'native', 'wasm', 'brush.wasm'),
      ),
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(targetDir, 'node_modules', '@nanocell', 'toolbox', 'nanocell-toolbox.toml'),
      ),
    ).toBe(true);
  });

  it('packages a valid platform ZIP archive with SHA256SUMS.txt that passes `agy plugin validate --strict`', () => {
    const outDir = makeTempDir('nanoneko-release-zip-');
    const pkgRes = spawnSync(
      process.execPath,
      [
        path.resolve('scripts/package-release.mjs'),
        '--version',
        '0.1.0',
        '--platform',
        'test-platform',
        '--plugin-dir',
        path.resolve('dist/plugin'),
        '--out-dir',
        outDir,
      ],
      { encoding: 'utf8' },
    );
    expect(pkgRes.status, `${pkgRes.stdout}\n${pkgRes.stderr}`).toBe(0);

    const zipPath = path.join(outDir, 'nanoneko-0.1.0-test-platform.zip');
    expect(fs.existsSync(zipPath)).toBe(true);

    // Check ZIP local file header magic bytes (`PK\x03\x04`)
    const header = fs.readFileSync(zipPath).subarray(0, 4);
    expect(header.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);

    // Generate and verify SHA256SUMS.txt
    const sumRes = spawnSync(
      process.execPath,
      [path.resolve('scripts/package-release.mjs'), '--checksums-dir', outDir],
      { encoding: 'utf8' },
    );
    expect(sumRes.status, `${sumRes.stdout}\n${sumRes.stderr}`).toBe(0);

    const expectedHash = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex');
    const checksumContent = fs.readFileSync(path.join(outDir, 'SHA256SUMS.txt'), 'utf8');
    expect(checksumContent.trim()).toBe(`${expectedHash}  nanoneko-0.1.0-test-platform.zip`);

    // Validate the generated ZIP archive directly using `agy plugin validate --strict` when available
    const agyCheck = spawnSync('agy', ['--version'], { encoding: 'utf8', shell: false });
    if (agyCheck.status === 0) {
      const validateRes = spawnSync('agy', ['plugin', 'validate', '--strict', zipPath], {
        encoding: 'utf8',
        shell: false,
      });
      expect(validateRes.status, `${validateRes.stdout}\n${validateRes.stderr}`).toBe(0);
      expect(validateRes.stdout).toContain('Validation passed');
    }
  });

  it('verifies manifest versions and extracts bilingual changelog release notes', () => {
    const verCheck = spawnSync(
      process.execPath,
      [path.resolve('scripts/set-version.mjs'), '--check'],
      { encoding: 'utf8' },
    );
    expect(verCheck.status, `${verCheck.stdout}\n${verCheck.stderr}`).toBe(0);

    const outDir = makeTempDir('nanoneko-changelog-');
    const notesPath = path.join(outDir, 'release-notes.md');
    const extractRes = spawnSync(
      process.execPath,
      [path.resolve('scripts/extract-changelog.mjs'), '--allow-unreleased', '--out', notesPath],
      { encoding: 'utf8' },
    );
    expect(extractRes.status, `${extractRes.stdout}\n${extractRes.stderr}`).toBe(0);

    const notes = fs.readFileSync(notesPath, 'utf8');
    expect(notes).toContain('## English');
    expect(notes).toContain('## 简体中文');
  });

  it('executes nanoneko-ctl when invoked through a symlinked bin directory (npm/npx parity)', () => {
    const tmp = makeTempDir('nanoneko-symlink-bin-');
    const linkDir = path.join(tmp, 'cli-link');
    fs.symlinkSync(
      path.resolve('dist/cli'),
      linkDir,
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    const res = spawnSync(process.execPath, [path.join(linkDir, 'nanoneko-ctl.js'), 'help'], {
      encoding: 'utf8',
    });
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain('nanoneko-ctl');
  });

  it('reports accurate doctor OS Sandbox fallback reasons and live Rust OS/Toolbox diagnostics', () => {
    expect(formatAutoOsSandboxStatus('wasm-os', true)).toBe('wasm-os');
    expect(formatAutoOsSandboxStatus('native', false)).toBe('native');
    expect(formatAutoOsSandboxStatus(null, false)).toBe(
      'Core Sandbox only (native driver unavailable; @nanocell/native built without wasm-os)',
    );
    expect(formatAutoOsSandboxStatus(null, true)).toBe('Core Sandbox only');

    const docRes = runNanonekoCtl(['doctor', '--json'], {
      runAgy: () => ({ status: 0, stdout: '0.1.0\n', stderr: '' }),
    });
    expect(docRes.exitCode, docRes.stderr).toBe(0);
    const report = JSON.parse(docRes.stdout) as {
      wasmOsCompiled: boolean;
      resolvedAutoOsBackend: string | null;
      toolboxMetadata: {
        wasmFileCount: number;
        wasmCommandCount: number;
        totalCommandCount: number;
      } | null;
    };
    expect(report.wasmOsCompiled).toBe(true);
    expect(report.resolvedAutoOsBackend).toBeTruthy();
    expect(report.toolboxMetadata?.wasmFileCount).toBeGreaterThanOrEqual(13);
    expect(report.toolboxMetadata?.totalCommandCount).toBeGreaterThan(30);
  });
});
