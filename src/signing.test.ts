import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vite-plus/test';
import type { GitConfig } from './config.ts';
import { runProgram } from './program.ts';
import type { ProgramRun } from './program.ts';
import { signingOf } from './signing.ts';

vi.mock('./program.ts', () => ({ runProgram: vi.fn<typeof runProgram>() }));
// The folders of the computer's own tools are no part of a test.
vi.mock('./tool-path.ts', () => ({ toolEnvironment: async () => ({ PATH: '/tools' }) }));

// The file layer's disk is in memory, with the system's temporary folder on it and nothing else, so
// no test touches the real disk.
const { disk } = await vi.hoisted(async () => {
  const { memoryFileSystem } = await import('@magicians/filesystem/memory');
  const { tmpdir: temporary } = await import('node:os');
  return { disk: memoryFileSystem({ [temporary()]: null }).promises };
});
vi.mock('@magicians/filesystem/disk', () => ({ disk }));

/** A made-up home folder. */
const HOME = '/person';

/**
 * A config that sets `values`, and nothing else, with git's reading of a boolean. `paths` gives a
 * key's path as git's reader takes it to the home folder, and each other key's path is its value.
 */
const configOf = (
  values: Readonly<Record<string, string>>,
  paths: Readonly<Record<string, string>> = {},
): GitConfig => ({
  get: (key) => values[key],
  isOn: (key) => (values[key] === undefined ? undefined : values[key] === 'true'),
  path: (key) => paths[key] ?? values[key],
});

const committer = { name: 'Person', email: 'person@example.com' };

/** The signer's next run gives `run`. Gives the program, arguments and stdin it got. */
function nextRun(run: ProgramRun) {
  vi.mocked(runProgram).mockResolvedValueOnce(run);
  return () => {
    const [program, args, options] = vi.mocked(runProgram).mock.calls.at(-1)!;
    expect(options?.env).toEqual({ PATH: '/tools' });
    return { program, args, input: options?.input };
  };
}

/** Signs `payload` with `config`'s signer. */
async function sign(config: GitConfig, payload = 'tree abc\n') {
  const signing = signingOf(config, committer)!;
  return { signingKey: signing.signingKey, ...(await signing.onSign({ payload, secretKey: '' })) };
}

const SIGNED_BY_GPG = {
  ok: true,
  out: '-----BEGIN PGP SIGNATURE-----',
  err: '[GNUPG:] SIG_CREATED D',
};

describe('signingOf', () => {
  it('signs nothing while commit.gpgsign is off or not set', () => {
    expect(signingOf(configOf({}), committer)).toBeUndefined();
    expect(signingOf(configOf({ 'commit.gpgsign': 'false' }), committer)).toBeUndefined();
  });

  it('signs with gpg as the committer, as git does with no signing key', async () => {
    const call = nextRun(SIGNED_BY_GPG);
    expect(await sign(configOf({ 'commit.gpgsign': 'true' }))).toEqual({
      signingKey: 'Person <person@example.com>',
      signature: '-----BEGIN PGP SIGNATURE-----\n',
    });
    expect(call()).toEqual({
      program: 'gpg',
      args: ['--status-fd=2', '-bsau', 'Person <person@example.com>'],
      input: 'tree abc\n',
    });
  });

  it('signs with the key and the program that the config names, gpgsm for x509', async () => {
    let call = nextRun(SIGNED_BY_GPG);
    await sign(
      configOf({ 'commit.gpgsign': 'true', 'gpg.program': 'gpg2', 'user.signingkey': 'ABC' }),
    );
    expect(call()).toMatchObject({ program: 'gpg2', args: ['--status-fd=2', '-bsau', 'ABC'] });
    call = nextRun(SIGNED_BY_GPG);
    await sign(configOf({ 'commit.gpgsign': 'true', 'gpg.format': 'x509' }));
    expect(call()).toMatchObject({ program: 'gpgsm' });
    call = nextRun(SIGNED_BY_GPG);
    await sign(
      configOf({ 'commit.gpgsign': 'true', 'gpg.format': 'x509', 'gpg.x509.program': 'sm' }),
    );
    expect(call()).toMatchObject({ program: 'sm' });
  });

  it('fails with what gpg said, where it made no signature', async () => {
    const config = configOf({ 'commit.gpgsign': 'true' });
    nextRun({ ok: false, out: '', err: 'gpg: no secret key' });
    await expect(sign(config)).rejects.toThrow('gpg could not sign the commit: gpg: no secret key');
    nextRun({ ok: true, out: 'not signed', err: 'gpg: something else' });
    await expect(sign(config)).rejects.toThrow(
      'gpg could not sign the commit: gpg: something else',
    );
  });

  it("signs with ssh-keygen and the key's file, from the home folder", async () => {
    const call = nextRun({ ok: true, out: '-----BEGIN SSH SIGNATURE-----', err: '' });
    const config = configOf(
      { 'commit.gpgsign': 'true', 'gpg.format': 'ssh' },
      { 'user.signingkey': join(HOME, '.ssh/id_ed25519.pub') },
    );
    expect(await sign(config)).toEqual({
      signingKey: join(HOME, '.ssh/id_ed25519.pub'),
      signature: '-----BEGIN SSH SIGNATURE-----\n',
    });
    expect(call()).toEqual({
      program: 'ssh-keygen',
      args: ['-Y', 'sign', '-n', 'git', '-f', join(HOME, '.ssh/id_ed25519.pub')],
      input: 'tree abc\n',
    });
  });

  it("signs with the agent's key that user.signingkey holds itself, from a folder it then removes", async () => {
    let held: { file: string; text: string; mode: number } | undefined;
    vi.mocked(runProgram).mockImplementationOnce(async (_program, args) => {
      const file = args[5]!;
      const { mode } = await disk.stat(file);
      held = { file, text: await disk.readFile(file, 'utf8'), mode: mode & 0o777 };
      return { ok: true, out: 'SSH SIGNATURE', err: '' };
    });
    const config = configOf({
      'commit.gpgsign': 'true',
      'gpg.format': 'ssh',
      'gpg.ssh.program': '/opt/ssh-keygen',
      'user.signingkey': 'key::ssh-ed25519 AAAA person',
    });
    expect((await sign(config)).signature).toBe('SSH SIGNATURE\n');
    expect(vi.mocked(runProgram).mock.calls.at(-1)![1].at(-1)).toBe('-U');
    expect(held!.text).toBe('ssh-ed25519 AAAA person');
    expect(held!.mode).toBe(0o600);
    expect(dirname(dirname(held!.file))).toBe(tmpdir());
    expect(await disk.readdir(tmpdir())).toEqual([]);
  });

  it('removes the folder of the key held in the config where ssh-keygen fails', async () => {
    nextRun({ ok: false, out: '', err: 'agent has no key' });
    const config = configOf({
      'commit.gpgsign': 'true',
      'gpg.format': 'ssh',
      'user.signingkey': 'ssh-ed25519 AAAA',
    });
    await expect(sign(config)).rejects.toThrow('ssh-keygen could not sign the commit');
    expect(await disk.readdir(tmpdir())).toEqual([]);
  });

  it('fails with what ssh-keygen said, with a file or with a key held in the config', async () => {
    const base = { 'commit.gpgsign': 'true', 'gpg.format': 'ssh' };
    nextRun({ ok: false, out: '', err: 'no such key' });
    await expect(sign(configOf({ ...base, 'user.signingkey': '/key' }))).rejects.toThrow(
      'ssh-keygen could not sign the commit: no such key',
    );
    nextRun({ ok: false, out: '', err: 'agent has no key' });
    await expect(
      sign(configOf({ ...base, 'user.signingkey': 'ssh-ed25519 AAAA' })),
    ).rejects.toThrow('ssh-keygen could not sign the commit: agent has no key');
  });

  it('says what to set, for an SSH signature with no key or a format git does not know', () => {
    expect(() =>
      signingOf(configOf({ 'commit.gpgsign': 'true', 'gpg.format': 'ssh' }), committer),
    ).toThrow('git signs commits with SSH, and has no key. Set user.signingkey.');
    expect(() =>
      signingOf(configOf({ 'commit.gpgsign': 'true', 'gpg.format': 'pgp' }), committer),
    ).toThrow('git does not know the gpg.format pgp. Set openpgp, x509 or ssh.');
  });
});
