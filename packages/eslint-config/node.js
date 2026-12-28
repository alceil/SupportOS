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
