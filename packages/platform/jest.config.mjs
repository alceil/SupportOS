import preset from '../../jest.preset.mjs';

const integration = process.env.npm_lifecycle_event === 'test:integration';

export default {
  ...preset,
  setupFiles: integration ? ['../../jest.integration.mjs'] : [],
  testTimeout: 20_000,
};
