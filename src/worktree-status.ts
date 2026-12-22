/**
 * The status of each file of a worktree against HEAD and the index, as isomorphic-git's
 * `statusMatrix` gives it, with git's own excludes (see `excludes.ts`). The walk never goes into a
 * folder that git leaves out and that holds no tracked file. So it reads nothing inside the
 * folders that tools make and make again, such as `.nuxt` and `node_modules`. It never goes into the
 * top of another repository either, unless this one tracks a file in there. It reads the content
 * of each racily clean file, as git does (see `distrustRacilyClean`).
 */
import type { Dirent, Stats } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { listFiles, statusMatrix } from 'isomorphic-git';
import type { StatusRow } from 'isomorphic-git';
import { readConfig } from './config.ts';
import { entryExclusions } from './excludes.ts';
import { at, isTop } from './repository.ts';
import type { FsCalls, Repository } from './repository.ts';

/** The name git gives its own folder, or a linked worktree's file, which git never lists. */
const GIT_FOLDER = '.git';

/** Which files to give the status of. */
export interface StatusScope {
  /** The paths from the top whose files count, each a file or a folder: all of them by default. */
  filepaths?: string[];
  /** Whether a file counts, by its path from the top. */
  filter?: (filepath: string) => boolean;
}

/** Each folder above a path from the top, from the top down, such as `a` and `a/b` for `a/b/c`. */
function foldersAbove(filepath: string) {
  const names = filepath.split('/');
  return names.slice(1).map((_, depth) => names.slice(0, depth + 1).join('/'));
}

/** Whether `path` is `folder` or inside it. */
function isIn(folder: string, path: string) {
  const from = relative(folder, path);
  return from === '' || (!from.startsWith('..') && !isAbsolute(from));
}

/**
 * Whether `path` is in `repository`'s worktree and outside its git folder. isomorphic-git names a
 * path in the git folder by `gitdir`, also where the worktrees share it.
 */
const inWorktree = (repository: Repository, path: string) =>
  isIn(repository.top, path) && !isIn(repository.gitdir, path);

/**
 * `calls`, with each call that `own` holds in place of theirs. Each other call runs on `calls`
 * itself, so a class that holds them keeps its methods and its private fields. The proxy stands on
 * an object with nothing of its own, since one over frozen calls must give each as it is, unbound.
 */
const withOwn = (calls: FsCalls, own: Partial<FsCalls>): FsCalls =>
  new Proxy<FsCalls>(Object.create(calls), {
    get: (_, name) => {
      const call: unknown = Reflect.get(own, name) ?? Reflect.get(calls, name);
      return typeof call === 'function' ? call.bind(calls) : call;
    },
  });

/**
 * `repository`, as isomorphic-git takes it, whose listing of a worktree folder leaves out each
 * entry that git leaves out and that is no tracked file and holds none, and `.git`. It leaves out the
 * top of another repository too, which git lists as one entry, where no tracked file is in it. A
 * listing of anything else, such as the git folder, is the file system's own.
 */
async function keptListing(repository: Repository): Promise<Repository> {
  const excluded = entryExclusions(repository, await readConfig(repository));
  const tracked = new Set(await listFiles({ ...at(repository) }));
  const holdsTracked = new Set([...tracked].flatMap(foldersAbove));
  const calls = repository.fs.promises;
  /** The names of the folders from the top to `path`, or none outside the worktree's own files. */
  const worktreeNames = (path: string) =>
    inWorktree(repository, path)
      ? relative(repository.top, path).split(sep).filter(Boolean)
      : undefined;
  const kept = async (above: string[], entry: Dirent) => {
    if (entry.name === GIT_FOLDER) {
      return false;
    }
    const filepath = [...above, entry.name].join('/');
    if (holdsTracked.has(filepath)) {
      return true;
    }
    const folder = entry.isDirectory();
    // The rules come first, so that no read goes into a folder that git leaves out.
    if (!tracked.has(filepath) && (await excluded(filepath, folder))) {
      return false;
    }
    return !folder || !(await isTop(calls, join(repository.top, filepath)));
  };
  // isomorphic-git lists a folder by its path alone, and takes the names.
  const readdir = async (path: string): Promise<string[]> => {
    const above = worktreeNames(path);
    if (above === undefined) {
      return calls.readdir(path);
    }
    const entries: Dirent[] = await calls.readdir(path, { withFileTypes: true });
    const keep = await Promise.all(entries.map((entry) => kept(above, entry)));
    return entries.filter((_, index) => keep[index]).map(({ name }) => name);
  };
  return { ...repository, fs: { promises: withOwn(calls, { readdir }) } };
}

/** Undefined for a file that is not there, and the error again for any other failure. */
function undefinedIfMissing(error: NodeJS.ErrnoException): undefined {
  if (error.code === 'ENOENT') {
    return undefined;
  }
  throw error;
}

/**
 * `repository`, whose worktree files written no earlier than the index give a change time that
 * matches no index entry. A file is racily clean when a write after the index recorded it lands in
 * the same tick of the disk's clock, with the same size. Its stat then matches the index entry,
 * and isomorphic-git, which has no check of its own for this, would take the old content from the
 * index. git reads such a file's content (git's racy-git.txt), and so isomorphic-git does here.
 */
async function distrustRacilyClean(repository: Repository): Promise<Repository> {
  const calls = repository.fs.promises;
  const indexWritten = await calls
    .lstat(join(repository.gitdir, 'index'))
    .then(({ mtimeMs }: Stats) => mtimeMs, undefinedIfMissing);
  if (indexWritten === undefined) {
    return repository;
  }
  const lstat = async (path: string): Promise<Stats> => {
    const stats: Stats = await calls.lstat(path);
    const racy = stats.isFile() && stats.mtimeMs >= indexWritten && inWorktree(repository, path);
    return racy ? Object.create(stats, { ctimeMs: { value: 0 } }) : stats;
  };
  return { ...repository, fs: { promises: withOwn(calls, { lstat }) } };
}

/**
 * The status of each file of `repository`'s worktree that `scope` names, as `statusMatrix` gives
 * it: its path from the top, then its state in HEAD, the worktree and the index. A file that git
 * leaves out has none, unless git tracks it. Neither has a file in another repository inside the
 * worktree, such as a clone or a linked worktree, unless `repository` tracks a file in there.
 */
export async function worktreeStatus(
  repository: Repository,
  scope: StatusScope = {},
): Promise<StatusRow[]> {
  const listing = await keptListing(await distrustRacilyClean(repository));
  // A refresh would write a racily clean file's stat into the index, with the change time that
  // `distrustRacilyClean` gives it, and the next status would match it and trust it.
  return statusMatrix({ ...at(listing), ...scope, ignored: true, refresh: false });
}
