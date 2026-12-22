/** What git's index holds for a file: its bytes as staged, or nothing when git does not track it. */
import { readBlob, STAGE, walk } from 'isomorphic-git';
import { at } from './repository.ts';
import type { WalkerEntry } from 'isomorphic-git';
import type { Repository } from './repository.ts';

/**
 * What the walk to `inside` takes from the index at `filepath`: the id of `entry` there, nothing in
 * a folder on the way, and `null` for any other path, which the walk goes no further into.
 */
function idOnTheWay(
  inside: string,
  filepath: string,
  entry: WalkerEntry | null | undefined,
): Promise<string> | undefined | null {
  if (filepath === inside) {
    return entry?.oid();
  }
  return filepath === '.' || inside.startsWith(`${filepath}/`) ? undefined : null;
}

/**
 * The id of what the index holds at `inside`, a path from the top, or none when git does not
 * track it. The walk goes down only the folders on the way to the path. isomorphic-git types what a
 * walk gives as `any`. It is a list of ids here: the walk's default reduce keeps only the defined
 * values, and only the path itself gives an id.
 */
async function stagedId(repository: Repository, inside: string): Promise<string | undefined> {
  const [oid]: string[] = await walk({
    ...at(repository),
    trees: [STAGE()],
    map: async (filepath, [entry]) => idOnTheWay(inside, filepath, entry),
  });
  return oid;
}

/**
 * The bytes git's index holds for `inside`, a path from the repository's top, or none when git
 * does not track it. Fails with isomorphic-git's reason when the index or the bytes cannot be read.
 */
export async function stagedBytes(
  repository: Repository,
  inside: string,
): Promise<Uint8Array | undefined> {
  const oid = await stagedId(repository, inside);
  return oid === undefined ? undefined : (await readBlob({ ...at(repository), oid })).blob;
}
