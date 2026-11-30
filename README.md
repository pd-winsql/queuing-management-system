# SPUP queue test setup

The app uses one Node.js server. Supabase PostgreSQL is the default. Set QUEUE_DATABASE_URL before starting Node. SQLite is available only when you explicitly set QUEUE_DATABASE_MODE to sqlite. Use Node.js 22.13 or later and run npm ci from the project folder.

## Set up Supabase

The server, staff seed, and import commands automatically load data/supabase.env. Values in this local file take precedence over old PowerShell variables.

1. Apply the queue migration once in the Supabase SQL Editor. Keep the spup_queue schema outside the Data API.
2. In data/supabase.env, save your complete Session pooler connection string as QUEUE_DATABASE_URL. Keep this file private. Set QUEUE_DATABASE_MODE=supabase.
3. Set QUEUE_DATABASE_CA_FILE="data/database-ca.crt" to use the certificate downloaded from Supabase. This path is relative to the project folder.
4. Run node server.js. Look for **using Supabase PostgreSQL** in the startup message. Connection failures stop startup.
To move existing records, stop the old server, apply the Supabase migration, set the connection string, and run **node scripts/import-sqlite.js**. The script reads data/queue.sqlite by default. Pass a path as the first argument to choose a different SQLite file. The import requires a fresh destination queue. Keep the SQLite file as a backup.

## Add staff accounts to Supabase

In the SQL Editor, run [the staff accounts migration](supabase/migrations/20261130000100_staff_accounts.sql) once after the original queue migration. If you already applied the original migration, run only this new one.

For a test project, set QUEUE_DATABASE_URL as shown above, then run:

    node scripts/seed-test-staff.js --test-only

Sign in at /staff. Windows 1–5 use password1 through password5, respectively. Administrator uses password6. These example passwords are for testing. The script stores salted hashes and leaves existing accounts unchanged if you run it again.

When the server connects to Supabase, it checks staff accounts there.
## Manage cashier passwords

Sign in as Administrator and use the Cashier accounts section. Select a cashier window, enter and confirm a new password of at least eight characters, and save. Existing accounts are updated. Missing window accounts are created. Password changes end the cashier sessions on the current server. Passwords are stored as salted hashes.

## Start the server

After saving data/supabase.env, run node server.js from the project folder. Open http://localhost:3000/staff and use the Supabase accounts above.

### Optional local SQLite mode

Temporarily set QUEUE_DATABASE_MODE=sqlite in data/supabase.env for local SQLite testing. Configure only the cashier windows you need.


    $env:QUEUE_ADMIN_PASSWORD = 'replace-with-your-admin-password'
    $env:QUEUE_WINDOW_1_PASSWORD = 'replace-with-your-window-1-password'
    node server.js

Open http://localhost:3000. Select **Staff Login** or go directly to http://localhost:3000/staff and sign in as Administrator or Cashier window 1. For windows 2–5, set the corresponding QUEUE_WINDOW_2_PASSWORD through QUEUE_WINDOW_5_PASSWORD variables before starting. Use separate browser profiles or devices to test separate staff sessions.

In SQLite mode, the server creates the local SQLite file and imports any existing `data/queue.json`. The original JSON stays in place as a backup. After the import, queue changes are written to SQLite. In local SQLite mode, staff sign in with the passwords configured in PowerShell.

Run one server process per database file. Stop the server before copying `data/queue.sqlite` for a backup. Keep the Node server running so phones, cashiers, and the TV can reach the queue API.

To switch back to Supabase, set QUEUE_DATABASE_MODE=supabase in data/supabase.env and restart Node.

## Test on a phone and TV

1. For a private LAN test with fictional student IDs, set QUEUE_HOST to 0.0.0.0 before starting the server, then connect the test devices to the same network. Allow port 3000 on the private network if the firewall blocks it.
2. Open http://SERVER-LAN-IP:3000/join on the phone. For a lobby QR code, use your browser's **Create QR code for this page** feature on that exact URL and test the scan from a phone. Use the server's LAN IP in the QR code so the phone connects to the right computer.
3. Open http://SERVER-LAN-IP:3000/tv on a separate device. Open /staff on a third device. Issue a fictional ticket, call it from the cashier view, and check that both screens update. Enable sound on the TV if the browser requires a click before audio playback.

The server must be reachable by all test devices. For a hosted test, use a host that runs Node.js and provides persistent file storage. Put the app behind HTTPS and set QUEUE_SECURE_COOKIE to 1. Static hosting alone cannot run the queue server.

## Run the checks

    npm test

The checks cover SQLite and PostgreSQL storage, the HTTP handler, and browser JavaScript with a simulated DOM. PostgreSQL tests run locally through PGlite. The test data lives in a temporary directory. To run checks through just one improvement, pass its number, for example node test/queue.js 4.


