import { branch, checkout, merge } from 'isomorphic-git';
import { describe, expect, it, vi } from 'vite-plus/test';
import { TEST_AUTHOR } from '@magicians/test-utils/memory-repos';
import { commitFiles, fs, memoryRepo } from '@magicians/test-utils/test-disk';
import { openRepository } from './repository.ts';
import type { Repository } from './repository.ts';
import { commitOf } from './revision.ts';

vi.mock(
  'node:fs/promises',
  async () => (await import('@magicians/test-utils/test-disk')).memory.calls,
);

/**
 * A repository whose main has three commits, the last a merge of a side branch with one of its
 * own, and the ids of each.
 */
async function history(): Promise<{ repository: Repository; ids: Record<string, string> }> {
  const repo = await memoryRepo();
  const two = await commitFiles(repo, { 'two.ts': 'two\n' });
  await branch({ fs, dir: repo, ref: 'side', checkout: true });
  const side = await commitFiles(repo, { 'side.ts': 'side\n' });
  await checkout({ fs, dir: repo, ref: 'main', force: true });
  const three = await commitFiles(repo, { 'three.ts': 'three\n' });
  const { oid: merged } = await merge({
    fs,
    dir: repo,
    ours: 'main',
    theirs: 'side',
    author: TEST_AUTHOR,
  });
  return { repository: (await openRepository(repo))!, ids: { two, side, three, merged: merged! } };
}

describe('commitOf', () => {
  it("names a commit by a branch, a commit's whole or short id, and git's steps back", async () => {
    const { repository, ids } = await history();
    const named = async (revision: string) => commitOf(repository, revision);
    expect(await named('main')).toBe(ids.merged);
    expect(await named(ids.three!)).toBe(ids.three);
    expect(await named(ids.three!.slice(0, 7))).toBe(ids.three);
    expect(await named('main~1')).toBe(ids.three);
    expect(await named('main~')).toBe(ids.three);
    expect(await named('main^')).toBe(ids.three);
    expect(await named('main^2')).toBe(ids.side);
    expect(await named('main^0')).toBe(ids.merged);
    expect(await named('main~2')).toBe(ids.two);
    expect(await named('main^2~1')).toBe(ids.two);
  });

  it('throws for a name that names nothing, and for a step back past the first commit', async () => {
    const { repository } = await history();
    await expect(commitOf(repository, 'nowhere')).rejects.toThrow(
      'Could not find an object matching "nowhere".',
    );
    await expect(commitOf(repository, 'main~9')).rejects.toThrow('main~9 names no commit.');
    await expect(commitOf(repository, 'main^3')).rejects.toThrow('main^3 names no commit.');
  });
});
