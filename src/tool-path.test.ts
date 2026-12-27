import { memoryFileSystem } from '@magicians/filesystem/memory';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { toolEnvironment } from './tool-path.ts';

const system = Object.getOwnPropertyDescriptor(process, 'platform')!;

/** Makes the computer one of this system. */
const runsOn = (value: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { ...system, value });

beforeEach(() => runsOn('darwin'));
afterEach(() => {
  Object.defineProperty(process, 'platform', system);
});

/** The `PATH` that an app gets as it starts from the Finder. */
const FINDER = '/usr/bin:/bin';

describe('toolEnvironment', () => {
  it('adds the folders that a Mac lists, and Homebrew, each once and only where it is there', async () => {
    const { promises } = memoryFileSystem({
      '/etc/paths': '/usr/bin\n/bin\n/usr/local/bin\n~/bin\n/gone/bin\n',
      '/etc/paths.d/20-tex': '/Library/TeX/texbin\n',
      '/etc/paths.d/10-go': '/usr/local/go/bin\n',
      '/usr/bin/git': '',
      '/usr/local/bin/gpg': '',
      '/usr/local/go/bin/go': '',
      '/Library/TeX/texbin/tex': '',
      '/opt/homebrew/bin/git-lfs': '',
    });
    expect(await toolEnvironment({ PATH: FINDER, A: 'b' }, promises)).toEqual({
      A: 'b',
      PATH: `${FINDER}:/usr/local/bin:/usr/local/go/bin:/Library/TeX/texbin:/opt/homebrew/bin`,
    });
  });

  it('takes a Mac that lists none, a file in the place of a folder, and no PATH', async () => {
    const { promises } = memoryFileSystem({
      '/usr/local/bin/x': '',
      '/opt/homebrew/bin': 'a file',
    });
    expect(await toolEnvironment({}, promises)).toEqual({ PATH: '/usr/local/bin' });
  });

  it('leaves the environment of another system as it is', async () => {
    runsOn('linux');
    const env = { PATH: FINDER };
    expect(await toolEnvironment(env)).toBe(env);
  });
});
