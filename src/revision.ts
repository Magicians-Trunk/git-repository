/**
 * The commit a revision names, as git reads one: a branch, a tag, a remote branch, a commit's whole
 * or shortened id, and steps back from any of them.
 */
import { expandOid, readCommit, resolveRef } from 'isomorphic-git';
import { at } from './repository.ts';
import type { Repository } from './repository.ts';

/**
 * The steps back at the end of a revision as git reads one, after its name: each `~N` (the Nth
 * first parent back) or `^N` (the Nth parent), N being 1 when left out. Every text has them at its
 * end, if only none.
 */
const STEPS = /(?:[~^]\d*)*$/;
const STEP = /([~^])(\d*)/g;

/** The commit a branch, a tag, a remote branch, or a commit's whole or shortened id names. */
async function namedCommit(repository: Repository, name: string): Promise<string> {
  const oid = await resolveRef({ ...at(repository), ref: name }).catch(() =>
    expandOid({ ...at(repository), oid: name }),
  );
  return (await readCommit({ ...at(repository), oid })).oid;
}

/**
 * The commit `revision` names, such as `main`, `origin/main`, a commit's id, or `main~2`. Throws
 * where it names none.
 */
export async function commitOf(repository: Repository, revision: string): Promise<string> {
  const stepsFrom = revision.search(STEPS);
  const [name, steps] = [revision.slice(0, stepsFrom), revision.slice(stepsFrom)];
  let oid = await namedCommit(repository, name);
  for (const [, kind, count] of steps.matchAll(STEP)) {
    const times = count === '' ? 1 : Number(count);
    const back = kind === '~' ? times : Math.min(times, 1);
    for (let step = 0; step < back; step += 1) {
      const { parent } = (await readCommit({ ...at(repository), oid })).commit;
      const next = parent[kind === '~' ? 0 : times - 1];
      if (next === undefined) {
        throw new Error(`${revision} names no commit.`);
      }
      oid = next;
    }
  }
  return oid;
}
