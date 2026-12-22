/** The disk in memory of a test file, as the calls that a repository goes through. */
import { memory } from '@magicians/test-utils/test-disk';
import type { FsCalls } from '../src/repository.ts';

/**
 * The calls of the disk in memory, with the text that `realpath` gives. memfs types it as text or
 * bytes, since node's own takes an option for bytes.
 */
export const memoryCalls = {
  ...memory.calls,
  realpath: async (path: string) => String(await memory.calls.realpath(path)),
} satisfies FsCalls;
