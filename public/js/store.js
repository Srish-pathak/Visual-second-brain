export const TYPE_META = {
  concept: { label: 'Concept', color: '#7c8cff' },
  project: { label: 'Project', color: '#34d399' },
  source: { label: 'Source', color: '#f59e0b' },
  moc: { label: 'MOC', color: '#f472b6' },
  fleeting: { label: 'Fleeting', color: '#38bdf8' },
};

export function extractWikiLinks(content) {
  const links = [];
  const seen = new Set();
  const regex = /\[\[([^\]|\n]+?)(?:\|[^\]|\n]+?)?\]\]/g;
  let match;
  while ((match = regex.exec(content || '')) !== null) {
    const target = match[1].trim();
    if (target && !seen.has(target.toLowerCase())) {
      seen.add(target.toLowerCase());
      links.push(target);
    }
  }
  return links;
}

export function extractInlineTags(content) {
  const cleaned = String(content || '').replace(/```[\s\S]*?```/g, '');
  const tags = new Set();
  const regex = /(?:^|\s)#([a-zA-Z][a-zA-Z0-9_-]{0,39})/g;
  let match;
  while ((match = regex.exec(cleaned)) !== null) {
    tags.add(match[1].toLowerCase());
  }
  return Array.from(tags);
}

export function getAllTags(note) {
  return Array.from(new Set([...(note.tags || []), ...extractInlineTags(note.content)]));
}

export class BrainStore extends EventTarget {
  constructor() {
    super();
    this.notes = [];
    this.canvas = { nodes: {}, frames: [], manualEdges: [] };
    this.activeNoteId = null;
    this.viewMode = 'canvas';
    this.filters = {
      query: '',
      type: 'all',
      tag: null,
    };
    this.saveTimer = null;
    this.canvasSaveTimer = null;
  }

  emit(type, detail = {}) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  async load() {
    try {
      const res = await fetch('/api/vault');
      if (!res.ok) throw new Error('API unavailable');
      const data = await res.json();
      this.notes = data.notes || [];
      this.canvas = data.canvas || { nodes: {}, frames: [], manualEdges: [] };
    } catch {
      const cached = localStorage.getItem('synapse_vault_fallback');
      if (cached) {
        const parsed = JSON.parse(cached);
        this.notes = parsed.notes || [];
        this.canvas = parsed.canvas || { nodes: {}, frames: [], manualEdges: [] };
      }
    }

    this.ensureNodePositions();
    if (!this.activeNoteId && this.notes.length > 0) {
      const moc = this.notes.find((n) => n.type === 'moc') || this.notes[0];
      this.activeNoteId = moc.id;
    }
    this.emit('loaded');
  }

  persistFallback() {
    try {
      localStorage.setItem(
        'synapse_vault_fallback',
        JSON.stringify({ notes: this.notes, canvas: this.canvas })
      );
    } catch {
      // Ignore storage quota issues
    }
  }

  ensureNodePositions() {
    if (!this.canvas.nodes) this.canvas.nodes = {};
    const unplaced = this.notes.filter((n) => !this.canvas.nodes[n.id]);
    if (unplaced.length === 0) return;

    unplaced.forEach((note, idx) => {
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      this.canvas.nodes[note.id] = {
        x: 120 + col * 290,
        y: 120 + row * 210,
      };
    });
  }

  getNoteById(id) {
    return this.notes.find((n) => n.id === id) || null;
  }

  resolveNoteByTitleOrId(target) {
    const key = String(target || '').trim().toLowerCase();
    if (!key) return null;
    return (
      this.notes.find((n) => n.id.toLowerCase() === key) ||
      this.notes.find((n) => n.title.toLowerCase() === key) ||
      null
    );
  }

  getActiveNote() {
    return this.getNoteById(this.activeNoteId);
  }

  setActiveNote(id) {
    if (this.activeNoteId === id) return;
    this.activeNoteId = id;
    this.emit('selection', { id });
  }

  setViewMode(mode) {
    this.viewMode = mode;
    this.emit('viewMode', { mode });
  }

  setFilters(partial) {
    this.filters = { ...this.filters, ...partial };
    this.emit('filters');
  }

  getFilteredNotes() {
    const q = this.filters.query.trim().toLowerCase();
    return this.notes.filter((note) => {
      if (this.filters.type === 'pinned' && !note.pinned) return false;
      if (this.filters.type !== 'all' && this.filters.type !== 'pinned' && note.type !== this.filters.type) {
        return false;
      }
      const tags = getAllTags(note);
      if (this.filters.tag && !tags.includes(this.filters.tag)) return false;
      if (q) {
        const hay = `${note.title}\n${note.content}\n${tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  /**
   * Compute all outgoing edges, backlinks, unlinked mentions, and combined graph links.
   */
  getConnectionsIndex() {
    const outgoingMap = new Map();
    const backlinksMap = new Map();
    const graphEdges = [];
    const seenPair = new Set();

    for (const note of this.notes) {
      outgoingMap.set(note.id, []);
      backlinksMap.set(note.id, []);
    }

    for (const note of this.notes) {
      const targets = extractWikiLinks(note.content);
      for (const rawTarget of targets) {
        const resolved = this.resolveNoteByTitleOrId(rawTarget);
        outgoingMap.get(note.id).push({
          raw: rawTarget,
          resolved,
        });
        if (resolved && resolved.id !== note.id) {
          const lines = (note.content || '').split('\n');
          const snippetLine =
            lines.find((line) => line.toLowerCase().includes(`[[${rawTarget.toLowerCase()}`)) ||
            note.content.slice(0, 120);
          backlinksMap.get(resolved.id).push({
            source: note,
            snippet: snippetLine.trim(),
          });
          const pairKey = [note.id, resolved.id].sort().join('::');
          if (!seenPair.has(pairKey)) {
            seenPair.add(pairKey);
            graphEdges.push({ from: note.id, to: resolved.id, kind: 'wiki' });
          }
        }
      }
    }

    for (const edge of this.canvas.manualEdges || []) {
      if (this.getNoteById(edge.from) && this.getNoteById(edge.to)) {
        const pairKey = [edge.from, edge.to].sort().join('::');
        if (!seenPair.has(pairKey)) {
          seenPair.add(pairKey);
          graphEdges.push({ from: edge.from, to: edge.to, kind: 'manual', id: edge.id });
        }
      }
    }

    return { outgoingMap, backlinksMap, graphEdges };
  }

  getUnlinkedMentions(note) {
    if (!note || !note.title || note.title.trim().length < 3) return [];
    const titleLower = note.title.trim().toLowerCase();
    const results = [];
    for (const other of this.notes) {
      if (other.id === note.id) continue;
      const alreadyLinked = extractWikiLinks(other.content).some(
        (t) => t.toLowerCase() === titleLower || t.toLowerCase() === note.id.toLowerCase()
      );
      if (alreadyLinked) continue;
      const bodyLower = (other.content || '').toLowerCase();
      const idx = bodyLower.indexOf(titleLower);
      if (idx !== -1) {
        const start = Math.max(0, idx - 30);
        const end = Math.min(other.content.length, idx + titleLower.length + 50);
        results.push({
          source: other,
          snippet: other.content.slice(start, end).replace(/\n/g, ' '),
        });
      }
    }
    return results;
  }

  async createNote({ title = 'Untitled Thought', type = 'concept', content = '', tags = [], position = null } = {}) {
    const res = await fetch('/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, type, content, tags }),
    });
    const data = await res.json();
    const note = data.note;
    this.notes.unshift(note);

    if (position) {
      this.canvas.nodes[note.id] = { x: Math.round(position.x), y: Math.round(position.y) };
    } else {
      const count = this.notes.length;
      this.canvas.nodes[note.id] = {
        x: 160 + ((count * 47) % 500),
        y: 160 + ((count * 63) % 350),
      };
    }

    await this.saveCanvasNow();
    this.persistFallback();
    this.activeNoteId = note.id;
    this.emit('notesChanged');
    this.emit('selection', { id: note.id });
    return note;
  }

  updateActiveNoteLocal(patch) {
    const note = this.getActiveNote();
    if (!note) return;
    Object.assign(note, patch, { updatedAt: new Date().toISOString() });
    note.links = extractWikiLinks(note.content);
    note.inlineTags = extractInlineTags(note.content);
    this.emit('notesChanged', { soft: true });
    this.emit('saveState', { status: 'Saving...' });

    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNoteToServer(note), 280);
  }

  async saveNoteToServer(note) {
    try {
      const res = await fetch(`/api/notes/${encodeURIComponent(note.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: note.title,
          type: note.type,
          tags: note.tags,
          pinned: note.pinned,
          content: note.content,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const idx = this.notes.findIndex((n) => n.id === note.id);
        if (idx !== -1) this.notes[idx] = data.note;
        this.persistFallback();
        this.emit('saveState', { status: 'Saved' });
      }
    } catch {
      this.persistFallback();
      this.emit('saveState', { status: 'Saved locally' });
    }
  }

  async deleteNote(id) {
    await fetch(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' });
    this.notes = this.notes.filter((n) => n.id !== id);
    delete this.canvas.nodes[id];
    this.canvas.manualEdges = (this.canvas.manualEdges || []).filter(
      (e) => e.from !== id && e.to !== id
    );
    if (this.activeNoteId === id) {
      this.activeNoteId = this.notes[0]?.id || null;
    }
    this.persistFallback();
    this.emit('notesChanged');
    this.emit('selection', { id: this.activeNoteId });
  }

  setNodePosition(id, x, y) {
    this.canvas.nodes[id] = { x: Math.round(x), y: Math.round(y) };
    this.scheduleCanvasSave();
  }

  addManualEdge(fromId, toId) {
    if (!fromId || !toId || fromId === toId) return;
    const exists = (this.canvas.manualEdges || []).some(
      (e) => (e.from === fromId && e.to === toId) || (e.from === toId && e.to === fromId)
    );
    if (exists) return;
    this.canvas.manualEdges.push({
      id: `edge-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      from: fromId,
      to: toId,
    });
    this.scheduleCanvasSave();
    this.emit('notesChanged');
  }

  removeManualEdge(edgeId) {
    this.canvas.manualEdges = (this.canvas.manualEdges || []).filter((e) => e.id !== edgeId);
    this.scheduleCanvasSave();
    this.emit('notesChanged');
  }

  addFrame(frame) {
    this.canvas.frames.push({
      id: `frame-${Date.now()}`,
      title: frame.title || 'New Cluster',
      x: Math.round(frame.x),
      y: Math.round(frame.y),
      w: Math.round(frame.w || 560),
      h: Math.round(frame.h || 380),
      color: frame.color || '#7c8cff',
    });
    this.scheduleCanvasSave();
    this.emit('canvasChanged');
  }

  updateFrame(id, patch) {
    const frame = this.canvas.frames.find((f) => f.id === id);
    if (!frame) return;
    Object.assign(frame, patch);
    this.scheduleCanvasSave();
  }

  deleteFrame(id) {
    this.canvas.frames = this.canvas.frames.filter((f) => f.id !== id);
    this.scheduleCanvasSave();
    this.emit('canvasChanged');
  }

  scheduleCanvasSave() {
    clearTimeout(this.canvasSaveTimer);
    this.canvasSaveTimer = setTimeout(() => this.saveCanvasNow(), 250);
  }

  async saveCanvasNow() {
    this.persistFallback();
    try {
      await fetch('/api/canvas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.canvas),
      });
    } catch {
      // Offline fallback already saved
    }
  }
}
