const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function openQueueStore(dbFile, legacyFile, departments) {
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = new DatabaseSync(dbFile);
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS cashier_windows (
        number INTEGER PRIMARY KEY,
        department TEXT NOT NULL UNIQUE,
        active INTEGER NOT NULL CHECK (active IN (0, 1)),
        counter INTEGER NOT NULL CHECK (counter >= 0)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS tickets (
        position INTEGER PRIMARY KEY,
        id TEXT NOT NULL UNIQUE,
        queue_number TEXT NOT NULL UNIQUE,
        department TEXT NOT NULL REFERENCES cashier_windows(department),
        student_id TEXT NOT NULL,
        student_key TEXT UNIQUE,
        status TEXT NOT NULL CHECK (status IN ('waiting', 'serving', 'completed', 'skipped', 'cancelled')),
        created_at TEXT NOT NULL
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS one_serving_per_window
        ON tickets(department) WHERE status = 'serving';
      CREATE UNIQUE INDEX IF NOT EXISTS one_active_ticket_per_student
        ON tickets(lower(student_id)) WHERE status IN ('waiting', 'serving');
      CREATE TABLE IF NOT EXISTS queue_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        peak_mode INTEGER NOT NULL CHECK (peak_mode IN (0, 1)),
        last_call TEXT
      ) STRICT;
    `);

    function transaction(write) {
      db.exec('BEGIN IMMEDIATE');
      try {
        write();
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }

    const addWindow = db.prepare('INSERT INTO cashier_windows VALUES (?, ?, ?, ?)');
    const updateWindow = db.prepare('UPDATE cashier_windows SET active = ?, counter = ? WHERE number = ?');
    const addTicket = db.prepare(`
      INSERT INTO tickets (id, queue_number, department, student_id, student_key, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const updateStatus = db.prepare('UPDATE tickets SET status = ? WHERE id = ?');
    const saveSettings = db.prepare(`
      INSERT INTO queue_settings VALUES (1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET peak_mode = excluded.peak_mode, last_call = excluded.last_call
    `);
    const getSettings = db.prepare('SELECT peak_mode, last_call FROM queue_settings WHERE id = 1');

    function insertTicket(ticket) {
      addTicket.run(ticket.id, ticket.queueNum, ticket.deptCode, ticket.studentId,
        ticket.studentKey ?? null, ticket.status, ticket.createdAt);
    }

    function saveQueueSettings(queue) {
      saveSettings.run(Number(queue.peakMode), queue.lastCall ? JSON.stringify(queue.lastCall) : null);
    }

    transaction(() => {
      if (getSettings.get()) return;
      const legacy = fs.existsSync(legacyFile) ? JSON.parse(fs.readFileSync(legacyFile, 'utf8')) : {
        tickets: [], counters: {}, windowActive: {}, peakMode: true, lastCall: null,
      };
      for (const [index, department] of departments.entries()) {
        const number = index + 1;
        addWindow.run(number, department, Number(legacy.windowActive[number] ?? true), legacy.counters[department] ?? 0);
      }
      for (const ticket of legacy.tickets) insertTicket(ticket);
      saveQueueSettings(legacy);
    });

    function load() {
      const windows = db.prepare('SELECT * FROM cashier_windows ORDER BY number').all();
      const settings = getSettings.get();
      const tickets = db.prepare(`
        SELECT t.id, t.queue_number AS queueNum, t.department AS deptCode, w.number AS windowNum,
               t.student_id AS studentId, t.student_key AS studentKey, t.status, t.created_at AS createdAt
        FROM tickets t JOIN cashier_windows w ON t.department = w.department
        ORDER BY t.position
      `).all();
      return {
        tickets,
        counters: Object.fromEntries(windows.map(w => [w.department, w.counter])),
        windowActive: Object.fromEntries(windows.map(w => [w.number, Boolean(w.active)])),
        peakMode: Boolean(settings.peak_mode),
        lastCall: settings.last_call ? JSON.parse(settings.last_call) : null,
      };
    }

    function save(previous, next) {
      transaction(() => {
        // Existing tickets retain their issue order. Only their statuses can change.
        const changes = previous.tickets.flatMap((ticket, i) => {
          const updated = next.tickets[i];
          return ticket.status === updated.status ? [] : [{ from: ticket.status, ticket: updated }];
        });
        // Release the serving slot before assigning it to the next ticket.
        for (const { from, ticket } of changes) {
          if (from === 'serving') updateStatus.run(ticket.status, ticket.id);
        }
        for (const { from, ticket } of changes) {
          if (from !== 'serving') updateStatus.run(ticket.status, ticket.id);
        }
        for (const ticket of next.tickets.slice(previous.tickets.length)) insertTicket(ticket);
        for (const [index, department] of departments.entries()) {
          const number = index + 1;
          if (previous.windowActive[number] !== next.windowActive[number] ||
              previous.counters[department] !== next.counters[department]) {
            updateWindow.run(Number(next.windowActive[number]), next.counters[department] ?? 0, number);
          }
        }
        if (previous.peakMode !== next.peakMode || previous.lastCall?.id !== next.lastCall?.id) {
          saveQueueSettings(next);
        }
      });
    }

    return { load, save, close: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
}

module.exports = { openQueueStore };
