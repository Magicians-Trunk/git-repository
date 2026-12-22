import { join } from 'node:path';
import {
  commit,
  currentBranch,
  getConfig,
  readCommit,
  readTree,
  resolveRef,
  statusMatrix,
} from 'isomorphic-git';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vite-plus/test';
import { TEST_AUTHOR } from '@magicians/test-utils/memory-repos';
import {
  commitFiles,
  fs,
  linkedWorktree,
  memory,
  memoryRepo,
  outsideRepo,
  packRepo,
  write,
} from '@magicians/test-utils/test-disk';
import { disk } from '@magicians/filesystem/disk';
import { at, isShared, openRepository, worktreeFs, worktreeTop } from './repository.ts';
import type { FileCalls, FileSystem } from '@magicians/filesystem/file-calls';
import type { FsCalls, RepositoryFs } from './repository.ts';

vi.mock(
  'node:fs/promises',
  async () => (await import('@magicians/test-utils/test-disk')).memory.calls,
);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('openRepository', () => {
  it('opens the repository a folder is in, from its top', async () => {
    const repo = await memoryRepo({ 'docs/a.md': 'a\n' });
    const gitdir = join(repo, '.git');
    expect(await openRepository(join(repo, 'docs'))).toEqual({
      top: repo,
      inside: 'docs',
      gitdir,
      common: gitdir,
      fs: { promises: expect.any(Object) },
      cache: {},
    });
    expect(await worktreeTop(join(repo, 'docs'))).toBe(repo);
  });

  it('opens none outside a repository, nor where a .git names no git folder', async () => {
    const repo = await memoryRepo();
    expect(await openRepository(memory.folder())).toBeUndefined();
    expect(await worktreeTop(outsideRepo(repo))).toBeUndefined();
    write(repo, 'odd/.git', 'not a git folder\n');
    expect(await openRepository(join(repo, 'odd'))).toBeUndefined();
  });

  it('never steps up into a folder GIT_CEILING_DIRECTORIES names, as git does not', async () => {
    const repo = await memoryRepo({ 'docs/deep/a.md': 'a\n' });
    vi.stubEnv('GIT_CEILING_DIRECTORIES', `/elsewhere:${join(repo, 'docs')}:`);
    expect(await worktreeTop(join(repo, 'docs', 'deep'))).toBeUndefined();
    expect(await worktreeTop(join(repo, 'docs'))).toBe(repo);
  });

  it('takes no ceiling by a path that is not whole, and each one and the start by its real place', async () => {
    const repo = await memoryRepo({ 'docs/deep/a.md': 'a\n' });
    vi.stubEnv('GIT_CEILING_DIRECTORIES', 'docs');
    expect(await worktreeTop(join(repo, 'docs', 'deep'))).toBe(repo);
    const links = memory.folder();
    memory.link(join(repo, 'docs'), join(links, 'to-docs'));
    vi.stubEnv('GIT_CEILING_DIRECTORIES', join(links, 'to-docs'));
    expect(await worktreeTop(join(repo, 'docs', 'deep'))).toBeUndefined();
    vi.stubEnv('GIT_CEILING_DIRECTORIES', join(repo, 'docs'));
    expect(await worktreeTop(join(links, 'to-docs', 'deep'))).toBeUndefined();
    vi.stubEnv('GIT_CEILING_DIRECTORIES', '');
    expect(await openRepository(join(links, 'to-docs', 'deep'))).toMatchObject({
      top: repo,
      inside: 'docs/deep',
    });
  });

  it('opens from a folder that is not there, by its path as given', async () => {
    const repo = await memoryRepo();
    expect(await openRepository(join(repo, 'not-yet', 'deeper'))).toMatchObject({
      top: repo,
      inside: 'not-yet/deeper',
    });
  });

  it('reads a .git file written on Windows, with a carriage return at the end of its line', async () => {
    const repo = await memoryRepo();
    const main = await resolveRef({ fs, dir: repo, ref: 'main' });
    const worktree = await linkedWorktree(repo, 'feature', main);
    write(worktree, '.git', `gitdir: ${join(repo, '.git', 'worktrees', 'feature')}\r\n`);
    expect(await openRepository(worktree)).toMatchObject({ common: join(repo, '.git') });
  });

  it('reads each pack once for all the calls on a repository, which share its cache', async () => {
    const repo = await memoryRepo();
    const two = await commitFiles(repo, { 'two.ts': 'two\n' });
    await packRepo(repo);
    const packReads: string[] = [];
    const counted = {
      ...disk,
      readFile: new Proxy(disk.readFile.bind(disk), {
        apply: (readFile, _, [path, options]) => {
          // isomorphic-git calls it with no path once, to see that it gives a promise.
          if (path?.endsWith('.pack')) {
            packReads.push(path);
          }
          return readFile(path, options);
        },
      }),
    };
    const repository = (await openRepository(repo, counted))!;
    const { commit: read } = await readCommit({ ...at(repository), oid: two });
    await readCommit({ ...at(repository), oid: read.parent[0]! });
    await readTree({ ...at(repository), oid: read.tree });
    expect(memory.names(join(repo, '.git', 'objects'))).toEqual(['info', 'pack']);
    expect(packReads).toHaveLength(1);
  });

  it("reads and writes a linked worktree's own HEAD and index, and the shared branches, objects and config", async () => {
    const repo = await memoryRepo(undefined, { 'user.name': 'Shared' });
    const main = await resolveRef({ fs, dir: repo, ref: 'main' });
    const worktree = await linkedWorktree(repo, 'feature', main);
    const opened = (await openRepository(worktree))!;
    expect(opened).toMatchObject({
      top: worktree,
      gitdir: join(repo, '.git', 'worktrees', 'feature'),
      common: join(repo, '.git'),
    });
    expect(await currentBranch({ ...at(opened) })).toBe('feature');
    expect(await resolveRef({ ...at(opened), ref: 'main' })).toBe(main);
    expect(await getConfig({ ...at(opened), path: 'user.name' })).toBe('Shared');
    write(worktree, 'code.ts', 'one\n');
    expect(await statusMatrix({ ...at(opened) })).toEqual([['code.ts', 1, 1, 1]]);
    write(worktree, 'code.ts', 'two\n');
    const { add } = await import('isomorphic-git');
    await add({ ...at(opened), filepath: 'code.ts' });
    const made = await commit({ ...at(opened), message: 'two', author: TEST_AUTHOR });
    expect(await resolveRef({ fs, dir: repo, ref: 'feature' })).toBe(made);
    expect(await resolveRef({ fs, dir: repo, ref: 'HEAD' })).toBe(main);
    expect(memory.text(join(repo, '.git', 'worktrees', 'feature', 'HEAD'))).toBe(
      'ref: refs/heads/feature\n',
    );
  });

  it('takes a commit made in the main worktree to the linked one too', async () => {
    const repo = await memoryRepo();
    const worktree = await linkedWorktree(
      repo,
      'feature',
      await resolveRef({ fs, dir: repo, ref: 'main' }),
    );
    const made = await commitFiles(repo, { 'more.ts': 'more\n' });
    expect(await resolveRef({ ...at((await openRepository(worktree))!), ref: 'main' })).toBe(made);
  });
});

describe('isShared', () => {
  it.each([
    ['config', true],
    ['objects/ab/cdef', true],
    ['refs/heads/main', true],
    ['packed-refs', true],
    ['info/exclude', true],
    ['logs/refs/heads/main', true],
    ['HEAD', false],
    ['index', false],
    ['MERGE_HEAD', false],
    ['logs/HEAD', false],
    ['refs/bisect/bad', false],
    ['refs/worktree/x', false],
    ['logs/refs/bisect/bad', false],
    ['info/sparse-checkout', false],
    ['svn/refs', true],
  ])('%s is shared: %s', (inside, shared) => {
    expect(isShared(inside)).toBe(shared);
  });
});

describe('worktreeFs', () => {
  it('makes a link at the shared place, and keeps the calls the system lacks out', async () => {
    const own = memory.folder();
    const common = memory.folder();
    memory.mkdir(join(own, 'refs'));
    memory.mkdir(join(common, 'refs'));
    const linked = worktreeFs(disk, own, common).promises;
    await linked.symlink!('to', join(own, 'refs', 'link'));
    expect(await linked.readlink!(join(own, 'refs', 'link'))).toBe('to');
    expect(memory.names(join(common, 'refs'))).toEqual(['link']);
    await expect(Reflect.apply(linked.readFile, undefined, [])).rejects.toThrow(
      'must be of type string',
    );
    memory.write(join(common, 'refs', 'run'), '');
    await linked.chmod!(join(own, 'refs', 'run'), 0o755);
    expect((await memory.calls.stat(join(common, 'refs', 'run'))).mode).toBe(0o100755);
    const fewer = { ...disk, readlink: undefined, symlink: undefined, chmod: undefined };
    expect(Object.keys(worktreeFs(fewer, own, common).promises).toSorted()).toEqual([
      'lstat',
      'mkdir',
      'readFile',
      'readdir',
      'realpath',
      'rmdir',
      'stat',
      'unlink',
      'writeFile',
    ]);
  });
});

describe("worktreeFs's rmdir", () => {
  it('removes an empty folder at the shared place, and never looks to isomorphic-git like one that removes a whole folder', async () => {
    const own = memory.folder();
    const common = memory.folder();
    memory.mkdir(join(common, 'refs', 'gone'));
    const linked = worktreeFs(disk, own, common).promises;
    await linked.rmdir(join(own, 'refs', 'gone'));
    expect(memory.names(join(common, 'refs'))).toEqual([]);
    expect(linked.rmdir).toHaveLength(1);
  });
});

describe("the file layer's file systems", () => {
  it('are each a file system that a repository goes through', () => {
    expectTypeOf<FileSystem>().toExtend<RepositoryFs>();
  });
});

describe('FsCalls', () => {
  it('types each call as the file layer does, and lets a file system lack the calls on links and modes', () => {
    expectTypeOf<Required<FsCalls>>().toEqualTypeOf<Pick<FileCalls, keyof FsCalls>>();
    expectTypeOf<Omit<FileCalls, 'readlink' | 'symlink' | 'chmod'>>().toExtend<FsCalls>();
  });

  it('takes no call of another shape', () => {
    expectTypeOf<
      Omit<FileCalls, 'stat'> & { stat: (path: string) => Promise<string> }
    >().not.toExtend<FsCalls>();
  });
});
