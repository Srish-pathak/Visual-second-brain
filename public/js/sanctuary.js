import {
  extractFlashcards,
  scheduleFlashcard,
  extractAllTasks,
  findOrphanNotes,
} from './insights.js';

const SRS_STORAGE_KEY = 'synapse_srs_v1';
const FOCUS_COUNT_KEY = 'synapse_focus_sessions';

class AmbientSoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.activeNodes = [];
    this.currentPreset = 'none';
    this.volume = 0.35;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, val));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
    }
  }

  playCompletionChime() {
    try {
      this.ensureContext();
      const now = this.ctx.currentTime;
      [523.25, 659.25, 783.99].forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const start = now + idx * 0.14;
        g.gain.setValueAtTime(0.0001, start);
        g.gain.exponentialRampToValueAtTime(0.18, start + 0.04);
        g.gain.exponentialRampToValueAtTime(0.0001, start + 0.7);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(start);
        osc.stop(start + 0.75);
      });
    } catch {
      // Ignore audio restrictions
    }
  }

  stop() {
    for (const node of this.activeNodes) {
      try {
        if (typeof node.stop === 'function') node.stop();
        node.disconnect();
      } catch {
        // Ignore already stopped nodes
      }
    }
    this.activeNodes = [];
    this.currentPreset = 'none';
  }

  play(preset) {
    if (preset === 'none') {
      this.stop();
      return;
    }
    this.stop();
    this.ensureContext();
    this.currentPreset = preset;

    const ctx = this.ctx;

    if (preset === 'drone') {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      filter.connect(this.masterGain);

      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = 0.12;
      lfoGain.gain.value = 160;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      lfo.start();
      this.activeNodes.push(lfo, lfoGain, filter);

      for (const freq of [110, 164.81, 220.4]) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        g.gain.value = 0.14;
        osc.connect(g);
        g.connect(filter);
        osc.start();
        this.activeNodes.push(osc, g);
      }
    } else if (preset === 'rain') {
      const bufferSize = ctx.sampleRate * 3;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.03 * white) / 1.03;
        lastOut = data[i];
        data[i] *= 2.4;
      }

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 780;
      filter.Q.value = 0.7;

      const g = ctx.createGain();
      g.gain.value = 0.5;
      src.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain);
      src.start();
      this.activeNodes.push(src, filter, g);
    } else if (preset === 'gamma') {
      const merger = ctx.createChannelMerger(2);
      merger.connect(this.masterGain);

      const leftOsc = ctx.createOscillator();
      const rightOsc = ctx.createOscillator();
      const leftGain = ctx.createGain();
      const rightGain = ctx.createGain();

      leftOsc.type = 'sine';
      rightOsc.type = 'sine';
      leftOsc.frequency.value = 200;
      rightOsc.frequency.value = 240; // 40Hz binaural beat
      leftGain.gain.value = 0.16;
      rightGain.gain.value = 0.16;

      leftOsc.connect(leftGain);
      rightOsc.connect(rightGain);
      leftGain.connect(merger, 0, 0);
      rightGain.connect(merger, 0, 1);

      leftOsc.start();
      rightOsc.start();
      this.activeNodes.push(leftOsc, rightOsc, leftGain, rightGain, merger);
    }
  }
}

export class FocusSanctuary {
  constructor(store, onOpenNote) {
    this.store = store;
    this.onOpenNote = onOpenNote;
    this.sound = new AmbientSoundEngine();

    this.backdrop = document.getElementById('sanctuaryBackdrop');
    this.anchorEl = document.getElementById('sanctuaryAnchorNote');
    this.timerDisplay = document.getElementById('sanctuaryTimerDisplay');
    this.timerRing = document.getElementById('sanctuaryTimerRing');
    this.toggleTimerBtn = document.getElementById('sanctuaryStartBtn');
    this.sessionsCountEl = document.getElementById('sanctuarySessionsCount');
    this.volumeSlider = document.getElementById('sanctuaryVolume');

    this.deckStatsEl = document.getElementById('recallDeckStats');
    this.cardBoxEl = document.getElementById('recallCardBox');
    this.cardKindEl = document.getElementById('recallCardKind');
    this.cardSourceEl = document.getElementById('recallCardSource');
    this.cardPromptEl = document.getElementById('recallCardPrompt');
    this.cardAnswerEl = document.getElementById('recallCardAnswer');
    this.revealBtn = document.getElementById('recallRevealBtn');
    this.ratingRow = document.getElementById('recallRatingRow');
    this.openSourceBtn = document.getElementById('recallOpenNoteBtn');

    this.tasksSummaryEl = document.getElementById('globalTasksSummary');
    this.tasksListEl = document.getElementById('globalTasksList');
    this.orphanCountEl = document.getElementById('orphanNotesCount');
    this.orphanListEl = document.getElementById('orphanNotesList');

    this.durationSec = 25 * 60;
    this.remainingSec = this.durationSec;
    this.timerId = null;
    this.sessionsCompleted = Number(localStorage.getItem(FOCUS_COUNT_KEY) || 0);
    this.srsState = this.loadSrsState();
    this.currentCard = null;
    this.isRevealed = false;

    this.bindEvents();
    this.renderTimer();
  }

  loadSrsState() {
    try {
      return JSON.parse(localStorage.getItem(SRS_STORAGE_KEY) || '{}');
    } catch {
      return {};
    }
  }

  saveSrsState() {
    try {
      localStorage.setItem(SRS_STORAGE_KEY, JSON.stringify(this.srsState));
    } catch {
      // Ignore quota errors
    }
  }

  bindEvents() {
    document.getElementById('sanctuaryBtn').addEventListener('click', () => this.open('focus'));
    document.getElementById('closeSanctuaryBtn').addEventListener('click', () => this.close());
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });

    document.querySelectorAll('.sanctuary-tab').forEach((tab) => {
      tab.addEventListener('click', () => this.switchTab(tab.dataset.tab));
    });

    document.querySelectorAll('.preset-min-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.preset-min-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.pauseTimer();
        this.durationSec = Number(btn.dataset.minutes) * 60;
        this.remainingSec = this.durationSec;
        this.renderTimer();
      });
    });

    this.toggleTimerBtn.addEventListener('click', () => {
      if (this.timerId) this.pauseTimer();
      else this.startTimer();
    });

    document.getElementById('sanctuaryResetBtn').addEventListener('click', () => {
      this.pauseTimer();
      this.remainingSec = this.durationSec;
      this.renderTimer();
    });

    document.querySelectorAll('.sound-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.sound-pill').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.sound.play(btn.dataset.sound);
      });
    });

    this.volumeSlider.addEventListener('input', () => {
      this.sound.setVolume(Number(this.volumeSlider.value));
    });

    this.revealBtn.addEventListener('click', () => this.revealAnswer());
    this.cardBoxEl.addEventListener('click', (e) => {
      if (!this.isRevealed && !e.target.closest('button')) {
        this.revealAnswer();
      }
    });

    document.querySelectorAll('.srs-rate-btn').forEach((btn) => {
      btn.addEventListener('click', () => this.rateCurrentCard(btn.dataset.rating));
    });

    this.openSourceBtn.addEventListener('click', () => {
      if (!this.currentCard) return;
      this.store.setActiveNote(this.currentCard.noteId);
      if (this.onOpenNote) this.onOpenNote(this.currentCard.noteId);
      this.close();
    });

    this.store.addEventListener('selection', () => this.updateAnchor());
    this.store.addEventListener('notesChanged', () => {
      if (!this.backdrop.classList.contains('hidden')) {
        this.loadNextCard();
        this.renderTasksAndHealth();
      }
    });
  }

  open(tab = 'focus') {
    this.backdrop.classList.remove('hidden');
    this.switchTab(tab);
    this.updateAnchor();
    this.loadNextCard();
    this.renderTasksAndHealth();
  }

  close() {
    this.backdrop.classList.add('hidden');
  }

  switchTab(tab) {
    document.querySelectorAll('.sanctuary-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
    document.getElementById('sanctuaryFocusPane').classList.toggle('hidden', tab !== 'focus');
    document.getElementById('sanctuaryRecallPane').classList.toggle('hidden', tab !== 'recall');
    document.getElementById('sanctuaryTasksPane').classList.toggle('hidden', tab !== 'tasks');
    if (tab === 'recall') this.loadNextCard();
    if (tab === 'tasks') this.renderTasksAndHealth();
  }

  renderTasksAndHealth() {
    if (!this.tasksListEl || !this.orphanListEl) return;
    const tasks = extractAllTasks(this.store.notes);
    const openCount = tasks.filter((t) => !t.done).length;
    this.tasksSummaryEl.textContent = `${openCount} open · ${tasks.length} total`;

    this.tasksListEl.innerHTML =
      tasks.length === 0
        ? '<div class="conn-snippet">No "- [ ]" action items found across your notes.</div>'
        : '';

    for (const task of tasks) {
      const row = document.createElement('div');
      row.className = `health-task-item${task.done ? ' done' : ''}`;

      const label = document.createElement('label');
      label.className = 'health-task-label';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = task.done;
      cb.addEventListener('change', async () => {
        await this.store.toggleTaskInNote(task.noteId, task.lineIdx);
      });
      const textSpan = document.createElement('span');
      textSpan.textContent = task.text;
      label.append(cb, textSpan);

      const jumpBtn = document.createElement('button');
      jumpBtn.className = 'conn-action-btn';
      jumpBtn.textContent = task.noteTitle;
      jumpBtn.addEventListener('click', () => {
        this.store.setActiveNote(task.noteId);
        if (this.onOpenNote) this.onOpenNote(task.noteId);
        this.close();
      });

      row.append(label, jumpBtn);
      this.tasksListEl.appendChild(row);
    }

    const { graphEdges } = this.store.getConnectionsIndex();
    const orphans = findOrphanNotes(this.store.notes, graphEdges);
    this.orphanCountEl.textContent = orphans.length;
    this.orphanListEl.innerHTML =
      orphans.length === 0
        ? '<div class="conn-snippet">Every note is connected! Zero orphan notes.</div>'
        : '';

    for (const note of orphans) {
      const row = document.createElement('div');
      row.className = 'conn-item';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = note.title;
      const openBtn = document.createElement('button');
      openBtn.className = 'conn-action-btn';
      openBtn.textContent = 'Connect';
      openBtn.addEventListener('click', () => {
        this.store.setActiveNote(note.id);
        if (this.onOpenNote) this.onOpenNote(note.id);
        this.close();
      });
      row.append(titleSpan, openBtn);
      this.orphanListEl.appendChild(row);
    }
  }

  updateAnchor() {
    const note = this.store.getActiveNote();
    this.anchorEl.textContent = note ? `Anchored to: ${note.title}` : 'Deep Work Session';
  }

  startTimer() {
    if (this.timerId) return;
    this.toggleTimerBtn.textContent = 'Pause';
    this.timerId = setInterval(() => {
      this.remainingSec = Math.max(0, this.remainingSec - 1);
      this.renderTimer();
      if (this.remainingSec === 0) {
        this.pauseTimer();
        this.sound.playCompletionChime();
        this.sessionsCompleted += 1;
        localStorage.setItem(FOCUS_COUNT_KEY, String(this.sessionsCompleted));
        this.remainingSec = this.durationSec;
        this.renderTimer();
      }
    }, 1000);
  }

  pauseTimer() {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    this.toggleTimerBtn.textContent = 'Start Focus';
  }

  renderTimer() {
    const mins = Math.floor(this.remainingSec / 60);
    const secs = this.remainingSec % 60;
    this.timerDisplay.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    const progress = this.durationSec > 0 ? this.remainingSec / this.durationSec : 1;
    const circumference = 2 * Math.PI * 52;
    this.timerRing.style.strokeDasharray = `${circumference}`;
    this.timerRing.style.strokeDashoffset = `${circumference * (1 - progress)}`;
    this.sessionsCountEl.textContent = `${this.sessionsCompleted} completed`;
  }

  loadNextCard() {
    const allCards = extractFlashcards(this.store.notes);
    const now = Date.now();
    const dueCards = allCards.filter((c) => {
      const st = this.srsState[c.cardId];
      return !st || (st.dueAt || 0) <= now;
    });

    this.deckStatsEl.textContent = `${dueCards.length} due · ${allCards.length} total cards`;
    this.isRevealed = false;
    this.cardAnswerEl.classList.add('hidden');
    this.ratingRow.classList.add('hidden');

    if (allCards.length === 0) {
      this.currentCard = null;
      this.cardKindEl.textContent = 'No Cards Yet';
      this.cardSourceEl.textContent = '';
      this.cardPromptEl.textContent =
        'Add "## Headings", "==cloze highlights==", or "Q: / A:" blocks inside your notes to auto-generate flashcards.';
      this.revealBtn.classList.add('hidden');
      this.openSourceBtn.classList.add('hidden');
      return;
    }

    this.currentCard = dueCards[0] || allCards[0];
    this.cardKindEl.textContent = dueCards.length === 0 ? `${this.currentCard.kind} (Practice)` : this.currentCard.kind;
    this.cardSourceEl.textContent = this.currentCard.noteTitle;
    this.cardPromptEl.textContent = this.currentCard.prompt;
    this.cardAnswerEl.textContent = this.currentCard.answer;
    this.revealBtn.classList.remove('hidden');
    this.openSourceBtn.classList.remove('hidden');
  }

  revealAnswer() {
    if (!this.currentCard) return;
    this.isRevealed = true;
    this.cardAnswerEl.classList.remove('hidden');
    this.revealBtn.classList.add('hidden');
    this.ratingRow.classList.remove('hidden');
  }

  rateCurrentCard(rating) {
    if (!this.currentCard) return;
    this.srsState[this.currentCard.cardId] = scheduleFlashcard(
      this.srsState[this.currentCard.cardId],
      rating
    );
    this.saveSrsState();
    this.loadNextCard();
  }
}
