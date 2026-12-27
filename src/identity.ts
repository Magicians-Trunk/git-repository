/**
 * Who a commit is by, and who commits it, as git finds out: from git's environment variables, then
 * the `author` or `committer` section of the config, then `user`, then `EMAIL` for the email.
 */
import type { GitConfig } from './config.ts';

/** Who a commit is by, or who commits it. */
export interface Identity {
  /** The name, such as `user.name` gives it. */
  name: string;
  /** The email, such as `user.email` gives it. */
  email: string;
}

/** The author and the committer of a commit. */
export interface Identities {
  /** Who the commit is by. */
  author: Identity;
  /** Who commits it. */
  committer: Identity;
}

/** Git has no name or no email to commit with. */
export class NoIdentityError extends Error {
  /** Says what git needs, in words for the person. */
  constructor() {
    super(
      "git has no name and email to commit with. Set git's user.name and user.email, then try again.",
    );
    this.name = 'NoIdentityError';
  }
}

/** The first of `values` that is there. */
const firstOf = (...values: (string | undefined)[]) => values.find((value) => value !== undefined);

/**
 * The `role`'s identity, as git finds it: `GIT_AUTHOR_NAME` or `GIT_COMMITTER_NAME`, then
 * `author.name` or `committer.name`, then `user.name`, and the same for the email, with `EMAIL`
 * last. Throws {@link NoIdentityError} where git has no name or email to commit with.
 */
function identityAs(config: GitConfig, role: 'author' | 'committer'): Identity {
  const variable = role.toUpperCase();
  const { env } = process;
  const name = firstOf(
    env[`GIT_${variable}_NAME`],
    config.get(`${role}.name`),
    config.get('user.name'),
  );
  const email = firstOf(
    env[`GIT_${variable}_EMAIL`],
    config.get(`${role}.email`),
    config.get('user.email'),
    env.EMAIL,
  );
  if (!name || !email) {
    throw new NoIdentityError();
  }
  return { name, email };
}

/**
 * Who a commit made with `config` is by, and who commits it, as git finds out. Throws
 * {@link NoIdentityError} where git has no name or email to commit with.
 */
export const identitiesOf = (config: GitConfig): Identities => ({
  author: identityAs(config, 'author'),
  committer: identityAs(config, 'committer'),
});
