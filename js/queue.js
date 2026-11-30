const DEPARTMENTS = [
  {
    code: 'BEU',
    name: 'Basic Education Unit',
    shortDesc: 'Grade School, Junior High & Senior High School',
    windowNum: 1,
    icon: 'fa-school',
    badgeColor: 'bg-emerald-100 text-emerald-800'
  },
  {
    code: 'SASTE',
    name: 'School of Arts, Sciences and Teacher Education',
    shortDesc: 'Liberal Arts, Sciences, Psychology & Education',
    windowNum: 2,
    icon: 'fa-book-open-reader',
    badgeColor: 'bg-sky-100 text-sky-800'
  },
  {
    code: 'SNAHS',
    name: 'School of Nursing and Allied Health Sciences',
    shortDesc: 'Nursing, Pharmacy, Medical Technology & Physical Therapy',
    windowNum: 3,
    icon: 'fa-heart-pulse',
    badgeColor: 'bg-rose-100 text-rose-800'
  },
  {
    code: 'SBAHM',
    name: 'School of Business, Accountancy and Hospitality Management',
    shortDesc: 'Accountancy, Business Admin, Tourism & Hospitality',
    windowNum: 4,
    icon: 'fa-briefcase',
    badgeColor: 'bg-amber-100 text-amber-800'
  },
  {
    code: 'SITE',
    name: 'School of Information Technology and Engineering',
    shortDesc: 'IT, Computer Science, Civil & Computer Engineering',
    windowNum: 5,
    icon: 'fa-laptop-code',
    badgeColor: 'bg-purple-100 text-purple-800'
  }
];

let appState = { tickets: [], windowActive: {}, peakMode: true, lastCall: null };
let queuePage;

function studentHeaders() {
  const key = queuePage.getStudentKey?.();
  return key ? { 'X-Student-Key': key } : {};
}

function updateState(next) {
  const previous = appState;
  const changed = JSON.stringify(previous) !== JSON.stringify(next);
  appState = next;
  if (changed) queuePage.render(previous);
}

let refreshing = false;
let changingQueue = false;
let requestVersion = 0;
let connectionState = 'connecting';

function setConnection(status) {
  if (connectionState === status) return;
  connectionState = status;
  const label = document.getElementById('queue-connection');
  label.textContent = {
    connecting: 'Connecting to the queue…',
    online: 'Queue connected',
    offline: 'Queue disconnected. Showing the last update. Reconnecting…',
  }[status];
}

async function refreshQueue() {
  if (refreshing || changingQueue) return;
  refreshing = true;
  const version = requestVersion;
  try {
    const response = await fetch('/api/queue', {
      credentials: queuePage.staff ? 'same-origin' : 'omit',
      headers: studentHeaders(), signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error();
    const next = await response.json();
    if (version !== requestVersion) return;
    setConnection('online');
    updateState(next);
  } catch {
    if (version === requestVersion) setConnection('offline');
  } finally {
    refreshing = false;
  }
}

async function sendAction(action, details = {}) {
  if (changingQueue) return null;
  if (connectionState !== 'online') {
    showToast('Queue unavailable', 'Wait for the connection to return, then try again.', 'warning');
    return null;
  }
  changingQueue = true;
  requestVersion++;
  try {
    const response = await fetch('/api/queue', {
      method: 'POST',
      credentials: queuePage.staff ? 'same-origin' : 'omit',
      headers: { 'Content-Type': 'application/json', ...(studentHeaders()) },
      body: JSON.stringify({ action, ...details }),
      signal: AbortSignal.timeout(6000),
    });
    const result = await response.json();
    if (!response.ok) {
      showToast('Queue action failed', result.error, 'error');
      return null;
    }
    updateState(result.state);
    return result;
  } catch {
    setConnection('offline');
    showToast('Connection lost', 'The queue will check whether your action went through after reconnecting.', 'warning');
    return null;
  } finally {
    changingQueue = false;
    refreshQueue();
  }
}

function showToast(title, message, type = 'success') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  const borderClass = type === 'error' ? 'border-red-500' : type === 'warning' ? 'border-amber-500' : 'border-spup-green';
  const iconHtml = type === 'error'
    ? '<i class="fa-solid fa-circle-exclamation text-red-500 text-lg"></i>'
    : type === 'warning'
    ? '<i class="fa-solid fa-triangle-exclamation text-amber-500 text-lg"></i>'
    : '<i class="fa-solid fa-circle-check text-spup-green text-lg"></i>';

  toast.className = `pointer-events-auto bg-white border-l-4 ${borderClass} rounded-xl shadow-xl p-3.5 flex items-start gap-3 transition-all duration-300 transform translate-y-0 opacity-100`;
  toast.innerHTML = `
    <div class="mt-0.5 shrink-0">${iconHtml}</div>
    <div class="flex-1 min-w-0">
      <p class="text-xs font-extrabold text-slate-900">${title}</p>
      <p class="text-xs text-slate-600 mt-0.5">${message}</p>
    </div>
  `;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    setTimeout(() => toast.remove(), 300);
  }, 3600);
}

function startQueue(page) {
  queuePage = page;
  refreshQueue();
  setInterval(refreshQueue, 2000);
  window.addEventListener('online', refreshQueue);
  window.addEventListener('offline', () => {
    requestVersion++;
    setConnection('offline');
  });
  if (page.updateClock) {
    page.updateClock();
    setInterval(page.updateClock, 1000);
  }
  page.render(appState);
}
