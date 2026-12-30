import preset from '../../jest.preset.mjs';

export default { ...preset, setupFiles: ['../../jest.integration.mjs'], testTimeout: 30_000 };
