import { TYPE_META } from './store.js';

export class KnowledgeGraphView {
  constructor(store) {
    this.store = store;
    this.canvas = document.getElementById('graphCanvas');
    this.ctx = this.canvas.getContext('2d');
    this.tooltip = document.getElementById('graphTooltip');
    this.localOnlyCheckbox = document.getElementById('graphLocalOnly');
    this.showLabelsCheckbox = document.getElementById('graphShowLabels');
    this.legendEl = document.getElementById('graphLegend');

    this.nodes = [];
    this.nodeMap = new Map();
    this.edges = [];
    this.camX = 0;
    this.camY = 0;
    this.zoom = 1;
    this.hoveredId = null;
    this.dragNode = null;
    this.isPanning = false;
    this.alpha = 1;
    this.rafId = null;

    this.renderLegend();
    this.bindEvents();
  }

  renderLegend() {
    this.legendEl.innerHTML = Object.entries(TYPE_META)
      .map(
        ([, meta]) =>
          `<span class="legend-item"><span class="type-dot" style="background:${meta.color}"></span>${meta.label}</span>`
      )
      .join('');
  }

  bindEvents() {
    window.addEventListener('resize', () => this.resize());
    this.localOnlyCheckbox.addEventListener('change', () => this.syncGraph());
    this.showLabelsCheckbox.addEventListener('change', () => this.draw());
    document.getElementById('graphReheatBtn').addEventListener('click', () => {
      this.camX = 0;
      this.camY = 0;
      this.zoom = 1;
      this.alpha = 1;
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      const world = this.screenToWorld(e.clientX, e.clientY);
      const hit = this.findNodeAt(world.x, world.y);
      if (hit) {
        this.dragNode = hit;
        this.dragStart = { x: e.clientX, y: e.clientY, moved: false };
        hit.fx = hit.x;
        hit.fy = hit.y;
        this.alpha = Math.max(this.alpha, 0.35);
      } else {
        this.isPanning = true;
        this.panStart = { x: e.clientX - this.camX, y: e.clientY - this.camY };
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (this.dragNode) {
        const dx = e.clientX - this.dragStart.x;
        const dy = e.clientY - this.dragStart.y;
        if (Math.hypot(dx, dy) > 3) this.dragStart.moved = true;
        const world = this.screenToWorld(e.clientX, e.clientY);
        this.dragNode.fx = world.x;
        this.dragNode.fy = world.y;
        this.dragNode.x = world.x;
        this.dragNode.y = world.y;
        this.alpha = Math.max(this.alpha, 0.25);
        return;
      }

      if (this.isPanning) {
        this.camX = e.clientX - this.panStart.x;
        this.camY = e.clientY - this.panStart.y;
        return;
      }

      if (e.target === this.canvas) {
        const world = this.screenToWorld(e.clientX, e.clientY);
        const hit = this.findNodeAt(world.x, world.y);
        const nextHover = hit ? hit.id : null;
        if (nextHover !== this.hoveredId) {
          this.hoveredId = nextHover;
          this.canvas.style.cursor = hit ? 'pointer' : 'grab';
        }
        if (hit) {
          const rect = this.canvas.getBoundingClientRect();
          this.tooltip.classList.remove('hidden');
          this.tooltip.style.left = `${e.clientX - rect.left + 14}px`;
          this.tooltip.style.top = `${e.clientY - rect.top + 14}px`;
          this.tooltip.innerHTML = `<strong></strong><div style="font-size:11px;color:var(--text-secondary)">${hit.typeLabel} &middot; ${hit.degree} links</div>`;
          this.tooltip.querySelector('strong').textContent = hit.title;
        } else {
          this.tooltip.classList.add('hidden');
        }
      }
    });

    window.addEventListener('pointerup', () => {
      if (this.dragNode) {
        if (!this.dragStart?.moved) {
          this.store.setActiveNote(this.dragNode.id);
        }
        this.dragNode.fx = null;
        this.dragNode.fy = null;
        this.dragNode = null;
      }
      this.isPanning = false;
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.1 : 0.91;
        this.zoom = Math.min(2.8, Math.max(0.3, this.zoom * factor));
      },
      { passive: false }
    );

    this.store.addEventListener('loaded', () => this.syncGraph());
    this.store.addEventListener('notesChanged', () => this.syncGraph());
    this.store.addEventListener('filters', () => this.syncGraph());
    this.store.addEventListener('selection', () => {
      if (this.localOnlyCheckbox.checked) this.syncGraph();
    });
    this.store.addEventListener('viewMode', () => {
      this.resize();
      this.alpha = Math.max(this.alpha, 0.4);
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

  screenToWorld(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - rect.width / 2 - this.camX) / this.zoom,
      y: (clientY - rect.top - rect.height / 2 - this.camY) / this.zoom,
    };
  }

  findNodeAt(wx, wy) {
    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const n = this.nodes[i];
      if (Math.hypot(wx - n.x, wy - n.y) <= n.radius + 5) {
        return n;
      }
    }
    return null;
  }

  syncGraph() {
    this.resize();
    const { graphEdges } = this.store.getConnectionsIndex();
    let visibleNotes = this.store.getFilteredNotes();

    if (this.localOnlyCheckbox.checked && this.store.activeNoteId) {
      const neighborIds = new Set([this.store.activeNoteId]);
      for (const e of graphEdges) {
        if (e.from === this.store.activeNoteId) neighborIds.add(e.to);
        if (e.to === this.store.activeNoteId) neighborIds.add(e.from);
      }
      visibleNotes = visibleNotes.filter((n) => neighborIds.has(n.id));
    }

    const visibleSet = new Set(visibleNotes.map((n) => n.id));
    const filteredEdges = graphEdges.filter((e) => visibleSet.has(e.from) && visibleSet.has(e.to));

    const degreeMap = new Map();
    for (const e of filteredEdges) {
      degreeMap.set(e.from, (degreeMap.get(e.from) || 0) + 1);
      degreeMap.set(e.to, (degreeMap.get(e.to) || 0) + 1);
    }

    const prevMap = this.nodeMap;
    this.nodeMap = new Map();
    this.nodes = visibleNotes.map((note, idx) => {
      const old = prevMap.get(note.id);
      const angle = (idx / Math.max(1, visibleNotes.length)) * Math.PI * 2;
      const degree = degreeMap.get(note.id) || 0;
      const meta = TYPE_META[note.type] || TYPE_META.concept;
      const node = {
        id: note.id,
        title: note.title,
        color: meta.color,
        typeLabel: meta.label,
        degree,
        radius: 10 + Math.min(10, degree * 1.8),
        x: old ? old.x : Math.cos(angle) * 140,
        y: old ? old.y : Math.sin(angle) * 140,
        vx: old ? old.vx : 0,
        vy: old ? old.vy : 0,
        fx: old ? old.fx : null,
        fy: old ? old.fy : null,
      };
      this.nodeMap.set(note.id, node);
      return node;
    });

    this.edges = filteredEdges;
    this.alpha = 0.85;
    if (!this.rafId) this.loop();
  }

  stepPhysics() {
    const nodes = this.nodes;
    if (nodes.length === 0) return;

    // Pairwise repulsion
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distSq = dx * dx + dy * dy + 0.01;
        const force = (2800 * this.alpha) / distSq;
        const fx = (dx / Math.sqrt(distSq)) * force;
        const fy = (dy / Math.sqrt(distSq)) * force;
        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
    }

    // Spring attraction along edges
    for (const edge of this.edges) {
      const a = this.nodeMap.get(edge.from);
      const b = this.nodeMap.get(edge.to);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 1;
      const target = 115;
      const pull = (dist - target) * 0.035 * this.alpha;
      const fx = (dx / dist) * pull;
      const fy = (dy / dist) * pull;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    // Center gravity & velocity damping
    for (const n of nodes) {
      if (n.fx !== null && n.fy !== null) {
        n.x = n.fx;
        n.y = n.fy;
        n.vx = 0;
        n.vy = 0;
        continue;
      }
      n.vx += -n.x * 0.012 * this.alpha;
      n.vy += -n.y * 0.012 * this.alpha;
      n.vx *= 0.84;
      n.vy *= 0.84;
      n.x += n.vx;
      n.y += n.vy;
    }

    this.alpha = Math.max(0.02, this.alpha * 0.985);
  }

  draw() {
    if (!this.width || !this.height) return;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    const focusId = this.hoveredId || this.store.activeNoteId;
    const neighbors = new Set();
    if (focusId) {
      neighbors.add(focusId);
      for (const e of this.edges) {
        if (e.from === focusId) neighbors.add(e.to);
        if (e.to === focusId) neighbors.add(e.from);
      }
    }

    ctx.save();
    ctx.translate(this.width / 2 + this.camX, this.height / 2 + this.camY);
    ctx.scale(this.zoom, this.zoom);

    // Draw edges
    for (const e of this.edges) {
      const a = this.nodeMap.get(e.from);
      const b = this.nodeMap.get(e.to);
      if (!a || !b) continue;
      const isHot = focusId && (e.from === focusId || e.to === focusId);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      if (e.kind === 'manual') ctx.setLineDash([5, 4]);
      else ctx.setLineDash([]);
      ctx.strokeStyle = isHot
        ? 'rgba(124, 140, 255, 0.85)'
        : isLight
          ? 'rgba(71, 85, 105, 0.22)'
          : 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = isHot ? 2 : 1.1;
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Draw nodes
    const showLabels = this.showLabelsCheckbox.checked;
    for (const n of this.nodes) {
      const dimmed = this.hoveredId && !neighbors.has(n.id);
      const isActive = n.id === this.store.activeNoteId;

      ctx.globalAlpha = dimmed ? 0.22 : 1;

      if (isActive) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.radius + 5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(124, 140, 255, 0.28)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
      ctx.fillStyle = n.color;
      ctx.fill();
      ctx.lineWidth = isActive ? 2.5 : 1.5;
      ctx.strokeStyle = isLight ? '#ffffff' : '#0b0e14';
      ctx.stroke();

      if (showLabels && (this.zoom > 0.5 || isActive || n.id === this.hoveredId)) {
        ctx.font = `${isActive ? '600 ' : '500 '}12px Inter, sans-serif`;
        ctx.textAlign = 'center';
        const metrics = ctx.measureText(n.title);
        const padX = 7;
        const boxW = metrics.width + padX * 2;
        const boxH = 20;
        const bx = n.x - boxW / 2;
        const by = n.y + n.radius + 6;
        ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.88)' : 'rgba(13, 16, 23, 0.84)';
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 6);
        ctx.fill();
        ctx.fillStyle = isLight ? '#18181b' : '#f1f5f9';
        ctx.fillText(n.title, n.x, by + 14);
      }
    }

    ctx.restore();
    ctx.globalAlpha = 1;
  }

  loop() {
    this.stepPhysics();
    this.draw();
    this.rafId = requestAnimationFrame(() => this.loop());
  }
}
