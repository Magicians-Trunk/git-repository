import { join } from 'node:path';
import { add } from 'isomorphic-git';
import { describe, expect, it, vi } from 'vite-plus/test';
import { fs, memory, memoryRepo, write } from '@magicians/test-utils/test-disk';
import { openRepository } from './repository.ts';
import { stagedBytes } from './staged.ts';

vi.mock(
  'node:fs/promises',
  async () => (await import('@magicians/test-utils/test-disk')).memory.calls,
);

/** The bytes the index holds for `inside` in the repository at `repo`, as text. */
async function staged(repo: string, inside: string): Promise<string | undefined> {
  const bytes = await stagedBytes((await openRepository(repo))!, inside);
  return bytes === undefined ? undefined : new TextDecoder().decode(bytes);
}

describe('stagedBytes()', () => {
  it('gives what the index holds for a file, not what the worktree holds', async () => {
    const repo = await memoryRepo({ 'code.ts': 'one\n' });
    write(repo, 'code.ts', 'two\n');
    expect(await staged(repo, 'code.ts')).toBe('one\n');
    await add({ fs, dir: repo, filepath: 'code.ts' });
    write(repo, 'code.ts', 'three\n');
    expect(await staged(repo, 'code.ts')).toBe('two\n');
  });

  it('finds a file down its folders, past the folders beside them', async () => {
    const repo = await memoryRepo({
      'docs/guide/page.md': 'page\n',
      'docs/other/page.md': 'other\n',
      'src/code.ts': 'code\n',
    });
    expect(await staged(repo, 'docs/guide/page.md')).toBe('page\n');
  });

  it('gives none for a file that git does not track', async () => {
    const repo = await memoryRepo();
    write(repo, 'new.ts', 'new\n');
    expect(await staged(repo, 'new.ts')).toBeUndefined();
    expect(await staged(repo, 'docs/none.md')).toBeUndefined();
  });

  it("fails with isomorphic-git's reason when the index cannot be read", async () => {
    const repo = await memoryRepo();
    memory.write(join(repo, '.git', 'index'), 'not an index');
    await expect(staged(repo, 'code.ts')).rejects.toThrow('Invalid dircache magic file number');
  });
});
