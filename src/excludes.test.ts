import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { memory, memoryRepo, write } from '@magicians/test-utils/test-disk';
import { readConfig } from './config.ts';
import { isExcluded } from './excludes.ts';
import { openRepository } from './repository.ts';

vi.mock(
  'node:fs/promises',
  async () => (await import('@magicians/test-utils/test-disk')).memory.calls,
);

afterEach(() => {
  vi.unstubAllEnvs();
});

/** A home folder of its own, with no git config, for the rest of the test. */
function newHome(): string {
  const home = memory.folder();
  vi.stubEnv('HOME', home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  return home;
}

/** Whether git leaves out each of `paths` in the repository at `repo`. */
async function excluded(repo: string, ...paths: string[]): Promise<boolean[]> {
  const repository = (await openRepository(repo))!;
  const config = await readConfig(repository);
  return Promise.all(paths.map((path) => isExcluded(repository, config, path)));
}

describe('isExcluded', () => {
  it('leaves out what core.excludesFile names, with .gitignore and info/exclude winning over it', async () => {
    const home = newHome();
    write(home, '.gitconfig', '[core]\n\texcludesFile = ~/my-ignore\n');
    write(home, 'my-ignore', '*.local\nkept.tmp\nexcluded-again.md\n');
    const repo = await memoryRepo();
    write(repo, '.gitignore', '*.tmp\n!kept.tmp\n');
    write(repo, '.git/info/exclude', '!excluded-again.md\n');
    expect(
      await excluded(repo, 'a.local', 'b.tmp', 'kept.tmp', 'excluded-again.md', 'code.ts'),
    ).toEqual([true, true, false, false, false]);
  });

  it('leaves out what git/ignore in the XDG config folder names, when no file is set', async () => {
    const home = newHome();
    write(home, '.config/git/ignore', '*.local\n');
    const repo = await memoryRepo();
    expect(await excluded(repo, 'a.local', 'code.ts')).toEqual([true, false]);
  });

  it('leaves out each file in a folder that a rule for folders alone names, in a nested .gitignore too', async () => {
    newHome();
    const repo = await memoryRepo({ '.gitignore': '.nuxt/\n', 'kit/.gitignore': '/reference/\n' });
    expect(
      await excluded(repo, 'app/.nuxt/ui/index.ts', 'kit/reference/api.md', 'reference/api.md'),
    ).toEqual([true, true, false]);
  });

  it('lets a deeper .gitignore keep what one above it leaves out', async () => {
    newHome();
    const repo = await memoryRepo({ '.gitignore': '*.md\n', 'docs/.gitignore': '!*.md\n' });
    expect(await excluded(repo, 'notes.md', 'docs/guide.md')).toEqual([true, false]);
  });

  it('reads info/exclude alone where the person has no excludes file', async () => {
    newHome();
    const repo = await memoryRepo();
    write(repo, '.git/info/exclude', '*.local\n');
    expect(await excluded(repo, 'a.local', 'code.ts')).toEqual([true, false]);
  });
});
