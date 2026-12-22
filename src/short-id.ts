/**
 * A commit's short id, as git shortens one: to `core.abbrev` characters, or by default to a length
 * that grows with how many objects the repository's packs hold, then longer where another object
 * starts the same.
 */
import { join } from 'node:path';
import { expandOid } from 'isomorphic-git';
import type { GitConfig } from './config.ts';
import { at } from './repository.ts';
import type { Repository } from './repository.ts';

/** The shortest id git gives by default, the shortest `core.abbrev` can ask, and a whole one. */
const SHORTEST = 7;
const SHORTEST_ASKED = 4;
const WHOLE = 40;

/** Where a pack index of version 2 holds how many objects its pack has: the fanout's last entry. */
const COUNT_AT = 8 + 255 * 4;

/** How many objects the packs of `repository` hold, as git counts them for the length. */
async function packedCount(repository: Repository): Promise<number> {
  const calls = repository.fs.promises;
  const packs = join(repository.common, 'objects', 'pack');
  const names: string[] = await calls.readdir(packs);
  let count = 0;
  for (const name of names.filter((each) => each.endsWith('.idx'))) {
    const index: Uint8Array = await calls.readFile(join(packs, name));
    count += new DataView(index.buffer, index.byteOffset).getUint32(COUNT_AT);
  }
  return count;
}

/**
 * The length git starts a short id at for `count` objects: half the bits that count needs, rounded
 * up, as hex digits, and never under 7.
 */
export const defaultLength = (count: number): number =>
  Math.max(SHORTEST, Math.ceil((Math.floor(Math.log2(count)) + 1) / 2));

/** The length git starts a short id at in `repository`, by `core.abbrev` or by its packs. */
async function startLength(repository: Repository, config: GitConfig): Promise<number> {
  const set = config.get('core.abbrev');
  if (set === undefined || set === 'auto') {
    return defaultLength(await packedCount(repository));
  }
  if (['no', 'false', 'off'].includes(set.toLowerCase())) {
    return WHOLE;
  }
  return Math.min(WHOLE, Math.max(SHORTEST_ASKED, Number(set)));
}

/**
 * Gives the short id of a whole commit id, `oid`, as git shortens it in one repository. The id
 * grows past the repository's length while another object starts the same.
 */
export type IdShortener = (oid: string) => Promise<string>;

/** Whether `short` names one object alone in `repository`. */
const unique = (repository: Repository, short: string) =>
  expandOid({ ...at(repository), oid: short }).then(
    () => true,
    () => false,
  );

/**
 * A shortener of `repository`'s ids, as git shortens them, which works out the length once: each
 * id grows past it while another object starts the same.
 */
export async function shortIds(repository: Repository, config: GitConfig): Promise<IdShortener> {
  const length = await startLength(repository, config);
  return async (oid) => {
    let short = oid.slice(0, length);
    while (short.length < WHOLE && !(await unique(repository, short))) {
      short = oid.slice(0, short.length + 1);
    }
    return short;
  };
}
