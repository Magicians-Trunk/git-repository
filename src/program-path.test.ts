import type { FileCalls } from '@magicians/filesystem/file-calls';
import { memoryFileSystem } from '@magicians/filesystem/memory';
import { describe, expect, it } from 'vite-plus/test';
import { programOnPath } from './program-path.ts';

const { promises: memory } = memoryFileSystem({
  '/C:/Git/cmd/git.exe': '',
  '/C:/Tools/git.com': '',
  '/C:/Tools/gpg.v2.exe': '',
  '/repo/git.exe': '',
});
await memory.mkdir('/C:/Folder/git.exe', { recursive: true });

/** A disk of Windows: the disk in memory, with each path as Windows writes it. */
const files: Pick<FileCalls, 'stat'> = Object.assign(Object.create(memory), {
  stat: (path: string) => memory.stat(`/${path.replaceAll('\\', '/')}`),
});

describe('programOnPath', () => {
  it.each([
    [
      'the first folder that has it',
      'git',
      'C:\\None;C:\\Git\\cmd;C:\\Tools',
      'C:\\Git\\cmd\\git.exe',
    ],
    ['a name with its ending', 'git.exe', 'C:\\Tools;C:\\Git\\cmd', 'C:\\Git\\cmd\\git.exe'],
    ['a name with a dot', 'gpg.v2', 'C:\\Tools', 'C:\\Tools\\gpg.v2.exe'],
    ['a folder in quotes', 'git', '"C:\\Tools"', 'C:\\Tools\\git.com'],
    ['no folder of the name', 'git', 'C:\\Folder', undefined],
    ['nothing in the current folder', 'git', ';.;repo;C:repo', undefined],
  ])('finds %s', async (_, name, folders, found) => {
    expect(await programOnPath(name, { Path: folders }, files)).toBe(found);
  });

  it('finds nothing where the environment has no PATH', async () => {
    expect(await programOnPath('git', {}, files)).toBeUndefined();
  });
});
