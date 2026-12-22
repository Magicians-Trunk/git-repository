/**
 * The git repository a folder is in, as isomorphic-git reads and writes it: its worktree's top
 * level, its git folders, and the file system the library goes through. A linked worktree's `.git`
 * is a file that names its own git folder. That folder holds only what is the worktree's own, such
 * as HEAD and the index, and names the folder that all the worktrees share in its `commondir`.
 * isomorphic-git reads one git folder, so the file system here takes each shared path to the
 * shared folder, as git does.
 */
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { disk } from '@magicians/filesystem/disk';
import type { FileCalls } from '@magicians/filesystem/file-calls';

/** A repository, open for isomorphic-git. */
export interface Repository {
  /** The worktree's top level, at its real place, as git gives it. */
  top: string;
  /**
   * The folder the repository was opened from, as a path from the top, by `/`, as git's prefix
   * gives it: `''` at the top.
   */
  inside: string;
  /** The worktree's own git folder: `.git`, or a linked worktree's folder in the shared one. */
  gitdir: string;
  /** The git folder that the worktrees share. It is `gitdir` itself, except in a linked worktree. */
  common: string;
  /** The file system isomorphic-git goes through. */
  fs: RepositoryFs;
  /**
   * What isomorphic-git keeps between its calls on this repository, such as each packfile's index
   * and bytes, so that no call reads a pack again.
   */
  cache: object;
}

/**
 * The calls of `node:fs/promises` that isomorphic-git makes, and `realpath`, with which the search
 * for a repository finds each folder's real place, as git does. Each has the type that
 * `@magicians/filesystem` gives it, since isomorphic-git types each one as any function. A file
 * system can lack `readlink`, `symlink` and `chmod`.
 */
export type FsCalls = Pick<
  FileCalls,
  | 'readFile'
  | 'writeFile'
  | 'unlink'
  | 'readdir'
  | 'mkdir'
  | 'rmdir'
  | 'stat'
  | 'lstat'
  | 'realpath'
> &
  Partial<Pick<FileCalls, 'readlink' | 'symlink' | 'chmod'>>;

/** A file system as isomorphic-git takes it, with `realpath` too. */
export interface RepositoryFs {
  /** The calls, as `node:fs` gives them on its `promises`. */
  promises: FsCalls;
}

/**
 * The first line of what a git folder file holds, such as `gitdir: <path>`, without the carriage
 * return that a file written on Windows ends it with.
 */
const firstLine = (text: string) => text.split('\n')[0]!.replace(/\r$/, '');

/** The prefix of the line a linked worktree's `.git` file holds before its git folder. */
const GITDIR_LINE = 'gitdir: ';

/**
 * The parts of a git folder that the worktrees share, by their first name, as git has them. The
 * rest are each worktree's own.
 */
const SHARED = new Set([
  'branches',
  'common',
  'config',
  'hooks',
  'info',
  'logs',
  'lost-found',
  'objects',
  'packed-refs',
  'refs',
  'remotes',
  'rr-cache',
  'shallow',
  'svn',
  'worktrees',
]);

/** The parts inside a shared part that are each worktree's own. */
const OWN = [
  'info/sparse-checkout',
  'logs/HEAD',
  'logs/refs/bisect',
  'refs/bisect',
  'refs/worktree',
  'refs/rewritten',
];

/** Whether the path `inside` a linked worktree's git folder is one that the worktrees share. */
export function isShared(inside: string): boolean {
  const [first = ''] = inside.split('/');
  return SHARED.has(first) && !OWN.some((own) => inside === own || inside.startsWith(`${own}/`));
}

/**
 * Where `path` is for a linked worktree: a shared path in the git folder `gitdir` is the same path
 * in `common`, and any other path stays.
 */
function placed(gitdir: string, common: string, path: string): string {
  const inside = relative(gitdir, path);
  const inGitdir = inside !== '' && !inside.startsWith('..') && !inside.startsWith('/');
  return inGitdir && isShared(inside) ? join(common, inside) : path;
}

/** A call of a file system that takes a path first. */
type PathCall = (path: string, ...rest: never[]) => Promise<unknown>;

/**
 * `call` of `calls`, on the place that `place` gives for its path. It always gives a promise, even
 * for a path that has no place: isomorphic-git takes a file system whose `readFile()` gives none for
 * one that calls back.
 */
const onPlaced = <Call extends PathCall>(
  calls: FsCalls,
  place: (path: string) => string,
  call: Call,
): Call =>
  new Proxy(call, {
    apply: async (target, _, [path, ...rest]) =>
      Reflect.apply(target, calls, [place(path), ...rest]),
  });

/**
 * The file system of `calls`, which takes each shared path in the git folder `gitdir` to the
 * same path in `common`.
 */
export function worktreeFs(calls: FsCalls, gitdir: string, common: string): RepositoryFs {
  const place = (path: string) => placed(gitdir, common, path);
  const { readlink: readLink, symlink: makeLink, chmod: setMode } = calls;
  return {
    promises: {
      readFile: onPlaced(calls, place, calls.readFile),
      writeFile: onPlaced(calls, place, calls.writeFile),
      unlink: onPlaced(calls, place, calls.unlink),
      readdir: onPlaced(calls, place, calls.readdir),
      mkdir: onPlaced(calls, place, calls.mkdir),
      // isomorphic-git takes an `rmdir` with a second parameter for one that removes a whole folder.
      rmdir: async (path) => calls.rmdir(place(path)),
      stat: onPlaced(calls, place, calls.stat),
      lstat: onPlaced(calls, place, calls.lstat),
      realpath: onPlaced(calls, place, calls.realpath),
      ...(readLink && { readlink: onPlaced(calls, place, readLink) }),
      ...(setMode && { chmod: onPlaced(calls, place, setMode) }),
      // A link names where it leads first, and its own path second.
      ...(makeLink && {
        symlink: async (to: string, path: string) => makeLink.call(calls, to, place(path)),
      }),
    },
  };
}

/** What is at `path`: a folder, a file, or nothing. */
async function kindAt(calls: FsCalls, path: string): Promise<'folder' | 'file' | undefined> {
  const stats = await calls.stat(path).catch(() => undefined);
  if (stats === undefined) {
    return undefined;
  }
  return stats.isDirectory() ? 'folder' : 'file';
}

/** The real place of `path`, with each link followed, or none where nothing is there. */
const realPlace = (calls: FsCalls, path: string): Promise<string | undefined> =>
  calls.realpath(path).catch(() => undefined);

/**
 * The folders that the search for a repository never steps up into, as git has them: each one
 * that `GIT_CEILING_DIRECTORIES` lists by its whole path and that is there, at its real place.
 */
async function ceilings(calls: FsCalls): Promise<string[]> {
  const listed = (process.env.GIT_CEILING_DIRECTORIES ?? '').split(delimiter);
  const found = await Promise.all(
    listed.filter((folder) => isAbsolute(folder)).map((folder) => realPlace(calls, folder)),
  );
  return found.filter((folder) => folder !== undefined);
}

/**
 * The worktree's top level: the nearest folder that holds a `.git`, from `folder`'s real place up,
 * as far as git looks, or none.
 */
async function topOf(calls: FsCalls, folder: string): Promise<string | undefined> {
  const stops = await ceilings(calls);
  for (let at = folder; ; at = dirname(at)) {
    if ((await kindAt(calls, join(at, '.git'))) !== undefined) {
      return at;
    }
    if (dirname(at) === at || stops.includes(dirname(at))) {
      return undefined;
    }
  }
}

/**
 * The git folder the `.git` at `top` stands for: itself, or the folder its file names. None when
 * the file names no folder, as git takes that place for no repository.
 */
async function gitdirOf(calls: FsCalls, top: string): Promise<string | undefined> {
  const dotGit = join(top, '.git');
  if ((await kindAt(calls, dotGit)) === 'folder') {
    return dotGit;
  }
  const line = firstLine(await calls.readFile(dotGit, 'utf8'));
  if (!line.startsWith(GITDIR_LINE)) {
    return undefined;
  }
  const gitdir = resolve(top, line.slice(GITDIR_LINE.length));
  return (await kindAt(calls, gitdir)) === 'folder' ? gitdir : undefined;
}

/** The git folder the worktrees share: the one `gitdir`'s `commondir` names, or `gitdir` itself. */
async function commonOf(calls: FsCalls, gitdir: string): Promise<string> {
  const named = await calls.readFile(join(gitdir, 'commondir'), 'utf8').catch(() => undefined);
  return named === undefined ? gitdir : resolve(gitdir, firstLine(named));
}

/**
 * Whether `folder` is the top of a repository's worktree, as git tells it: its `.git`, or the
 * folder that its `.git` file names, has a HEAD, and the folder that the worktrees share has
 * `objects` and `refs`.
 */
export async function isTop(calls: FsCalls, folder: string): Promise<boolean> {
  if ((await kindAt(calls, join(folder, '.git'))) === undefined) {
    return false;
  }
  const gitdir = await gitdirOf(calls, folder);
  if (gitdir === undefined) {
    return false;
  }
  const common = await commonOf(calls, gitdir);
  const kinds = await Promise.all([
    kindAt(calls, join(gitdir, 'HEAD')),
    kindAt(calls, join(common, 'objects')),
    kindAt(calls, join(common, 'refs')),
  ]);
  return kinds.join() === 'file,folder,folder';
}

/**
 * The repository `folder` is in, through the file system `calls`, or none when it is in no
 * repository.
 */
export async function openRepository(
  folder: string,
  calls: FsCalls = disk,
): Promise<Repository | undefined> {
  const given = resolve(folder);
  const start = (await realPlace(calls, given)) ?? given;
  const top = await topOf(calls, start);
  if (top === undefined) {
    return undefined;
  }
  const gitdir = await gitdirOf(calls, top);
  if (gitdir === undefined) {
    return undefined;
  }
  const common = await commonOf(calls, gitdir);
  const fs = common === gitdir ? { promises: calls } : worktreeFs(calls, gitdir, common);
  const inside = relative(top, start).split(sep).join('/');
  return { top, inside, gitdir, common, fs, cache: {} };
}

/**
 * What every isomorphic-git call takes to find the repository, with the cache that the calls on it
 * share.
 */
export const at = (repository: Repository) => ({
  /** The repository's file system. */
  fs: repository.fs,
  /** The worktree's top level. */
  dir: repository.top,
  /** The worktree's own git folder. */
  gitdir: repository.gitdir,
  /** What the calls on the repository share. */
  cache: repository.cache,
});

/** The top level of the worktree `folder` is in, or none outside a git repository. */
export const worktreeTop = async (folder: string): Promise<string | undefined> =>
  (await openRepository(folder))?.top;
