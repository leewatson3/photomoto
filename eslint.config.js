// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    // Deno Edge Functions: https:// imports and Deno globals; checked separately.
    ignores: ['dist/*', 'supabase/functions/**'],
  },
]);
