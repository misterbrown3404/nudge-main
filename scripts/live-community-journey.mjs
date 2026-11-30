import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { db } from '../server/db.mjs';
import { grantAdminAccess } from '../server/admin.mjs';

const origin = process.env.LIVE_NUDGE_ORIGIN || 'http://127.0.0.1:3102';
const suffix = `${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}-${randomBytes(3).toString('hex')}`;
const password = `Nudge-Live-${randomBytes(12).toString('hex')}!`;
const people = [
  { name: 'Community QA Owner', email: `community-owner-${suffix}@example.test` },
  { name: 'Community QA Reviewer', email: `community-reviewer-${suffix}@example.test` },
  { name: 'Community QA Moderator', email: `community-moderator-${suffix}@example.test` },
];
const createdUserIds = [];
let goalId = null;
let moderatorId = null;
let browser;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

async function signupAndOnboard(context, person, createGoal = false) {
  const page = await context.newPage();
  await page.goto(`${origin}/signup/`);
  await page.getByLabel('What should we call you?').fill(person.name);
  await page.getByLabel('Email address').fill(person.email);
  await page.locator('input[data-field="password"]').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL('**/onboarding/');
  await page.locator('label.goal-choice-learning input').check();
  await page.locator('#first-goal').fill('Finish a short learning project');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.locator('#profile-name').fill(person.name);
  await page.getByRole('button', { name: 'Save and start my day one' }).click();
  await page.waitForURL('**/today/**');
  const auth = await context.request.get(`${origin}/api/auth/me`);
  check(auth.ok(), `Could not read the new ${person.name} session.`);
  const { user } = await auth.json();
  createdUserIds.push(user.id);
  if (!createGoal) return { page, user };

  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [year, month, date] = day.split('-').map(Number);
  const endDate = new Date(Date.UTC(year, month - 1, date + 7)).toISOString().slice(0, 10);
  await page.getByLabel('Goal name').fill('Community QA learning goal');
  await page.getByLabel('Category').selectOption('learning');
  await page.getByLabel('What can you finish in your first session?').fill('Complete a short practice lesson.');
  await page.locator('input[aria-label="Monday"]').check();
  await page.locator('#new-goal-end-date').fill(endDate);
  await page.getByRole('button', { name: 'Create active goal' }).click();
  await page.locator('#selected-goal').filter({ hasText: 'Community QA learning goal' }).waitFor();
  await page.getByLabel('Add a milestone').fill('Complete the first practice lesson');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.locator('.milestone-copy strong').filter({ hasText: 'Complete the first practice lesson' }).waitFor();
  return { page, user };
}

async function valueFromDatabase(query, params) {
  const [rows] = await db.execute(query, params);
  return rows[0] || null;
}

try {
  const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  browser = await chromium.launch({ headless: true, ...(existsSync(chromePath) ? { executablePath: chromePath } : {}) });
  const ownerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const { page: ownerPage, user: owner } = await signupAndOnboard(ownerContext, people[0], true);
  const goalsResponse = await ownerContext.request.get(`${origin}/api/goals/`);
  const { goals } = await goalsResponse.json();
  goalId = goals.find(goal => goal.title === 'Community QA learning goal')?.id;
  check(Boolean(goalId), 'The QA goal was not saved in MySQL.');

  await ownerPage.getByLabel('Invite a friend to review').fill(people[1].email);
  await ownerPage.getByRole('button', { name: 'Invite' }).click();
  const inviteHref = await ownerPage.locator('.account-invite-link a').getAttribute('href');
  check(Boolean(inviteHref), 'The reviewer invitation link was not created.');

  const reviewerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const { page: reviewerPage, user: reviewer } = await signupAndOnboard(reviewerContext, people[1]);
  await reviewerPage.goto(new URL(inviteHref, origin).toString());
  await reviewerPage.getByRole('button', { name: 'Accept reviewer invitation' }).click();
  await reviewerPage.getByRole('status').getByText('Invitation accepted.').waitFor();

  await ownerPage.goto(`${origin}/today/`);
  await ownerPage.getByLabel('Milestone for this check-in').selectOption({ label: 'Complete the first practice lesson' });
  await ownerPage.getByLabel('What did you work on?').fill('Completed the lesson and wrote a short explanation of the main idea.');
  await ownerPage.getByRole('button', { name: 'Submit check-in' }).click();
  await ownerPage.getByText('Waiting for review', { exact: true }).waitFor();

  await reviewerPage.goto(`${origin}/today/`);
  await reviewerPage.getByRole('heading', { name: people[0].name }).waitFor();
  await reviewerPage.getByRole('button', { name: 'Confirm', exact: true }).click();
  await reviewerPage.getByText('Friend confirmed', { exact: true }).last().waitFor();

  await ownerPage.reload();
  await ownerPage.getByRole('button', { name: 'Preview share card' }).click();
  await ownerPage.getByRole('button', { name: 'Create share link' }).click();
  await ownerPage.getByRole('button', { name: 'Share to Community' }).waitFor();
  await ownerPage.getByRole('button', { name: 'Share to Community' }).click();
  await ownerPage.getByText('Shared to Community.', { exact: false }).waitFor();

  await reviewerPage.goto(`${origin}/community/`);
  const communityCard = reviewerPage.locator('.community-card').filter({ hasText: 'Complete the first practice lesson' });
  await communityCard.getByRole('button', { name: 'Hide member' }).click();
  await communityCard.getByRole('button', { name: 'Hide updates' }).click();
  await reviewerPage.getByText('Updates shared by Community QA Owner are hidden for you.', { exact: true }).waitFor();
  await reviewerPage.goto(`${origin}/settings/visibility/`);
  await reviewerPage.getByRole('heading', { name: people[0].name, exact: true }).waitFor();
  await reviewerPage.getByRole('button', { name: 'Unhide member' }).click();
  await reviewerPage.getByText('No hidden members').waitFor();

  await reviewerPage.goto(`${origin}/community/`);
  const visibleCard = reviewerPage.locator('.community-card').filter({ hasText: 'Complete the first practice lesson' });
  await visibleCard.getByRole('button', { name: 'Report', exact: true }).click();
  await reviewerPage.getByLabel('What should moderators review?').fill('Live QA check: confirm the report reaches moderator review and can be resolved.');
  await visibleCard.getByRole('button', { name: 'Send report' }).click();
  await reviewerPage.getByText('Thanks. Nudge moderators will review this milestone.').waitFor();

  await ownerPage.goto(`${origin}/settings/visibility/`);
  const shareCard = ownerPage.locator('.visibility-card').filter({ hasText: 'Complete the first practice lesson' });
  await shareCard.getByRole('button', { name: 'Revoke public link' }).click();
  await ownerPage.getByRole('group', { name: 'Confirm revoking Complete the first practice lesson link' }).getByRole('button', { name: 'Revoke public link' }).click();
  await ownerPage.getByText('The public link for “Complete the first practice lesson” was revoked.').waitFor();

  const moderatorContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const { page: moderatorPage, user: moderator } = await signupAndOnboard(moderatorContext, people[2]);
  moderatorId = moderator.id;
  const grant = await grantAdminAccess(db, people[2].email);
  check(grant.granted, 'Could not grant the temporary QA moderator access.');
  await moderatorPage.goto(`${origin}/admin/login/`);
  await moderatorPage.getByLabel('Email address').fill(people[2].email);
  await moderatorPage.locator('#admin-password').fill(password);
  await moderatorPage.getByRole('button', { name: 'Sign in to admin' }).click();
  await moderatorPage.waitForURL('**/admin/');
  await moderatorPage.goto(`${origin}/admin/reports/`);
  const reportCard = moderatorPage.locator('.admin-report-list li').filter({ hasText: 'Complete the first practice lesson' });
  await reportCard.getByRole('button', { name: 'Revoke link and resolve' }).click();
  await reportCard.getByText('resolved', { exact: true }).waitFor();

  const persisted = await valueFromDatabase(
    `SELECT c.state, c.dispute_status, s.revoked_at, r.status AS report_status, r.action AS report_action
     FROM nudge_goals g
     JOIN nudge_goal_milestones m ON m.goal_id = g.id
     JOIN nudge_check_ins c ON c.goal_id = g.id AND c.milestone_id = m.id AND c.user_id = g.owner_id
     JOIN nudge_milestone_shares s ON s.goal_id = g.id AND s.milestone_id = m.id AND s.created_by = g.owner_id
     JOIN nudge_public_milestone_reports r ON r.share_id = s.id
     WHERE g.id = ? ORDER BY c.submitted_at DESC, r.created_at DESC LIMIT 1`,
    [goalId],
  );
  check(persisted?.state === 'confirmed' && persisted?.dispute_status === 'none', 'The real check-in was not left reviewer-confirmed.');
  check(Boolean(persisted?.revoked_at), 'The owner-revoked public share did not persist.');
  check(persisted?.report_status === 'resolved' && persisted?.report_action === 'share_revoked', 'The report resolution was not persisted.');
  const [blocks] = await db.execute('SELECT COUNT(*) AS count FROM nudge_user_blocks WHERE blocker_user_id = ? AND blocked_user_id = ?', [reviewer.id, owner.id]);
  check(Number(blocks[0].count) === 0, 'The reviewer hide choice was not cleared by unhide.');

  console.log(JSON.stringify({
    journey: 'passed',
    accounts: people.map(({ name, email }) => ({ name, email })),
    goalId,
    result: { checkIn: persisted.state, communityOptIn: 'published then removed by link revocation', hiddenMember: 'hidden then unhidden', share: 'revoked', report: persisted.report_status, moderationAction: persisted.report_action },
  }, null, 2));

  await ownerContext.close();
  await reviewerContext.close();
  await moderatorContext.close();
} catch (error) {
  console.error('Live Community journey failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
  if (moderatorId) {
    await db.execute('DELETE FROM nudge_admin_users WHERE user_id = ?', [moderatorId]);
    await db.execute("DELETE FROM nudge_admin_audit_events WHERE actor_type = 'bootstrap_operator' AND event_type = 'admin_role_granted' AND target_type = 'admin_user' AND target_id = ?", [moderatorId]);
  }
  const [createdAccounts] = await db.execute(
    `SELECT id FROM nudge_users WHERE email IN (${people.map(() => '?').join(',')})`,
    people.map(person => person.email),
  );
  const cleanupIds = [...new Set([...createdUserIds, ...createdAccounts.map(account => account.id)])];
  if (cleanupIds.length) {
    const placeholders = cleanupIds.map(() => '?').join(',');
    await db.execute(`DELETE FROM nudge_users WHERE id IN (${placeholders})`, cleanupIds);
  }
  await db.end();
}
