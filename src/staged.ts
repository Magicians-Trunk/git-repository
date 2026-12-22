/** What git's index holds for a file: its bytes as staged, or nothing when git does not track it. */
import { readBlob, STAGE, walk } from 'isomorphic-git';
import { at } from './repository.ts';
import type { Repository } from './repository.ts';

/**
 * The id of what the index holds at `inside`, a path from the top, or none when git does not
 * track it. The walk goes down only the folders on the way to the path.
 */
async function stagedId(repository: Repository, inside: string): Promise<string | undefined> {
  const found: unknown[] = await walk({
    ...at(repository),
    trees: [STAGE()],
    map: async (filepath, [entry]) => {
      if (filepath === inside) {
        return entry?.oid();
      }
      return filepath === '.' || inside.startsWith(`${filepath}/`) ? undefined : null;
    },
  });
  return found.find((oid): oid is string => typeof oid === 'string');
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
