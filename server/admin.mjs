import { randomUUID } from 'node:crypto';

export async function grantAdminAccess(executor, email) {
  const normalizedEmail = email.trim().toLowerCase();
  const [users] = await executor.execute('SELECT id FROM nudge_users WHERE email = ?', [normalizedEmail]);
  if (!users[0]) return { granted: false, accountFound: false };

  const conn = await executor.getConnection();
  try {
    await conn.beginTransaction();
    const [grant] = await conn.execute('INSERT IGNORE INTO nudge_admin_users (user_id) VALUES (?)', [users[0].id]);
    if (grant.affectedRows) {
      await conn.execute(
        `INSERT INTO nudge_admin_audit_events
         (id, actor_user_id, actor_type, event_type, target_type, target_id, summary, metadata)
         VALUES (?, NULL, 'bootstrap_operator', 'admin_role_granted', 'admin_user', ?, ?, JSON_OBJECT('source', 'grant-admin-cli'))`,
        [randomUUID(), users[0].id, 'Administrator access granted by the bootstrap command.'],
      );
    }
    await conn.commit();
    return { granted: Boolean(grant.affectedRows), accountFound: true };
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally { conn.release(); }
}
