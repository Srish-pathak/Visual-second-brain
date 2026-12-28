import { TYPE_META, getAllTags } from './store.js';

const CARD_WIDTH = 256;
const CARD_HEIGHT_EST = 140;
const SVG_OFFSET = 5000;

export class SpatialCanvasView {
  constructor(store) {
    this.store = store;
    this.viewport = document.getElementById('canvasViewport');
    this.world = document.getElementById('canvasWorld');
    this.framesLayer = document.getElementById('canvasFramesLayer');
    this.edgesSvg = document.getElementById('canvasEdgesSvg');
    this.cardsLayer = document.getElementById('canvasCardsLayer');
    this.zoomLabel = document.getElementById('canvasZoomLabel');
    this.connectBtn = document.getElementById('canvasConnectBtn');
    this.minimap = document.getElementById('canvasMinimap');
    this.minimapCtx = this.minimap ? this.minimap.getContext('2d') : null;
    this.minimapTransform = null;

    this.panX = 40;
    this.panY = 40;
    this.zoom = 1;
    this.snapToGrid = false;
    this.connectMode = false;
    this.connectSourceId = null;
    this.draftLine = null;
    this.cardEls = new Map();

    this.bindEvents();
  }

  bindEvents() {
    // Pan on empty viewport drag
    let isPanning = false;
    let panStartX = 0;
    let panStartY = 0;

    this.viewport.addEventListener('pointerdown', (e) => {
      if (e.target !== this.viewport && e.target !== this.world && e.target !== this.framesLayer) {
        return;
      }
      if (this.connectMode) {
        this.cancelConnect();
      }
      isPanning = true;
      panStartX = e.clientX - this.panX;
      panStartY = e.clientY - this.panY;
      this.viewport.classList.add('panning');
    });

    window.addEventListener('pointermove', (e) => {
      if (isPanning) {
        this.panX = e.clientX - panStartX;
        this.panY = e.clientY - panStartY;
        this.applyTransform();
      }
      if (this.connectSourceId && this.draftLine) {
        const pt = this.screenToWorld(e.clientX, e.clientY);
        const srcPos = this.store.canvas.nodes[this.connectSourceId] || { x: 0, y: 0 };
        const x1 = srcPos.x + CARD_WIDTH / 2 + SVG_OFFSET;
        const y1 = srcPos.y + CARD_HEIGHT_EST / 2 + SVG_OFFSET;
        const x2 = pt.x + SVG_OFFSET;
        const y2 = pt.y + SVG_OFFSET;
        this.draftLine.setAttribute('d', this.bezierPath(x1, y1, x2, y2));
      }
    });

    window.addEventListener('pointerup', () => {
      if (isPanning) {
        isPanning = false;
        this.viewport.classList.remove('panning');
      }
    });

    // Zoom toward mouse cursor
    this.viewport.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = this.viewport.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 1.1 : 0.91;
        const nextZoom = Math.min(2.2, Math.max(0.28, this.zoom * factor));
        const ratio = nextZoom / this.zoom;

        this.panX = mouseX - (mouseX - this.panX) * ratio;
        this.panY = mouseY - (mouseY - this.panY) * ratio;
        this.zoom = nextZoom;
        this.applyTransform();
      },
      { passive: false }
    );

    // Double-click empty space to drop a new note
    this.viewport.addEventListener('dblclick', async (e) => {
      if (e.target !== this.viewport && e.target !== this.world && e.target !== this.framesLayer) {
        return;
      }
      const worldPt = this.screenToWorld(e.clientX, e.clientY);
      await this.store.createNote({
        title: 'New Idea',
        type: 'fleeting',
        content: 'Capture your thought here and link it with `[[...]]`.',
        position: { x: worldPt.x - CARD_WIDTH / 2, y: worldPt.y - 50 },
      });
    });

    // Toolbar actions
    document.getElementById('canvasAddNoteBtn').addEventListener('click', () => {
      const rect = this.viewport.getBoundingClientRect();
      const center = this.screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
      this.store.createNote({
        title: 'Untitled Note',
        type: 'concept',
        position: { x: center.x - CARD_WIDTH / 2, y: center.y - 60 },
      });
    });

    document.getElementById('canvasAddFrameBtn').addEventListener('click', () => {
      const rect = this.viewport.getBoundingClientRect();
      const center = this.screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
      this.store.addFrame({
        title: 'Topic Cluster',
        x: center.x - 260,
        y: center.y - 180,
        w: 540,
        h: 360,
      });
    });

    this.connectBtn.addEventListener('click', () => {
      this.connectMode = !this.connectMode;
      this.connectSourceId = null;
      this.connectBtn.classList.toggle('active', this.connectMode);
      this.viewport.classList.toggle('connecting', this.connectMode);
      if (!this.connectMode) this.clearDraftLine();
    });

    document.getElementById('canvasFitBtn').addEventListener('click', () => this.zoomToFit());
    document.getElementById('canvasAutoLayoutBtn').addEventListener('click', () => this.autoLayout());
    document.getElementById('canvasZoomOutBtn').addEventListener('click', () => this.zoomBy(0.85));
    document.getElementById('canvasZoomInBtn').addEventListener('click', () => this.zoomBy(1.18));
    this.zoomLabel.addEventListener('click', () => this.resetZoom());

    const snapBtn = document.getElementById('canvasSnapBtn');
    if (snapBtn) {
      snapBtn.addEventListener('click', () => {
        this.snapToGrid = !this.snapToGrid;
        snapBtn.classList.toggle('active', this.snapToGrid);
      });
    }

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && (this.connectMode || this.connectSourceId)) {
        this.cancelConnect();
      }
    });

    if (this.minimap) {
      const jumpFromMinimap = (e) => {
        if (!this.minimapTransform) return;
        const rect = this.minimap.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const { minX, minY, scale, padX, padY } = this.minimapTransform;
        const worldX = minX + (mx - padX) / scale;
        const worldY = minY + (my - padY) / scale;
        const vpRect = this.viewport.getBoundingClientRect();
        this.panX = vpRect.width / 2 - worldX * this.zoom;
        this.panY = vpRect.height / 2 - worldY * this.zoom;
        this.applyTransform();
      };
      this.minimap.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        jumpFromMinimap(e);
      });
    }

    this.store.addEventListener('loaded', () => {
      this.render();
      this.zoomToFit();
    });
    this.store.addEventListener('notesChanged', () => this.render());
    this.store.addEventListener('canvasChanged', () => this.render());
    this.store.addEventListener('filters', () => this.render());
    this.store.addEventListener('selection', () => this.updateSelectionHighlight());
  }

  screenToWorld(clientX, clientY) {
    const rect = this.viewport.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.panX) / this.zoom,
      y: (clientY - rect.top - this.panY) / this.zoom,
    };
  }

  applyTransform() {
    this.world.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
    this.viewport.style.backgroundPosition = `${this.panX}px ${this.panY}px`;
    const gridPx = Math.max(10, 24 * this.zoom);
    this.viewport.style.backgroundSize = `${gridPx}px ${gridPx}px`;
    this.zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
    this.renderMinimap();
  }

  zoomBy(factor) {
    const rect = this.viewport.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const nextZoom = Math.min(2.2, Math.max(0.28, this.zoom * factor));
    const ratio = nextZoom / this.zoom;
    this.panX = cx - (cx - this.panX) * ratio;
    this.panY = cy - (cy - this.panY) * ratio;
    this.zoom = nextZoom;
    this.applyTransform();
  }

  resetZoom() {
    this.zoomBy(1 / this.zoom);
  }

  focusNote(id) {
    const pos = this.store.canvas.nodes[id];
    if (!pos) return;
    const rect = this.viewport.getBoundingClientRect();
    if (!rect.width) return;
    this.zoom = Math.max(this.zoom, 0.95);
    this.panX = rect.width / 2 - (pos.x + CARD_WIDTH / 2) * this.zoom;
    this.panY = rect.height / 2 - (pos.y + CARD_HEIGHT_EST / 2) * this.zoom;
    this.applyTransform();
  }

  zoomToFit() {
    const notes = this.store.getFilteredNotes();
    if (notes.length === 0) {
      this.panX = 40;
      this.panY = 40;
      this.zoom = 1;
      this.applyTransform();
      return;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of notes) {
      const p = this.store.canvas.nodes[n.id] || { x: 0, y: 0 };
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + CARD_WIDTH);
      maxY = Math.max(maxY, p.y + CARD_HEIGHT_EST);
    }
    for (const f of this.store.canvas.frames || []) {
      minX = Math.min(minX, f.x);
      minY = Math.min(minY, f.y);
      maxX = Math.max(maxX, f.x + f.w);
      maxY = Math.max(maxY, f.y + f.h);
    }

    const rect = this.viewport.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const pad = 44;
    const width = Math.max(200, maxX - minX);
    const height = Math.max(200, maxY - minY);
    this.zoom = Math.min(1.05, Math.max(0.45, Math.min((rect.width - pad * 2) / width, (rect.height - pad * 2) / height)));
    this.panX = (rect.width - width * this.zoom) / 2 - minX * this.zoom;
    this.panY = (rect.height - height * this.zoom) / 2 - minY * this.zoom;
    this.applyTransform();
  }

  autoLayout() {
    const groups = ['moc', 'concept', 'project', 'source', 'fleeting'];
    let yOffset = 80;
    for (const type of groups) {
      const items = this.store.notes.filter((n) => n.type === type);
      if (items.length === 0) continue;
      items.forEach((note, i) => {
        const col = i % 4;
        const row = Math.floor(i / 4);
        this.store.canvas.nodes[note.id] = {
          x: 100 + col * 280,
          y: yOffset + row * 190,
        };
      });
      yOffset += Math.ceil(items.length / 4) * 190 + 70;
    }
    this.store.saveCanvasNow();
    this.render();
    this.zoomToFit();
  }

  bezierPath(x1, y1, x2, y2) {
    const dx = Math.abs(x2 - x1) * 0.45;
    return `M ${x1} ${y1} C ${x1 + (x2 >= x1 ? dx : -dx)} ${y1}, ${x2 - (x2 >= x1 ? dx : -dx)} ${y2}, ${x2} ${y2}`;
  }

  clearDraftLine() {
    if (this.draftLine) {
      this.draftLine.remove();
      this.draftLine = null;
    }
  }

  cancelConnect() {
    this.connectSourceId = null;
    this.connectMode = false;
    this.connectBtn.classList.remove('active');
    this.viewport.classList.remove('connecting');
    this.clearDraftLine();
  }

  startConnectingFrom(noteId) {
    this.connectSourceId = noteId;
    this.viewport.classList.add('connecting');
    this.clearDraftLine();
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('class', 'canvas-edge-path draft');
    this.edgesSvg.appendChild(path);
    this.draftLine = path;
  }

  render() {
    this.renderFrames();
    this.renderCards();
    this.renderEdges();
    this.applyTransform();
  }

  renderFrames() {
    this.framesLayer.innerHTML = '';
    for (const frame of this.store.canvas.frames || []) {
      const el = document.createElement('div');
      el.className = 'canvas-frame';
      el.style.left = `${frame.x}px`;
      el.style.top = `${frame.y}px`;
      el.style.width = `${frame.w}px`;
      el.style.height = `${frame.h}px`;

      const header = document.createElement('div');
      header.className = 'canvas-frame-header';
      const titleInput = document.createElement('input');
      titleInput.className = 'canvas-frame-title';
      titleInput.value = frame.title || 'Cluster';
      titleInput.addEventListener('pointerdown', (e) => e.stopPropagation());
      titleInput.addEventListener('change', () => {
        this.store.updateFrame(frame.id, { title: titleInput.value });
      });

      const delBtn = document.createElement('button');
      delBtn.className = 'canvas-frame-delete';
      delBtn.textContent = '×';
      delBtn.title = 'Remove frame';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.store.deleteFrame(frame.id);
      });

      header.append(titleInput, delBtn);
      el.appendChild(header);

      const resize = document.createElement('div');
      resize.className = 'canvas-frame-resize';
      el.appendChild(resize);

      // Drag frame
      header.addEventListener('pointerdown', (e) => {
        if (e.target === titleInput || e.target === delBtn) return;
        e.stopPropagation();
        const startX = e.clientX;
        const startY = e.clientY;
        const origX = frame.x;
        const origY = frame.y;
        const onMove = (ev) => {
          frame.x = Math.round(origX + (ev.clientX - startX) / this.zoom);
          frame.y = Math.round(origY + (ev.clientY - startY) / this.zoom);
          el.style.left = `${frame.x}px`;
          el.style.top = `${frame.y}px`;
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          this.store.updateFrame(frame.id, { x: frame.x, y: frame.y });
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });

      // Resize frame
      resize.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        const startX = e.clientX;
        const startY = e.clientY;
        const origW = frame.w;
        const origH = frame.h;
        const onMove = (ev) => {
          frame.w = Math.max(240, Math.round(origW + (ev.clientX - startX) / this.zoom));
          frame.h = Math.max(160, Math.round(origH + (ev.clientY - startY) / this.zoom));
          el.style.width = `${frame.w}px`;
          el.style.height = `${frame.h}px`;
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          this.store.updateFrame(frame.id, { w: frame.w, h: frame.h });
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });

      this.framesLayer.appendChild(el);
    }
  }

  renderCards() {
    const visibleNotes = this.store.getFilteredNotes();
    const { outgoingMap, backlinksMap } = this.store.getConnectionsIndex();
    this.cardsLayer.innerHTML = '';
    this.cardEls.clear();

    for (const note of visibleNotes) {
      const pos = this.store.canvas.nodes[note.id] || { x: 100, y: 100 };
      const typeInfo = TYPE_META[note.type] || TYPE_META.concept;
      const outCount = (outgoingMap.get(note.id) || []).length;
      const inCount = (backlinksMap.get(note.id) || []).length;
      const totalLinks = inCount + outCount;
      const tags = getAllTags(note).slice(0, 2);

      const card = document.createElement('div');
      card.className = 'canvas-card';
      if (note.id === this.store.activeNoteId) card.classList.add('selected');
      card.style.left = `${pos.x}px`;
      card.style.top = `${pos.y}px`;
      card.dataset.id = note.id;

      const excerpt = (note.content || '')
        .replace(/^#+\s+/gm, '')
        .replace(/==([^=\n]+)==/g, '$1')
        .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, alias) => alias || target)
        .trim() || 'Click to write...';

      card.innerHTML = `
        <div class="canvas-card-accent" style="background:${typeInfo.color}"></div>
        <div class="canvas-card-head">
          <span class="canvas-card-type">${typeInfo.label}</span>
          <span class="canvas-card-links">${totalLinks > 0 ? `${totalLinks} ${totalLinks === 1 ? 'link' : 'links'}` : ''}</span>
        </div>
        <div class="canvas-card-title"></div>
        <div class="canvas-card-excerpt"></div>
        <div class="canvas-card-tags"></div>
        <div class="card-connect-handle" title="Drag or click to connect"></div>
      `;
      card.querySelector('.canvas-card-title').textContent = note.title;
      card.querySelector('.canvas-card-excerpt').textContent = excerpt;

      const tagsWrap = card.querySelector('.canvas-card-tags');
      for (const tag of tags) {
        const span = document.createElement('span');
        span.className = 'mini-tag';
        span.textContent = `#${tag}`;
        tagsWrap.appendChild(span);
      }

      // Connect handle
      const handle = card.querySelector('.card-connect-handle');
      handle.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.startConnectingFrom(note.id);
      });

      // Card drag & selection
      card.addEventListener('pointerdown', (e) => {
        if (e.target === handle) return;
        e.stopPropagation();

        if (this.connectMode || this.connectSourceId) {
          if (!this.connectSourceId) {
            this.startConnectingFrom(note.id);
          } else if (this.connectSourceId !== note.id) {
            this.store.addManualEdge(this.connectSourceId, note.id);
            this.cancelConnect();
          } else {
            this.cancelConnect();
          }
          return;
        }

        this.store.setActiveNote(note.id);
        const startX = e.clientX;
        const startY = e.clientY;
        const origX = pos.x;
        const origY = pos.y;
        let moved = false;

        const onMove = (ev) => {
          const dx = (ev.clientX - startX) / this.zoom;
          const dy = (ev.clientY - startY) / this.zoom;
          if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
          let nx = origX + dx;
          let ny = origY + dy;
          if (this.snapToGrid) {
            nx = Math.round(nx / 24) * 24;
            ny = Math.round(ny / 24) * 24;
          } else {
            nx = Math.round(nx);
            ny = Math.round(ny);
          }
          pos.x = nx;
          pos.y = ny;
          card.style.left = `${pos.x}px`;
          card.style.top = `${pos.y}px`;
          this.renderEdges();
        };

        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          if (moved) {
            this.store.setNodePosition(note.id, pos.x, pos.y);
          }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });

      card.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        this.store.setActiveNote(note.id);
        this.store.emit('editNoteRequested', { id: note.id });
      });

      this.cardsLayer.appendChild(card);
      this.cardEls.set(note.id, card);
    }
  }

  renderEdges() {
    const visibleIds = new Set(this.store.getFilteredNotes().map((n) => n.id));
    const { graphEdges } = this.store.getConnectionsIndex();
    this.edgesSvg.innerHTML = '';

    for (const edge of graphEdges) {
      if (!visibleIds.has(edge.from) || !visibleIds.has(edge.to)) continue;
      const p1 = this.store.canvas.nodes[edge.from];
      const p2 = this.store.canvas.nodes[edge.to];
      if (!p1 || !p2) continue;

      const x1 = p1.x + CARD_WIDTH / 2 + SVG_OFFSET;
      const y1 = p1.y + CARD_HEIGHT_EST / 2 + SVG_OFFSET;
      const x2 = p2.x + CARD_WIDTH / 2 + SVG_OFFSET;
      const y2 = p2.y + CARD_HEIGHT_EST / 2 + SVG_OFFSET;

      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      const isHighlighted =
        edge.from === this.store.activeNoteId || edge.to === this.store.activeNoteId;
      path.setAttribute(
        'class',
        `canvas-edge-path ${edge.kind === 'manual' ? 'manual' : ''} ${isHighlighted ? 'highlighted' : ''}`
      );
      path.setAttribute('d', this.bezierPath(x1, y1, x2, y2));

      if (edge.kind === 'manual' && edge.id) {
        path.title = 'Click to remove manual link';
        path.addEventListener('click', (e) => {
          e.stopPropagation();
          this.store.removeManualEdge(edge.id);
        });
      }

      this.edgesSvg.appendChild(path);
    }
  }

  updateSelectionHighlight() {
    for (const [id, el] of this.cardEls.entries()) {
      el.classList.toggle('selected', id === this.store.activeNoteId);
    }
    this.renderEdges();
    this.renderMinimap();
  }

  renderMinimap() {
    if (!this.minimap || !this.minimapCtx) return;
    const ctx = this.minimapCtx;
    const w = this.minimap.width;
    const h = this.minimap.height;
    ctx.clearRect(0, 0, w, h);

    const notes = this.store.getFilteredNotes();
    const frames = this.store.canvas.frames || [];
    if (notes.length === 0 && frames.length === 0) return;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of notes) {
      const p = this.store.canvas.nodes[n.id] || { x: 0, y: 0 };
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + CARD_WIDTH);
      maxY = Math.max(maxY, p.y + CARD_HEIGHT_EST);
    }
    for (const f of frames) {
      minX = Math.min(minX, f.x);
      minY = Math.min(minY, f.y);
      maxX = Math.max(maxX, f.x + f.w);
      maxY = Math.max(maxY, f.y + f.h);
    }

    const spanW = Math.max(300, maxX - minX);
    const spanH = Math.max(200, maxY - minY);
    const pad = 10;
    const scale = Math.min((w - pad * 2) / spanW, (h - pad * 2) / spanH);
    const padX = (w - spanW * scale) / 2;
    const padY = (h - spanH * scale) / 2;
    this.minimapTransform = { minX, minY, scale, padX, padY };

    for (const f of frames) {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(
        padX + (f.x - minX) * scale,
        padY + (f.y - minY) * scale,
        f.w * scale,
        f.h * scale
      );
    }

    for (const n of notes) {
      const p = this.store.canvas.nodes[n.id] || { x: 0, y: 0 };
      const meta = TYPE_META[n.type] || TYPE_META.concept;
      ctx.fillStyle = n.id === this.store.activeNoteId ? '#ffffff' : meta.color;
      ctx.fillRect(
        padX + (p.x - minX) * scale,
        padY + (p.y - minY) * scale,
        Math.max(4, CARD_WIDTH * scale),
        Math.max(3, CARD_HEIGHT_EST * scale)
      );
    }

    const vpRect = this.viewport.getBoundingClientRect();
    if (vpRect.width && vpRect.height) {
      const vx = -this.panX / this.zoom;
      const vy = -this.panY / this.zoom;
      const vw = vpRect.width / this.zoom;
      const vh = vpRect.height / this.zoom;
      ctx.strokeStyle = 'rgba(124, 140, 255, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(
        padX + (vx - minX) * scale,
        padY + (vy - minY) * scale,
        vw * scale,
        vh * scale
      );
    }
  }
}
