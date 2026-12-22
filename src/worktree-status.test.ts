import { join } from 'node:path';
import { add, commit, init } from 'isomorphic-git';
import { fsa } from 'memfs/lib/fsa/index.js';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { disk } from '@magicians/filesystem/disk';
import { FolderCalls } from '@magicians/filesystem/folder-calls';
import { memoryFileSystem } from '@magicians/filesystem/memory';
import { TEST_AUTHOR } from '@magicians/test-utils/memory-repos';
import { fs, memory, memoryRepo, packRepo, write } from '@magicians/test-utils/test-disk';
import type { FileCalls } from '@magicians/filesystem/file-calls';
import { memoryCalls } from '../test/memory-calls.ts';
import { openRepository } from './repository.ts';
import type { FsCalls } from './repository.ts';
import { worktreeStatus } from './worktree-status.ts';

vi.mock(
  'node:fs/promises',
  async () => (await import('@magicians/test-utils/test-disk')).memory.calls,
);

beforeEach(() => {
  const home = memory.folder();
  vi.stubEnv('HOME', home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  return () => vi.unstubAllEnvs();
});

/** A tick of the disk's clock, in milliseconds. */
const TICK = 1_700_000_000_000;

/**
 * The memory disk with a coarse clock that has not moved since `index` was written, a tick before
 * `index` when `indexLater`. Each file's stat gives the same tick for its change and its write,
 * as a disk does whose timestamps are as coarse as the time a clone and a write take. `read` lists
 * each file that a call reads.
 */
function coarseClock(indexLater = false): { calls: FsCalls; read: string[] } {
  const read: string[] = [];
  const lstat = async (path: string) => {
    const stats = await memory.calls.lstat(path);
    const tick = indexLater && path.endsWith('/.git/index') ? TICK + 1 : TICK;
    return Object.assign(stats, { mtimeMs: tick, ctimeMs: tick });
  };
  const readFile = async (path: string, options?: Parameters<typeof memory.calls.readFile>[1]) => {
    read.push(path);
    return memory.calls.readFile(path, options);
  };
  return { calls: { ...memoryCalls, lstat, readFile }, read };
}

/** The status rows of the repository at `repo` on `calls`. */
const statusOn = async (repo: string, calls: FsCalls) =>
  worktreeStatus({ ...(await openRepository(repo))!, fs: { promises: calls } });

/** The repository with `file` holding `text`, whose index records `file` on `calls`. */
async function recorded(calls: FsCalls, file: string, text: string): Promise<string> {
  const repo = await memoryRepo({ [file]: text });
  await add({ fs: { promises: calls }, dir: repo, filepath: file });
  return repo;
}

/** The status rows of the repository at `repo`, for `filepaths` alone when given. */
async function status(repo: string, filepaths?: string[]) {
  const repository = (await openRepository(repo))!;
  return worktreeStatus(repository, filepaths && { filepaths });
}

describe('worktreeStatus', () => {
  it('gives each file as statusMatrix does, and none that git leaves out', async () => {
    const repo = await memoryRepo({
      '.gitignore': '.nuxt/\n*.log\n!keep.log\n',
      'kit/.gitignore': '/reference/\n',
      'kit/guide.md': 'one\n',
    });
    write(repo, 'kit/guide.md', 'two\n');
    write(repo, 'new.md', 'new\n');
    write(repo, 'run.log', 'left out\n');
    write(repo, 'keep.log', 'kept\n');
    write(repo, 'app/.nuxt/ui/index.ts', 'made\n');
    write(repo, 'kit/reference/api.md', 'made\n');
    write(repo, 'reference/api.md', 'kept, as the rule is for kit alone\n');
    expect(await status(repo)).toEqual([
      ['.gitignore', 1, 1, 1],
      ['keep.log', 0, 2, 0],
      ['kit/.gitignore', 1, 1, 1],
      ['kit/guide.md', 1, 2, 1],
      ['new.md', 0, 2, 0],
      ['reference/api.md', 0, 2, 0],
    ]);
  });

  it('gives a tracked file inside a folder that git leaves out, as git does', async () => {
    const repo = await memoryRepo({ '.gitignore': 'build/\n' });
    write(repo, 'build/kept.txt', 'tracked\n');
    await add({ fs, dir: repo, filepath: 'build/kept.txt', force: true });
    write(repo, 'build/other.txt', 'left out\n');
    expect(await status(repo, ['build'])).toEqual([['build/kept.txt', 0, 2, 2]]);
  });

  it('gives no file of another repository in the worktree, as git lists its folder alone', async () => {
    const repo = await memoryRepo({ 'code.ts': 'one\n' });
    await init({ fs, dir: join(repo, 'libs/clone'), defaultBranch: 'main' });
    write(repo, 'libs/clone/inner.md', 'theirs\n');
    write(repo, 'libs/ours.md', 'ours\n');
    // A linked worktree's `.git` is a file, which names its own git folder.
    write(repo, '.git/worktrees/side/HEAD', 'ref: refs/heads/side\n');
    write(repo, '.git/worktrees/side/commondir', '../..\n');
    write(repo, 'side/.git', `gitdir: ${join(repo, '.git/worktrees/side')}\n`);
    write(repo, 'side/code.ts', 'one\n');
    expect(await status(repo)).toEqual([
      ['code.ts', 1, 1, 1],
      ['libs/ours.md', 0, 2, 0],
    ]);
  });

  it('looks for no repository inside a folder that git leaves out', async () => {
    const repo = await memoryRepo({ '.gitignore': 'made/\n' });
    write(repo, 'made/dep/a.md', 'made\n');
    const looked: string[] = [];
    const stat = async (path: string) => {
      looked.push(path);
      return memory.calls.stat(path);
    };
    expect(await statusOn(repo, { ...memoryCalls, stat })).toEqual([['.gitignore', 1, 1, 1]]);
    expect(looked.filter((path) => path.startsWith(join(repo, 'made')))).toEqual([]);
  });

  it('gives the files of a folder whose .git is no repository, as git does', async () => {
    const repo = await memoryRepo();
    write(repo, 'empty/.git/notes', 'no HEAD\n');
    write(repo, 'empty/a.md', 'a\n');
    write(repo, 'lost/.git', 'gitdir: /nowhere\n');
    write(repo, 'lost/b.md', 'b\n');
    expect(await status(repo)).toEqual([
      ['code.ts', 1, 1, 1],
      ['empty/a.md', 0, 2, 0],
      ['lost/b.md', 0, 2, 0],
    ]);
  });

  it('gives the files of another repository where the worktree tracks one of them, as git does', async () => {
    const repo = await memoryRepo({ 'kit/kept.md': 'one\n' });
    await init({ fs, dir: join(repo, 'kit'), defaultBranch: 'main' });
    write(repo, 'kit/new.md', 'new\n');
    expect(await status(repo)).toEqual([
      ['kit/kept.md', 1, 1, 1],
      ['kit/new.md', 0, 2, 0],
    ]);
  });

  it('reads a packed repository, whose git folder it lists as it is', async () => {
    const repo = await memoryRepo({ 'code.ts': 'one\n' });
    await packRepo(repo);
    expect(await status(repo)).toEqual([['code.ts', 1, 1, 1]]);
  });

  it("reads a file that a write changed in the index's own tick, as git does", async () => {
    const { calls } = coarseClock();
    const repo = await recorded(calls, 'doc.scrivx', '<old/>\n');
    write(repo, 'doc.scrivx', '<new/>\n');
    expect(await statusOn(repo, calls)).toEqual([['doc.scrivx', 1, 2, 1]]);
  });

  it("reads a file again that a write changed after a status in the index's own tick", async () => {
    const { calls } = coarseClock();
    const repo = await recorded(calls, 'doc.scrivx', '<old/>\n');
    expect(await statusOn(repo, calls)).toEqual([['doc.scrivx', 1, 1, 1]]);
    // A write over the file in place, as a real one is: the same inode, size and tick.
    write(repo, 'doc.scrivx', '<new/>\n');
    expect(await statusOn(repo, calls)).toEqual([['doc.scrivx', 1, 2, 1]]);
  });

  it('reads no file whose stat matches its index entry, from a tick before the index', async () => {
    const { calls, read } = coarseClock(true);
    const repo = await recorded(calls, 'doc.scrivx', '<old/>\n');
    read.length = 0;
    expect(await statusOn(repo, calls)).toEqual([['doc.scrivx', 1, 1, 1]]);
    expect(read).not.toContain(join(repo, 'doc.scrivx'));
  });

  it('gives each file as statusMatrix does where the repository has no index', async () => {
    const repo = await memoryRepo({ 'code.ts': 'one\n' });
    await memory.calls.rm(join(repo, '.git', 'index'));
    expect(await status(repo)).toEqual([['code.ts', 1, 1, 0]]);
  });

  it('fails as the disk does when it cannot read the index', async () => {
    const repo = await memoryRepo();
    const refused = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    const lstat = async (path: string, options?: Parameters<typeof memory.calls.lstat>[1]) => {
      if (path.endsWith('/.git/index')) {
        throw refused;
      }
      return memory.calls.lstat(path, options);
    };
    await expect(statusOn(repo, { ...memoryCalls, lstat })).rejects.toBe(refused);
  });
});

/** Each of the file layer's file systems, and frozen calls, by name. */
const FILE_SYSTEMS: [string, () => FileCalls][] = [
  ['the disk', () => disk],
  ['calls that nothing can change', () => Object.freeze({ ...disk })],
  ['a file system in memory', () => memoryFileSystem().promises],
  ["a browser's folder", () => new FolderCalls(fsa({ mode: 'readwrite' }).dir)],
];

describe.each(FILE_SYSTEMS)('worktreeStatus on %s', (_name, made) => {
  it('gives each file that changed, and none that git leaves out', async () => {
    const calls = made();
    const repo = join(memory.folder(), 'notes');
    const git = { fs: { promises: calls }, dir: repo };
    await calls.mkdir(join(repo, 'docs'), { recursive: true });
    await init({ ...git, defaultBranch: 'main' });
    await calls.writeFile(join(repo, '.gitignore'), '*.log\n');
    await calls.writeFile(join(repo, 'docs', 'guide.md'), 'one\n');
    await add({ ...git, filepath: ['.gitignore', 'docs/guide.md'] });
    await commit({ ...git, message: 'one', author: TEST_AUTHOR });
    await calls.writeFile(join(repo, 'docs', 'guide.md'), 'two\n');
    await calls.writeFile(join(repo, 'new.md'), 'new\n');
    await calls.writeFile(join(repo, 'run.log'), 'left out\n');
    expect(await worktreeStatus((await openRepository(repo, calls))!)).toEqual([
      ['.gitignore', 1, 1, 1],
      ['docs/guide.md', 1, 2, 1],
      ['new.md', 0, 2, 0],
    ]);
  });
});
