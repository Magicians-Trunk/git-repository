import { testGlobalSetup, testSetup } from '@magicians/config/vitest';
import { defineConfig } from 'vite-plus/test/config';

/**
 * The package's live checks, each a `*.live.ts` file in `live`. No test run reads them, and CI runs
 * none. `vp run live:check` runs them, with the real ssh-keygen and git of this computer, in
 * temporary folders.
 */
export default defineConfig({
  test: {
    name: 'git-repository',
    include: ['live/*.live.ts'],
    globalSetup: testGlobalSetup,
    setupFiles: testSetup,
  },
});
