import { readFile } from 'node:fs/promises';
import mysql from 'mysql2/promise';
import { db } from './db.mjs';

// Additive schema only. Keep credentials out of SQL and command arguments.
const database = process.env.MYSQL_DATABASE || 'nudge';
if (!/^[A-Za-z0-9_]+$/.test(database)) throw new Error('Invalid MYSQL_DATABASE name.');

const bootstrap = await mysql.createConnection({
  host: process.env.MYSQL_HOST || '127.0.0.1',
  port: Number(process.env.MYSQL_PORT || 3306),
  ...(process.env.MYSQL_SOCKET ? { socketPath: process.env.MYSQL_SOCKET } : {}),
  user: process.env.MYSQL_USER || 'root',
  password: process.env.MYSQL_PASSWORD ?? '',
  ...(process.env.MYSQL_SSL === 'true' ? { ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true } } : {}),
  charset: 'utf8mb4',
});
try {
  await bootstrap.query(`CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
} finally {
  await bootstrap.end();
}

try {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) await db.query(statement);
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['001_accounts']);
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['002_accountability']);
  const [occurrenceColumns] = await db.query("SHOW COLUMNS FROM nudge_check_ins LIKE 'occurrence_id'");
  if (!occurrenceColumns.length) {
    await db.query(`ALTER TABLE nudge_check_ins
      ADD COLUMN occurrence_id CHAR(36) NULL,
      ADD CONSTRAINT fk_nudge_check_ins_occurrence
        FOREIGN KEY (occurrence_id) REFERENCES nudge_goal_occurrences(id) ON DELETE SET NULL`);
  }
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['003_goal_schedules']);
  const [scheduleColumns] = await db.query("SHOW COLUMNS FROM nudge_goal_schedules LIKE 'end_date'");
  if (!scheduleColumns.length) {
    await db.query('ALTER TABLE nudge_goal_schedules ADD COLUMN end_date DATE NULL AFTER effective_from');
  }
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['004_schedule_date_range']);
  const [submissionVersionColumns] = await db.query("SHOW COLUMNS FROM nudge_check_ins LIKE 'current_submission_version'");
  if (!submissionVersionColumns.length) {
    await db.query('ALTER TABLE nudge_check_ins ADD COLUMN current_submission_version INT UNSIGNED NOT NULL DEFAULT 1 AFTER state');
  }
  await db.execute(
    `INSERT IGNORE INTO nudge_check_in_submissions
     (id, check_in_id, goal_id, submission_version, note, operation_key, submitted_at)
     SELECT UUID(), id, goal_id, 1, note, operation_key, submitted_at FROM nudge_check_ins`,
  );
  const [reviewVersionColumns] = await db.query("SHOW COLUMNS FROM nudge_check_in_reviews LIKE 'submission_version'");
  if (!reviewVersionColumns.length) {
    await db.query('ALTER TABLE nudge_check_in_reviews ADD COLUMN submission_version INT UNSIGNED NOT NULL DEFAULT 1 AFTER check_in_id');
  }

  const [reviewIndexes] = await db.query('SHOW INDEX FROM nudge_check_in_reviews');
  const indexesByName = new Map();
  for (const row of reviewIndexes) {
    const index = indexesByName.get(row.Key_name) || { nonUnique: Number(row.Non_unique), columns: [] };
    index.columns[Number(row.Seq_in_index) - 1] = row.Column_name;
    indexesByName.set(row.Key_name, index);
  }
  if (![...indexesByName.values()].some(index =>
    index.nonUnique === 0 && index.columns.join(',') === 'check_in_id,submission_version,reviewer_id')) {
    await db.query(`ALTER TABLE nudge_check_in_reviews
      ADD UNIQUE KEY uq_nudge_check_in_review_round (check_in_id, submission_version, reviewer_id)`);
  }
  const [updatedReviewIndexes] = await db.query('SHOW INDEX FROM nudge_check_in_reviews');
  const updatedIndexesByName = new Map();
  for (const row of updatedReviewIndexes) {
    const index = updatedIndexesByName.get(row.Key_name) || { nonUnique: Number(row.Non_unique), columns: [] };
    index.columns[Number(row.Seq_in_index) - 1] = row.Column_name;
    updatedIndexesByName.set(row.Key_name, index);
  }
  for (const [name, index] of updatedIndexesByName) {
    if (index.nonUnique === 0 && index.columns.join(',') === 'check_in_id,reviewer_id') {
      if (!/^[A-Za-z0-9_]+$/.test(name)) throw new Error('Invalid review index name.');
      await db.query(`ALTER TABLE nudge_check_in_reviews DROP INDEX \`${name}\``);
    }
  }
  const [reviewSubmissionForeignKey] = await db.execute(
    `SELECT CONSTRAINT_NAME FROM information_schema.REFERENTIAL_CONSTRAINTS
     WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'nudge_check_in_reviews'
       AND CONSTRAINT_NAME = 'fk_nudge_check_in_reviews_submission'`,
  );
  if (!reviewSubmissionForeignKey.length) {
    await db.query(`ALTER TABLE nudge_check_in_reviews
      ADD CONSTRAINT fk_nudge_check_in_reviews_submission
      FOREIGN KEY (check_in_id, submission_version)
      REFERENCES nudge_check_in_submissions(check_in_id, submission_version) ON DELETE CASCADE`);
  }
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['005_private_check_in_evidence']);
  const [assignedAtColumns] = await db.query("SHOW COLUMNS FROM nudge_check_ins LIKE 'reviewer_assigned_at'");
  if (!assignedAtColumns.length) {
    await db.query(`ALTER TABLE nudge_check_ins
      ADD COLUMN reviewer_assigned_at DATETIME(3) NULL,
      ADD COLUMN reviewer_reminded_at DATETIME(3) NULL`);
  }
  await db.execute(
    `UPDATE nudge_check_ins
     SET reviewer_assigned_at = COALESCE(reviewer_assigned_at, submitted_at)
     WHERE reviewer_id IS NOT NULL`,
  );
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['006_reviewer_response_policy']);
  const [disputeStatusColumns] = await db.query("SHOW COLUMNS FROM nudge_check_ins LIKE 'dispute_status'");
  if (!disputeStatusColumns.length) {
    await db.query(`ALTER TABLE nudge_check_ins
      ADD COLUMN dispute_status ENUM('none','open','resolved') NOT NULL DEFAULT 'none' AFTER state`);
  }
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['007_check_in_disputes']);
  const [disputeEscalatedColumns] = await db.query("SHOW COLUMNS FROM nudge_check_in_disputes LIKE 'escalated_at'");
  if (!disputeEscalatedColumns.length) {
    await db.query(`ALTER TABLE nudge_check_in_disputes
      ADD COLUMN escalated_at DATETIME(3) NULL,
      ADD COLUMN escalated_to CHAR(36) NULL,
      ADD FOREIGN KEY (escalated_to) REFERENCES nudge_users(id) ON DELETE SET NULL`);
  }
  await db.query(`ALTER TABLE nudge_check_in_assignment_history
    MODIFY reason ENUM('initial','reviewer_reassigned','reviewer_removed','reviewer_silence','dispute_escalation') NOT NULL`);
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['008_dispute_escalation']);
  const [versionColumns] = await db.query("SHOW COLUMNS FROM nudge_goal_schedules LIKE 'version'");
  if (!versionColumns.length) {
    await db.query(`ALTER TABLE nudge_goal_schedules
      ADD COLUMN effective_to DATE NULL AFTER effective_from,
      ADD COLUMN version INT UNSIGNED NOT NULL DEFAULT 1 AFTER effective_to`);
  }
  const [scheduleIndexes] = await db.query('SHOW INDEX FROM nudge_goal_schedules');
  const hasScheduleLookupIndex = scheduleIndexes.some(row =>
    row.Key_name !== 'uq_nudge_goal_schedule_version' &&
    row.Non_unique === 1 &&
    row.Seq_in_index === 1 &&
    row.Column_name === 'goal_id');
  if (!hasScheduleLookupIndex) {
    await db.query(`ALTER TABLE nudge_goal_schedules
      ADD INDEX idx_nudge_goal_schedule_member (goal_id, user_id)`);
  }
  for (const row of scheduleIndexes) {
    if (row.Key_name === 'uq_nudge_goal_schedule_version') continue;
    if (row.Non_unique === 0 && row.Column_name === 'goal_id') {
      const [indexRows] = await db.query('SHOW INDEX FROM nudge_goal_schedules WHERE Key_name = ?', [row.Key_name]);
      const columns = indexRows.map(indexRow => indexRow.Column_name).join(',');
      if (columns === 'goal_id,user_id') {
        if (!/^[A-Za-z0-9_]+$/.test(row.Key_name)) throw new Error('Invalid schedule index name.');
        await db.query(`ALTER TABLE nudge_goal_schedules DROP INDEX \`${row.Key_name}\``);
      }
    }
  }
  const [updatedScheduleIndexes] = await db.query('SHOW INDEX FROM nudge_goal_schedules');
  const hasVersionIndex = updatedScheduleIndexes.some(row =>
    row.Key_name === 'uq_nudge_goal_schedule_version');
  if (!hasVersionIndex) {
    await db.query(`ALTER TABLE nudge_goal_schedules
      ADD UNIQUE KEY uq_nudge_goal_schedule_version (goal_id, user_id, effective_from)`);
  }
  await db.execute(
    `UPDATE nudge_goal_schedules
     SET version = COALESCE(version, 1)
     WHERE version IS NULL OR version = 0`,
  );
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['009_schedule_versions']);
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['010_github_integration']);
  const [githubInstallationColumns] = await db.query("SHOW COLUMNS FROM nudge_integration_connections LIKE 'installation_id'");
  if (!githubInstallationColumns.length) {
    await db.query('ALTER TABLE nudge_integration_connections ADD COLUMN installation_id VARCHAR(32) NULL AFTER provider_login');
  }
  const [githubConnectionIndexes] = await db.query('SHOW INDEX FROM nudge_integration_connections');
  if (!githubConnectionIndexes.some(row => row.Key_name === 'uq_nudge_integration_installation_id')) {
    await db.query('ALTER TABLE nudge_integration_connections ADD UNIQUE KEY uq_nudge_integration_installation_id (installation_id)');
  }
  const [githubAppMigration] = await db.execute(
    'SELECT version FROM nudge_schema_migrations WHERE version=?',
    ['011_github_app_installation'],
  );
  if (!githubAppMigration.length) {
    await db.execute(
      `UPDATE nudge_integration_connections
       SET status='revoked', provider_user_id=NULL, provider_login=NULL, installation_id=NULL,
         encrypted_access_token=NULL, scope_text=''
       WHERE provider='github'`,
    );
    await db.execute(
      'INSERT INTO nudge_schema_migrations (version) VALUES (?)',
      ['011_github_app_installation'],
    );
  }
  const [verificationMethodColumn] = await db.query("SHOW COLUMNS FROM nudge_goal_members LIKE 'verification_method'");
  if (!verificationMethodColumn.length) {
    await db.query(`ALTER TABLE nudge_goal_members
      ADD COLUMN verification_method ENUM('friend_review','github_activity') NOT NULL DEFAULT 'friend_review' AFTER role`);
  }
  const [goalGithubInstallationColumn] = await db.query("SHOW COLUMNS FROM nudge_goal_members LIKE 'github_installation_id'");
  if (!goalGithubInstallationColumn.length) {
    await db.query('ALTER TABLE nudge_goal_members ADD COLUMN github_installation_id VARCHAR(32) NULL AFTER verification_method');
  }
  const [goalGithubRepositoryIdColumn] = await db.query("SHOW COLUMNS FROM nudge_goal_members LIKE 'github_repository_id'");
  if (!goalGithubRepositoryIdColumn.length) {
    await db.query('ALTER TABLE nudge_goal_members ADD COLUMN github_repository_id VARCHAR(32) NULL AFTER github_installation_id');
  }
  const [goalGithubRepositoryNameColumn] = await db.query("SHOW COLUMNS FROM nudge_goal_members LIKE 'github_repository_name'");
  if (!goalGithubRepositoryNameColumn.length) {
    await db.query('ALTER TABLE nudge_goal_members ADD COLUMN github_repository_name VARCHAR(255) NULL AFTER github_repository_id');
  }
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['012_goal_verification_sources']);
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['013_goal_milestones']);
  const [checkInMilestoneColumn] = await db.query("SHOW COLUMNS FROM nudge_check_ins LIKE 'milestone_id'");
  if (!checkInMilestoneColumn.length) {
    await db.query('ALTER TABLE nudge_check_ins ADD COLUMN milestone_id CHAR(36) NULL AFTER goal_id');
    await db.query('ALTER TABLE nudge_check_ins ADD CONSTRAINT fk_nudge_check_ins_milestone FOREIGN KEY (milestone_id) REFERENCES nudge_goal_milestones(id) ON DELETE SET NULL');
  }
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['014_check_in_milestone']);
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['015_milestone_shares']);
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['016_public_moderation']);
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['017_admin_audit_log']);
  await db.query(`ALTER TABLE nudge_admin_audit_events
    MODIFY COLUMN actor_type ENUM('admin','bootstrap_operator','unknown') NOT NULL,
    MODIFY COLUMN event_type ENUM('admin_role_granted','admin_role_discovered','public_report_resolved','public_report_dismissed','account_suspended','account_restored') NOT NULL,
    MODIFY COLUMN target_type ENUM('admin_user','public_milestone_report','user_account') NOT NULL`);
  await db.execute(
    `INSERT INTO nudge_admin_audit_events
     (id, actor_user_id, actor_type, event_type, target_type, target_id, summary, metadata, created_at)
     SELECT UUID(), NULL, 'unknown', 'admin_role_discovered', 'admin_user', au.user_id,
            'Existing administrator access imported; the original grant actor was not recorded.',
            JSON_OBJECT('source', 'audit-log-backfill'), au.granted_at
     FROM nudge_admin_users au
     WHERE NOT EXISTS (
       SELECT 1 FROM nudge_admin_audit_events prior
       WHERE prior.target_type = 'admin_user' AND prior.target_id = au.user_id
         AND prior.event_type IN ('admin_role_granted','admin_role_discovered')
     )`,
  );
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['018_admin_audit_backfill']);
  const [accountStatusColumn] = await db.query("SHOW COLUMNS FROM nudge_users LIKE 'account_status'");
  if (!accountStatusColumn.length) {
    await db.query(`ALTER TABLE nudge_users
      ADD COLUMN account_status ENUM('active','suspended') NOT NULL DEFAULT 'active' AFTER onboarding_complete,
      ADD COLUMN suspended_at DATETIME(3) NULL AFTER account_status,
      ADD COLUMN suspension_reason VARCHAR(500) NULL AFTER suspended_at`);
  }
  await db.query(`ALTER TABLE nudge_admin_audit_events
    MODIFY COLUMN event_type ENUM('admin_role_granted','admin_role_discovered','public_report_resolved','public_report_dismissed','account_suspended','account_restored') NOT NULL,
    MODIFY COLUMN target_type ENUM('admin_user','public_milestone_report','user_account') NOT NULL`);
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['019_account_suspension']);
  await db.query(`CREATE TABLE IF NOT EXISTS nudge_user_blocks (
    blocker_user_id CHAR(36) NOT NULL,
    blocked_user_id CHAR(36) NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (blocker_user_id, blocked_user_id),
    FOREIGN KEY (blocker_user_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
    FOREIGN KEY (blocked_user_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
    INDEX idx_nudge_user_blocks_blocked (blocked_user_id, blocker_user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['020_user_blocks']);
  const [feedPublishedColumn] = await db.query("SHOW COLUMNS FROM nudge_milestone_shares LIKE 'feed_published_at'");
  if (!feedPublishedColumn.length) await db.query('ALTER TABLE nudge_milestone_shares ADD COLUMN feed_published_at DATETIME(3) NULL AFTER created_at');
  const [shareIndexes] = await db.query('SHOW INDEX FROM nudge_milestone_shares');
  if (!shareIndexes.some(row => row.Key_name === 'idx_nudge_shares_feed')) {
    await db.query('ALTER TABLE nudge_milestone_shares ADD INDEX idx_nudge_shares_feed (feed_published_at, id)');
  }
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['021_public_community_feed']);
  const [leaderboardOptInColumn] = await db.query("SHOW COLUMNS FROM nudge_goal_members LIKE 'leaderboard_opt_in'");
  if (!leaderboardOptInColumn.length) {
    await db.query('ALTER TABLE nudge_goal_members ADD COLUMN leaderboard_opt_in BOOLEAN NOT NULL DEFAULT FALSE AFTER github_repository_name');
  }
  const [invitationRoleColumn] = await db.query("SHOW COLUMNS FROM nudge_goal_invitations LIKE 'role'");
  if (!invitationRoleColumn.length) {
    await db.query("ALTER TABLE nudge_goal_invitations ADD COLUMN role ENUM('reviewer','participant') NOT NULL DEFAULT 'reviewer' AFTER invited_user_id");
  }
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['022_goal_participants_leaderboard_opt_in']);
  await db.query(`CREATE TABLE IF NOT EXISTS nudge_push_subscriptions (
    id CHAR(36) PRIMARY KEY,
    user_id CHAR(36) NOT NULL,
    endpoint_hash CHAR(64) NOT NULL UNIQUE,
    endpoint VARCHAR(2048) NOT NULL,
    p256dh VARCHAR(128) NOT NULL,
    auth VARCHAR(64) NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    FOREIGN KEY (user_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
    INDEX idx_nudge_push_subscriptions_user (user_id, created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await db.query(`CREATE TABLE IF NOT EXISTS nudge_notification_outbox (
    id CHAR(36) PRIMARY KEY,
    operation_key CHAR(64) NOT NULL UNIQUE,
    check_in_id CHAR(36) NOT NULL,
    recipient_user_id CHAR(36) NOT NULL,
    reviewer_assigned_at DATETIME(3) NOT NULL,
    status ENUM('pending','processing','sent','cancelled','failed') NOT NULL DEFAULT 'pending',
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    available_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    locked_until DATETIME(3) NULL,
    sent_at DATETIME(3) NULL,
    last_error_code VARCHAR(80) NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    FOREIGN KEY (check_in_id) REFERENCES nudge_check_ins(id) ON DELETE CASCADE,
    FOREIGN KEY (recipient_user_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
    INDEX idx_nudge_notification_outbox_work (status, available_at, locked_until)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await db.execute('INSERT IGNORE INTO nudge_schema_migrations (version) VALUES (?)', ['023_reviewer_web_push']);
  console.log('Nudge account schema is ready. Existing accountability records were preserved.');
} finally { await db.end(); }
