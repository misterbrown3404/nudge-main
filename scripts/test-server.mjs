import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const applicationDatabase = process.env.MYSQL_DATABASE || 'nudge';
const database = process.env.MYSQL_TEST_DATABASE || 'nudge_test';
if (!/^[A-Za-z0-9_]+$/.test(database)) throw new Error('Invalid MYSQL_TEST_DATABASE name.');
if (database === applicationDatabase) {
  throw new Error('MYSQL_TEST_DATABASE must be different from MYSQL_DATABASE.');
}
const env = {
  ...process.env,
  MYSQL_APPLICATION_DATABASE: applicationDatabase,
  MYSQL_TEST_DATABASE: database,
  MYSQL_DATABASE: database,
};
const migration = spawnSync(process.execPath, ['server/migrate.mjs'], { stdio: 'inherit', env });
if (migration.status !== 0) {
  process.exitCode = migration.status || 1;
} else {
  const testDirectory = fileURLToPath(new URL('../server/tests/', import.meta.url));
  const testFiles = readdirSync(testDirectory)
    .filter(file => file.endsWith('.test.mjs'))
    .map(file => `${testDirectory}/${file}`);
  const tests = spawnSync(process.execPath, ['--test', ...testFiles], { stdio: 'inherit', env });
  process.exitCode = tests.status ?? 1;
}
