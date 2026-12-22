import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { gitEnvironment } from './environment.ts';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('gitEnvironment', () => {
  it('drops the variables that tie git to one repository, and keeps the rest, in English', () => {
    const dropped = {
      GIT_DIR: '/elsewhere/.git',
      GIT_WORK_TREE: '/elsewhere',
      GIT_INDEX_FILE: '/elsewhere/.git/index',
      GIT_OBJECT_DIRECTORY: '/elsewhere/.git/objects',
      GIT_ALTERNATE_OBJECT_DIRECTORIES: '/elsewhere/.git/objects',
      GIT_COMMON_DIR: '/elsewhere/.git',
      GIT_PREFIX: 'docs/',
      GIT_NAMESPACE: 'space',
      GIT_CONFIG: '/elsewhere/config',
      GIT_CONFIG_PARAMETERS: "'core.bare'='true'",
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'core.bare',
      GIT_CONFIG_VALUE_0: 'true',
    };
    const kept = {
      GIT_ASKPASS: '/bin/askpass',
      GIT_SSH_COMMAND: 'ssh -i key',
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_GLOBAL: '/etc/person.gitconfig',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_KEY_X: 'kept',
    };
    for (const [name, value] of Object.entries({ ...dropped, ...kept })) {
      vi.stubEnv(name, value);
    }
    const environment = gitEnvironment();
    expect(environment).toMatchObject({ ...kept, LC_ALL: 'C' });
    for (const name of Object.keys(dropped)) {
      expect(environment).not.toHaveProperty(name);
    }
  });
});
