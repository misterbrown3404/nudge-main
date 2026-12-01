import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import mysql from 'mysql2/promise';

test('migration preserves legacy check-in and reviewer history', async () => {
  const applicationDatabase = process.env.MYSQL_APPLICATION_DATABASE || 'nudge';
  const testDatabase = process.env.MYSQL_TEST_DATABASE || 'nudge_test';
  const database = `nudge_migration_test_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  assert.notEqual(database, applicationDatabase);
  assert.notEqual(database, testDatabase);

  const options = {
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    ...(process.env.MYSQL_SOCKET ? { socketPath: process.env.MYSQL_SOCKET } : {}),
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD ?? '',
    ...(process.env.MYSQL_SSL === 'true' ? { ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true } } : {}),
    charset: 'utf8mb4',
  };
  const admin = await mysql.createConnection(options);
  let databaseCreated = false;
  let connection;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    databaseCreated = true;
    const env = { ...process.env, MYSQL_DATABASE: database };
    const migration = () => spawnSync(process.execPath, ['server/migrate.mjs'], {
      cwd: fileURLToPath(new URL('../..', import.meta.url)),
      env,
      encoding: 'utf8',
    });
    const initialMigration = migration();
    assert.equal(initialMigration.status, 0, initialMigration.stderr || initialMigration.error?.message);

    connection = await mysql.createConnection({ ...options, database });
    const ownerId = randomUUID();
    const reviewerId = randomUUID();
    const goalId = randomUUID();
    const checkInId = randomUUID();
    const operationKey = 'a'.repeat(64);
    await connection.execute(
      'INSERT INTO nudge_users (id, email, name) VALUES (?, ?, ?), (?, ?, ?)',
      [ownerId, 'legacy-owner@example.test', 'Legacy Owner', reviewerId, 'legacy-reviewer@example.test', 'Legacy Reviewer'],
    );
    await connection.execute(
      'INSERT INTO nudge_goals (id, owner_id, title, category, timezone) VALUES (?, ?, ?, ?, ?)',
      [goalId, ownerId, 'Legacy goal', 'coding', 'Africa/Lagos'],
    );
    await connection.execute(
      'INSERT INTO nudge_goal_members (goal_id, user_id, role) VALUES (?, ?, ?), (?, ?, ?)',
      [goalId, ownerId, 'owner', goalId, reviewerId, 'reviewer'],
    );
    await connection.execute(
      'INSERT INTO nudge_check_ins (id, goal_id, user_id, reviewer_id, note, state, operation_key) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [checkInId, goalId, ownerId, reviewerId, 'Legacy submission text', 'correction_requested', operationKey],
    );
    await connection.execute(
      `INSERT INTO nudge_check_in_submissions
       (id, check_in_id, goal_id, submission_version, note, operation_key, submitted_at)
       VALUES (?, ?, ?, 1, ?, ?, CURRENT_TIMESTAMP(3))`,
      [randomUUID(), checkInId, goalId, 'Legacy submission text', operationKey],
    );
    await connection.execute(
      'INSERT INTO nudge_check_in_reviews (id, check_in_id, reviewer_id, decision, reason) VALUES (?, ?, ?, ?, ?)',
      [randomUUID(), checkInId, reviewerId, 'correction_requested', 'Legacy reviewer reason'],
    );

    await connection.query('DROP TABLE nudge_check_in_evidence');
    await connection.query('DROP TABLE nudge_check_in_disputes');
    await connection.query('ALTER TABLE nudge_check_in_reviews ADD UNIQUE KEY uq_legacy_check_in_review (check_in_id, reviewer_id)');
    await connection.query('ALTER TABLE nudge_check_in_reviews DROP FOREIGN KEY fk_nudge_check_in_reviews_submission');
    await connection.query('ALTER TABLE nudge_check_in_reviews DROP INDEX uq_nudge_check_in_review_round');
    await connection.query('ALTER TABLE nudge_check_in_reviews DROP COLUMN submission_version');
    await connection.query('DROP TABLE nudge_check_in_submissions');
    await connection.query('ALTER TABLE nudge_check_ins DROP COLUMN current_submission_version');
    await connection.query('ALTER TABLE nudge_goal_members DROP COLUMN github_repository_name');
    await connection.query('ALTER TABLE nudge_goal_members DROP COLUMN github_repository_id');
    await connection.query('ALTER TABLE nudge_goal_members DROP COLUMN github_installation_id');
    await connection.query('ALTER TABLE nudge_goal_members DROP COLUMN verification_method');
    await connection.execute('DELETE FROM nudge_schema_migrations WHERE version=?', ['012_goal_verification_sources']);
    await connection.end();
    connection = undefined;

    const upgrade = migration();
    assert.equal(upgrade.status, 0, upgrade.stderr || upgrade.error?.message);
    connection = await mysql.createConnection({ ...options, database });
    const [submissions] = await connection.execute(
      'SELECT submission_version, note FROM nudge_check_in_submissions WHERE check_in_id = ?',
      [checkInId],
    );
    const [reviews] = await connection.execute(
      'SELECT submission_version, decision, reason FROM nudge_check_in_reviews WHERE check_in_id = ?',
      [checkInId],
    );
    const [memberSources] = await connection.execute(
      `SELECT verification_method, github_installation_id, github_repository_id, github_repository_name
       FROM nudge_goal_members WHERE goal_id=?`,
      [goalId],
    );
    assert.deepEqual(submissions.map(row => [Number(row.submission_version), row.note]), [[1, 'Legacy submission text']]);
    assert.deepEqual(
      reviews.map(row => [Number(row.submission_version), row.decision, row.reason]),
      [[1, 'correction_requested', 'Legacy reviewer reason']],
    );
    assert.deepEqual(memberSources, [
      { verification_method: 'friend_review', github_installation_id: null, github_repository_id: null, github_repository_name: null },
      { verification_method: 'friend_review', github_installation_id: null, github_repository_id: null, github_repository_name: null },
    ]);
  } finally {
    await connection?.end();
    if (databaseCreated) await admin.query(`DROP DATABASE \`${database}\``);
    await admin.end();
  }
});
