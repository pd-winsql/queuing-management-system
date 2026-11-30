const { createSupabasePool } = require('../supabase-store');
const { hashStaffPassword } = require('../staff-password');

async function seedTestStaff(client) {
  const accounts = [
    ...Array.from({ length: 5 }, (_, i) => ['window-' + (i + 1), i + 1, 'password' + (i + 1)]),
    ['admin', null, 'password6'],
  ];
  let count = 0;
  await client.query('BEGIN');
  try {
    for (const [role, window, password] of accounts) {
      const result = await client.query(`
        INSERT INTO spup_queue.staff_accounts (role, window_number, password_hash)
        VALUES ($1, $2, $3)
        ON CONFLICT (role) DO NOTHING
        RETURNING role
      `, [role, window, await hashStaffPassword(password)]);
      count += result.rows.length;
    }
    await client.query('COMMIT');
    return count;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  require('../queue-config').loadQueueConfig();
  if (!process.argv.includes('--test-only')) throw new Error('Pass --test-only to seed a Supabase test project.');
  if (!process.env.QUEUE_DATABASE_URL) throw new Error('Set QUEUE_DATABASE_URL to your Supabase test project.');
  const pool = createSupabasePool(process.env.QUEUE_DATABASE_URL);
  try {
    const client = await pool.connect();
    try {
      const count = await seedTestStaff(client);
      console.log('Created ' + count + ' staff test accounts. Existing accounts were kept.');
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('Staff seed failed:', error.code || error.message);
    process.exitCode = 1;
  });
}
module.exports = { seedTestStaff };
