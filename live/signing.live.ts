/**
 * The signer boundary with real programs: a commit that isomorphic-git makes with `signingOf`'s
 * signer, ssh-keygen on a key of the check's own, is one that git itself verifies. The tests fake
 * the signer (`src/program.ts`), so only this check shows that git agrees. No test reads it:
 * `vp run live:check` runs it, by the package's own `vitest.live.config.ts`.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commit, setConfig } from 'isomorphic-git';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { readConfig } from '../src/config.ts';
import { commitFiles, initRepo } from '@magicians/test-utils/disk-repos';
import { identitiesOf } from '../src/identity.ts';
import { at, openRepository } from '../src/repository.ts';
import { diskFileSystem } from '@magicians/filesystem/disk';
import { signingOf } from '../src/signing.ts';

let scratch: string | undefined;

afterEach(() => {
  vi.unstubAllEnvs();
  if (scratch !== undefined) {
    rmSync(scratch, { recursive: true, force: true });
  }
  scratch = undefined;
});

describe('the signer, with the real ssh-keygen and git', () => {
  it('signs a commit with an SSH key, as git verifies it', async () => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'git-repository-live-')));
    // A home of the check's own, so neither git nor the reader sees the person's config.
    vi.stubEnv('HOME', scratch);
    vi.stubEnv('XDG_CONFIG_HOME', join(scratch, '.config'));
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
    const key = join(scratch, 'key');
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'test', '-f', key]);
    const signers = join(scratch, 'allowed-signers');
    writeFileSync(signers, `test@example.com ${readFileSync(`${key}.pub`, 'utf8')}`);
    const repo = join(scratch, 'repo');
    await initRepo(repo);
    await commitFiles(repo, { 'one.txt': 'one\n' }, 'one');
    const settings = {
      'user.name': 'Test',
      'user.email': 'test@example.com',
      'commit.gpgsign': 'true',
      'gpg.format': 'ssh',
      'user.signingkey': key,
      'gpg.ssh.allowedSignersFile': signers,
    };
    for (const [path, value] of Object.entries(settings)) {
      await setConfig({ fs: diskFileSystem, dir: repo, path, value });
    }
    const repository = (await openRepository(repo))!;
    const config = await readConfig(repository);
    const { author, committer } = identitiesOf(config);
    const signing = signingOf(config, committer);
    const signed = await commit({
      ...at(repository),
      message: 'signed',
      author,
      committer,
      ...signing,
    });
    const verified = execFileSync('git', ['-C', repo, 'verify-commit', '--raw', signed], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(verified).toBe('');
    const shown = execFileSync('git', ['-C', repo, 'log', '-1', '--format=%G?', signed], {
      encoding: 'utf8',
    });
    expect(shown.trim()).toBe('G');
  });
});
