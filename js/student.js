let currentStudentSession = { step: 0, studentId: '', activeTicketId: null };
const ticketStorageKey = 'spup-ticket-key';
let studentKey = loadStudentKey();

function newStudentKey() {
  const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  try {
    localStorage.setItem(ticketStorageKey, key);
  } catch {
    // Browsers that block storage can still keep the ticket for this page visit.
  }
  return key;
}

function loadStudentKey() {
  let key;
  try {
    key = localStorage.getItem(ticketStorageKey);
  } catch {
    // A fresh key can still be used for this page visit.
  }
  return /^[a-f0-9]{32}$/.test(key || '') ? key : newStudentKey();
}

function goToStudentStep(stepNum) {
  currentStudentSession.step = stepNum;
  [0, 1, 2, 3].forEach(s => {
    const el = document.getElementById(`student-step-${s}`);
    if (el) el.classList.toggle('hidden', s !== stepNum);
  });

  const badgeLabels = ['Queue Entrance', 'Step 1 of 3: ID', 'Step 2 of 3: Dept', 'Step 3 of 3: Ticket'];
  document.getElementById('student-step-badge').textContent = badgeLabels[stepNum] || 'E-Queue';

  if (stepNum === 2) {
    renderDepartmentSelectionCards();
  } else if (stepNum === 3) {
    renderStudentTicketView();
  }
}

function fillDemoId(idVal) {
  const input = document.getElementById('student-id-input');
  input.value = idVal;
  document.getElementById('student-id-error').classList.add('hidden');
}

function handleStudentIdSubmit(e) {
  e.preventDefault();
  const input = document.getElementById('student-id-input');
  const err = document.getElementById('student-id-error');
  const val = input.value.trim();

  if (!/^[a-zA-Z0-9-]{4,32}$/.test(val)) {
    err.classList.remove('hidden');
    return;
  }

  err.classList.add('hidden');
  currentStudentSession.studentId = val;
  document.getElementById('display-entered-id').textContent = val;
  goToStudentStep(2);
}

function renderDepartmentSelectionCards() {
  const container = document.getElementById('department-cards-list');
  container.innerHTML = DEPARTMENTS.map(dept => {
    const waitingCount = appState.tickets.filter(
      t => t.deptCode === dept.code && t.status === 'waiting'
    ).length;
    const isWindowOpen = appState.windowActive[dept.windowNum];

    return `
      <button type="button" onclick="selectDepartmentAndIssueTicket('${dept.code}')"
        class="w-full text-left p-3.5 rounded-2xl border-2 border-slate-200 hover:border-spup-green hover:bg-spup-mint/40 transition-all group flex items-center justify-between gap-3">
        <div class="flex items-start gap-3">
          <div class="w-10 h-10 rounded-xl bg-spup-green text-spup-gold flex items-center justify-center shrink-0 mt-0.5 group-hover:scale-105 transition-transform">
            <i class="fa-solid ${dept.icon}"></i>
          </div>
          <div>
            <div class="flex items-center gap-2">
              <span class="font-black text-sm text-slate-900">${dept.code}</span>
              <span class="text-[11px] font-bold px-2 py-0.5 rounded-md bg-spup-goldLight text-spup-dark border border-spup-gold/50">
                Window ${dept.windowNum}
              </span>
              ${!isWindowOpen ? '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">Standby</span>' : ''}
            </div>
            <p class="text-xs font-semibold text-slate-700 leading-snug mt-0.5">${dept.name}</p>
            <p class="text-[11px] text-slate-400 mt-0.5">${waitingCount} currently waiting</p>
          </div>
        </div>
        <i class="fa-solid fa-chevron-right text-slate-300 group-hover:text-spup-green group-hover:translate-x-0.5 transition-all"></i>
      </button>
    `;
  }).join('');
}

async function selectDepartmentAndIssueTicket(deptCode) {
  const result = await sendAction('issue', { deptCode, studentId: currentStudentSession.studentId });
  if (!result) return;
  currentStudentSession.activeTicketId = result.ticket.id;
  goToStudentStep(3);
}

function renderStudentTicketView() {
  if (!currentStudentSession.activeTicketId) return;
  const ticket = appState.tickets.find(t => t.id === currentStudentSession.activeTicketId);
  if (!ticket) return;

  const dept = DEPARTMENTS.find(d => d.code === ticket.deptCode);
  const aheadTickets = appState.tickets.filter(
    t => t.deptCode === ticket.deptCode && t.status === 'waiting' && t.id !== ticket.id
  );
  // Count only waiting tickets created before this ticket
  const myIndex = appState.tickets
    .filter(t => t.deptCode === ticket.deptCode && t.status === 'waiting')
    .findIndex(t => t.id === ticket.id);

  const aheadCount = myIndex >= 0 ? myIndex : 0;

  document.getElementById('ticket-queue-number').textContent = ticket.queueNum;
  document.getElementById('ticket-window-label').textContent = `PROCEED TO WINDOW ${ticket.windowNum}`;
  document.getElementById('ticket-student-id').textContent = ticket.studentId;
  document.getElementById('ticket-dept-name').textContent = dept ? `${dept.code} — ${dept.name}` : ticket.deptCode;
  document.getElementById('ticket-issued-time').textContent = new Date(ticket.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const statusPill = document.getElementById('ticket-status-pill');
  const liveBanner = document.getElementById('ticket-live-banner');
  const liveMsg = document.getElementById('ticket-live-message');
  const cancelBtn = document.getElementById('btn-cancel-my-ticket');

  if (ticket.status === 'waiting') {
    statusPill.className = 'px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-amber-400 text-spup-dark';
    statusPill.textContent = 'WAITING';
    document.getElementById('ticket-ahead-count').textContent = `${aheadCount} student(s)`;
    document.getElementById('ticket-est-wait').textContent = `~${(aheadCount + 1) * 3} mins`;
    liveBanner.className = 'p-3.5 rounded-xl bg-spup-mint border border-spup-green/30 text-spup-dark text-xs flex items-center gap-3';
    liveMsg.innerHTML = `Please watch the Waiting Area TV monitor. Your number will flash when <strong>Window ${ticket.windowNum}</strong> is ready.`;
    cancelBtn.classList.remove('hidden');
  } else if (ticket.status === 'serving') {
    statusPill.className = 'px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-emerald-400 text-spup-dark animate-pulse';
    statusPill.textContent = 'NOW SERVING!';
    document.getElementById('ticket-ahead-count').textContent = '0 (Your Turn!)';
    document.getElementById('ticket-est-wait').textContent = 'Now';
    liveBanner.className = 'p-3.5 rounded-xl bg-spup-gold text-spup-dark font-bold text-xs flex items-center gap-3 shadow-md';
    liveMsg.innerHTML = `<i class="fa-solid fa-bullhorn text-base"></i> IT IS YOUR TURN! Please proceed immediately to <strong>Window ${ticket.windowNum}</strong>.`;
    cancelBtn.classList.add('hidden');
  } else if (ticket.status === 'completed') {
    statusPill.className = 'px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-white text-spup-green';
    statusPill.textContent = 'COMPLETED';
    document.getElementById('ticket-ahead-count').textContent = 'Done';
    document.getElementById('ticket-est-wait').textContent = 'Finished';
    liveBanner.className = 'p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center gap-3';
    liveMsg.textContent = 'Thank you! Your payment transaction at St. Paul University Philippines is complete.';
    cancelBtn.classList.add('hidden');
  } else if (['skipped', 'cancelled'].includes(ticket.status)) {
    statusPill.className = 'px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-red-500 text-white';
    statusPill.textContent = ticket.status === 'cancelled' ? 'CANCELLED' : 'SKIPPED';
    document.getElementById('ticket-ahead-count').textContent = 'Removed';
    document.getElementById('ticket-est-wait').textContent = 'N/A';
    liveBanner.className = 'p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-center gap-3';
    liveMsg.textContent = ticket.status === 'cancelled'
      ? 'You cancelled this ticket. You can request a new one.'
      : 'The cashier skipped this ticket. Ask the cashier to recall it or request a new ticket.';
    cancelBtn.classList.add('hidden');
  }
}

function cancelActiveStudentTicket() {
  return sendAction('cancel', { ticketId: currentStudentSession.activeTicketId });
}

function resetStudentFlow() {
  if (changingQueue || connectionState !== 'online') return;
  const ticket = appState.tickets.find(t => t.id === currentStudentSession.activeTicketId && t.own);
  if (ticket && ['waiting', 'serving'].includes(ticket.status)) {
    goToStudentStep(3);
    return;
  }
  if (ticket) {
    requestVersion++;
    studentKey = newStudentKey();
  }
  currentStudentSession = {
    step: 0,
    studentId: '',
    activeTicketId: null
  };
  document.getElementById('student-id-input').value = '';
  goToStudentStep(location.pathname === '/join' ? 1 : 0);
}

function renderStudent() {
  if (!currentStudentSession.activeTicketId) {
    const ownTicket = appState.tickets.findLast(ticket => ticket.own);
    if (ownTicket) {
      currentStudentSession.activeTicketId = ownTicket.id;
      goToStudentStep(3);
      return;
    }
  }
  if (currentStudentSession.step === 2) renderDepartmentSelectionCards();
  if (currentStudentSession.step === 3) renderStudentTicketView();
}

window.onload = function () {
  if (location.pathname === '/join') goToStudentStep(1);
  startQueue({
    getStudentKey: () => studentKey,
    render: renderStudent,
    updateClock() {
      document.getElementById('mobile-clock').textContent = new Date().toLocaleTimeString([], {
        hour: '2-digit', minute: '2-digit',
      });
    },
  });
};
