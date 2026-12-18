/**
 * Two projects:
 * - unit: no external dependencies (in-memory doubles, mocked HTTP).
 * - integration: real PostgreSQL (docker-compose or CI service), database `checkout_test`.
 * `npm run test:cov` runs both and reports the combined coverage.
 */
const collectCoverageFrom = [
  'src/**/*.ts',
  '!src/main.ts',
  '!src/lambda.ts',
  '!src/**/*.module.ts',
  '!src/domain/ports/**',
];

const base = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  transform: { '^.+\\.ts$': 'ts-jest' },
  testEnvironment: 'node',
  // Declared per project so a unit-only run still reports every source file (untested files count as 0 %).
  collectCoverageFrom,
};

/** @type {import('jest').Config} */
module.exports = {
  projects: [
    { ...base, displayName: 'unit', roots: ['<rootDir>/test/unit'], testRegex: '.*\\.spec\\.ts$' },
    {
      ...base,
      displayName: 'integration',
      roots: ['<rootDir>/test/integration'],
      testRegex: '.*\\.int-spec\\.ts$',
      globalSetup: '<rootDir>/test/integration/global-setup.ts',
    },
  ],
  collectCoverageFrom,
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'text-summary', 'lcov', 'json-summary'],
  coverageThreshold: {
    global: { branches: 85, functions: 85, lines: 85, statements: 85 },
  },
};
