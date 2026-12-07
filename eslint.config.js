import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import pluginVue from 'eslint-plugin-vue'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/drizzle/**', '**/coverage/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/recommended'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { parser: tseslint.parser },
    },
  },
  {
    files: ['apps/**/*.ts', '*.config.{js,ts}', '**/*.config.{js,ts}'],
    languageOptions: { globals: globals.node },
  },
  {
    // The core must stay pure: no framework, no I/O.
    files: ['packages/core/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['node:*', 'hono', 'hono/*', 'drizzle-orm', 'drizzle-orm/*'] }] },
      ],
      'no-restricted-globals': ['error', 'fetch', 'process', 'setTimeout', 'setInterval'],
    },
  },
  {
    // The booking part only knows the door of the payment part (`payment/payments.ts`): neither
    // how customers pay (today a QR-bill) nor where claims are stored. Both must be exchangeable
    // without touching these files.
    files: [
      'apps/api/src/requests/**/*.ts',
      'apps/api/src/mail/**/*.ts',
      'apps/api/src/slots/**/*.ts',
      'apps/api/src/calendar/**/*.ts',
      'apps/api/src/alerts/**/*.ts',
      'apps/api/src/links/**/*.ts',
      'apps/api/src/routes/{actions,customer,requests,slots,config,docs,openapi,pages}*.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/payment/qr-bill*',
                '**/payment/ledger*',
                '**/db/payment-ledger*',
                '**/payment/settings*',
                '**/db/payment-settings*',
                'swissqrbill',
                'swissqrbill/*',
                'pdfkit',
              ],
              message:
                'The booking part must not reach into the payment part: talk to it through Payments (payment/payments.ts).',
            },
          ],
        },
      ],
    },
  },
  prettier,
)
