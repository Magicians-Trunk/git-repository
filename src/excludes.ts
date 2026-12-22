/**
 * What git leaves out of a worktree, as `git ls-files --exclude-standard` does. The rules come
 * from the person's own excludes file, `core.excludesFile`, then the git folder's `info/exclude`,
 * then each `.gitignore` on a path's way down from the top. The last rule that matches decides. A
 * rule that ends in `/` matches only a folder. Nothing inside a folder that git leaves out comes
 * back, whatever a rule below it says.
 */
import { join } from 'node:path';
import ignore from 'ignore';
import type { Ignore } from 'ignore';
import { xdgConfigHome } from './config.ts';
import type { GitConfig } from './config.ts';
import type { FsCalls, Repository } from './repository.ts';

/**
 * The person's own excludes file, as git finds it: `core.excludesFile`, or else `git/ignore` in
 * the XDG config folder.
 */
const excludesFile = (config: GitConfig) =>
  config.path('core.excludesFile') ?? join(xdgConfigHome(), 'git', 'ignore');

/** The file in each folder whose rules apply from that folder down. */
const GITIGNORE = '.gitignore';

/**
 * Whether git leaves out one entry, by its path from the top with `/` between its names, and
 * whether it is a folder. It takes the folders above the entry as kept: a walk asks of each folder
 * before it goes in.
 */
export type ExcludedEntry = (filepath: string, folder: boolean) => Promise<boolean>;

/** The rules of the file `file`, or none where it is not there. `read` keeps each file's rules. */
function rulesIn(calls: FsCalls, read: Map<string, Promise<Ignore>>, file: string) {
  const known = read.get(file);
  if (known !== undefined) {
    return known;
  }
  const rules = calls
    .readFile(file, 'utf8')
    .catch(() => '')
    .then((text) => ignore().add(text));
  read.set(file, rules);
  return rules;
}

/** The path that a rule tests, by its names: one of a folder ends in `/`. */
const asTested = (names: readonly string[], folder: boolean) =>
  `${names.join('/')}${folder ? '/' : ''}`;

/**
 * The check of whether git leaves out an entry of `repository`'s worktree. It reads each rules
 * file once, the first time a path needs it.
 */
export function entryExclusions(repository: Repository, config: GitConfig): ExcludedEntry {
  const read = new Map<string, Promise<Ignore>>();
  const outer = [excludesFile(config), join(repository.gitdir, 'info', 'exclude')];
  return async (filepath, folder) => {
    const names = filepath.split('/');
    const levels = [
      ...outer.map((file) => ({ file, from: 0 })),
      ...names.map((_, from) => ({
        file: join(repository.top, ...names.slice(0, from), GITIGNORE),
        from,
      })),
    ];
    let excluded = false;
    for (const { file, from } of levels) {
      const { ignored, unignored } = (await rulesIn(repository.fs.promises, read, file)).test(
        asTested(names.slice(from), folder),
      );
      if (ignored) {
        excluded = true;
      } else if (unignored) {
        excluded = false;
      }
    }
    return excluded;
  };
}

/**
 * Whether git leaves `filepath`, a file from `repository`'s top, out of what it would track: by
 * its own rules, or by a folder on its way that git leaves out.
 */
export async function isExcluded(
  repository: Repository,
  config: GitConfig,
  filepath: string,
): Promise<boolean> {
  const excluded = entryExclusions(repository, config);
  const names = filepath.split('/');
  for (let depth = 1; depth < names.length; depth++) {
    if (await excluded(names.slice(0, depth).join('/'), true)) {
      return true;
    }
  }
  return excluded(filepath, false);
}
