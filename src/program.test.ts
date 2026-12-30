import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { END_GRACE_MS, runProgram } from './program.ts';

/** A program that runs: its streams, and what it read on stdin once it closes. */
class FakeChild extends EventEmitter {
  pid: number | undefined = 41;
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
}

let child = new FakeChild();
const spawn = vi.hoisted(() =>
  vi.fn<(program: string, args: readonly string[], options: object) => FakeChild>(),
);
vi.mock('node:child_process', () => ({ spawn }));
const stat = vi.hoisted(() => vi.fn<(path: string) => Promise<{ isFile: () => boolean }>>());
vi.mock('@magicians/filesystem/disk', () => ({ disk: { stat } }));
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
    expect(spawn).toHaveBeenCalledWith('gpg', ['-bsau', 'key'], {
      cwd: '/repo',
      env: { A: 'b' },
      detached: false,
    });
    expect(readIn(child)).toBe('payload');
  });

  it('says a program failed by its exit, and gives it no stdin unless asked', async () => {
    const running = runProgram('git', ['merge']);
    child.emit('close', 1);
    expect(await running).toEqual({ ok: false, out: '', err: '' });
    expect(spawn).toHaveBeenCalledWith('git', ['merge'], {
      cwd: undefined,
      env: undefined,
      detached: false,
    });
    expect(readIn(child)).toBeUndefined();
  });

  it('says why a program could not start, and minds no stdin that it closed', async () => {
    const running = runProgram('no-such-program', []);
    child.stdin.emit('error', new Error('EPIPE'));
    child.emit('error', new Error('spawn no-such-program ENOENT'));
    expect(await running).toEqual({ ok: false, out: '', err: 'spawn no-such-program ENOENT' });
  });
});

const system = Object.getOwnPropertyDescriptor(process, 'platform')!;

describe('the stop of a program', () => {
  const kill = vi.spyOn(process, 'kill');
  let stop = new AbortController();

  beforeEach(() => {
    vi.useFakeTimers();
    stop = new AbortController();
    kill.mockReturnValue(true);
    Object.defineProperty(process, 'platform', { ...system, value: 'linux' });
  });

  afterEach(() => {
    vi.useRealTimers();
    kill.mockReset();
    Object.defineProperty(process, 'platform', system);
  });

  const run = (program = 'git') => runProgram(program, ['commit'], { signal: stop.signal });

  it('asks the program and every process that it started to end', async () => {
    const running = run();
    expect(spawn.mock.lastCall![2]).toMatchObject({ detached: true });
    stop.abort();
    expect(kill.mock.calls).toEqual([[-41, 'SIGTERM']]);
    child.emit('close', null);
    expect(await running).toEqual({ ok: false, out: '', err: '' });
    vi.advanceTimersByTime(END_GRACE_MS);
    expect(kill).toHaveBeenCalledTimes(1);
  });

  it('ends outright what takes no notice, and lets go of its output', async () => {
    void run();
    stop.abort();
    kill.mockImplementation(() => {
      throw new Error('ESRCH');
    });
    vi.advanceTimersByTime(END_GRACE_MS);
    expect(kill).toHaveBeenLastCalledWith(-41, 'SIGKILL');
    expect([child.stdout.destroyed, child.stderr.destroyed]).toEqual([true, true]);
  });

  it('ends the whole tree on Windows', () => {
    Object.defineProperty(process, 'platform', { ...system, value: 'win32' });
    void run('C:\\Git\\git.exe');
    expect(spawn.mock.lastCall![2]).toMatchObject({ detached: false });
    stop.abort();
    expect(spawn.mock.lastCall!.slice(1)).toEqual([['/pid', '41', '/T', '/F']]);
    child.emit('error', new Error('ENOENT'));
    expect(kill).not.toHaveBeenCalled();
  });

  it('starts nothing after a stop, and ends no program that never started', async () => {
    child.pid = undefined;
    void run();
    stop.abort();
    expect(kill).not.toHaveBeenCalled();
    spawn.mockClear();
    expect(await run()).toEqual({ ok: false, out: '', err: '' });
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe('a program on Windows', () => {
  const git = 'C:\\Git\\git.exe';

  beforeEach(() => {
    Object.defineProperty(process, 'platform', { ...system, value: 'win32' });
    stat.mockImplementation(async (path) => {
      if (path !== git) {
        throw new Error('ENOENT');
      }
      return { isFile: () => true };
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    stat.mockReset();
    Object.defineProperty(process, 'platform', system);
  });

  it('starts by its full path from PATH, never by its name', async () => {
    spawn.mockImplementationOnce(() => {
      queueMicrotask(() => child.emit('close', 0));
      return child;
    });
    expect(
      await runProgram('git', ['status'], { cwd: 'C:\\repo', env: { Path: 'C:\\Git' } }),
    ).toEqual({ ok: true, out: '', err: '' });
    expect(spawn.mock.calls.map(([program]) => program)).toEqual([git]);
  });

  it('starts nothing where no folder of the PATH of this process has it', async () => {
    vi.stubEnv('PATH', 'C:\\Empty');
    expect(await runProgram('git', [])).toEqual({
      ok: false,
      out: '',
      err: 'git is in no folder of PATH.',
    });
    expect(spawn).not.toHaveBeenCalled();
  });

  it('starts nothing where a stop comes in the search', async () => {
    const stop = new AbortController();
    const running = runProgram('git', [], { env: { PATH: 'C:\\Git' }, signal: stop.signal });
    stop.abort();
    expect(await running).toEqual({ ok: false, out: '', err: '' });
    expect(spawn).not.toHaveBeenCalled();
  });
});
