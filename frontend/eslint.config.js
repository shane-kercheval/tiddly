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
  {
    // Navigation state can hold another account's note: read it only through the
    // hook, which checks the page-owner stamp. These selectors catch the common
    // ways to read it elsewhere, not every way: a renamed copy of the location
    // object passes. Tests read raw state in probes.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/hooks/useOwnedLocationState.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...[
          "MemberExpression[property.name='state'][object.name='location']",
          "MemberExpression[property.name='state'][object.callee.name='useLocation']",
          "VariableDeclarator[init.callee.name='useLocation'] > ObjectPattern > Property[key.name='state']",
          "VariableDeclarator[init.name='location'] > ObjectPattern > Property[key.name='state']",
          "MemberExpression[property.name='state'][object.property.name='history']",
          "MemberExpression[property.name='state'][object.name='history']",
        ].map((selector) => ({
          selector,
          message: 'Read navigation state through useOwnedLocationState (hooks/useOwnedLocationState).',
        })),
      ],
    },
  },
])
