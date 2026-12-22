import { createVitestConfig } from '@magicians/config/vitest';

export default createVitestConfig({
  test: {
    // A public repository installs the built file layer. A test's mock of node:fs/promises does not
    // reach its disk there, unless Vitest takes the layer in as its own.
    server: { deps: { inline: ['@magicians/filesystem'] } },
  },
});
