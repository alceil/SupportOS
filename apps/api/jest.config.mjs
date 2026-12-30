import preset from '../../jest.preset.mjs';

const integration = process.env.npm_lifecycle_event === 'test:integration';

export default {
  ...preset,
  setupFiles: integration ? ['../../jest.integration.mjs'] : [],
  // Each file starts the whole application, which is slow when suites run in parallel.
  testTimeout: 30_000,
};
