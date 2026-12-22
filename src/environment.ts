/**
 * The environment a git command runs in, as git itself gives one to a command it runs in another
 * repository: the process's own, without the variables that point git at one repository.
 */

/**
 * The variables that tie git to one repository, as git's own `local_repo_env` lists them. A hook,
 * or a command an outer git runs, has them set. Every other `GIT_` variable stays, such as
 * `GIT_ASKPASS`, `GIT_SSH_COMMAND` and `GIT_TERMINAL_PROMPT`.
 */
const LOCAL_REPO_ENV = new Set([
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_CONFIG',
  'GIT_CONFIG_COUNT',
  'GIT_CONFIG_PARAMETERS',
  'GIT_DIR',
  'GIT_GRAFT_FILE',
  'GIT_IMPLICIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_NAMESPACE',
  'GIT_NO_REPLACE_OBJECTS',
  'GIT_OBJECT_DIRECTORY',
  'GIT_PREFIX',
  'GIT_REPLACE_REF_BASE',
  'GIT_SHALLOW_FILE',
  'GIT_WORK_TREE',
]);

/** The config keys and values that `GIT_CONFIG_COUNT` counts, such as `GIT_CONFIG_KEY_0`. */
const COUNTED_CONFIG = /^GIT_CONFIG_(KEY|VALUE)_\d+$/;

/**
 * Whether `name` ties git to one repository. `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_SYSTEM` and
 * `GIT_CONFIG_NOSYSTEM` stay: they name the person's own config, not the repository's.
 */
const isLocal = (name: string) => LOCAL_REPO_ENV.has(name) || COUNTED_CONFIG.test(name);

/**
 * The environment git runs in: the process's own, without the variables that would point it at
 * another repository, and with messages in English.
 */
export function gitEnvironment(): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(([name]) => !isLocal(name));
  return { ...Object.fromEntries(kept), LC_ALL: 'C' };
}
