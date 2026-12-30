/**
 * Where Windows has a program that a call names with no folder. Windows itself looks in the current
 * folder first, so a program in a folder that a person opens could run in place of theirs.
 */
import { win32 } from 'node:path';
import { disk } from '@magicians/filesystem/disk';
import type { FileCalls } from '@magicians/filesystem/file-calls';

/** The endings of the programs that Windows starts without a shell. */
const ENDINGS = ['.com', '.exe'];

/** The folders of an environment's `PATH`, whose name has any letter case. A folder with no full path is left out. */
function pathFolders(env: NodeJS.ProcessEnv): string[] {
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH');
  return (env[key ?? 'PATH'] ?? '')
    .split(win32.delimiter)
    .map((folder) => folder.replaceAll('"', ''))
    .filter((folder) => win32.isAbsolute(folder));
}

/**
 * The full path of a program on Windows, from the folders of `PATH` alone.
 *
 * @param name - The program's name, with or without its ending.
 * @param env - The environment that the program gets.
 * @param files - The computer's disk.
 * @returns The path, or none where no folder of `PATH` has the program.
 */
export async function programOnPath(
  name: string,
  env: NodeJS.ProcessEnv,
  files: Pick<FileCalls, 'stat'> = disk,
): Promise<string | undefined> {
  const hasEnding = ENDINGS.includes(win32.extname(name).toLowerCase());
  const names = hasEnding ? [name] : ENDINGS.map((ending) => `${name}${ending}`);
  for (const folder of pathFolders(env)) {
    for (const each of names) {
      const file = win32.join(folder, each);
      const isThere = await files.stat(file).then(
        (stats) => stats.isFile(),
        () => false,
      );
      if (isThere) {
        return file;
      }
    }
  }
  return undefined;
}
