import { defineConfig } from 'vite-plus';
import { buildFromEmptyDist, checkTasks } from '@magicians/config/check-tasks';
import { fmt } from '@magicians/config/format';
import { lint } from '@magicians/config/lint';

/** This package's checks, as Vite Tasks cached on what they read, and its lint and format rules. */
export default defineConfig({
  lint,
  fmt,
  run: {
    tasks: {
      ...checkTasks(import.meta.dirname, {
        typecheck: 'tsc -p .',
        test: {},
        lint: 'vp lint',
      }),
      build: buildFromEmptyDist('tsc -p tsconfig.build.json'),
    },
  },
});
