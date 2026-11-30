const fs = require('node:fs');
const path = require('node:path');
const { openQueueStore } = require('../queue-store');
const { createSupabasePool, openSupabaseStore } = require('../supabase-store');

function importQueue(destination, source) {
  return destination.change(queue => {
    if (queue.tickets.length || Object.values(queue.counters).some(Boolean) ||
        Object.values(queue.windowActive).some(active => !active) || !queue.peakMode || queue.lastCall) {
      throw new Error('The destination queue is already in use. Import requires a fresh queue.');
    }
    Object.assign(queue, source);
    return queue.tickets.length;
  });
}

async function main() {
  require('../queue-config').loadQueueConfig();
  const url = process.env.QUEUE_DATABASE_URL;
  if (!url) throw new Error('Set QUEUE_DATABASE_URL before importing.');
  const dbFile = path.resolve(process.argv[2] || path.join(__dirname, '..', 'data', 'queue.sqlite'));
  if (!fs.existsSync(dbFile)) throw new Error('SQLite source file does not exist.');
  const source = openQueueStore(dbFile, dbFile + '.no-legacy-file', ['BEU', 'SASTE', 'SNAHS', 'SBAHM', 'SITE']);
  try {
    const destination = openSupabaseStore(createSupabasePool(url));
    try {
      console.log('Imported ' + await importQueue(destination, source.load()) + ' tickets.');
    } finally {
      await destination.close();
    }
  } finally {
    source.close();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('Import failed:', error.code || error.message);
    process.exitCode = 1;
  });
}
module.exports = { importQueue };
