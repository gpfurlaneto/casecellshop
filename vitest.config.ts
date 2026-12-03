import { defineConfig } from 'vitest/config';

try {
  process.loadEnvFile('.env');
} catch {
  // sem .env: usa os padrões (os mesmos do docker-compose.yml)
}

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgres://casecellshop:casecellshop@localhost:5432/casecellshop_test';
// globalSetup roda neste processo (fora do test.env): lê TEST_DATABASE_URL.
process.env.TEST_DATABASE_URL = TEST_DATABASE_URL;

export default defineConfig({
  test: {
    globalSetup: ['tests/global-setup.ts'],
    // Provider do OpenTelemetry com exporter em memória (sem saída no console).
    setupFiles: ['tests/tracing.ts'],
    env: { DATABASE_URL: TEST_DATABASE_URL },
    // Testes de integração compartilham o mesmo banco: arquivos rodam em sequência.
    fileParallelism: false,
    testTimeout: 15_000,
  },
});
