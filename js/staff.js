function toggleStaffPassword() {
  const password = document.getElementById('staff-password');
  const show = password.type === 'password';
  password.type = show ? 'text' : 'password';
  document.getElementById('staff-password-toggle').textContent = show ? 'Hide password' : 'Show password';
}

async function staffAuth(event, signIn) {
  event?.preventDefault();
  const form = document.getElementById('staff-login');
  const password = document.getElementById('staff-password');
  const submit = document.getElementById('staff-login-submit');
  const feedback = document.getElementById('staff-login-error');
  if (signIn && submit.disabled) return;

  const details = signIn ? { role: form.elements.role.value, password: password.value } : {};
  if (signIn) {
    feedback.hidden = true;
    feedback.textContent = '';
    password.removeAttribute('aria-invalid');
    if (password.type === 'text') toggleStaffPassword();
    submit.disabled = true;
    submit.textContent = 'Signing in…';
  }

  let retryPassword = false;
  let reloading = false;
  try {
    const result = await fetch(signIn ? '/api/login' : '/api/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(details),
      signal: AbortSignal.timeout(6000),
    });
    if (!result.ok) {
      retryPassword = result.status === 401;
      throw new Error((await result.json()).error || 'Try again in a moment.');
    }
    password.value = '';
    location.reload();
    reloading = true;
  } catch (error) {
    if (signIn) {
      if (retryPassword) {
        password.value = '';
        password.setAttribute('aria-invalid', 'true');
        password.focus();
      }
      feedback.hidden = false;
      feedback.textContent = error instanceof TypeError || error.name === 'TimeoutError'
        ? 'The server could not be reached. Check your connection and try again.'
        : error.message;
    } else {
      showToast('Sign-out failed', error.message, 'error');
    }
  } finally {
    if (signIn && !reloading) {
      submit.disabled = false;
      submit.textContent = 'Sign in';
    }
  }
}

function sendWindowAction(action, windowNum) {
  const serving = appState.tickets.find(t => t.windowNum === windowNum && t.status === 'serving');
  return sendAction(action, { windowNum, servingId: serving?.id ?? null });
}

function callNextForWindow(windowNum) { return sendWindowAction('call', windowNum); }
function skipNoShowForWindow(windowNum) { return sendWindowAction('skip', windowNum); }
function completeCurrentForWindow(windowNum) { return sendWindowAction('finish', windowNum); }
function recallSkippedTicket(ticketId) { return sendAction('recall', { ticketId }); }
function toggleWindowActiveStatus(windowNum) { return sendAction('toggle', { windowNum }); }
function togglePeakHourMode() { return sendAction('peak'); }
function simulateWalkInRush() { return sendAction('demo'); }

let cashierAccountsLoaded = false;
let loadingCashierAccounts = false;
let savingCashierPassword = false;

async function loadCashierAccounts() {
  if (appState.staff?.role !== 'admin' || loadingCashierAccounts) return;
  loadingCashierAccounts = true;
  const list = document.getElementById('cashier-accounts-list');
  list.textContent = 'Loading cashier accounts…';
  try {
    const response = await fetch('/api/cashier-accounts', { signal: AbortSignal.timeout(6000) });
    const result = await response.json();
    if (appState.staff?.role !== 'admin') return;
    if (!response.ok) throw new Error(result.error);
    list.textContent = result.accounts.map(account =>
      'Window ' + account.windowNum + ' (' + account.department + ') — ' +
      (account.configured ? 'Account ready' : 'Set a password to create this account')
    ).join('\n');
  } catch (error) {
    if (appState.staff?.role === 'admin') list.textContent = error.message || 'Accounts could not be loaded. Try Refresh accounts.';
  } finally {
    loadingCashierAccounts = false;
  }
}

async function saveCashierPassword(event) {
  event.preventDefault();
  if (appState.staff?.role !== 'admin' || savingCashierPassword) return;
  const form = document.getElementById('cashier-password-form');
  const password = document.getElementById('cashier-new-password');
  const confirm = document.getElementById('cashier-confirm-password');
  const submit = document.getElementById('cashier-password-submit');
  const feedback = document.getElementById('cashier-password-result');
  if (password.value !== confirm.value) {
    feedback.textContent = 'The passwords do not match.';
    confirm.focus();
    return;
  }
  savingCashierPassword = true;
  submit.disabled = true;
  submit.textContent = 'Saving…';
  feedback.textContent = '';
  try {
    const response = await fetch('/api/cashier-accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: form.elements.role.value, password: password.value }),
      signal: AbortSignal.timeout(10000),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    password.value = '';
    confirm.value = '';
    feedback.textContent = result.message;
    await loadCashierAccounts();
  } catch (error) {
    feedback.textContent = error.name === 'TimeoutError' || error instanceof TypeError
      ? 'The connection was interrupted. Try signing in with the new password to check whether it saved.'
      : error.message;
  } finally {
    savingCashierPassword = false;
    submit.disabled = false;
    submit.textContent = 'Save cashier password';
  }
}

function renderCashierPanel() {
  const staff = appState.staff;
  document.getElementById('cashier-accounts').hidden = staff?.role !== 'admin';
  if (staff?.role === 'admin' && !cashierAccountsLoaded) {
    cashierAccountsLoaded = true;
    loadCashierAccounts();
  } else if (staff?.role !== 'admin') {
    cashierAccountsLoaded = false;
    document.getElementById('cashier-accounts-list').textContent = '';
    document.getElementById('cashier-new-password').value = '';
    document.getElementById('cashier-confirm-password').value = '';
    document.getElementById('cashier-password-result').textContent = '';
  }
  document.getElementById('staff-login-panel').hidden = Boolean(staff);
  document.getElementById('staff-content').hidden = !staff;
  if (!staff) {
    document.getElementById('cashier-windows-grid').replaceChildren();
    document.getElementById('cashier-skipped-table').replaceChildren();
    return;
  }
  document.getElementById('admin-controls').classList.toggle('hidden', staff.role !== 'admin');
  const canManage = windowNum => staff.role === 'admin' || staff.windowNum === windowNum;
  // Update Peak Mode Header Badges
  const peakBadge = document.getElementById('peak-mode-badge');
  const peakBtnText = document.getElementById('peak-toggle-text');
  const activeCount = Object.values(appState.windowActive).filter(Boolean).length;

  if (peakBadge) {
    peakBadge.textContent = appState.peakMode
      ? `Peak Hours: ${activeCount}/5 WINDOWS ACTIVE`
      : `Off-Peak: ${activeCount}/5 WINDOWS ACTIVE`;
  }
  if (peakBtnText) {
    peakBtnText.textContent = appState.peakMode
      ? 'Mode: Peak Hours (5 Cashiers)'
      : 'Mode: Off-Peak (Switch to Peak)';
  }

  // Update KPI Stats
  document.getElementById('stat-waiting').textContent = appState.tickets.filter(t => t.status === 'waiting').length;
  document.getElementById('stat-serving').textContent = appState.tickets.filter(t => t.status === 'serving').length;
  document.getElementById('stat-completed').textContent = appState.tickets.filter(t => t.status === 'completed').length;
  document.getElementById('stat-skipped').textContent = appState.tickets.filter(t => t.status === 'skipped').length;

  // Render 5 Cashier Window Control Cards
  const grid = document.getElementById('cashier-windows-grid');
  grid.innerHTML = DEPARTMENTS.filter(dept => canManage(dept.windowNum)).map(dept => {
    const serving = appState.tickets.find(t => t.windowNum === dept.windowNum && t.status === 'serving');
    const waiting = appState.tickets.filter(t => t.windowNum === dept.windowNum && t.status === 'waiting');
    const isOpen = appState.windowActive[dept.windowNum];

    return `
      <div class="bg-white rounded-2xl border-2 ${isOpen ? 'border-slate-200' : 'border-dashed border-slate-300 opacity-85'} shadow-sm overflow-hidden flex flex-col">
        <!-- Card Top Bar -->
        <div class="px-4 py-3 ${isOpen ? 'bg-spup-dark text-white' : 'bg-slate-200 text-slate-700'} flex items-center justify-between">
          <div class="flex items-center gap-2.5">
            <span class="w-8 h-8 rounded-lg ${isOpen ? 'bg-spup-gold text-spup-dark' : 'bg-slate-400 text-white'} font-black flex items-center justify-center text-sm">
              W${dept.windowNum}
            </span>
            <div>
              <h4 class="font-extrabold text-sm leading-tight">Window ${dept.windowNum} — ${dept.code}</h4>
              <p class="text-[11px] ${isOpen ? 'text-emerald-200' : 'text-slate-500'} truncate max-w-[180px]">${dept.name}</p>
            </div>
          </div>

          <button onclick="toggleWindowActiveStatus(${dept.windowNum})"
            class="px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${isOpen ? 'bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30 border border-emerald-400/30' : 'bg-slate-700 text-white hover:bg-slate-800'}">
            ${isOpen ? 'OPEN' : 'STANDBY'}
          </button>
        </div>

        <!-- Current Transaction Display -->
        <div class="p-4 flex-1 space-y-4">
          <div class="p-3.5 rounded-xl ${serving ? 'bg-spup-goldLight border border-spup-gold' : 'bg-slate-50 border border-slate-200'} flex items-center justify-between">
            <div>
              <span class="text-[10px] font-extrabold uppercase tracking-wider ${serving ? 'text-spup-goldDark' : 'text-slate-400'}">
                Currently Serving
              </span>
              <div class="text-2xl font-black font-mono text-slate-900">
                ${serving ? serving.queueNum : 'IDLE'}
              </div>
              <div class="text-xs font-mono text-slate-600">
                ${serving ? `Student ID: ${serving.studentId}` : 'No active transaction'}
              </div>
            </div>
            ${
              serving
                ? `<button onclick="completeCurrentForWindow(${dept.windowNum})"
                    class="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm flex items-center gap-1.5">
                    <i class="fa-solid fa-check"></i>
                    <span>Finish</span>
                  </button>`
                : ''
            }
          </div>

          <!-- Primary Cashier Action Buttons -->
          <div class="grid grid-cols-2 gap-2.5">
            <button onclick="callNextForWindow(${dept.windowNum})" ${serving || !isOpen || !waiting.length ? 'disabled' : ''}
              class="py-3 px-3 rounded-xl bg-spup-green hover:bg-spup-dark disabled:opacity-50 text-white font-extrabold text-xs shadow transition-all flex items-center justify-center gap-1.5">
              <i class="fa-solid fa-bullhorn text-spup-gold"></i>
              <span>Call Next (${waiting.length})</span>
            </button>

            <button onclick="skipNoShowForWindow(${dept.windowNum})" ${!serving ? 'disabled' : ''}
              class="py-3 px-3 rounded-xl font-bold text-xs transition-all flex items-center justify-center gap-1.5 ${
                serving
                  ? 'bg-red-50 hover:bg-red-100 text-red-700 border border-red-200'
                  : 'bg-slate-100 text-slate-400 cursor-not-allowed'
              }">
              <i class="fa-solid fa-forward-step"></i>
              <span>Skip / No-Show</span>
            </button>
          </div>

          <!-- Mini Waiting Queue List for this Window -->
          <div>
            <div class="flex items-center justify-between text-[11px] font-bold text-slate-500 mb-1.5">
              <span>Waiting Queue (${waiting.length})</span>
              <span>Est: ~${waiting.length * 3}m</span>
            </div>
            <div class="space-y-1 max-h-28 overflow-y-auto pr-1">
              ${
                waiting.length === 0
                  ? `<p class="text-[11px] text-slate-400 italic py-2 text-center bg-slate-50 rounded-lg">Queue is empty</p>`
                  : waiting.map((w, idx) => `
                    <div class="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-100 text-xs">
                      <div class="flex items-center gap-2">
                        <span class="text-[10px] font-bold text-slate-400">#${idx + 1}</span>
                        <span class="font-mono font-bold text-slate-800">${w.queueNum}</span>
                      </div>
                      <span class="font-mono text-[11px] text-slate-500">${w.studentId}</span>
                    </div>
                  `).join('')
              }
            </div>
          </div>
        </div>
      </div>
    `;
  }).join('');

  // Render Skipped / No-Show Recovery Table
  const skippedTable = document.getElementById('cashier-skipped-table');
  const skippedList = appState.tickets.filter(t => ['skipped', 'cancelled'].includes(t.status) && canManage(t.windowNum)).reverse();

  if (skippedList.length === 0) {
    skippedTable.innerHTML = `
      <tr>
        <td colspan="6" class="py-6 text-center text-slate-400 italic">No skipped or cancelled queue tickets recorded.</td>
      </tr>
    `;
  } else {
    skippedTable.innerHTML = skippedList.map(t => `
      <tr class="hover:bg-slate-50">
        <td class="py-2.5 px-3 font-mono font-extrabold text-red-600">${t.queueNum}</td>
        <td class="py-2.5 px-3 font-mono text-slate-700">${t.studentId}</td>
        <td class="py-2.5 px-3 font-semibold text-slate-700">${t.deptCode}</td>
        <td class="py-2.5 px-3 font-bold text-slate-700">Window ${t.windowNum}</td>
        <td class="py-2.5 px-3">
          <span class="px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-bold text-[10px] uppercase">${t.status === 'cancelled' ? 'Cancelled' : 'Skipped / Absent'}</span>
        </td>
        <td class="py-2.5 px-3 text-right">
          ${t.status === 'skipped' ? `<button onclick="recallSkippedTicket('${t.id}')"
            class="px-3 py-1.5 rounded-lg bg-spup-mint hover:bg-emerald-200 text-spup-green font-bold text-xs transition-colors">
            <i class="fa-solid fa-rotate-left mr-1"></i> Recall to Queue
          </button>` : ''}
        </td>
      </tr>
    `).join('');
  }
}

window.onload = function () {
  startQueue({ staff: true, render: renderCashierPanel });
};
