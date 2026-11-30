CREATE TABLE IF NOT EXISTS nudge_schema_migrations (
  version VARCHAR(80) PRIMARY KEY,
  applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS nudge_users (
  id CHAR(36) PRIMARY KEY,
  email VARCHAR(254) NOT NULL UNIQUE,
  name VARCHAR(80) NOT NULL,
  password_hash VARCHAR(255) NULL,
  google_sub VARCHAR(255) NULL UNIQUE,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  bio VARCHAR(280) NOT NULL DEFAULT '',
  timezone VARCHAR(80) NOT NULL DEFAULT 'Africa/Lagos',
  interests TEXT NULL,
  goal_title VARCHAR(180) NOT NULL DEFAULT '',
  onboarding_complete BOOLEAN NOT NULL DEFAULT FALSE,
  account_status ENUM('active','suspended') NOT NULL DEFAULT 'active',
  suspended_at DATETIME(3) NULL,
  suspension_reason VARCHAR(500) NULL,
  avatar MEDIUMBLOB NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS nudge_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  expires_at DATETIME NOT NULL,
  FOREIGN KEY (user_id) REFERENCES nudge_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS nudge_auth_limits (
  bucket_hash CHAR(64) PRIMARY KEY,
  attempts INT NOT NULL DEFAULT 1,
  resets_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_goals (
  id CHAR(36) PRIMARY KEY,
  owner_id CHAR(36) NOT NULL,
  title VARCHAR(180) NOT NULL,
  category ENUM('coding','gym','learning') NOT NULL,
  description VARCHAR(280) NOT NULL DEFAULT '',
  timezone VARCHAR(80) NOT NULL,
  status ENUM('draft','active','completed','paused') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (owner_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
  INDEX (owner_id, status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_goal_milestones (
  id CHAR(36) PRIMARY KEY,
  goal_id CHAR(36) NOT NULL,
  title VARCHAR(180) NOT NULL,
  position INT UNSIGNED NOT NULL,
  created_by CHAR(36) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (goal_id) REFERENCES nudge_goals(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES nudge_users(id) ON DELETE CASCADE,
  UNIQUE KEY uq_nudge_goal_milestone_position (goal_id, position),
  INDEX (goal_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_milestone_shares (
  id CHAR(36) PRIMARY KEY,
  milestone_id CHAR(36) NOT NULL,
  goal_id CHAR(36) NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  created_by CHAR(36) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  feed_published_at DATETIME(3) NULL,
  revoked_at DATETIME(3) NULL,
  FOREIGN KEY (milestone_id) REFERENCES nudge_goal_milestones(id) ON DELETE CASCADE,
  FOREIGN KEY (goal_id) REFERENCES nudge_goals(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES nudge_users(id) ON DELETE CASCADE,
  INDEX (milestone_id, revoked_at),
  INDEX idx_nudge_shares_feed (feed_published_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_user_blocks (
  blocker_user_id CHAR(36) NOT NULL,
  blocked_user_id CHAR(36) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (blocker_user_id, blocked_user_id),
  FOREIGN KEY (blocker_user_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
  FOREIGN KEY (blocked_user_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
  INDEX idx_nudge_user_blocks_blocked (blocked_user_id, blocker_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_admin_users (
  user_id CHAR(36) PRIMARY KEY,
  granted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  granted_by CHAR(36) NULL,
  FOREIGN KEY (user_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
  FOREIGN KEY (granted_by) REFERENCES nudge_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_admin_audit_events (
  id CHAR(36) PRIMARY KEY,
  actor_user_id CHAR(36) NULL,
  actor_type ENUM('admin','bootstrap_operator','unknown') NOT NULL,
  event_type ENUM('admin_role_granted','admin_role_discovered','public_report_resolved','public_report_dismissed','account_suspended','account_restored') NOT NULL,
  target_type ENUM('admin_user','public_milestone_report','user_account') NOT NULL,
  target_id CHAR(36) NOT NULL,
  summary VARCHAR(280) NOT NULL,
  metadata JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (actor_user_id) REFERENCES nudge_users(id) ON DELETE SET NULL,
  INDEX idx_nudge_admin_audit_created (created_at),
  INDEX idx_nudge_admin_audit_target (target_type, target_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_public_milestone_reports (
  id CHAR(36) PRIMARY KEY,
  share_id CHAR(36) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  status ENUM('open','resolved','dismissed') NOT NULL DEFAULT 'open',
  action ENUM('none','share_revoked') NOT NULL DEFAULT 'none',
  moderator_id CHAR(36) NULL,
  moderator_note VARCHAR(500) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at DATETIME(3) NULL,
  FOREIGN KEY (share_id) REFERENCES nudge_milestone_shares(id) ON DELETE CASCADE,
  FOREIGN KEY (moderator_id) REFERENCES nudge_users(id) ON DELETE SET NULL,
  INDEX (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_goal_members (
  goal_id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  role ENUM('owner','participant','reviewer') NOT NULL,
  verification_method ENUM('friend_review','github_activity') NOT NULL DEFAULT 'friend_review',
  github_installation_id VARCHAR(32) NULL,
  github_repository_id VARCHAR(32) NULL,
  github_repository_name VARCHAR(255) NULL,
  leaderboard_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  joined_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (goal_id, user_id),
  FOREIGN KEY (goal_id) REFERENCES nudge_goals(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
  INDEX (user_id, role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_goal_schedules (
  id CHAR(36) PRIMARY KEY,
  goal_id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  weekday_mask TINYINT UNSIGNED NOT NULL,
  due_time TIME NOT NULL,
  timezone VARCHAR(80) NOT NULL,
  effective_from DATE NOT NULL,
  effective_to DATE NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  end_date DATE NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_nudge_goal_schedule_version (goal_id, user_id, effective_from),
  FOREIGN KEY (goal_id, user_id) REFERENCES nudge_goal_members(goal_id, user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_goal_occurrences (
  id CHAR(36) PRIMARY KEY,
  schedule_id CHAR(36) NOT NULL,
  goal_id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  local_date DATE NOT NULL,
  due_at_utc DATETIME(3) NOT NULL,
  timezone VARCHAR(80) NOT NULL,
  exemption_state ENUM('none','freeze','other') NOT NULL DEFAULT 'none',
  exemption_reason VARCHAR(280) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY (schedule_id, local_date),
  INDEX (user_id, local_date),
  FOREIGN KEY (schedule_id) REFERENCES nudge_goal_schedules(id) ON DELETE CASCADE,
  FOREIGN KEY (goal_id, user_id) REFERENCES nudge_goal_members(goal_id, user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_goal_invitations (
  id CHAR(36) PRIMARY KEY,
  goal_id CHAR(36) NOT NULL,
  invited_email VARCHAR(254) NOT NULL,
  invited_user_id CHAR(36) NULL,
  role ENUM('reviewer','participant') NOT NULL DEFAULT 'reviewer',
  token_hash CHAR(64) NOT NULL UNIQUE,
  status ENUM('pending','accepted','revoked','expired') NOT NULL DEFAULT 'pending',
  expires_at DATETIME NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (goal_id) REFERENCES nudge_goals(id) ON DELETE CASCADE,
  FOREIGN KEY (invited_user_id) REFERENCES nudge_users(id) ON DELETE SET NULL,
  INDEX (goal_id, status),
  INDEX (invited_email, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_check_ins (
  id CHAR(36) PRIMARY KEY,
  goal_id CHAR(36) NOT NULL,
  milestone_id CHAR(36) NULL,
  occurrence_id CHAR(36) NULL,
  user_id CHAR(36) NOT NULL,
  reviewer_id CHAR(36) NULL,
  note VARCHAR(5000) NOT NULL,
  state ENUM('submitted','confirmed','correction_requested') NOT NULL DEFAULT 'submitted',
  current_submission_version INT UNSIGNED NOT NULL DEFAULT 1,
  dispute_status ENUM('none','open','resolved') NOT NULL DEFAULT 'none',
  submitted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewer_assigned_at DATETIME(3) NULL,
  reviewer_reminded_at DATETIME(3) NULL,
  operation_key CHAR(64) NOT NULL,
  FOREIGN KEY (occurrence_id) REFERENCES nudge_goal_occurrences(id) ON DELETE SET NULL,
  FOREIGN KEY (goal_id) REFERENCES nudge_goals(id) ON DELETE CASCADE,
  FOREIGN KEY (milestone_id) REFERENCES nudge_goal_milestones(id) ON DELETE SET NULL,
  FOREIGN KEY (user_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
  FOREIGN KEY (reviewer_id) REFERENCES nudge_users(id) ON DELETE SET NULL,
  UNIQUE KEY (goal_id, operation_key),
  INDEX (goal_id, submitted_at),
  INDEX (reviewer_id, state)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_push_subscriptions (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  endpoint_hash CHAR(64) NOT NULL UNIQUE,
  endpoint VARCHAR(2048) NOT NULL,
  p256dh VARCHAR(128) NOT NULL,
  auth VARCHAR(64) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (user_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
  INDEX idx_nudge_push_subscriptions_user (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_notification_outbox (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_check_in_submissions (
  id CHAR(36) PRIMARY KEY,
  check_in_id CHAR(36) NOT NULL,
  goal_id CHAR(36) NOT NULL,
  submission_version INT UNSIGNED NOT NULL,
  note VARCHAR(5000) NOT NULL,
  operation_key CHAR(64) NOT NULL,
  submitted_at DATETIME(3) NOT NULL,
  UNIQUE KEY uq_nudge_check_in_submission_version (check_in_id, submission_version),
  UNIQUE KEY uq_nudge_check_in_submission_operation (goal_id, operation_key),
  FOREIGN KEY (check_in_id) REFERENCES nudge_check_ins(id) ON DELETE CASCADE,
  FOREIGN KEY (goal_id) REFERENCES nudge_goals(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_check_in_evidence (
  id CHAR(36) PRIMARY KEY,
  check_in_id CHAR(36) NOT NULL,
  submission_version INT UNSIGNED NOT NULL,
  mime_type VARCHAR(50) NOT NULL,
  size_bytes INT UNSIGNED NOT NULL,
  data MEDIUMBLOB NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (check_in_id, submission_version),
  FOREIGN KEY (check_in_id, submission_version)
    REFERENCES nudge_check_in_submissions(check_in_id, submission_version) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_check_in_reviews (
  id CHAR(36) PRIMARY KEY,
  check_in_id CHAR(36) NOT NULL,
  submission_version INT UNSIGNED NOT NULL DEFAULT 1,
  reviewer_id CHAR(36) NOT NULL,
  decision ENUM('confirmed','correction_requested') NOT NULL,
  reason VARCHAR(500) NOT NULL DEFAULT '',
  reviewed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (check_in_id) REFERENCES nudge_check_ins(id) ON DELETE CASCADE,
  CONSTRAINT fk_nudge_check_in_reviews_submission
    FOREIGN KEY (check_in_id, submission_version)
    REFERENCES nudge_check_in_submissions(check_in_id, submission_version) ON DELETE CASCADE,
  FOREIGN KEY (reviewer_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
  UNIQUE KEY uq_nudge_check_in_review_round (check_in_id, submission_version, reviewer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS nudge_check_in_assignment_history (
  id CHAR(36) PRIMARY KEY,
  check_in_id CHAR(36) NOT NULL,
  from_reviewer_id CHAR(36) NULL,
  to_reviewer_id CHAR(36) NULL,
  reason ENUM('initial','reviewer_reassigned','reviewer_removed','reviewer_silence','dispute_escalation') NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (check_in_id) REFERENCES nudge_check_ins(id) ON DELETE CASCADE,
  FOREIGN KEY (from_reviewer_id) REFERENCES nudge_users(id) ON DELETE SET NULL,
  FOREIGN KEY (to_reviewer_id) REFERENCES nudge_users(id) ON DELETE SET NULL,
  INDEX (check_in_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_integration_connections (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  provider ENUM('github') NOT NULL,
  provider_user_id VARCHAR(80) NULL,
  provider_login VARCHAR(255) NULL,
  installation_id VARCHAR(32) NULL,
  encrypted_access_token VARBINARY(4096) NULL,
  scope_text VARCHAR(500) NOT NULL DEFAULT '',
  status ENUM('connected','revoked','error') NOT NULL DEFAULT 'connected',
  last_error VARCHAR(500) NOT NULL DEFAULT '',
  connected_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  FOREIGN KEY (user_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
  UNIQUE KEY uq_nudge_integration_user_provider (user_id, provider),
  UNIQUE KEY uq_nudge_integration_installation_id (installation_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_github_repository_selections (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  installation_id VARCHAR(32) NOT NULL,
  repository_id VARCHAR(32) NOT NULL,
  full_name VARCHAR(255) NOT NULL,
  is_private BOOLEAN NOT NULL DEFAULT FALSE,
  selected_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (user_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
  UNIQUE KEY uq_nudge_github_selection (user_id, installation_id, repository_id),
  INDEX idx_nudge_github_selection_installation (user_id, installation_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_github_commit_events (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  repository VARCHAR(255) NOT NULL,
  sha CHAR(40) NOT NULL,
  committed_at DATETIME(3) NOT NULL,
  author_login VARCHAR(255) NULL,
  message_digest CHAR(64) NOT NULL,
  html_url VARCHAR(500) NOT NULL,
  first_seen_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (user_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
  UNIQUE KEY uq_nudge_github_commit (user_id, repository, sha)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_check_in_disputes (
  id CHAR(36) PRIMARY KEY,
  check_in_id CHAR(36) NOT NULL,
  submission_version INT UNSIGNED NOT NULL,
  opened_by CHAR(36) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  status ENUM('open','resolved') NOT NULL DEFAULT 'open',
  resolution ENUM('confirmed','correction_requested') NULL,
  resolution_reason VARCHAR(500) NULL,
  resolver_id CHAR(36) NULL,
  resolved_at DATETIME(3) NULL,
  escalated_at DATETIME(3) NULL,
  escalated_to CHAR(36) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (check_in_id) REFERENCES nudge_check_ins(id) ON DELETE CASCADE,
  FOREIGN KEY (check_in_id, submission_version)
    REFERENCES nudge_check_in_submissions(check_in_id, submission_version) ON DELETE CASCADE,
  FOREIGN KEY (opened_by) REFERENCES nudge_users(id) ON DELETE CASCADE,
  FOREIGN KEY (resolver_id) REFERENCES nudge_users(id) ON DELETE SET NULL,
  FOREIGN KEY (escalated_to) REFERENCES nudge_users(id) ON DELETE SET NULL,
  UNIQUE KEY uq_nudge_check_in_dispute_round (check_in_id, submission_version),
  INDEX (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nudge_ai_plan_generations (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (user_id) REFERENCES nudge_users(id) ON DELETE CASCADE,
  INDEX idx_nudge_ai_plan_user_time (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
