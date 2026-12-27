const STOPWORDS = new Set([
  'about', 'above', 'after', 'again', 'against', 'also', 'always', 'among', 'another',
  'because', 'been', 'before', 'being', 'between', 'both', 'build', 'could', 'create',
  'each', 'every', 'first', 'from', 'have', 'here', 'ideas', 'into', 'just', 'keep',
  'like', 'link', 'links', 'make', 'more', 'most', 'note', 'notes', 'only', 'other',
  'over', 'same', 'should', 'some', 'such', 'than', 'that', 'their', 'them', 'then',
  'there', 'these', 'they', 'this', 'those', 'through', 'time', 'under', 'very', 'want',
  'well', 'what', 'when', 'where', 'which', 'while', 'with', 'work', 'would', 'your',
]);

export function tokenizeNoteText(note) {
  const raw = `${note.title || ''} ${note.content || ''}`
    .replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, ' $1 ')
    .replace(/```[\s\S]*?```/g, ' ')
    .toLowerCase();

  const tokens = new Set();
  for (const word of raw.split(/[^a-z0-9-]+/)) {
    if (word.length >= 4 && !STOPWORDS.has(word) && !/^\d+$/.test(word)) {
      tokens.add(word);
    }
  }
  return tokens;
}

function getCombinedTags(note) {
  const tags = new Set((note.tags || []).map((t) => String(t).toLowerCase()));
  const regex = /(?:^|\s)#([a-zA-Z][a-zA-Z0-9_-]{0,39})/g;
  let m;
  while ((m = regex.exec(note.content || '')) !== null) {
    tags.add(m[1].toLowerCase());
  }
  return tags;
}

/**
 * Discover surprising unlinked note pairs that share concepts, keywords, or tags.
 */
export function findSerendipityPairs(notes, existingEdges = [], limit = 5) {
  const connected = new Set();
  for (const e of existingEdges) {
    connected.add(`${e.from}::${e.to}`);
    connected.add(`${e.to}::${e.from}`);
  }

  const indexed = notes.map((note) => ({
    note,
    tokens: tokenizeNoteText(note),
    tags: getCombinedTags(note),
  }));

  const candidates = [];
  for (let i = 0; i < indexed.length; i++) {
    for (let j = i + 1; j < indexed.length; j++) {
      const A = indexed[i];
      const B = indexed[j];
      if (connected.has(`${A.note.id}::${B.note.id}`)) continue;

      const sharedKeywords = [];
      for (const t of A.tokens) {
        if (B.tokens.has(t)) sharedKeywords.push(t);
      }

      const sharedTags = [];
      for (const tag of A.tags) {
        if (B.tags.has(tag)) sharedTags.push(tag);
      }

      if (sharedKeywords.length === 0 && sharedTags.length === 0) continue;

      const crossTypeBonus = A.note.type !== B.note.type ? 1.5 : 0;
      const score = Number(
        (sharedKeywords.length * 2.2 + sharedTags.length * 3.0 + crossTypeBonus).toFixed(2)
      );

      const parts = [];
      if (sharedTags.length) parts.push(`#${sharedTags.slice(0, 2).join(', #')}`);
      if (sharedKeywords.length) parts.push(`terms: ${sharedKeywords.slice(0, 3).join(', ')}`);

      candidates.push({
        a: A.note,
        b: B.note,
        score,
        sharedKeywords: sharedKeywords.slice(0, 5),
        sharedTags,
        reason: parts.join(' · '),
      });
    }
  }

  candidates.sort((x, y) => y.score - x.score);
  return candidates.slice(0, limit);
}

/**
 * Extract active-recall flashcards from notes using Q:/A:, ==cloze==, or ## Section synthesis.
 */
export function extractFlashcards(notes) {
  const cards = [];

  for (const note of notes) {
    const lines = String(note.content || '').replace(/\r\n/g, '\n').split('\n');
    let localIdx = 0;

    // 1. Explicit Q: / A: pairs
    for (let i = 0; i < lines.length; i++) {
      const qMatch = lines[i].match(/^\s*Q:\s*(.+)$/i);
      if (qMatch && i + 1 < lines.length) {
        const aMatch = lines[i + 1].match(/^\s*A:\s*(.+)$/i);
        if (aMatch) {
          cards.push({
            cardId: `${note.id}::qa-${localIdx++}`,
            noteId: note.id,
            noteTitle: note.title,
            noteType: note.type,
            kind: 'Q & A',
            prompt: qMatch[1].trim(),
            answer: aMatch[1].trim(),
          });
          i++;
          continue;
        }
      }

      // 2. ==cloze== deletions
      const clozeMatches = [...lines[i].matchAll(/==([^=\n]+)==/g)];
      if (clozeMatches.length > 0) {
        const cleanLine = lines[i].replace(/^[-*]\s+/, '').trim();
        const prompt = cleanLine.replace(/==([^=\n]+)==/g, '[ ... ]');
        const answers = clozeMatches.map((m) => m[1].trim()).join(', ');
        cards.push({
          cardId: `${note.id}::cloze-${localIdx++}`,
          noteId: note.id,
          noteTitle: note.title,
          noteType: note.type,
          kind: 'Cloze',
          prompt,
          answer: answers,
        });
      }
    }

    // 3. Heading synthesis cards (if no explicit Q/A or cloze found in this note, or as extra section cards)
    for (let i = 0; i < lines.length; i++) {
      const hMatch = lines[i].match(/^##\s+(.+)$/);
      if (!hMatch) continue;
      const heading = hMatch[1].trim();
      const bodyLines = [];
      for (let j = i + 1; j < lines.length && bodyLines.length < 4; j++) {
        if (lines[j].startsWith('#')) break;
        const t = lines[j].trim();
        if (t) {
          const clean = t
            .replace(/^-\s+\[[ xX]\]\s+/, '- ')
            .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, alias) => alias || target);
          bodyLines.push(clean);
        }
      }
      if (bodyLines.length > 0) {
        cards.push({
          cardId: `${note.id}::sec-${localIdx++}`,
          noteId: note.id,
          noteTitle: note.title,
          noteType: note.type,
          kind: 'Concept Recall',
          prompt: `In "${note.title}", what are the key points of "${heading}"?`,
          answer: bodyLines.join('\n'),
        });
      }
    }
  }

  return cards;
}

/**
 * Simple spaced-repetition scheduler returning updated card metadata.
 */
export function scheduleFlashcard(prevState, rating, nowMs = Date.now()) {
  const state = prevState || { reps: 0, intervalDays: 0, dueAt: nowMs };
  let reps = state.reps || 0;
  let intervalDays = state.intervalDays || 0;

  if (rating === 'again') {
    reps = 0;
    intervalDays = 0;
  } else if (rating === 'hard') {
    reps = Math.max(1, reps);
    intervalDays = Math.max(1, Math.round((intervalDays || 1) * 1.2));
  } else if (rating === 'good') {
    reps += 1;
    intervalDays = reps === 1 ? 1 : reps === 2 ? 3 : Math.round(intervalDays * 2.2);
  } else if (rating === 'easy') {
    reps += 1;
    intervalDays = reps <= 1 ? 4 : Math.round(Math.max(2, intervalDays) * 2.7);
  }

  return {
    reps,
    intervalDays,
    dueAt: nowMs + intervalDays * 24 * 60 * 60 * 1000,
    lastRating: rating,
  };
}

/**
 * Extract all Markdown checklist tasks across all vault notes.
 */
export function extractAllTasks(notes) {
  const tasks = [];
  for (const note of notes) {
    const lines = String(note.content || '').replace(/\r\n/g, '\n').split('\n');
    lines.forEach((line, lineIdx) => {
      const m = line.match(/^\s*-\s+\[([ xX])\]\s+(.+)$/);
      if (!m) return;
      const done = m[1].toLowerCase() === 'x';
      const cleanText = m[2]
        .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, alias) => alias || target)
        .trim();
      tasks.push({
        taskId: `${note.id}::${lineIdx}`,
        noteId: note.id,
        noteTitle: note.title,
        lineIdx,
        done,
        text: cleanText,
      });
    });
  }
  return tasks;
}

/**
 * Find notes with zero incoming or outgoing graph connections.
 */
export function findOrphanNotes(notes, existingEdges = []) {
  const connected = new Set();
  for (const e of existingEdges) {
    connected.add(e.from);
    connected.add(e.to);
  }
  return notes.filter((n) => !connected.has(n.id));
}

/**
 * Rewrite [[Old Title]] or [[Old Title|Alias]] references in content when a note is renamed.
 */
export function rewriteWikiLinksOnRename(content, oldTitle, newTitle) {
  if (!oldTitle || !newTitle || oldTitle.trim().toLowerCase() === newTitle.trim().toLowerCase()) {
    return content;
  }
  const escaped = oldTitle.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`\\[\\[${escaped}(\\|[^\\]\\n]+)?\\]\\]`, 'gi');
  return String(content || '').replace(regex, (_, aliasPart = '') => `[[${newTitle.trim()}${aliasPart}]]`);
}

/**
 * Compute live word count, character count, and estimated reading time for a note.
 */
export function computeNoteStats(content) {
  const text = String(content || '').trim();
  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  const chars = text.length;
  const readingMin = Math.max(1, Math.ceil(words / 200));
  return { words, chars, readingMin };
}

/**
 * Merge server vault state with browser-cached state, preserving newest edits and deletions
 * across ephemeral server restarts (e.g. Render free-tier sleep).
 */
export function mergeVaultStates(serverState, localState) {
  const serverNotes = Array.isArray(serverState?.notes) ? serverState.notes : [];
  const localNotes = Array.isArray(localState?.notes) ? localState.notes : [];
  const deletedSet = new Set(Array.isArray(localState?.deletedIds) ? localState.deletedIds : []);

  const mergedMap = new Map();
  let needsServerSync = false;

  for (const n of serverNotes) {
    if (!deletedSet.has(n.id)) {
      mergedMap.set(n.id, n);
    } else {
      needsServerSync = true;
    }
  }

  for (const ln of localNotes) {
    if (deletedSet.has(ln.id)) continue;
    const sn = mergedMap.get(ln.id);
    if (!sn) {
      mergedMap.set(ln.id, ln);
      needsServerSync = true;
    } else {
      const lt = new Date(ln.updatedAt || 0).getTime();
      const st = new Date(sn.updatedAt || 0).getTime();
      if (lt > st + 1000) {
        mergedMap.set(ln.id, ln);
        needsServerSync = true;
      }
    }
  }

  const notes = Array.from(mergedMap.values()).sort(
    (a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0)
  );
  const activeIds = new Set(notes.map((n) => n.id));

  const sCanvas = serverState?.canvas || {};
  const lCanvas = localState?.canvas || {};

  const nodes = { ...(sCanvas.nodes || {}), ...(lCanvas.nodes || {}) };
  for (const key of Object.keys(nodes)) {
    if (!activeIds.has(key)) delete nodes[key];
  }

  const frameMap = new Map();
  for (const f of [...(sCanvas.frames || []), ...(lCanvas.frames || [])]) {
    if (f?.id) frameMap.set(f.id, f);
  }

  const edgeMap = new Map();
  for (const e of [...(sCanvas.manualEdges || []), ...(lCanvas.manualEdges || [])]) {
    if (e?.id && activeIds.has(e.from) && activeIds.has(e.to)) {
      edgeMap.set(e.id, e);
    }
  }

  return {
    notes,
    canvas: {
      nodes,
      frames: Array.from(frameMap.values()),
      manualEdges: Array.from(edgeMap.values()),
    },
    needsServerSync,
  };
}
