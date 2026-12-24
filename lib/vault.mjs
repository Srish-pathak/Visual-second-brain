import fs from 'node:fs/promises';
import path from 'node:path';

export const NOTE_TYPES = ['concept', 'project', 'source', 'moc', 'fleeting'];

/**
 * Create a URL/filename-safe slug from an arbitrary note title or id.
 */
export function slugify(input) {
  const base = String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || `note-${Date.now()}`;
}

/**
 * Extract unique [[WikiLink]] targets from markdown content.
 * Supports [[Target]] and [[Target|Alias]] syntax.
 */
export function extractWikiLinks(content) {
  const links = new Set();
  const regex = /\[\[([^\]|\n]+?)(?:\|[^\]\n]+?)?\]\]/g;
  let match;
  while ((match = regex.exec(content || '')) !== null) {
    const target = match[1].trim();
    if (target) links.add(target);
  }
  return Array.from(links);
}

/**
 * Extract unique #tags from markdown content (ignoring code blocks and hex colors).
 */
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

/**
 * Parse a markdown file with optional YAML-like frontmatter into a note object.
 */
export function parseMarkdownNote(raw, fallbackId) {
  const normalized = String(raw || '').replace(/\r\n/g, '\n');
  let meta = {};
  let body = normalized;

  if (normalized.startsWith('---\n')) {
    const endIdx = normalized.indexOf('\n---\n', 4);
    if (endIdx !== -1) {
      const frontmatter = normalized.slice(4, endIdx);
      body = normalized.slice(endIdx + 5);
      for (const line of frontmatter.split('\n')) {
        const colonIdx = line.indexOf(':');
        if (colonIdx === -1) continue;
        const key = line.slice(0, colonIdx).trim();
        let val = line.slice(colonIdx + 1).trim();
        if (val.startsWith('[') && val.endsWith(']')) {
          meta[key] = val
            .slice(1, -1)
            .split(',')
            .map((s) => s.trim().replace(/^["']|["']$/g, ''))
            .filter(Boolean);
        } else if (val === 'true') {
          meta[key] = true;
        } else if (val === 'false') {
          meta[key] = false;
        } else {
          meta[key] = val.replace(/^["']|["']$/g, '').replace(/\\"/g, '"');
        }
      }
    }
  }

  const id = meta.id || fallbackId;
  const title = meta.title || fallbackId || 'Untitled Note';
  const type = NOTE_TYPES.includes(meta.type) ? meta.type : 'concept';
  const tags = Array.isArray(meta.tags) ? meta.tags.map((t) => t.toLowerCase()) : [];

  return {
    id,
    title,
    type,
    tags,
    pinned: Boolean(meta.pinned),
    createdAt: meta.createdAt || new Date().toISOString(),
    updatedAt: meta.updatedAt || new Date().toISOString(),
    content: body.trimStart(),
    links: extractWikiLinks(body),
    inlineTags: extractInlineTags(body),
  };
}

/**
 * Serialize a note object into markdown with YAML frontmatter.
 */
export function serializeMarkdownNote(note) {
  const tags = Array.from(new Set((note.tags || []).map((t) => String(t).trim().toLowerCase()).filter(Boolean)));
  const safeTitle = String(note.title || 'Untitled Note').replace(/"/g, '\\"');
  const lines = [
    '---',
    `id: "${note.id}"`,
    `title: "${safeTitle}"`,
    `type: ${NOTE_TYPES.includes(note.type) ? note.type : 'concept'}`,
    `tags: [${tags.map((t) => `"${t}"`).join(', ')}]`,
    `pinned: ${Boolean(note.pinned)}`,
    `createdAt: "${note.createdAt || new Date().toISOString()}"`,
    `updatedAt: "${note.updatedAt || new Date().toISOString()}"`,
    '---',
    '',
    note.content || '',
  ];
  return lines.join('\n');
}

/**
 * File-backed vault manager storing notes as Markdown files and spatial state in canvas.json.
 */
export class VaultStore {
  constructor(vaultDir) {
    this.vaultDir = vaultDir;
    this.notesDir = path.join(vaultDir, 'notes');
    this.canvasPath = path.join(vaultDir, 'canvas.json');
  }

  async ensureInitialized() {
    await fs.mkdir(this.notesDir, { recursive: true });
    try {
      await fs.access(this.canvasPath);
    } catch {
      await fs.writeFile(
        this.canvasPath,
        JSON.stringify({ nodes: {}, frames: [], manualEdges: [] }, null, 2),
        'utf8'
      );
    }
  }

  async listNotes() {
    await this.ensureInitialized();
    const entries = await fs.readdir(this.notesDir, { withFileTypes: true });
    const notes = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      const fallbackId = entry.name.slice(0, -3);
      const raw = await fs.readFile(path.join(this.notesDir, entry.name), 'utf8');
      notes.push(parseMarkdownNote(raw, fallbackId));
    }
    notes.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
    return notes;
  }

  async getNote(id) {
    await this.ensureInitialized();
    const safeId = slugify(id);
    const filePath = path.join(this.notesDir, `${safeId}.md`);
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      return parseMarkdownNote(raw, safeId);
    } catch {
      return null;
    }
  }

  async saveNote(payload) {
    await this.ensureInitialized();
    const existing = payload.id ? await this.getNote(payload.id) : null;
    const now = new Date().toISOString();
    let id = payload.id ? slugify(payload.id) : slugify(payload.title);

    if (!existing && !payload.id) {
      let candidate = id;
      let counter = 2;
      while (await this.getNote(candidate)) {
        candidate = `${id}-${counter++}`;
      }
      id = candidate;
    }

    const note = {
      id,
      title: String(payload.title || existing?.title || 'Untitled Note').trim() || 'Untitled Note',
      type: NOTE_TYPES.includes(payload.type) ? payload.type : existing?.type || 'concept',
      tags: Array.isArray(payload.tags) ? payload.tags : existing?.tags || [],
      pinned: payload.pinned !== undefined ? Boolean(payload.pinned) : Boolean(existing?.pinned),
      createdAt: existing?.createdAt || payload.createdAt || now,
      updatedAt: now,
      content: payload.content !== undefined ? String(payload.content) : existing?.content || '',
    };

    const filePath = path.join(this.notesDir, `${id}.md`);
    await fs.writeFile(filePath, serializeMarkdownNote(note), 'utf8');
    return parseMarkdownNote(await fs.readFile(filePath, 'utf8'), id);
  }

  async deleteNote(id) {
    await this.ensureInitialized();
    const safeId = slugify(id);
    const filePath = path.join(this.notesDir, `${safeId}.md`);
    try {
      await fs.unlink(filePath);
    } catch {
      return false;
    }

    const canvas = await this.getCanvas();
    if (canvas.nodes && canvas.nodes[safeId]) {
      delete canvas.nodes[safeId];
    }
    canvas.manualEdges = (canvas.manualEdges || []).filter(
      (e) => e.from !== safeId && e.to !== safeId
    );
    await this.saveCanvas(canvas);
    return true;
  }

  async getCanvas() {
    await this.ensureInitialized();
    try {
      const raw = await fs.readFile(this.canvasPath, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        nodes: parsed.nodes || {},
        frames: Array.isArray(parsed.frames) ? parsed.frames : [],
        manualEdges: Array.isArray(parsed.manualEdges) ? parsed.manualEdges : [],
      };
    } catch {
      return { nodes: {}, frames: [], manualEdges: [] };
    }
  }

  async saveCanvas(canvas) {
    await this.ensureInitialized();
    const sanitized = {
      nodes: canvas?.nodes || {},
      frames: Array.isArray(canvas?.frames) ? canvas.frames : [],
      manualEdges: Array.isArray(canvas?.manualEdges) ? canvas.manualEdges : [],
    };
    await fs.writeFile(this.canvasPath, JSON.stringify(sanitized, null, 2), 'utf8');
    return sanitized;
  }
}
