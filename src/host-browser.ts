/**
 * What git reads of a machine, in a browser, which has no environment and no home folder. A browser
 * build takes this file in the place of `host.ts`.
 */
import type * as Host from './host.ts';

/** No config of the system or of a person, so a repository's own config is all of it. */
export const hostEnvironment: typeof Host.hostEnvironment = () => ({
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '',
});

/** The top of the browser's file system, which holds no file of a person's own. */
export const homeFolder: typeof Host.homeFolder = () => '/';
