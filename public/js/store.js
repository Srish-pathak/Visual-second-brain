import { rewriteWikiLinksOnRename, mergeVaultStates } from './insights.js';

export const TYPE_META = {
  concept: { label: 'Idea', color: '#2dd4bf' },
  project: { label: 'Project', color: '#22c55e' },
  source: { label: 'Book / Link', color: '#f59e0b' },
  moc: { label: 'Topic Hub', color: '#f97316' },
  fleeting: { label: 'Quick Note', color: '#38bdf8' },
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

export function slugify(input) {
  const base = String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || `note-${Date.now()}`;
}

export class BrainStore extends EventTarget {
  constructor() {
    super();
    this.notes = [];
    this.canvas = { nodes: {}, frames: [], manualEdges: [] };
    this.activeNoteId = null;
    this.viewMode = 'canvas';
    this.isServerConnected = false;
    this.deletedIds = [];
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
    let localCache = null;
    try {
      const cached = localStorage.getItem('synapse_vault_fallback');
      if (cached) localCache = JSON.parse(cached);
    } catch {
      localCache = null;
    }

    try {
      const res = await fetch('/api/vault');
      if (!res.ok) throw new Error('API unavailable');
      const data = await res.json();
      this.isServerConnected = true;

      if (localCache && (localCache.notes?.length || localCache.deletedIds?.length)) {
        const merged = mergeVaultStates(data, localCache);
        this.notes = merged.notes;
        this.canvas = merged.canvas;
        this.deletedIds = Array.isArray(localCache.deletedIds) ? localCache.deletedIds : [];
        if (merged.needsServerSync) {
          this.syncMergedToServer(data.notes || []);
        }
      } else {
        this.notes = data.notes || [];
        this.canvas = data.canvas || { nodes: {}, frames: [], manualEdges: [] };
        this.deletedIds = [];
      }
      this.persistFallback();
    } catch {
      this.isServerConnected = false;
      if (localCache) {
        this.notes = localCache.notes || [];
        this.canvas = localCache.canvas || { nodes: {}, frames: [], manualEdges: [] };
        this.deletedIds = Array.isArray(localCache.deletedIds) ? localCache.deletedIds : [];
      } else {
        this.seedOfflineStarter();
      }
    }

    this.ensureNodePositions();
    if (!this.activeNoteId && this.notes.length > 0) {
      const moc = this.notes.find((n) => n.type === 'moc') || this.notes[0];
      this.activeNoteId = moc.id;
    }
    this.emit('loaded');
  }

  async syncMergedToServer(serverNotes = []) {
    try {
      const serverIds = new Set(serverNotes.map((n) => n.id));
      for (const delId of this.deletedIds) {
        if (serverIds.has(delId)) {
          await fetch(`/api/notes/${encodeURIComponent(delId)}`, { method: 'DELETE' });
        }
      }
      await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: this.notes, canvas: this.canvas }),
      });
    } catch {
      // Ignore transient background sync issues
    }
  }

  seedOfflineStarter() {
    const now = new Date().toISOString();
    this.notes = [
      {
        id: 'second-brain-moc',
        title: 'Second Brain MOC',
        type: 'moc',
        tags: ['pkm', 'moc'],
        pinned: true,
        createdAt: now,
        updatedAt: now,
        content: '# Welcome to Synapse\n\nStart capturing thoughts and connecting them with [[Evergreen Notes]].',
      },
      {
        id: 'evergreen-notes',
        title: 'Evergreen Notes',
        type: 'concept',
        tags: ['zettelkasten'],
        pinned: true,
        createdAt: now,
        updatedAt: now,
        content: '# Evergreen Notes\n\nKeep ==one clear idea per note== and link back to [[Second Brain MOC]].',
      },
    ];
    this.canvas = {
      nodes: {
        'second-brain-moc': { x: 220, y: 140 },
        'evergreen-notes': { x: 540, y: 140 },
      },
      frames: [],
      manualEdges: [],
    };
    this.persistFallback();
  }

  persistFallback() {
    try {
      localStorage.setItem(
        'synapse_vault_fallback',
        JSON.stringify({
          notes: this.notes,
          canvas: this.canvas,
          deletedIds: this.deletedIds,
        })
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
    let note;
    try {
      const res = await fetch('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, type, content, tags }),
      });
      if (!res.ok) throw new Error('POST /api/notes failed');
      const data = await res.json();
      note = data.note;
      this.isServerConnected = true;
    } catch {
      this.isServerConnected = false;
      const now = new Date().toISOString();
      const baseId = slugify(title);
      let id = baseId;
      let counter = 2;
      while (this.getNoteById(id)) {
        id = `${baseId}-${counter++}`;
      }
      note = {
        id,
        title: String(title || 'Untitled Thought').trim() || 'Untitled Thought',
        type,
        tags: Array.isArray(tags) ? tags : [],
        pinned: false,
        createdAt: now,
        updatedAt: now,
        content,
        links: extractWikiLinks(content),
        inlineTags: extractInlineTags(content),
      };
    }

    this.notes.unshift(note);
    this.deletedIds = this.deletedIds.filter((d) => d !== note.id);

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

  async renameActiveNoteWithLinks(oldTitle, newTitle) {
    const active = this.getActiveNote();
    if (!active || !oldTitle || !newTitle || oldTitle.trim().toLowerCase() === newTitle.trim().toLowerCase()) {
      return 0;
    }
    let updatedCount = 0;
    for (const note of this.notes) {
      if (note.id === active.id) continue;
      const rewritten = rewriteWikiLinksOnRename(note.content, oldTitle, newTitle);
      if (rewritten !== note.content) {
        note.content = rewritten;
        note.links = extractWikiLinks(rewritten);
        note.updatedAt = new Date().toISOString();
        updatedCount += 1;
        await this.saveNoteToServer(note);
      }
    }
    if (updatedCount > 0) {
      this.persistFallback();
      this.emit('notesChanged');
    }
    return updatedCount;
  }

  async toggleTaskInNote(noteId, lineIdx) {
    const note = this.getNoteById(noteId);
    if (!note) return;
    const lines = String(note.content || '').replace(/\r\n/g, '\n').split('\n');
    if (lines[lineIdx] === undefined) return;
    lines[lineIdx] = lines[lineIdx].replace(/^(\s*-\s+\[)([ xX])(\])/, (_, pre, state, post) => {
      return `${pre}${state.toLowerCase() === 'x' ? ' ' : 'x'}${post}`;
    });
    note.content = lines.join('\n');
    note.updatedAt = new Date().toISOString();
    await this.saveNoteToServer(note);
    this.emit('notesChanged');
  }

  async deleteNote(id) {
    try {
      await fetch(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      // Proceed with local removal when offline
    }
    if (!this.deletedIds.includes(id)) {
      this.deletedIds.push(id);
    }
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

  async importBundle(payload) {
    const incomingNotes = Array.isArray(payload.notes) ? payload.notes : [];
    try {
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('Import failed');
      const data = await res.json();
      this.notes = data.notes || this.notes;
      this.canvas = data.canvas || this.canvas;
      this.isServerConnected = true;
    } catch {
      this.isServerConnected = false;
      const now = new Date().toISOString();
      for (const item of incomingNotes) {
        const id = slugify(item.id || item.title);
        const note = {
          id,
          title: item.title || id,
          type: item.type || 'concept',
          tags: Array.isArray(item.tags) ? item.tags : [],
          pinned: Boolean(item.pinned),
          createdAt: item.createdAt || now,
          updatedAt: now,
          content: item.content || '',
          links: extractWikiLinks(item.content || ''),
          inlineTags: extractInlineTags(item.content || ''),
        };
        const idx = this.notes.findIndex((n) => n.id === id);
        if (idx >= 0) this.notes[idx] = note;
        else this.notes.unshift(note);
      }
      if (payload.canvas?.nodes) {
        this.canvas.nodes = { ...this.canvas.nodes, ...payload.canvas.nodes };
      }
      if (Array.isArray(payload.canvas?.frames)) {
        this.canvas.frames = [...this.canvas.frames, ...payload.canvas.frames];
      }
      if (Array.isArray(payload.canvas?.manualEdges)) {
        this.canvas.manualEdges = [...this.canvas.manualEdges, ...payload.canvas.manualEdges];
      }
    }
    this.ensureNodePositions();
    this.persistFallback();
    if (!this.activeNoteId && this.notes.length > 0) {
      this.activeNoteId = this.notes[0].id;
    }
    this.emit('notesChanged');
    this.emit('canvasChanged');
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
      color: frame.color || '#14b8a6',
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
