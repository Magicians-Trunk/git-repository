/**
 * The one way the packages that read and write git run a program: git itself, where only its merge
 * will do, and the signer that signs a commit. Tests fake this module, and the live checks run it.
 */
import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { win32 } from 'node:path';
import { programOnPath } from './program-path.ts';

/** What one program gave back. */
export interface ProgramRun {
  /** Whether the program exited 0. */
  ok: boolean;
  /** What it wrote to stdout, without the newline at its end. */
  out: string;
  /** What it wrote to stderr, or why it could not run, without the newline at its end. */
  err: string;
}

/** Where a program runs, and what it reads. */
export interface ProgramOptions {
  /** The folder it runs in. */
  cwd?: string;
  /** Its environment. */
  env?: NodeJS.ProcessEnv;
  /** What it reads on stdin. */
  input?: string;
  /** Ends the program, and every process that it started, once it aborts. */
  signal?: AbortSignal | undefined;
}

/** How long a program has to end once a stop asks it to, before the run ends it outright. */
export const END_GRACE_MS = 3000;

/** Windows' own tool that ends a process and every process it started. */
const TASKKILL = 'C:\\Windows\\System32\\taskkill.exe';

/**
 * Sends a signal to a program and every process that it started: its process group, which it leads.
 * Windows has no process groups, so there `taskkill` ends the whole tree at once.
 */
function signalTree(pid: number, signal: NodeJS.Signals) {
  if (process.platform === 'win32') {
    spawn(TASKKILL, ['/pid', String(pid), '/T', '/F']).on('error', () => undefined);
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch {
    // Each process of the group has ended.
  }
}

/**
 * Ends a program that runs once `signal` aborts: it asks, and after a grace it ends outright what is
 * left, such as a hook that takes no notice. Then nothing it left holds the output open.
 */
function endOnStop(child: ChildProcessWithoutNullStreams, signal: AbortSignal) {
  let ending: ReturnType<typeof setTimeout> | undefined;
  const end = () => {
    const { pid } = child;
    // A program that never started has no process to end, and its 'error' settles the run.
    if (pid === undefined) {
      return;
    }
    signalTree(pid, 'SIGTERM');
    ending = setTimeout(() => {
      signalTree(pid, 'SIGKILL');
      child.stdout.destroy();
      child.stderr.destroy();
    }, END_GRACE_MS);
  };
  signal.addEventListener('abort', end, { once: true });
  child.on('close', () => {
    clearTimeout(ending);
    signal.removeEventListener('abort', end);
  });
}

/** What a program that a stop kept from its start gives. */
const NOT_RUN: ProgramRun = { ok: false, out: '', err: '' };

/**
 * Runs `program` with `args`, and gives what it wrote, once it ends. One that a stop ended is not
 * `ok`. With a `signal`, it leads a process group of its own, which the stop ends whole. On Windows, a
 * program with no folder in its name comes from the folders of `PATH`, and never from the current folder.
 */
export async function runProgram(
  program: string,
  args: readonly string[],
  options: ProgramOptions = {},
): Promise<ProgramRun> {
  const { env = process.env, signal } = options;
  const isStopped = () => signal?.aborted === true;
  if (isStopped()) {
    return NOT_RUN;
  }
  if (process.platform !== 'win32' || win32.basename(program) !== program) {
    return await started(program, args, options);
  }
  const found = await programOnPath(program, env);
  if (isStopped()) {
    return NOT_RUN;
  }
  return found === undefined
    ? { ok: false, out: '', err: `${program} is in no folder of PATH.` }
    : await started(found, args, options);
}

/** Starts a program, and gives what it wrote, once it ends. */
function started(
  program: string,
  args: readonly string[],
  { cwd, env, input = '', signal }: ProgramOptions,
): Promise<ProgramRun> {
  return new Promise((done) => {
    const detached = signal !== undefined && process.platform !== 'win32';
    const child = spawn(program, args, { cwd, env, detached });
    if (signal !== undefined) {
      endOnStop(child, signal);
    }
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', (error) => done({ ok: false, out: '', err: error.message }));
    child.on('close', (code) =>
      done({
        ok: code === 0,
        out: Buffer.concat(out).toString('utf8').trimEnd(),
        err: Buffer.concat(err).toString('utf8').trimEnd(),
      }),
    );
    // A program that reads no stdin may close it first.
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
  });
}
