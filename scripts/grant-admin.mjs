import { db } from '../server/db.mjs';
import { grantAdminAccess } from '../server/admin.mjs';

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npm run admin:grant -- moderator@example.com');
  process.exitCode = 2;
} else {
  try {
    const result = await grantAdminAccess(db, email);
    if (!result.accountFound) {
      console.error('No account exists for that email. Create the moderator account first.');
      process.exitCode = 1;
    } else console.log(result.granted ? 'Administrator access granted and recorded.' : 'Administrator access was already granted.');
  } finally { await db.end(); }
}
