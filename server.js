const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { hashStaffPassword, verifyStaffPassword } = require('./staff-password');
const { randomUUID, createHash, timingSafeEqual } = require('node:crypto');

const windows = ['BEU', 'SASTE', 'SNAHS', 'SBAHM', 'SITE'];
const legacyFile = process.env.QUEUE_STATE_FILE || path.join(__dirname, 'data', 'queue.json');
const databaseFile = process.env.QUEUE_DB_FILE || path.join(path.dirname(legacyFile), 'queue.sqlite');
const assets = {
  '/': ['index.html', 'text/html'],
  '/join': ['index.html', 'text/html'],
  '/staff': ['staff.html', 'text/html'],
  '/tv': ['tv.html', 'text/html'],
  '/css/styles.css': ['css/styles.css', 'text/css'],
  '/css/staff.css': ['css/staff.css', 'text/css'],
  '/js/queue.js': ['js/queue.js', 'text/javascript'],
  '/js/student.js': ['js/student.js', 'text/javascript'],
  '/js/tv.js': ['js/tv.js', 'text/javascript'],
  '/js/staff.js': ['js/staff.js', 'text/javascript'],
  '/js/tailwind-config.js': ['js/tailwind-config.js', 'text/javascript'],
};
function databaseMode() {
  const mode = process.env.QUEUE_DATABASE_MODE ?? 'supabase';
  if (mode !== 'supabase' && mode !== 'sqlite') {
    throw new Error('QUEUE_DATABASE_MODE must be supabase or sqlite.');
  }
  return mode;
}

function createStore(mode = databaseMode()) {
  if (mode === 'supabase') {
    const url = process.env.QUEUE_DATABASE_URL?.trim();
    if (!url) {
      throw new Error('Set QUEUE_DATABASE_URL to your Supabase connection string before starting the server.');
    }
    const { createSupabasePool, openSupabaseStore } = require('./supabase-store');
    return openSupabaseStore(createSupabasePool(url));
  }
  const { openQueueStore } = require('./queue-store');
  const local = openQueueStore(databaseFile, legacyFile, windows);
  let state = local.load();
  return {
    read: () => state,
    change(work) {
      const next = structuredClone(state);
      const result = work(next);
      local.save(state, next);
      state = next;
      return result;
    },
    close: local.close,
  };
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function issue(queue, studentId, deptCode) {
  const windowNum = windows.indexOf(deptCode) + 1;
  if (!windowNum) fail(400, 'Choose a department.');
  if (typeof studentId !== 'string' || !/^[a-zA-Z0-9-]{4,32}$/.test(studentId)) {
    fail(400, 'Enter a student ID with 4–32 letters, digits, or hyphens.');
  }
  const next = (queue.counters[deptCode] || 0) + 1;
  queue.counters[deptCode] = next;
  const ticket = {
    id: randomUUID(), studentId, deptCode, windowNum, status: 'waiting',
    queueNum: deptCode + '-' + String(next).padStart(3, '0'),
    createdAt: new Date().toISOString(),
  };
  queue.tickets.push(ticket);
  return ticket;
}

function advance(queue, windowNum) {
  if (!queue.windowActive[windowNum]) return;
  const waiting = queue.tickets.find(t => t.windowNum === windowNum && t.status === 'waiting');
  if (waiting) {
    waiting.status = 'serving';
    queue.lastCall = { id: randomUUID(), queueNum: waiting.queueNum, windowNum, at: Date.now() };
  }
}

function hasActiveTicket(queue, studentId) {
  return typeof studentId === 'string' && queue.tickets.some(ticket =>
    ticket.studentId.toLowerCase() === studentId.toLowerCase() && ['waiting', 'serving'].includes(ticket.status)
  );
}

function applyAction(queue, body, studentKey) {
  const { action, windowNum, ticketId } = body;
  if (action === 'issue') {
    if (!/^[a-f0-9]{32}$/.test(studentKey)) fail(400, 'A student session is required.');
    const studentHash = digest(studentKey).toString('hex');
    const prior = queue.tickets.find(t => t.studentKey === studentHash);
    if (prior) return prior;
    if (hasActiveTicket(queue, body.studentId)) fail(409, 'This student already has an active ticket.');
    const ticket = issue(queue, body.studentId, body.deptCode);
    ticket.studentKey = studentHash;
    return ticket;
  }
  const ticket = queue.tickets.find(t => t.id === ticketId);
  if (action === 'cancel') {
    if (!studentKey || ticket?.studentKey !== digest(studentKey).toString('hex')) fail(403, 'This ticket belongs to another session.');
    if (ticket.status !== 'waiting') fail(409, 'Only waiting tickets can be cancelled.');
    ticket.status = 'cancelled';
    return;
  }
  if (action === 'recall') {
    if (ticket?.status !== 'skipped') fail(409, 'Only skipped tickets can be recalled.');
    if (hasActiveTicket(queue, ticket.studentId)) fail(409, 'This student already has an active ticket.');
    ticket.status = 'waiting';
    return;
  }
  if (action === 'peak') {
    queue.peakMode = !queue.peakMode;
    windows.forEach((_, i) => { queue.windowActive[i + 1] = queue.peakMode || i % 2 === 0; });
    return;
  }
  if (action === 'demo') {
    windows.forEach(code => issue(queue, 'DEMO-' + randomUUID().slice(0, 8), code));
    return;
  }
  if (!Number.isInteger(windowNum) || !windows[windowNum - 1]) fail(400, 'Choose a window.');
  if (action === 'toggle') {
    queue.windowActive[windowNum] = !queue.windowActive[windowNum];
    return;
  }
  const serving = queue.tickets.find(t => t.windowNum === windowNum && t.status === 'serving');
  if (['call', 'finish', 'skip'].includes(action) && (serving?.id ?? null) !== (body.servingId ?? null)) {
    fail(409, 'This window changed. Check the current ticket and try again.');
  }
  if (action === 'call') {
    if (serving) fail(409, 'Finish or skip the current ticket before calling the next one.');
    if (!queue.windowActive[windowNum]) fail(409, 'Open this window before calling a ticket.');
    advance(queue, windowNum);
  } else if (action === 'finish' || action === 'skip') {
    if (!serving) fail(409, 'This window has no active ticket.');
    serving.status = action === 'skip' ? 'skipped' : 'completed';
    if (action === 'skip') advance(queue, windowNum);
  } else {
    fail(400, 'Unknown queue action.');
  }
}

const sessions = new Map();
const cookieName = 'spup_staff';
const sessionHours = 8;
const loginAttempts = new Map();

function digest(value) {
  return createHash('sha256').update(value).digest();
}

function sessionToken(req) {
  return (req.headers.cookie || '').match(/(?:^|;\s*)spup_staff=([a-f0-9-]+)/)?.[1];
}

function staffSession(req) {
  const token = sessionToken(req);
  const session = sessions.get(token);
  if (session?.expires > Date.now()) return session;
  sessions.delete(token);
  return null;
}

async function login(store, req, res, body) {
  const ip = req.socket?.remoteAddress || 'local';
  const now = Date.now();
  for (const [key, entry] of loginAttempts) if (entry.until <= now) loginAttempts.delete(key);
  const attempts = loginAttempts.get(ip) || { count: 0, until: now + 60000 };
  if (attempts.count >= 10) fail(429, 'Too many sign-in attempts. Try again in a minute.');
  const { role, password } = body;
  const windowNum = typeof role === 'string' && /^window-[1-5]$/.test(role) ? Number(role.slice(-1)) : null;
  // Count attempts before any asynchronous password check.
  attempts.count++;
  loginAttempts.set(ip, attempts);
  let accepted = false;
  if ((role === 'admin' || windowNum) && typeof password === 'string' && password.length <= 256) {
    if (store.staffPassword) {
      const stored = await store.staffPassword(role);
      accepted = await verifyStaffPassword(password, stored);
      if (accepted) accepted = stored === await store.staffPassword(role);
    } else {
      const expected = role === 'admin' ? process.env.QUEUE_ADMIN_PASSWORD :
        process.env['QUEUE_WINDOW_' + windowNum + '_PASSWORD'];
      accepted = Boolean(expected) && timingSafeEqual(digest(password), digest(expected));
    }
  }
  if (!accepted) fail(401, 'The staff role or password is incorrect.');
  loginAttempts.delete(ip);
  for (const [key, session] of sessions) if (session.expires <= now) sessions.delete(key);
  sessions.delete(sessionToken(req));
  const token = randomUUID();
  sessions.set(token, { role, windowNum, expires: now + sessionHours * 3600000 });
  return json(res, 200, { role, windowNum }, { 'Set-Cookie': staffCookie(token, sessionHours * 3600) });
}

function staffCookie(token, age) {
  return cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age +
    (process.env.QUEUE_SECURE_COOKIE === '1' ? '; Secure' : '');
}

function authorize(body, staff, state) {
  if (['issue', 'cancel'].includes(body.action)) return;
  if (!staff) fail(401, 'Sign in to manage the queue.');
  if (staff.role === 'admin') return;
  const target = body.action === 'recall' ? state.tickets.find(t => t.id === body.ticketId)?.windowNum : body.windowNum;
  if (!['call', 'skip', 'finish', 'recall', 'toggle'].includes(body.action) || target !== staff.windowNum) {
    fail(403, 'You can only manage your assigned window.');
  }
}

function publicTicket(ticket, staff, studentHash) {
  const { studentKey, studentId, id, ...summary } = ticket;
  const owns = Boolean(studentHash && studentKey === studentHash);
  return staff?.role === 'admin' || staff?.windowNum === ticket.windowNum || owns
    ? { ...summary, studentId, id, ...(owns ? { own: true } : {}) }
    : summary;
}

function snapshot(state, staff, studentKey) {
  const studentHash = studentKey ? digest(studentKey).toString('hex') : null;
  return {
    windowActive: state.windowActive, peakMode: state.peakMode, lastCall: state.lastCall,
    staff: staff && { role: staff.role, windowNum: staff.windowNum },
    tickets: state.tickets.map(ticket => publicTicket(ticket, staff, studentHash)),
  };
}

function json(res, code, body, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (Buffer.byteLength(body) > 8192) fail(413, 'Request is too large.');
  }
  try {
    const parsed = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    fail(400, 'Invalid request.');
  }
}

async function handleRequest(store, req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const staff = staffSession(req);
    const suppliedKey = req.headers['x-student-key'] || '';
    const studentKey = /^[a-f0-9]{32}$/.test(suppliedKey) ? suppliedKey : '';
    if (req.method === 'GET' && url.pathname === '/api/queue') {
      return json(res, 200, snapshot(await store.read(), staff, studentKey));
    }
    if (url.pathname === '/api/cashier-accounts' && ['GET', 'POST'].includes(req.method)) {
      if (!staff) fail(401, 'Sign in to manage cashier accounts.');
      if (staff.role !== 'admin') fail(403, 'Only the administrator can manage cashier accounts.');
      if (!store.cashierAccounts || !store.setCashierPassword) {
        fail(503, 'Cashier account management requires a Supabase connection.');
      }
      if (req.method === 'GET') return json(res, 200, { accounts: await store.cashierAccounts() });
      if (req.headers['content-type'] !== 'application/json') fail(415, 'Send JSON.');
      const { role, password } = await readBody(req);
      if (typeof role !== 'string' || !/^window-[1-5]$/.test(role)) fail(400, 'Choose a cashier window.');
      if (typeof password !== 'string' || password.length < 8 || password.length > 256) {
        fail(400, 'Use a password with 8–256 characters.');
      }
      const hash = await hashStaffPassword(password);
      if (staffSession(req)?.role !== 'admin') fail(401, 'Sign in again to save the password.');
      await store.setCashierPassword(role, Number(role.slice(-1)), hash);
      for (const [token, session] of sessions) {
        if (session.role === role) sessions.delete(token);
      }
      return json(res, 200, { message: 'Cashier password saved. The cashier must sign in again.' });
    }
    if (req.method === 'POST' && url.pathname === '/api/login') {
      if (req.headers['content-type'] !== 'application/json') fail(415, 'Send JSON.');
      return await login(store, req, res, await readBody(req));
    }
    if (req.method === 'POST' && url.pathname === '/api/logout') {
      if (req.headers['content-type'] !== 'application/json') fail(415, 'Send JSON.');
      sessions.delete(sessionToken(req));
      return json(res, 200, {}, { 'Set-Cookie': staffCookie('', 0) });
    }
    if (req.method === 'POST' && url.pathname === '/api/queue') {
      if (req.headers['content-type'] !== 'application/json') fail(415, 'Send JSON.');
      const body = await readBody(req);
      const result = await store.change(state => {
        authorize(body, staff, state);
        const ticket = applyAction(state, body, studentKey);
        return {
          ticket: ticket && publicTicket(ticket, staff, digest(studentKey).toString('hex')),
          state: snapshot(state, staff, studentKey),
        };
      });
      return json(res, 200, result);
    }
    const asset = Object.hasOwn(assets, url.pathname) && assets[url.pathname];
    if (req.method === 'GET' && asset) {
      res.writeHead(200, { 'Content-Type': asset[1] + '; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(path.join(__dirname, asset[0])));
    }
    json(res, 404, { error: 'Not found.' });
  } catch (err) {
    if (!err.status) console.error(err);
    json(res, err.status || 500, { error: err.status ? err.message : 'The queue could not be saved.' });
  }
}

function createQueueServer(store = createStore()) {
  return { handleRequest: handleRequest.bind(null, store), close: store.close, ready: () => store.read() };
}

async function main() {
  require('./queue-config').loadQueueConfig();
  const mode = databaseMode();
  const queue = createQueueServer(createStore(mode));
  try {
    await queue.ready();
    const server = http.createServer(queue.handleRequest);
    server.once('error', async error => {
      console.error(error.message);
      await queue.close();
      process.exitCode = 1;
    });
    server.listen(Number(process.env.PORT || 3000), process.env.QUEUE_HOST || '127.0.0.1', () => {
      const database = mode === 'supabase' ? 'Supabase PostgreSQL' : 'local SQLite';
      console.log('Queue listening on port ' + server.address().port + ' using ' + database);
    });
  } catch (error) {
    await queue.close();
    throw error;
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('Queue startup failed:', error.code || error.message);
    process.exitCode = 1;
  });
}
module.exports = { createQueueServer };
