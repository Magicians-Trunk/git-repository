import { join } from 'node:path';
import { describe, expect, it, vi } from 'vite-plus/test';
import { commitFiles, memory, memoryRepo, packRepo } from '@magicians/test-utils/test-disk';
import type { GitConfig } from './config.ts';
import { openRepository } from './repository.ts';
import { defaultLength, shortIds } from './short-id.ts';

vi.mock(
  'node:fs/promises',
  async () => (await import('@magicians/test-utils/test-disk')).memory.calls,
);

/** A config that sets `values`, and nothing else. */
const configOf = (values: Readonly<Record<string, string>> = {}): GitConfig => ({
  get: (key) => values[key],
  isOn: () => undefined,
  path: () => undefined,
});

/**
 * Gives the repository at `repo` one more pack index, of version 2, for `count` objects whose ids
 * all start with `ff`, so that no id of a test's own starts the same. Its pack is never read.
 */
function packIndexOf(repo: string, count: number): void {
  const fanout = 8;
  const ids = fanout + 256 * 4;
  const index = new Uint8Array(ids + count * (20 + 4 + 4) + 2 * 20);
  const view = new DataView(index.buffer);
  view.setUint32(0, 0xff_74_4f_63);
  view.setUint32(4, 2);
  view.setUint32(fanout + 255 * 4, count);
  for (let at = 0; at < count; at += 1) {
    index[ids + at * 20] = 0xff;
    view.setUint32(ids + at * 20 + 16, at);
  }
  memory.write(join(repo, '.git', 'objects', 'pack', 'pack-counted.idx'), index);
}

describe('defaultLength', () => {
  it.each([
    [0, 7],
    [1, 7],
    [16_383, 7],
    [16_384, 8],
    [65_536, 9],
    [1_000_000, 10],
  ])('gives %i objects ids of %i', (count, length) => {
    expect(defaultLength(count)).toBe(length);
  });
});

describe('shortIds', () => {
  it('shortens to 7 in a small repository, packed or not, and grows with the objects its packs hold', async () => {
    const repo = await memoryRepo();
    const oid = await commitFiles(repo, { 'two.ts': 'two\n' });
    const repository = (await openRepository(repo))!;
    expect(await (await shortIds(repository, configOf()))(oid)).toBe(oid.slice(0, 7));
    await packRepo(repo);
    expect(await (await shortIds(repository, configOf()))(oid)).toBe(oid.slice(0, 7));
    const counted = await memoryRepo();
    packIndexOf(counted, 20_000);
    const head = await commitFiles(counted, { 'two.ts': 'two\n' });
    const shorten = await shortIds(
      (await openRepository(counted))!,
      configOf({ 'core.abbrev': 'auto' }),
    );
    expect(await shorten(head)).toBe(head.slice(0, 8));
  });

  it('shortens to core.abbrev, within the lengths git allows', async () => {
    const repo = await memoryRepo();
    const oid = await commitFiles(repo, { 'two.ts': 'two\n' });
    const repository = (await openRepository(repo))!;
    const lengths = [];
    for (const abbrev of ['10', '2', '99', 'no']) {
      lengths.push(
        (await (await shortIds(repository, configOf({ 'core.abbrev': abbrev })))(oid)).length,
      );
    }
    expect(lengths).toEqual([10, 4, 40, 40]);
  });

  it('grows an id while another object starts the same', async () => {
    const repo = await memoryRepo();
    const oid = await commitFiles(repo, { 'two.ts': 'two\n' });
    const objects = join(repo, '.git', 'objects');
    const twin = `${oid.slice(0, 9)}${'0'.repeat(31)}`;
    memory.mkdir(join(objects, twin.slice(0, 2)));
    memory.write(join(objects, twin.slice(0, 2), twin.slice(2)), '');
    const shorten = await shortIds((await openRepository(repo))!, configOf());
    expect(await shorten(oid)).toBe(oid.slice(0, 10));
  });
});
