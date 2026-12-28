import { TYPE_META } from './store.js';
import { findSerendipityPairs } from './insights.js';

export class ConstellationView {
  constructor(store) {
    this.store = store;
    this.canvas = document.getElementById('constellationCanvas');
    this.ctx = this.canvas.getContext('2d');
    this.orbitCheckbox = document.getElementById('constellationOrbit');
    this.serendipityListEl = document.getElementById('serendipityList');
    this.serendipityCard = document.getElementById('serendipityRadar');

    this.yaw = 0.4;
    this.pitch = 0.22;
    this.zoom = 1;
    this.dragging = false;
    this.dragMoved = false;
    this.hoveredId = null;
    this.previewPair = null; // { aId, bId } highlighted from Serendipity Radar
    this.pulses = []; // { fromId, toId, startMs, color }

    this.stars = Array.from({ length: 160 }, () => ({
      x: (Math.random() - 0.5) * 1600,
      y: (Math.random() - 0.5) * 1600,
      z: (Math.random() - 0.5) * 1600,
      size: 0.6 + Math.random() * 1.5,
      twinkleOffset: Math.random() * Math.PI * 2,
    }));

    this.nodes = [];
    this.nodeMap = new Map();
    this.edges = [];
    this.projected = [];
    this.rafId = null;

    this.bindEvents();
  }

  bindEvents() {
    window.addEventListener('resize', () => this.resize());

    document.getElementById('constellationPulseBtn').addEventListener('click', () => {
      this.triggerPulse(this.store.activeNoteId);
    });

    const toggleBtn = document.getElementById('toggleSerendipityBtn');
    toggleBtn.addEventListener('click', () => {
      const hidden = this.serendipityCard.classList.toggle('hidden');
      toggleBtn.classList.toggle('active', !hidden);
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.dragMoved = false;
      this.lastPtr = { x: e.clientX, y: e.clientY };
    });

    window.addEventListener('pointermove', (e) => {
      if (this.dragging) {
        const dx = e.clientX - this.lastPtr.x;
        const dy = e.clientY - this.lastPtr.y;
        if (Math.hypot(dx, dy) > 3) this.dragMoved = true;
        this.yaw += dx * 0.0055;
        this.pitch = Math.max(-1.25, Math.min(1.25, this.pitch + dy * 0.0055));
        this.lastPtr = { x: e.clientX, y: e.clientY };
        return;
      }

      if (e.target === this.canvas) {
        const hit = this.hitTest(e.clientX, e.clientY);
        this.hoveredId = hit ? hit.id : null;
        this.canvas.style.cursor = hit ? 'pointer' : 'grab';
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (!this.dragging) return;
      const wasDrag = this.dragMoved;
      this.dragging = false;
      if (!wasDrag && e.target === this.canvas) {
        const hit = this.hitTest(e.clientX, e.clientY);
        if (hit) {
          this.store.setActiveNote(hit.id);
          this.triggerPulse(hit.id);
        }
      }
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.09 : 0.92;
        this.zoom = Math.min(2.6, Math.max(0.45, this.zoom * factor));
      },
      { passive: false }
    );

    this.store.addEventListener('loaded', () => this.syncData());
    this.store.addEventListener('notesChanged', () => this.syncData());
    this.store.addEventListener('filters', () => this.syncData());
    this.store.addEventListener('selection', (e) => {
      if (this.store.viewMode === 'constellation' && e.detail?.id) {
        this.triggerPulse(e.detail.id);
      }
    });
    this.store.addEventListener('viewMode', (e) => {
      if (e.detail.mode === 'constellation') {
        this.resize();
        this.syncData();
      }
    });
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = window.devicePixelRatio || 1;
    this.width = rect.width;
    this.height = rect.height;
    this.canvas.width = Math.floor(rect.width * dpr);
    this.canvas.height = Math.floor(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  hashCoord(id, salt) {
    let h = 2166136261 ^ salt;
    for (let i = 0; i < id.length; i++) {
      h ^= id.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return ((h >>> 0) % 1000) / 1000;
  }

  syncData() {
    this.resize();
    const notes = this.store.getFilteredNotes();
    const { graphEdges } = this.store.getConnectionsIndex();
    const visibleIds = new Set(notes.map((n) => n.id));
    this.edges = graphEdges.filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to));

    const degreeMap = new Map();
    for (const e of this.edges) {
      degreeMap.set(e.from, (degreeMap.get(e.from) || 0) + 1);
      degreeMap.set(e.to, (degreeMap.get(e.to) || 0) + 1);
    }

    const shellRadius = {
      moc: 60,
      concept: 165,
      project: 215,
      source: 255,
      fleeting: 295,
    };

    this.nodeMap = new Map();
    this.nodes = notes.map((note, idx) => {
      const baseR = shellRadius[note.type] || 190;
      const theta = this.hashCoord(note.id, 11) * Math.PI * 2 + idx * 0.4;
      const phi = (this.hashCoord(note.id, 29) - 0.5) * Math.PI * 0.78;
      const r = baseR + (this.hashCoord(note.id, 53) - 0.5) * 45;
      const meta = TYPE_META[note.type] || TYPE_META.concept;
      const degree = degreeMap.get(note.id) || 0;

      const node = {
        id: note.id,
        title: note.title,
        color: meta.color,
        typeLabel: meta.label,
        degree,
        radius: 5.5 + Math.min(9, degree * 1.7),
        x: Math.cos(phi) * Math.cos(theta) * r,
        y: Math.sin(phi) * r,
        z: Math.cos(phi) * Math.sin(theta) * r,
      };
      this.nodeMap.set(note.id, node);
      return node;
    });

    this.renderSerendipityRadar();
    if (!this.rafId) this.loop();
  }

  renderSerendipityRadar() {
    const { graphEdges } = this.store.getConnectionsIndex();
    const suggestions = findSerendipityPairs(this.store.notes, graphEdges, 4);
    const toggleBtn = document.getElementById('toggleSerendipityBtn');
    if (toggleBtn) {
      toggleBtn.textContent = suggestions.length > 0 ? `Suggested Links (${suggestions.length})` : 'Suggested Links';
    }

    if (suggestions.length === 0) {
      this.serendipityListEl.innerHTML =
        '<div class="serendipity-empty">All related ideas are already linked! Add more notes to discover new connections.</div>';
      return;
    }

    this.serendipityListEl.innerHTML = '';
    for (const s of suggestions) {
      const card = document.createElement('div');
      card.className = 'serendipity-item';
      card.innerHTML = `
        <div class="serendipity-pair">
          <span class="s-title-a"></span>
          <span class="s-bridge-icon">&#8644;</span>
          <span class="s-title-b"></span>
        </div>
        <div class="serendipity-reason"></div>
        <div class="serendipity-actions">
          <button class="conn-action-btn s-focus-btn">Inspect</button>
          <button class="conn-action-btn s-link-btn">Bridge [[Link]]</button>
        </div>
      `;
      card.querySelector('.s-title-a').textContent = s.a.title;
      card.querySelector('.s-title-b').textContent = s.b.title;
      card.querySelector('.serendipity-reason').textContent = s.reason || `Synergy score ${s.score}`;

      card.addEventListener('mouseenter', () => {
        this.previewPair = { aId: s.a.id, bId: s.b.id };
      });
      card.addEventListener('mouseleave', () => {
        this.previewPair = null;
      });

      card.querySelector('.s-focus-btn').addEventListener('click', () => {
        this.store.setActiveNote(s.a.id);
        this.triggerPulse(s.a.id);
      });

      card.querySelector('.s-link-btn').addEventListener('click', async () => {
        const noteA = this.store.getNoteById(s.a.id);
        const noteB = this.store.getNoteById(s.b.id);
        if (!noteA || !noteB) return;
        const linkText = `\n\n- Related: [[${noteB.title}]]`;
        noteA.content = `${(noteA.content || '').trimEnd()}${linkText}\n`;
        await this.store.saveNoteToServer(noteA);
        this.store.setActiveNote(noteA.id);
        this.store.emit('notesChanged');
        this.triggerPulse(noteA.id);
      });

      this.serendipityListEl.appendChild(card);
    }
  }

  triggerPulse(noteId) {
    if (!noteId) return;
    const now = performance.now();
    const src = this.nodeMap.get(noteId);
    if (!src) return;
    for (const e of this.edges) {
      if (e.from === noteId) {
        this.pulses.push({ fromId: e.from, toId: e.to, startMs: now, color: src.color });
      } else if (e.to === noteId) {
        this.pulses.push({ fromId: e.to, toId: e.from, startMs: now, color: src.color });
      }
    }
  }

  project(x, y, z) {
    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);

    const x1 = x * cosY - z * sinY;
    const z1 = x * sinY + z * cosY;
    const y2 = y * cosP - z1 * sinP;
    const z2 = y * sinP + z1 * cosP;

    const fov = 560 * this.zoom;
    const depth = z2 + 650;
    if (depth <= 20) return null;
    const scale = fov / depth;
    return {
      sx: this.width / 2 + x1 * scale,
      sy: this.height / 2 + y2 * scale,
      scale,
      z: z2,
    };
  }

  hitTest(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    for (let i = this.projected.length - 1; i >= 0; i--) {
      const p = this.projected[i];
      if (Math.hypot(mx - p.sx, my - p.sy) <= p.r + 7) {
        return p;
      }
    }
    return null;
  }

  draw(now) {
    if (!this.width || !this.height) return;
    const ctx = this.ctx;

    // Cosmic deep-space gradient backdrop
    const bg = ctx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.48,
      20,
      this.width * 0.5,
      this.height * 0.5,
      Math.max(this.width, this.height) * 0.75
    );
    bg.addColorStop(0, '#141b33');
    bg.addColorStop(0.55, '#0b0f1e');
    bg.addColorStop(1, '#060810');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.width, this.height);

    // Subtle parallax background stars
    for (const s of this.stars) {
      const p = this.project(s.x, s.y, s.z);
      if (!p) continue;
      const alpha = 0.25 + 0.35 * Math.sin(now * 0.002 + s.twinkleOffset);
      ctx.fillStyle = `rgba(226, 232, 240, ${Math.max(0.08, alpha).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, s.size * Math.min(1.4, p.scale), 0, Math.PI * 2);
      ctx.fill();
    }

    // Project all vault nodes
    const projMap = new Map();
    const projectedList = [];
    for (const n of this.nodes) {
      const p = this.project(n.x, n.y, n.z);
      if (!p) continue;
      const item = {
        ...n,
        sx: p.sx,
        sy: p.sy,
        scale: p.scale,
        pz: p.z,
        r: Math.max(3.5, n.radius * p.scale),
      };
      projMap.set(n.id, item);
      projectedList.push(item);
    }
    projectedList.sort((a, b) => b.pz - a.pz);
    this.projected = projectedList;

    const focusId = this.hoveredId || this.store.activeNoteId;

    // Draw constellation filaments
    for (const e of this.edges) {
      const a = projMap.get(e.from);
      const b = projMap.get(e.to);
      if (!a || !b) continue;
      const hot = focusId && (e.from === focusId || e.to === focusId);
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.strokeStyle = hot ? 'rgba(139, 157, 255, 0.85)' : 'rgba(148, 163, 184, 0.2)';
      ctx.lineWidth = hot ? 1.8 : 0.9;
      ctx.stroke();
    }

    // Highlight Serendipity Radar preview bridge
    if (this.previewPair) {
      const a = projMap.get(this.previewPair.aId);
      const b = projMap.get(this.previewPair.bId);
      if (a && b) {
        ctx.save();
        ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Draw active synaptic pulse particles
    this.pulses = this.pulses.filter((p) => now - p.startMs < 950);
    for (const pulse of this.pulses) {
      const a = projMap.get(pulse.fromId);
      const b = projMap.get(pulse.toId);
      if (!a || !b) continue;
      const t = (now - pulse.startMs) / 950;
      const px = a.sx + (b.sx - a.sx) * t;
      const py = a.sy + (b.sy - a.sy) * t;
      ctx.beginPath();
      ctx.arc(px, py, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = '#fde047';
      ctx.shadowColor = '#fde047';
      ctx.shadowBlur = 12;
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    // Draw star-nodes back-to-front
    for (const n of projectedList) {
      const isSelected = n.id === this.store.activeNoteId;
      const isHovered = n.id === this.hoveredId;
      const isPreviewed =
        this.previewPair && (n.id === this.previewPair.aId || n.id === this.previewPair.bId);

      // Nebula halo
      const haloR = n.r * (isSelected || isPreviewed ? 4.2 : 2.6);
      const halo = ctx.createRadialGradient(n.sx, n.sy, 0, n.sx, n.sy, haloR);
      halo.addColorStop(0, `${n.color}66`);
      halo.addColorStop(1, 'transparent');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(n.sx, n.sy, haloR, 0, Math.PI * 2);
      ctx.fill();

      // Core star
      ctx.beginPath();
      ctx.arc(n.sx, n.sy, n.r, 0, Math.PI * 2);
      ctx.fillStyle = isSelected || isPreviewed ? '#ffffff' : n.color;
      ctx.fill();

      if (isSelected || isHovered || isPreviewed) {
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, n.r + 4, 0, Math.PI * 2);
        ctx.strokeStyle = isPreviewed ? '#fbbf24' : '#a5b4fc';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      // Label with readable backdrop pill
      if (n.scale > 0.62 || isSelected || isHovered || isPreviewed) {
        ctx.font = `${isSelected ? '600 ' : '500 '}12px Inter, sans-serif`;
        ctx.textAlign = 'center';
        const w = ctx.measureText(n.title).width + 14;
        const bx = n.sx - w / 2;
        const by = n.sy + n.r + 6;
        ctx.fillStyle = 'rgba(11, 15, 30, 0.8)';
        ctx.beginPath();
        ctx.roundRect(bx, by, w, 20, 6);
        ctx.fill();
        ctx.fillStyle = isSelected || isHovered ? '#ffffff' : '#e2e8f0';
        ctx.fillText(n.title, n.sx, by + 14);
      }
    }
  }

  loop() {
    const now = performance.now();
    if (this.store.viewMode === 'constellation') {
      if (this.orbitCheckbox.checked && !this.dragging) {
        this.yaw += 0.0022;
      }
      this.draw(now);
    }
    this.rafId = requestAnimationFrame(() => this.loop());
  }
}
