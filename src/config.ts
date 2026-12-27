/**
 * A repository's git config, as git reads it: the system's file, the person's own files in the home
 * folder and the XDG config folder, then the repository's own, with the files that each includes. A
 * later value wins over an earlier one. isomorphic-git reads only the repository's own file, so
 * every read of a setting goes through this one. Writes go to the repository's own file alone,
 * through isomorphic-git.
 */
import { dirname, isAbsolute, join, resolve } from 'node:path';
import picomatch from 'picomatch';
import { parseConfig } from './config-text.ts';
import type { ConfigEntry } from './config-text.ts';
import { homeFolder, hostEnvironment } from './host.ts';
import type { Repository } from './repository.ts';

/** A repository's config, read once. */
export interface GitConfig {
  /** The value that wins for `key`, such as `user.name`, or none. A key with no `=` gives `true`. */
  get(key: string): string | undefined;
  /** Whether `key` is on, as git reads a boolean, or none where no file sets it. */
  isOn(key: string): boolean | undefined;
  /** The path `key` gives, with `~/` at its start taken to the home folder, or none. */
  path(key: string): string | undefined;
}

/** How deep one config file can include others, as git allows. */
const MOST_INCLUDES = 10;

/** The values git reads as false, in lowercase. Every other one is true. */
const FALSE = new Set(['false', 'no', 'off', '0', '']);

/** `path` with `~/` at its start taken to the person's home folder. */
const fromHome = (path: string) =>
  path.startsWith('~/') ? join(homeFolder(), path.slice(2)) : path;

/** The XDG config folder, as git finds it: `XDG_CONFIG_HOME` where it is not empty. */
export const xdgConfigHome = () =>
  hostEnvironment().XDG_CONFIG_HOME || join(homeFolder(), '.config');

/**
 * The files git reads before the repository's own, in their order: the system's, then the
 * person's own in the XDG config folder and in the home folder. `GIT_CONFIG_SYSTEM`,
 * `GIT_CONFIG_NOSYSTEM` and `GIT_CONFIG_GLOBAL` change them, as they do for git.
 */
function outerFiles(): string[] {
  const { GIT_CONFIG_SYSTEM, GIT_CONFIG_NOSYSTEM, GIT_CONFIG_GLOBAL } = hostEnvironment();
  const system = GIT_CONFIG_SYSTEM ?? '/etc/gitconfig';
  const off = GIT_CONFIG_NOSYSTEM !== undefined && !FALSE.has(GIT_CONFIG_NOSYSTEM.toLowerCase());
  const global =
    GIT_CONFIG_GLOBAL === undefined
      ? [join(xdgConfigHome(), 'git', 'config'), join(homeFolder(), '.gitconfig')]
      : [GIT_CONFIG_GLOBAL];
  return [...(off ? [] : [system]), ...global];
}

/**
 * Whether the `includeIf` condition `condition` holds for one of `gitdirs`, the git folder as given
 * and at its real place, as git matches `gitdir:` and `gitdir/i:` from the file `file`. Any other
 * condition holds for no repository here.
 */
function holds(condition: string, file: string, gitdirs: readonly string[]): boolean {
  const kind = /^gitdir(\/i)?:/.exec(condition);
  if (kind === null) {
    return false;
  }
  let pattern = fromHome(condition.slice(kind[0].length));
  if (pattern.startsWith('./')) {
    pattern = join(dirname(file), pattern.slice(2));
  }
  if (!isAbsolute(pattern)) {
    pattern = `**/${pattern}`;
  }
  if (pattern.endsWith('/')) {
    pattern = `${pattern}**`;
  }
  const matches = picomatch(pattern, { dot: true, nocase: kind[1] !== undefined });
  return gitdirs.some((gitdir) => matches(gitdir));
}

/** The file that `entry`, in the file `file`, includes, or none where it includes none. */
function included(entry: ConfigEntry, file: string, gitdirs: readonly string[]) {
  if (entry.name !== 'path' || entry.value === undefined) {
    return undefined;
  }
  const plain = entry.section === 'include' && entry.subsection === undefined;
  const meets =
    entry.section === 'includeif' &&
    entry.subsection !== undefined &&
    holds(entry.subsection, file, gitdirs);
  return plain || meets ? resolve(dirname(file), fromHome(entry.value)) : undefined;
}

/** The entries of the config file `file`, with those of each file it includes in its place. */
async function entriesOf(
  repository: Repository,
  file: string,
  gitdirs: readonly string[],
  depth = 0,
): Promise<ConfigEntry[]> {
  const text = await repository.fs.promises.readFile(file, 'utf8').catch(() => undefined);
  if (text === undefined) {
    return [];
  }
  const entries: ConfigEntry[] = [];
  for (const entry of parseConfig(text)) {
    entries.push(entry);
    const next = included(entry, file, gitdirs);
    if (next !== undefined && depth < MOST_INCLUDES) {
      entries.push(...(await entriesOf(repository, next, gitdirs, depth + 1)));
    }
  }
  return entries;
}

/** The key an entry sets, as `get` names it: its section, subsection and name, by dots. */
const keyOf = ({ section, subsection, name }: ConfigEntry) =>
  subsection === undefined ? `${section}.${name}` : `${section}.${subsection}.${name}`;

/** `key` as git compares it: its section and name in lowercase, its subsection as it is. */
function compared(key: string): string {
  const first = key.indexOf('.');
  const last = key.lastIndexOf('.');
  const section = key.slice(0, first).toLowerCase();
  const name = key.slice(last + 1).toLowerCase();
  return first === last ? `${section}.${name}` : `${section}${key.slice(first, last)}.${name}`;
}

/** Whether `value` is on, as git reads a boolean, or none where there is no value. */
const asBoolean = (value: string | undefined) =>
  value === undefined ? undefined : !FALSE.has(value.toLowerCase());

/** The path `value` gives, or none where there is no value. */
const asPath = (value: string | undefined) => (value === undefined ? undefined : fromHome(value));

/** `repository`'s whole config, as git reads it. */
export async function readConfig(repository: Repository): Promise<GitConfig> {
  const gitdirs = [repository.gitdir, await repository.fs.promises.realpath(repository.gitdir)];
  const files = [...outerFiles(), join(repository.common, 'config')];
  const values = new Map<string, string>();
  for (const file of files) {
    for (const entry of await entriesOf(repository, file, gitdirs)) {
      values.set(keyOf(entry), entry.value ?? 'true');
    }
  }
  const get = (key: string) => values.get(compared(key));
  return {
    get,
    isOn: (key) => asBoolean(get(key)),
    path: (key) => asPath(get(key)),
  };
}
