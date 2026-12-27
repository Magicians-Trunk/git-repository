import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type { GitConfig } from './config.ts';
import { identitiesOf, NoIdentityError } from './identity.ts';

afterEach(() => {
  vi.unstubAllEnvs();
});

/** A config that sets `values`, and nothing else. */
const configOf = (values: Readonly<Record<string, string>>): GitConfig => ({
  get: (key) => values[key],
  isOn: () => undefined,
  path: () => undefined,
});

/** No git variable, and no EMAIL, for the rest of the test. */
function noVariables(): void {
  for (const role of ['AUTHOR', 'COMMITTER']) {
    vi.stubEnv(`GIT_${role}_NAME`, undefined);
    vi.stubEnv(`GIT_${role}_EMAIL`, undefined);
  }
  vi.stubEnv('EMAIL', undefined);
}

const user = { 'user.name': 'User', 'user.email': 'user@example.com' };

describe('identitiesOf', () => {
  it('takes user.name and user.email for the author and the committer', () => {
    noVariables();
    const person = { name: 'User', email: 'user@example.com' };
    expect(identitiesOf(configOf(user))).toEqual({ author: person, committer: person });
  });

  it('takes the author and committer sections before user', () => {
    noVariables();
    const config = configOf({
      ...user,
      'author.name': 'Author',
      'committer.email': 'c@example.com',
    });
    expect(identitiesOf(config)).toEqual({
      author: { name: 'Author', email: 'user@example.com' },
      committer: { name: 'User', email: 'c@example.com' },
    });
  });

  it("takes git's variables before the config, and EMAIL where no config sets an email", () => {
    noVariables();
    vi.stubEnv('GIT_AUTHOR_NAME', 'Variable Author');
    vi.stubEnv('GIT_COMMITTER_EMAIL', 'variable@example.com');
    vi.stubEnv('EMAIL', 'email@example.com');
    expect(identitiesOf(configOf({ 'user.name': 'User' }))).toEqual({
      author: { name: 'Variable Author', email: 'email@example.com' },
      committer: { name: 'User', email: 'variable@example.com' },
    });
  });

  it('says how to set them, where git has none, or an empty one', () => {
    noVariables();
    const said =
      "git has no name and email to commit with. Set git's user.name and user.email, then try again.";
    expect(() => identitiesOf(configOf({ 'user.name': 'User' }))).toThrow(said);
    vi.stubEnv('GIT_AUTHOR_NAME', '');
    expect(() => identitiesOf(configOf(user))).toThrow(said);
    expect(() => identitiesOf(configOf(user))).toThrow(NoIdentityError);
  });
});
