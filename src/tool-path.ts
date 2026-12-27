/**
 * Where git finds the tools of the person: those that its hooks, its filters and its signer run. An
 * app that starts from the Finder has a `PATH` of the system's own folders alone, with no Homebrew
 * in it. So on a Mac the `PATH` also gets the folders that the system lists for every shell, and
 * Homebrew's. It reads no shell and no profile of the person's.
 */
import { isAbsolute, join } from 'node:path';
import { disk } from '@magicians/filesystem/disk';
import type { FileCalls } from '@magicians/filesystem/file-calls';

/** The file that lists the folders of a Mac's `PATH`, a line for each. */
export const MAC_PATHS = '/etc/paths';

/** The folder of files that list more of them. */
export const MAC_PATHS_FOLDER = '/etc/paths.d';

/** Where Homebrew links its tools, on a Mac with Apple's own chip and on one with Intel's. */
const HOMEBREW = ['/opt/homebrew/bin', '/usr/local/bin'];

/** The calls that find the folders. */
export type PathCalls = Pick<FileCalls, 'readFile' | 'readdir' | 'stat'>;

/** The lines of a file, or none where it can't be read. */
const linesOf = (files: PathCalls, file: string): Promise<string[]> =>
  files.readFile(file, 'utf8').then(
    (text) => text.split('\n'),
    () => [],
  );

/** Whether a folder is there. */
const isFolder = (files: PathCalls, path: string): Promise<boolean> =>
  files.stat(path).then(
    (stats) => stats.isDirectory(),
    () => false,
  );

/** Each folder that a Mac lists for its `PATH`, then Homebrew's. */
async function macFolders(files: PathCalls): Promise<string[]> {
  const more = await files.readdir(MAC_PATHS_FOLDER).catch((): string[] => []);
  const lists = [MAC_PATHS, ...more.toSorted().map((name) => join(MAC_PATHS_FOLDER, name))];
  const listed = await Promise.all(lists.map((file) => linesOf(files, file)));
  return [...listed.flat(), ...HOMEBREW];
}

/**
 * An environment whose `PATH` finds the person's tools. Off a Mac it is `env` as it is.
 *
 * @param env - The environment: the process's own by default.
 * @param files - The computer's disk.
 */
export async function toolEnvironment(
  env: NodeJS.ProcessEnv = process.env,
  files: PathCalls = disk,
): Promise<NodeJS.ProcessEnv> {
  if (process.platform !== 'darwin') {
    return env;
  }
  const own = (env.PATH ?? '').split(':').filter(Boolean);
  const more = [...new Set(await macFolders(files))].filter(
    (folder) => isAbsolute(folder) && !own.includes(folder),
  );
  const there = await Promise.all(more.map((folder) => isFolder(files, folder)));
  return { ...env, PATH: [...own, ...more.filter((_, at) => there[at])].join(':') };
}
