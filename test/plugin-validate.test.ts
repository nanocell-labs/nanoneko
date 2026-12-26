import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vite-plus/test';

describe('Antigravity plugin bundle validation', () => {
  it('passes `agy plugin validate --strict ./dist/plugin` with zero errors or warnings', () => {
    const pluginDir = path.resolve('dist/plugin');
    expect(fs.existsSync(path.join(pluginDir, 'plugin.json'))).toBe(true);

    const agyCheck = spawnSync('agy', ['--version'], {
      encoding: 'utf8',
      shell: false,
    });
    if (agyCheck.status !== 0) {
      // Skip cleanly in CI environments without the Antigravity CLI installed
      return;
    }

    const res = spawnSync('agy', ['plugin', 'validate', '--strict', pluginDir], {
      encoding: 'utf8',
      shell: false,
    });
    expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    expect(res.stdout).toContain('Validation passed');
  });
});
