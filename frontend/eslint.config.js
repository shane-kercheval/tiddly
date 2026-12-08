import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },
  {
    // The auth seam keeps provider-specific code in AuthProvider. Four production
    // exceptions need Clerk directly: SessionExpiredDialog and SettingsAccount mount Clerk UI,
    // DeleteAccountPage uses Clerk's reverification wrapper, and accountDeletionAttempt interprets its results.
    files: ['**/*.{ts,tsx}'],
    ignores: [
      'src/components/AuthProvider.tsx',
      'src/components/AuthProvider.test.tsx',
      'src/components/SessionExpiredDialog.tsx',
      'src/components/SessionExpiredDialog.test.tsx',
      'src/pages/settings/SettingsAccount.tsx',
      'src/pages/DeleteAccountPage.tsx',
      'src/pages/DeleteAccountPage.test.tsx',
      'src/utils/accountDeletionAttempt.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@auth0/auth0-react',
              message:
                'Auth0 was removed. Use the auth seam.',
            },
          ],
          patterns: [{
            group: ['@clerk/**'],
            message: 'Use the auth seam (hooks/useAuthStatus, hooks/useAuthActions). The four production exceptions to AuthProvider.tsx are SessionExpiredDialog, SettingsAccount, DeleteAccountPage, and accountDeletionAttempt.',
          }],
        },
      ],
    },
  },
])
