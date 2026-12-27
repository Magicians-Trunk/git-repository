/**
 * The signature git puts on a commit when `commit.gpgsign` is on: made by the person's signer for
 * `gpg.format`, with `user.signingkey`, as git runs it. isomorphic-git takes the signer through
 * the `onSign` and `signingKey` of its `commit()`.
 */
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { disk } from '@magicians/filesystem/disk';
import type { SignCallback } from 'isomorphic-git';
import type { GitConfig } from './config.ts';
import type { Identity } from './identity.ts';
import { runProgram } from './program.ts';
import { toolEnvironment } from './tool-path.ts';

/** What `commit()` takes to sign a commit. */
export interface CommitSigning {
  /** Signs the commit's text with the signer, and gives the signature. */
  onSign: SignCallback;
  /** The key the signer signs with: `user.signingkey`, or the committer for gpg. */
  signingKey: string;
}

/** The signer of each `gpg.format`, and the config key that names another program for it. */
const SIGNERS = {
  openpgp: { program: 'gpg', key: 'gpg.openpgp.program' },
  x509: { program: 'gpgsm', key: 'gpg.x509.program' },
  ssh: { program: 'ssh-keygen', key: 'gpg.ssh.program' },
} as const;

/** Whether git knows `format` as a `gpg.format`. */
const isFormat = (format: string): format is keyof typeof SIGNERS => Object.hasOwn(SIGNERS, format);

/** The line gpg writes to its status when it made a signature. */
const SIG_CREATED = '[GNUPG:] SIG_CREATED ';

/**
 * The mode of the file of a key held in the config: only its owner reads and writes it, as git
 * makes the file.
 */
const KEY_FILE_MODE = 0o600;

/** The start of a `user.signingkey` that is an SSH key itself, not the path of its file. */
const SSH_KEY_TEXT = /^(key::|ssh-)/;

/** Fails with what the signer said, in words for the person. */
function failed(program: string, said: string): never {
  throw new Error(`${program} could not sign the commit: ${said}`);
}

/** Signs `payload` with gpg or gpgsm, as git runs them, with the key `key`. */
async function gpgSign(program: string, payload: string, key: string): Promise<string> {
  const ran = await runProgram(program, ['--status-fd=2', '-bsau', key], {
    input: payload,
    env: await toolEnvironment(),
  });
  if (!ran.ok || !ran.err.includes(SIG_CREATED)) {
    failed(program, ran.err);
  }
  return `${ran.out}\n`;
}

/**
 * Signs `payload` with ssh-keygen, as git runs it: with the key's file, or with the key itself held
 * in a file of its own, which the SSH agent's key of that name signs with. That file goes in a new
 * folder of the system's temporary folder, through the file layer's disk, and the folder goes after.
 * The folder's name is random, and its `mkdir` refuses a name already there.
 */
async function sshSign(program: string, payload: string, key: string): Promise<string> {
  const args = ['-Y', 'sign', '-n', 'git', '-f'];
  if (!SSH_KEY_TEXT.test(key)) {
    const ran = await runProgram(program, [...args, key], {
      input: payload,
      env: await toolEnvironment(),
    });
    return ran.ok ? `${ran.out}\n` : failed(program, ran.err);
  }
  const folder = join(tmpdir(), `git-signing-key-${randomUUID()}`);
  await disk.mkdir(folder);
  try {
    const file = join(folder, 'key.pub');
    await disk.writeFile(file, key.replace(/^key::/, ''), { mode: KEY_FILE_MODE });
    const ran = await runProgram(program, [...args, file, '-U'], {
      input: payload,
      env: await toolEnvironment(),
    });
    return ran.ok ? `${ran.out}\n` : failed(program, ran.err);
  } finally {
    await disk.rm(folder, { recursive: true, force: true });
  }
}

/**
 * How a commit by `committer` is signed, as git signs it when `commit.gpgsign` is on, or none
 * where it is off. Throws where git could not sign: a `gpg.format` it does not know, or an SSH
 * signature with no `user.signingkey`.
 */
export function signingOf(config: GitConfig, committer: Identity): CommitSigning | undefined {
  if (config.isOn('commit.gpgsign') !== true) {
    return undefined;
  }
  const format = config.get('gpg.format') ?? 'openpgp';
  if (!isFormat(format)) {
    throw new Error(`git does not know the gpg.format ${format}. Set openpgp, x509 or ssh.`);
  }
  const signer = SIGNERS[format];
  // gpg.program is the older name of the openpgp signer's program.
  const named = format === 'openpgp' ? config.get('gpg.program') : undefined;
  const program = config.get(signer.key) ?? named ?? signer.program;
  if (format === 'ssh') {
    const key = config.path('user.signingkey');
    if (key === undefined) {
      throw new Error('git signs commits with SSH, and has no key. Set user.signingkey.');
    }
    return {
      signingKey: key,
      onSign: async ({ payload }) => ({ signature: await sshSign(program, payload, key) }),
    };
  }
  // With no key named, gpg signs as the committer.
  const key = config.get('user.signingkey') ?? `${committer.name} <${committer.email}>`;
  return {
    signingKey: key,
    onSign: async ({ payload }) => ({ signature: await gpgSign(program, payload, key) }),
  };
}
