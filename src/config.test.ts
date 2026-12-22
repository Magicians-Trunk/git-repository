import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { resolveRef } from 'isomorphic-git';
import { fs, linkedWorktree, memory, memoryRepo, write } from '@magicians/test-utils/test-disk';
import { readConfig } from './config.ts';
import { parseConfig } from './config-text.ts';
import { openRepository } from './repository.ts';

vi.mock(
  'node:fs/promises',
  async () => (await import('@magicians/test-utils/test-disk')).memory.calls,
);

afterEach(() => {
  vi.unstubAllEnvs();
});

/** A home folder of its own, with no git config and no system config, for the rest of the test. */
function newHome(): string {
  const home = memory.folder();
  vi.stubEnv('HOME', home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
  vi.stubEnv('GIT_CONFIG_SYSTEM', join(home, 'system-gitconfig'));
  return home;
}

/** The config of the repository at `folder`. */
const configAt = async (folder: string) => readConfig((await openRepository(folder))!);

describe('parseConfig', () => {
  it('reads sections, subsections, quotes, escapes, comments and lines that go on', () => {
    const text = [
      '# a comment',
      '[User]',
      '\tName = "  A  Person " ; a comment',
      '\temail=a@example.com   # another',
      '[merge "Scriv\\"x"]',
      '\tdriver = run \\',
      'on\\tnext',
      '\tbare',
      '[core.Sub]',
      '\tgone = one\\qtwo',
      '; last',
      '',
    ].join('\r\n');
    expect(parseConfig(text)).toEqual([
      { section: 'user', name: 'name', value: '  A  Person ' },
      { section: 'user', name: 'email', value: 'a@example.com' },
      { section: 'merge', subsection: 'Scriv"x', name: 'driver', value: 'run on\tnext' },
      { section: 'merge', subsection: 'Scriv"x', name: 'bare' },
      { section: 'core', subsection: 'sub', name: 'gone', value: 'onetwo' },
    ]);
  });

  it('keeps the inner spaces of a value, and takes a key with no section', () => {
    expect(parseConfig('a = one  two\nb\n[c "d"')).toEqual([
      { section: '', name: 'a', value: 'one  two' },
      { section: '', name: 'b' },
    ]);
  });
});

describe('readConfig', () => {
  it("reads the system's file, the XDG one and the home folder's .gitconfig, then the repository's own, the last one winning", async () => {
    const home = newHome();
    write(
      home,
      'system-gitconfig',
      '[a]\n\tone = system\n\ttwo = system\n\tthree = system\n\tfour = system\n',
    );
    write(home, '.config/git/config', '[a]\n\ttwo = xdg\n\tthree = xdg\n\tfour = xdg\n');
    write(home, '.gitconfig', '[a]\n\tthree = home\n\tfour = home\n');
    const config = await configAt(await memoryRepo(undefined, { 'a.four': 'own' }));
    expect(['a.one', 'a.two', 'a.three', 'a.four', 'a.five'].map((key) => config.get(key))).toEqual(
      ['system', 'xdg', 'home', 'own', undefined],
    );
  });

  it('takes the XDG folder in the home folder while XDG_CONFIG_HOME is empty', async () => {
    const home = newHome();
    vi.stubEnv('XDG_CONFIG_HOME', '');
    write(home, '.config/git/config', '[a]\n\tone = xdg\n');
    expect((await configAt(await memoryRepo())).get('a.one')).toBe('xdg');
  });

  it('reads the files that GIT_CONFIG_GLOBAL names, and no system file with GIT_CONFIG_NOSYSTEM', async () => {
    const home = newHome();
    write(home, 'system-gitconfig', '[a]\n\tone = system\n');
    write(home, '.gitconfig', '[a]\n\ttwo = home\n');
    write(home, 'other', '[a]\n\tthree = other\n');
    vi.stubEnv('GIT_CONFIG_GLOBAL', join(home, 'other'));
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', 'true');
    const config = await configAt(await memoryRepo());
    expect(['a.one', 'a.two', 'a.three'].map((key) => config.get(key))).toEqual([
      undefined,
      undefined,
      'other',
    ]);
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', 'false');
    expect((await configAt(await memoryRepo())).get('a.one')).toBe('system');
  });

  it('reads the files that include.path names, from home or beside the file, in their place', async () => {
    const home = newHome();
    write(home, '.gitconfig', '[include]\n\tpath = ~/more\n[a]\n\ttwo = after\n');
    write(home, 'more', '[a]\n\tone = more\n\ttwo = more\n[include]\n\tpath = deeper\n');
    write(home, 'deeper', '[a]\n\tthree = deeper\n');
    const config = await configAt(await memoryRepo());
    expect(['a.one', 'a.two', 'a.three'].map((key) => config.get(key))).toEqual([
      'more',
      'after',
      'deeper',
    ]);
  });

  it('stops an include that goes on and on, as git does', async () => {
    const home = newHome();
    write(home, '.gitconfig', '[include]\n\tpath = .gitconfig\n[a]\n\tone = home\n');
    expect((await configAt(await memoryRepo())).get('a.one')).toBe('home');
  });

  it('reads the files that includeIf gitdir: names, for the repository whose git folder matches', async () => {
    const home = newHome();
    const repo = await memoryRepo();
    const folder = repo.split('/')[1];
    write(
      home,
      '.gitconfig',
      [
        `[includeIf "gitdir:/${folder}/"]`,
        '\tpath = ~/work',
        '[includeIf "gitdir/i:REPO/.GIT"]',
        '\tpath = ~/any-case',
        '[includeIf "gitdir:./elsewhere/"]',
        '\tpath = ~/beside',
        '[includeIf "onbranch:main"]',
        '\tpath = ~/branch',
        '[includeIf]',
        '\tpath = ~/branch',
        '[include]',
        '\tnopath = ~/branch',
        '\tpath',
        '',
      ].join('\n'),
    );
    write(home, 'work', '[a]\n\tone = work\n');
    write(home, 'any-case', '[a]\n\ttwo = any-case\n');
    write(home, 'beside', '[a]\n\tthree = beside\n');
    write(home, 'branch', '[a]\n\tfour = branch\n');
    const config = await configAt(repo);
    expect(['a.one', 'a.two', 'a.three', 'a.four'].map((key) => config.get(key))).toEqual([
      'work',
      'any-case',
      undefined,
      undefined,
    ]);
  });

  it("matches includeIf gitdir: against a linked worktree's own git folder", async () => {
    const home = newHome();
    const repo = await memoryRepo();
    const worktree = await linkedWorktree(
      repo,
      'feature',
      await resolveRef({ fs, dir: repo, ref: 'main' }),
    );
    write(home, '.gitconfig', '[includeIf "gitdir:worktrees/feature"]\n\tpath = ~/feature\n');
    write(home, 'feature', '[a]\n\tone = feature\n');
    expect((await configAt(worktree)).get('a.one')).toBe('feature');
    expect((await configAt(repo)).get('a.one')).toBeUndefined();
  });

  it('compares a key by its section and name in any case, and its subsection as it is', async () => {
    newHome();
    const config = await configAt(
      await memoryRepo(undefined, { 'merge.Scrivx.driver': 'run', 'core.bare': 'false' }),
    );
    expect(config.get('MERGE.Scrivx.DRIVER')).toBe('run');
    expect(config.get('merge.scrivx.driver')).toBeUndefined();
  });

  it('reads a boolean as git does, and a key with no = as true', async () => {
    const home = newHome();
    write(home, '.gitconfig', '[b]\n\tbare\n\tyes = Yes\n\toff = off\n\tnone =\n\tnumber = 2\n');
    const config = await configAt(await memoryRepo());
    expect(
      ['b.bare', 'b.yes', 'b.off', 'b.none', 'b.number', 'b.unset'].map((key) => config.isOn(key)),
    ).toEqual([true, true, false, false, true, undefined]);
    expect(config.get('b.bare')).toBe('true');
  });

  it("gives a path in git's form for the home folder as a path in the home folder", async () => {
    const home = newHome();
    write(home, '.gitconfig', '[core]\n\texcludesFile = ~/ignore\n\tother = /a/b\n');
    const config = await configAt(await memoryRepo());
    expect([
      config.path('core.excludesFile'),
      config.path('core.other'),
      config.path('x.y'),
    ]).toEqual([join(home, 'ignore'), '/a/b', undefined]);
  });
});
