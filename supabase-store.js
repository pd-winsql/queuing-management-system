const fs = require('node:fs');
const { Pool } = require('pg');

function createSupabasePool(connectionString) {
  let url;
  try {
    url = new URL(connectionString);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error();
  } catch {
    throw new Error('QUEUE_DATABASE_URL must be the PostgreSQL Session pooler connection string.');
  }
  // Keep TLS verification enabled even if the pasted dashboard URL has sslmode=require.
  const tlsOptions = ['sslmode', 'sslcert', 'sslkey', 'sslrootcert'];
  for (const option of tlsOptions) url.searchParams.delete(option);
  const caFile = process.env.QUEUE_DATABASE_CA_FILE;
  if (caFile && !fs.existsSync(caFile)) {
    throw new Error('Certificate file not found. Set QUEUE_DATABASE_CA_FILE in data/supabase.env to the downloaded certificate.');
  }
  const pool = new Pool({
    connectionString: url.toString(),
    ssl: { rejectUnauthorized: true, ...(caFile ? { ca: fs.readFileSync(caFile, 'utf8') } : {}) },
    max: 5,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
  });
  pool.on('error', error => console.error('Supabase connection dropped:', error.code || error.message));
  return pool;
}

function openSupabaseStore(pool) {
  async function transaction(begin, work) {
    const client = await pool.connect();
    let discard = false;
    try {
      await client.query(begin);
      const value = await work(client);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = true;
      }
      throw error;
    } finally {
      client.release(discard);
    }
  }

  async function load(client, lock = false) {
    const { rows: [settings] } = await client.query(
      'SELECT peak_mode, last_call FROM spup_queue.queue_settings WHERE id = 1' + (lock ? ' FOR UPDATE' : ''),
    );
    if (!settings) throw new Error('Queue settings are missing. Apply the Supabase migration.');
    const { rows: windows } = await client.query(
      'SELECT number, department, active, counter FROM spup_queue.cashier_windows ORDER BY number',
    );
    const { rows: tickets } = await client.query(`
      SELECT t.id, t.queue_number AS "queueNum", t.department AS "deptCode", w.number AS "windowNum",
             t.student_id AS "studentId", t.student_key AS "studentKey", t.status, t.created_at AS "createdAt"
      FROM spup_queue.tickets t JOIN spup_queue.cashier_windows w ON t.department = w.department
      ORDER BY t.position
    `);
    for (const ticket of tickets) ticket.createdAt = ticket.createdAt.toISOString();
    return {
      tickets,
      counters: Object.fromEntries(windows.map(w => [w.department, w.counter])),
      windowActive: Object.fromEntries(windows.map(w => [w.number, w.active])),
      peakMode: settings.peak_mode,
      lastCall: settings.last_call,
    };
  }

  async function save(client, previous, next) {
    // Release the current serving slot before another ticket can take it.
    const changes = previous.tickets.flatMap((ticket, i) => {
      const updated = next.tickets[i];
      return ticket.status === updated.status ? [] : [{ wasServing: ticket.status === 'serving', updated }];
    }).sort((a, b) => Number(b.wasServing) - Number(a.wasServing));
    for (const { updated } of changes) {
      await client.query('UPDATE spup_queue.tickets SET status = $1 WHERE id = $2', [updated.status, updated.id]);
    }
    for (const ticket of next.tickets.slice(previous.tickets.length)) {
      await client.query(`
        INSERT INTO spup_queue.tickets (id, queue_number, department, student_id, student_key, status, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
      `, [ticket.id, ticket.queueNum, ticket.deptCode, ticket.studentId, ticket.studentKey ?? null,
        ticket.status, ticket.createdAt]);
    }
    const windows = Object.keys(next.counters);
    for (const [index, department] of windows.entries()) {
      const number = index + 1;
      if (previous.windowActive[number] !== next.windowActive[number] ||
          previous.counters[department] !== next.counters[department]) {
        await client.query('UPDATE spup_queue.cashier_windows SET active = $1, counter = $2 WHERE department = $3',
          [next.windowActive[number], next.counters[department], department]);
      }
    }
    if (previous.peakMode !== next.peakMode || previous.lastCall?.id !== next.lastCall?.id) {
      await client.query('UPDATE spup_queue.queue_settings SET peak_mode = $1, last_call = $2 WHERE id = 1',
        [next.peakMode, next.lastCall]);
    }
  }

  return {
    read: () => transaction('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', load),
    change: work => transaction('BEGIN', async client => {
      const previous = await load(client, true);
      const next = structuredClone(previous);
      const result = work(next);
      await save(client, previous, next);
      return result;
    }),
    async cashierAccounts() {
      const { rows } = await pool.query(
        'SELECT w.number AS "windowNum", w.department, (a.role IS NOT NULL) AS configured ' +
        'FROM spup_queue.cashier_windows w LEFT JOIN spup_queue.staff_accounts a ' +
        "ON a.role = 'window-' || w.number::text ORDER BY w.number",
      );
      return rows;
    },
    async setCashierPassword(role, windowNum, hash) {
      await pool.query(
        'INSERT INTO spup_queue.staff_accounts (role, window_number, password_hash) VALUES ($1, $2, $3) ' +
        'ON CONFLICT (role) DO UPDATE SET password_hash = excluded.password_hash',
        [role, windowNum, hash],
      );
    },
    async staffPassword(role) {
      const { rows: [account] } = await pool.query(
        'SELECT password_hash FROM spup_queue.staff_accounts WHERE role = $1', [role],
      );
      return account?.password_hash;
    },
    close: () => pool.end(),
  };
}

module.exports = { createSupabasePool, openSupabaseStore };
