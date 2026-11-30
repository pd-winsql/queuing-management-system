const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');

function loadQueueConfig() {
  const file = path.join(__dirname, 'data', 'supabase.env');
  if (!fs.existsSync(file)) return;
  const values = parseEnv(fs.readFileSync(file, 'utf8'));
  // Local configuration takes precedence over stale terminal values.
  for (const [key, value] of Object.entries(values)) {
    if (key.startsWith('QUEUE_')) process.env[key] = value;
  }
  const certificate = process.env.QUEUE_DATABASE_CA_FILE;
  if (certificate) process.env.QUEUE_DATABASE_CA_FILE = path.resolve(__dirname, certificate);
}

module.exports = { loadQueueConfig };
