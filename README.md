# @magicians/git-repository

Opens the git repository that a folder is in, for isomorphic-git, and reads it as git does. It finds linked worktrees, and reads git's whole config, its excludes, revisions and short ids. It finds who a commit is by, and signs a commit as git does. Use it in a package that reads or writes git repositories with isomorphic-git. scriv-tools uses it.

## Install @magicians/git-repository

Install the package from npm, with isomorphic-git beside it:

```
pnpm add @magicians/git-repository isomorphic-git
```

## Concepts

This page uses these terms:

* Repository - a git repository, open for isomorphic-git: its top, its git folder, the shared git folder, and the file system that isomorphic-git goes through.
* Top - the top folder of a worktree, at its real place, as git gives it.
* Git folder - the folder where git keeps a worktree's own data, such as HEAD and the index. In a plain repository, it is `.git`.
* Linked worktree - a worktree that `git worktree add` makes. Its `.git` is a file that names its own git folder.
* Shared git folder - the git folder that all the worktrees of a repository share, with their objects, branches and config. A linked worktree's git folder names it in its `commondir` file.
* Revision - a name of a commit, as git reads one: a branch, a tag, a remote branch, a whole or short commit id, and steps back from any of them, such as `main~2`.
* Config - git's settings for a repository: the system's file, the person's own files, then the repository's own file, with the files that each one includes. A later value wins.
* Excludes - the rules of what git leaves out of a worktree: the person's own excludes file, the git folder's `info/exclude`, and each `.gitignore`.
* Short id - a commit id as git shortens it, by `core.abbrev` or by the size of the repository.
* Signer - the program that signs a commit when `commit.gpgsign` is on: gpg, gpgsm or ssh-keygen, by `gpg.format`.

## What it holds

Each part is an export of the package. The [reference](https://magicianstrunk.org/git-repository/reference/api) gives each export, from its TSDoc.

* `@magicians/git-repository` - `openRepository`, which opens the repository a folder is in, or gives none outside one. `at` gives what each isomorphic-git call takes to find the repository. `worktreeTop` gives the top of the worktree a folder is in. A repository goes through the disk, or through the file system that a caller gives. `FsCalls` is the type of its calls, which are the calls of `@magicians/filesystem`. In a linked worktree, the repository's file system takes each shared path to the shared git folder, as git does.
* `@magicians/git-repository/revision` - `commitOf`, the commit that a revision names. It throws where the revision names none.
* `@magicians/git-repository/config` - `readConfig`, a repository's whole config, as git reads it. Its `get`, `isOn` and `path` read one key. Writes go to the repository's own file, through isomorphic-git.
* `@magicians/git-repository/excludes` - `isExcluded`, whether git leaves a file out of a worktree. `entryExclusions` gives the same check for each entry of a walk, and reads each rules file once.
* `@magicians/git-repository/worktree-status` - `worktreeStatus`, the status of each file of a worktree against HEAD and the index, as isomorphic-git's `statusMatrix` gives it. It never goes into a folder that git leaves out and that holds no tracked file. It gives no file of another repository inside the worktree, such as a clone, unless this one tracks a file in there. It reads the content of each racily clean file, as git does.
* `@magicians/git-repository/staged` - `stagedBytes`, the bytes that git's index holds for a file, or none where git does not track it.
* `@magicians/git-repository/short-id` - `shortIds`, which gives an `IdShortener` of a repository. That function shortens the repository's commit ids as git does.
* `@magicians/git-repository/identity` - `identitiesOf`, the author and the committer of a commit, as git finds them: from git's environment variables, then the config, then `EMAIL`. It throws a `NoIdentityError` where git has no name or email to commit with.
* `@magicians/git-repository/signing` - `signingOf`, what isomorphic-git's `commit()` takes to sign a commit as git does, or none where `commit.gpgsign` is off.
* `@magicians/git-repository/environment` - `gitEnvironment`, the environment for a git command in another repository: the process's own, without the variables that tie git to one repository, and with messages in English.
* `@magicians/git-repository/program` - `runProgram`, the one way the package runs a program, such as a signer. It gives what the program wrote, once it ends. On Windows, it finds a program by its name in the folders of `PATH` alone, and never in the current folder. Its `signal` stops the program and every process that the program started. Tests fake this export.
* `@magicians/git-repository/tool-path` - `toolEnvironment`, an environment whose `PATH` finds the tools of git's hooks, filters and signer. On a Mac it adds the folders of `/etc/paths`, `/etc/paths.d` and Homebrew that exist. It reads no shell profile.

## Read a repository

The file `status.ts` prints the short id of HEAD, then each file that is not as HEAD and the index have it:

```
import { openRepository } from '@magicians/git-repository';
import { readConfig } from '@magicians/git-repository/config';
import { commitOf } from '@magicians/git-repository/revision';
import { shortIds } from '@magicians/git-repository/short-id';
import { worktreeStatus } from '@magicians/git-repository/worktree-status';

const repository = await openRepository(process.cwd());
if (repository === undefined) throw new Error('This folder is in no git repository.');
const config = await readConfig(repository);
const shortId = await shortIds(repository, config);
process.stdout.write(`${await shortId(await commitOf(repository, 'HEAD'))}\n`);
for (const [filepath, head, worktree, index] of await worktreeStatus(repository)) {
  if (head !== 1 || worktree !== 1 || index !== 1) process.stdout.write(`${filepath}\n`);
}
```

The command `node status.ts`, run in a repository with at least one commit, prints the short id, then the files that changed. It leaves out each file that git leaves out.

## Commit as git does

The file `commit.ts` commits what the index holds, by the author and committer that git finds, and signs the commit where `commit.gpgsign` is on:

```
import { commit } from 'isomorphic-git';
import { at, openRepository } from '@magicians/git-repository';
import { readConfig } from '@magicians/git-repository/config';
import { identitiesOf } from '@magicians/git-repository/identity';
import { signingOf } from '@magicians/git-repository/signing';

const repository = await openRepository(process.cwd());
if (repository === undefined) throw new Error('This folder is in no git repository.');
const config = await readConfig(repository);
const { author, committer } = identitiesOf(config);
const oid = await commit({
  ...at(repository),
  message: 'Save the notes.',
  author,
  committer,
  ...signingOf(config, committer),
});
process.stdout.write(`${oid}\n`);
```

The command `node commit.ts`, run in a repository with a file staged, prints the id of the new commit. Where git has no `user.name` and `user.email`, it stops, and says to set them.

## Develop @magicians/git-repository

Run each check in the package folder. To lint the code, run this command:

```
vp run lint
```

To check the types, run this command:

```
vp run typecheck
```

To run the tests, run this command. The tests make their repositories in memory, start no git, and need 100% coverage.

```
vp run test
```

To run the live check, run this command. It signs a commit with the real ssh-keygen, and git verifies it, in a temporary folder. CI runs no live check.

```
vp run live:check
```

To build the package, run this command:

```
vp run build
```

The build writes the JavaScript and the types of each export into `dist`. A copy of the package that pnpm installs from Git builds `dist` when it installs.

To find unused files, exports and dependencies, run this command:

```
vp run knip
```

To make the reference in the package, run `vp run docs:reference`. It writes the reference from the TSDoc of each export into `docs/reference/api`.

## License

Apache-2.0. See [LICENSE](https://github.com/Magicians-Trunk/git-repository/blob/main/LICENSE).
