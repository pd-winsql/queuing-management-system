let tvAudioEnabled = true;

function toggleTvAudio() {
  tvAudioEnabled = !tvAudioEnabled;
  renderTvDisplay();
  showToast(
    tvAudioEnabled ? 'TV Audio Enabled' : 'TV Audio Muted',
    tvAudioEnabled ? 'Chime and voice announcements will play when calling numbers.' : 'Waiting monitor announcements muted.'
  );
}

function playChimeAndAnnounce(queueNum, windowNum) {
  if (!tvAudioEnabled) return;

  try {
    // Web Audio API Two-Tone Chime (No external audio files needed)
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const playNote = (freq, startTime, duration) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, startTime);
        gain.gain.setValueAtTime(0.18, startTime);
        gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(startTime);
        osc.stop(startTime + duration);
      };
      playNote(659.25, ctx.currentTime, 0.35);       // E5
      playNote(523.25, ctx.currentTime + 0.28, 0.55); // C5
    }

    // Speech Synthesis Voice Callout
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const spokenCode = queueNum.replace('-', ' ');
      const utterance = new SpeechSynthesisUtterance(
        `Queue number ${spokenCode}, please proceed to Window ${windowNum}.`
      );
      utterance.rate = 0.95;
      utterance.pitch = 1.05;
      window.speechSynthesis.speak(utterance);
    }
  } catch (err) {
    // Ignore browser autoplay restrictions silently
  }
}

function renderTvDisplay() {
  // Update audio button UI
  const audioIcon = document.getElementById('tv-audio-icon');
  const audioLabel = document.getElementById('tv-audio-label');
  if (audioIcon && audioLabel) {
    audioIcon.className = tvAudioEnabled
      ? 'fa-solid fa-volume-high text-spup-gold'
      : 'fa-solid fa-volume-xmark text-slate-400';
    audioLabel.textContent = tvAudioEnabled ? 'Voice & Chime: ON' : 'Voice & Chime: MUTED';
  }

  // Render 5 Window Cards
  const grid = document.getElementById('tv-windows-grid');
  grid.innerHTML = DEPARTMENTS.map(dept => {
    const servingTicket = appState.tickets.find(
      t => t.windowNum === dept.windowNum && t.status === 'serving'
    );
    const waitingTickets = appState.tickets.filter(
      t => t.windowNum === dept.windowNum && t.status === 'waiting'
    );
    const isActive = appState.windowActive[dept.windowNum];
    const isNewlyCalled = servingTicket && servingTicket.queueNum === appState.lastCall?.queueNum &&
      Date.now() - appState.lastCall.at < 4000;

    return `
      <div class="rounded-2xl overflow-hidden shadow-lg border-2 ${servingTicket ? 'border-spup-gold bg-white' : 'border-slate-200 bg-white'} flex flex-col justify-between transition-all">
        <!-- Window Header -->
        <div class="bg-spup-green text-white px-4 py-3 flex items-center justify-between border-b-2 border-spup-gold">
          <div>
            <span class="text-[11px] font-bold uppercase tracking-widest text-spup-gold">Cashier</span>
            <h3 class="text-xl font-black leading-none">WINDOW ${dept.windowNum}</h3>
          </div>
          <span class="px-2.5 py-1 rounded-lg bg-white/15 font-extrabold text-xs tracking-wider">
            ${dept.code}
          </span>
        </div>

        <!-- Department Sub-bar -->
        <div class="px-4 py-2 bg-slate-50 border-b border-slate-100 text-[11px] font-semibold text-slate-600 truncate" title="${dept.name}">
          ${dept.name}
        </div>

        <!-- Center NOW SERVING Display -->
        <div class="p-5 text-center flex-1 flex flex-col items-center justify-center ${isNewlyCalled ? 'animate-flash-call' : ''}">
          ${
            !isActive && !servingTicket
              ? `<span class="px-3 py-1 rounded-full bg-slate-100 text-slate-500 text-xs font-bold uppercase">Standby / Break</span>
                 <p class="text-xs text-slate-400 mt-2">Tickets stay assigned to this window.</p>`
              : servingTicket
              ? `<span class="text-[11px] font-extrabold uppercase tracking-widest text-spup-green mb-1">
                   <i class="fa-solid fa-bell mr-1"></i> Now Serving
                 </span>
                 <div class="text-4xl xl:text-[2.6rem] font-black font-mono tracking-tight text-spup-dark">
                   ${servingTicket.queueNum}
                 </div>`
              : `<span class="text-xs font-bold uppercase tracking-wider text-slate-400">Available</span>
                 <div class="text-3xl font-black font-mono text-slate-300 my-2">---</div>
                 <span class="text-[11px] text-slate-400">Ready for next student</span>`
          }
        </div>

        <!-- Next in Line Footer -->
        <div class="bg-slate-900 text-white px-4 py-2.5 flex items-center justify-between text-xs">
          <span class="text-slate-400 font-semibold">Next:</span>
          <span class="font-mono font-bold text-spup-gold">
            ${waitingTickets.length > 0 ? waitingTickets[0].queueNum : 'None'}
          </span>
          <span class="text-[11px] bg-white/10 px-2 py-0.5 rounded text-slate-300">
            +${waitingTickets.length} waiting
          </span>
        </div>
      </div>
    `;
  }).join('');



  // Render Upcoming Waiting List
  const allWaiting = appState.tickets.filter(t => t.status === 'waiting');
  document.getElementById('tv-total-waiting-badge').textContent = `${allWaiting.length} Waiting`;

  const upcomingContainer = document.getElementById('tv-upcoming-list');
  if (allWaiting.length === 0) {
    upcomingContainer.innerHTML = `<p class="col-span-full text-xs text-slate-400 py-4 text-center">No students currently waiting in line.</p>`;
  } else {
    upcomingContainer.innerHTML = allWaiting.slice(0, 10).map(t => `
      <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
        <div>
          <div class="font-mono font-extrabold text-xs text-spup-dark">${t.queueNum}</div>
          <div class="text-[10px] text-slate-500">Win ${t.windowNum}</div>
        </div>
        <span class="w-2 h-2 rounded-full bg-amber-400"></span>
      </div>
    `).join('');
  }

  // Render Skipped Numbers Ticker
  const skippedTickets = appState.tickets.filter(t => t.status === 'skipped').slice(-8).reverse();
  const skippedContainer = document.getElementById('tv-skipped-list');
  if (skippedTickets.length === 0) {
    skippedContainer.innerHTML = `<span class="text-xs text-slate-400 italic">No skipped numbers.</span>`;
  } else {
    skippedContainer.innerHTML = skippedTickets.map(t => `
      <span class="px-2.5 py-1 rounded-lg bg-red-50 border border-red-200 text-red-700 font-mono font-bold text-xs line-through">
        ${t.queueNum}
      </span>
    `).join('');
  }
}

window.onload = function () {
  startQueue({
    render(previous) {
      const call = appState.lastCall;
      if (previous.staff !== undefined && call && previous.lastCall?.id !== call.id) {
        playChimeAndAnnounce(call.queueNum, call.windowNum);
      }
      renderTvDisplay();
    },
    updateClock() {
      const now = new Date();
      document.getElementById('tv-clock-time').textContent = now.toLocaleTimeString([], {
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      });
      document.getElementById('tv-clock-date').textContent = now.toLocaleDateString([], {
        weekday: 'long', month: 'short', day: 'numeric', year: 'numeric',
      });
    },
  });
};
