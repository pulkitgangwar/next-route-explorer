// Runs suite.cjs inside a real VS Code with a throwaway profile and a copy of the fixture project.
// Set VSCODE_PATH to use an installed copy instead of downloading one.
import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runTests } from '@vscode/test-electron';

const root = resolve(import.meta.dirname, '../..');
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'vsc-')));
const workspace = join(temp, 'fixture');
cpSync(join(root, 'test/fixture'), workspace, { recursive: true });
try {
  await runTests({
    vscodeExecutablePath: process.env.VSCODE_PATH,
    extensionDevelopmentPath: root,
    extensionTestsPath: join(root, 'test/integration/suite.cjs'),
    launchArgs: [workspace, `--user-data-dir=${join(temp, 'profile')}`, '--disable-extensions', '--disable-workspace-trust'],
  });
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
