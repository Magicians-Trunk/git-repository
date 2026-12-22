import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { runProgram } from './program.ts';

/** A program that runs: its streams, and what it read on stdin once it closes. */
class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
}

let child = new FakeChild();
const spawn = vi.hoisted(() =>
  vi.fn<(program: string, args: readonly string[], options: object) => FakeChild>(),
);
vi.mock('node:child_process', () => ({ spawn }));
spawn.mockImplementation(() => child);

afterEach(() => {
  child = new FakeChild();
  spawn.mockClear();
});

/** What the program read on stdin. */
const readIn = (from: FakeChild) => from.stdin.read()?.toString('utf8');

describe('runProgram', () => {
  it('runs a program in a folder with an environment, gives it stdin, and gives what it wrote', async () => {
    const running = runProgram('gpg', ['-bsau', 'key'], {
      cwd: '/repo',
      env: { A: 'b' },
      input: 'payload',
    });
    child.stdout.write('signature\n');
    child.stderr.write('[GNUPG:] SIG_CREATED\n');
    child.emit('close', 0);
    expect(await running).toEqual({ ok: true, out: 'signature', err: '[GNUPG:] SIG_CREATED' });
    expect(spawn).toHaveBeenCalledWith('gpg', ['-bsau', 'key'], { cwd: '/repo', env: { A: 'b' } });
    expect(readIn(child)).toBe('payload');
  });

  it('says a program failed by its exit, and gives it no stdin unless asked', async () => {
    const running = runProgram('git', ['merge']);
    child.emit('close', 1);
    expect(await running).toEqual({ ok: false, out: '', err: '' });
    expect(spawn).toHaveBeenCalledWith('git', ['merge'], { cwd: undefined, env: undefined });
    expect(readIn(child)).toBeUndefined();
  });

  it('says why a program could not start, and minds no stdin that it closed', async () => {
    const running = runProgram('no-such-program', []);
    child.stdin.emit('error', new Error('EPIPE'));
    child.emit('error', new Error('spawn no-such-program ENOENT'));
    expect(await running).toEqual({ ok: false, out: '', err: 'spawn no-such-program ENOENT' });
  });
});
