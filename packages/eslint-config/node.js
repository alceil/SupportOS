import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/** Type-aware rules for backend code; no-floating-promises matters most here. */
export default function nodeConfig(tsconfigRootDir) {
  return tseslint.config(
    { ignores: ['dist/**', 'src/generated/**', '*.config.*'] },
    js.configs.recommended,
    tseslint.configs.recommendedTypeChecked,
    { languageOptions: { parserOptions: { projectService: true, tsconfigRootDir } } },
    {
      // Plain Node scripts: no TypeScript project, and Node's globals.
      files: ['scripts/**/*.mjs'],
      ...tseslint.configs.disableTypeChecked,
      languageOptions: {
        parserOptions: { projectService: false, program: null, project: false },
        globals: {
          console: 'readonly',
          process: 'readonly',
          URL: 'readonly',
          Buffer: 'readonly',
          fetch: 'readonly',
        },
      },
    },
    {
      files: ['**/*.ts'],
      rules: {
        '@typescript-eslint/consistent-type-imports': [
          'error',
          // Disabled for decorated classes, where Nest needs the runtime import.
          { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
        ],
      },
    },
  );
}
