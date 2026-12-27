import { join, resolve } from 'node:path';
import { memoryFileSystem } from '@magicians/filesystem/memory';
import { init, setConfig } from 'isomorphic-git';
import { expect, it, vi } from 'vite-plus/test';
import { readConfig, xdgConfigHome } from './config.ts';
import { openRepository } from './repository.ts';

// The package's `browser` field puts this file in the place of the other.
vi.mock(import('./host.ts'), () => import('./host-browser.ts'));

it("reads only a repository's own config where a browser runs it", async () => {
  const { promises } = memoryFileSystem();
  const dir = resolve('/work');
  await promises.mkdir(dir, { recursive: true });
  const repo = { fs: { promises }, dir };
  await init(repo);
  await setConfig({ ...repo, path: 'status.renames', value: 'false' });
  const opened = await openRepository(dir, promises);
  const read = vi.spyOn(promises, 'readFile');
  const config = await readConfig(opened!);
  expect(config.isOn('status.renames')).toBe(false);
  expect(read.mock.calls.map(([file]) => file)).toContain(join(dir, '.git', 'config'));
  expect(read.mock.calls.every(([file]) => file === '' || file.startsWith(dir))).toBe(true);
  expect(xdgConfigHome()).toBe('/.config');
});
