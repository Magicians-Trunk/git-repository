/**
 * The one way the packages that read and write git run a program: git itself, where only its merge
 * will do, and the signer that signs a commit. Tests fake this module, and the live checks run it.
 */
import { spawn } from 'node:child_process';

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
}

/** Runs `program` with `args`, and gives what it wrote, once it ends. */
export function runProgram(
  program: string,
  args: readonly string[],
  { cwd, env, input = '' }: ProgramOptions = {},
): Promise<ProgramRun> {
  return new Promise((done) => {
    const child = spawn(program, args, { cwd, env });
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
