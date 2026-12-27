import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  extractWikiLinks,
  extractInlineTags,
  parseMarkdownNote,
  serializeMarkdownNote,
  VaultStore,
} from '../lib/vault.mjs';
import { createRequestHandler } from '../server.mjs';
import {
  findSerendipityPairs,
  extractFlashcards,
  scheduleFlashcard,
  extractAllTasks,
  findOrphanNotes,
  rewriteWikiLinksOnRename,
  computeNoteStats,
  mergeVaultStates,
} from '../public/js/insights.js';

async function invokeHandler(handler, method, url, body = null) {
  const payload = body ? JSON.stringify(body) : '';
  const req = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
  req.method = method;
  req.url = url;
  req.headers = { host: '127.0.0.1' };

  return new Promise((resolve) => {
    const chunks = [];
    const res = {
      statusCode: 200,
      headers: {},
      writeHead(status, headers = {}) {
        this.statusCode = status;
        this.headers = headers;
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        const raw = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(raw);
        } catch {
          // Non-JSON response
        }
        resolve({ status: this.statusCode, headers: this.headers, text: raw, json });
      },
    };
    handler(req, res);
  });
}

test('extractWikiLinks parses standard and aliased wikilinks without duplicates', () => {
  const md = 'Links to [[Evergreen Notes]], [[Spatial Thinking|Spatial]], and [[Evergreen Notes]].';
  assert.deepEqual(extractWikiLinks(md), ['Evergreen Notes', 'Spatial Thinking']);
});

test('extractInlineTags ignores code blocks and extracts lowercase tags', () => {
  const md = 'Idea #Synthesis and #PKM\n```\n#ignoredInsideCode\n```\nAlso #focus-2026.';
  assert.deepEqual(extractInlineTags(md), ['synthesis', 'pkm', 'focus-2026']);
});

test('serializeMarkdownNote and parseMarkdownNote round-trip cleanly including quotes', () => {
  const note = {
    id: 'test-note',
    title: 'Test "Quoted" Note',
    type: 'project',
    tags: ['alpha', 'beta'],
    pinned: true,
    createdAt: '2026-12-06T00:00:00.000Z',
    updatedAt: '2026-12-06T01:00:00.000Z',
    content: 'Body referencing [[Another Note]] #inline',
  };
  const serialized = serializeMarkdownNote(note);
  const parsed = parseMarkdownNote(serialized, 'fallback');

  assert.equal(parsed.id, 'test-note');
  assert.equal(parsed.title, 'Test "Quoted" Note');
  assert.equal(parsed.type, 'project');
  assert.deepEqual(parsed.tags, ['alpha', 'beta']);
  assert.equal(parsed.pinned, true);
  assert.deepEqual(parsed.links, ['Another Note']);
  assert.deepEqual(parsed.inlineTags, ['inline']);
});

test('VaultStore CRUD and HTTP handler integration', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'synapse-vault-'));
  const handler = createRequestHandler({ vaultDir: tmpDir });

  try {
    // Health check
    const healthRes = await invokeHandler(handler, 'GET', '/api/health');
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.json.ok, true);

    // Static index check
    const indexRes = await invokeHandler(handler, 'GET', '/');
    assert.equal(indexRes.status, 200);
    assert.match(indexRes.text, /Synapse/);

    // Create note
    const createRes = await invokeHandler(handler, 'POST', '/api/notes', {
      title: 'First Concept',
      type: 'concept',
      tags: ['core'],
      content: 'Links to [[Second Concept]].',
    });
    assert.equal(createRes.status, 201);
    const created = createRes.json.note;
    assert.equal(created.id, 'first-concept');
    assert.deepEqual(created.links, ['Second Concept']);

    // Update note
    const updateRes = await invokeHandler(handler, 'PUT', `/api/notes/${created.id}`, {
      title: 'First Concept Updated',
      pinned: true,
      content: 'Updated content [[Second Concept]]',
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.json.note.title, 'First Concept Updated');
    assert.equal(updateRes.json.note.pinned, true);

    // Save and read canvas
    const canvasRes = await invokeHandler(handler, 'PUT', '/api/canvas', {
      nodes: { [created.id]: { x: 250, y: 180 } },
      frames: [{ id: 'f1', title: 'Cluster', x: 100, y: 100, w: 400, h: 300 }],
      manualEdges: [],
    });
    assert.equal(canvasRes.status, 200);

    // Verify vault endpoint
    const vaultRes = await invokeHandler(handler, 'GET', '/api/vault');
    assert.equal(vaultRes.status, 200);
    assert.equal(vaultRes.json.notes.length, 1);
    assert.equal(vaultRes.json.canvas.nodes[created.id].x, 250);

    // Import bundle endpoint
    const importRes = await invokeHandler(handler, 'POST', '/api/import', {
      notes: [
        { title: 'Imported Thought', type: 'source', tags: ['imported'], content: 'From markdown import' },
      ],
      canvas: {
        nodes: { 'imported-thought': { x: 400, y: 220 } },
        frames: [],
        manualEdges: [],
      },
    });
    assert.equal(importRes.status, 200);
    assert.equal(importRes.json.importedCount, 1);
    assert.equal(importRes.json.notes.length, 2);

    // Delete note cleans up canvas node too
    const delRes = await invokeHandler(handler, 'DELETE', `/api/notes/${created.id}`);
    assert.equal(delRes.status, 200);

    const store = new VaultStore(tmpDir);
    const remaining = await store.listNotes();
    const canvasAfter = await store.getCanvas();
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].id, 'imported-thought');
    assert.equal(canvasAfter.nodes[created.id], undefined);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Seeded starter vault loads 7 interconnected notes', async () => {
  const seededDir = path.resolve('vault');
  const store = new VaultStore(seededDir);
  const notes = await store.listNotes();
  const canvas = await store.getCanvas();

  assert.equal(notes.length, 7);
  assert.ok(canvas.frames.length >= 2);
  assert.ok(notes.some((n) => n.id === 'second-brain-moc' && n.links.includes('Evergreen Notes')));
});

test('findSerendipityPairs suggests unlinked notes sharing concepts or tags', () => {
  const notes = [
    { id: 'a', title: 'Attention Architecture', type: 'concept', tags: ['cognition'], content: 'Working memory and synthesis loops.' },
    { id: 'b', title: 'Synthesis Ritual', type: 'fleeting', tags: ['cognition'], content: 'Weekly synthesis improves memory retention.' },
    { id: 'c', title: 'Unrelated Recipe', type: 'source', tags: ['cooking'], content: 'Bake sourdough bread at 230C.' },
  ];
  const pairs = findSerendipityPairs(notes, [], 5);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].a.id, 'a');
  assert.equal(pairs[0].b.id, 'b');
  assert.ok(pairs[0].sharedTags.includes('cognition'));
  assert.ok(pairs[0].sharedKeywords.includes('synthesis'));

  // Once linked, the pair is no longer suggested
  const afterLinked = findSerendipityPairs(notes, [{ from: 'a', to: 'b' }], 5);
  assert.equal(afterLinked.length, 0);
});

test('extractFlashcards extracts Q/A, cloze, and section cards and scheduleFlashcard advances intervals', () => {
  const notes = [
    {
      id: 'n1',
      title: 'Memory Systems',
      type: 'concept',
      content: [
        '## Key Mechanism',
        'Active recall uses ==spaced repetition== to strengthen synapses.',
        'Q: Why use spaced repetition?',
        'A: It fights the forgetting curve efficiently.',
      ].join('\n'),
    },
  ];
  const cards = extractFlashcards(notes);
  assert.equal(cards.length, 3);
  assert.ok(cards.some((c) => c.kind === 'Q & A' && c.answer.includes('forgetting curve')));
  assert.ok(cards.some((c) => c.kind === 'Cloze' && c.prompt.includes('[ ... ]') && c.answer === 'spaced repetition'));
  assert.ok(cards.some((c) => c.kind === 'Concept Recall'));

  const now = 1_700_000_000_000;
  const s1 = scheduleFlashcard(null, 'good', now);
  assert.equal(s1.reps, 1);
  assert.equal(s1.intervalDays, 1);
  const s2 = scheduleFlashcard(s1, 'good', now);
  assert.equal(s2.reps, 2);
  assert.equal(s2.intervalDays, 3);
  const reset = scheduleFlashcard(s2, 'again', now);
  assert.equal(reset.reps, 0);
  assert.equal(reset.intervalDays, 0);
});

test('extractAllTasks, findOrphanNotes, and rewriteWikiLinksOnRename work accurately', () => {
  const notes = [
    {
      id: 'n1',
      title: 'Project Plan',
      content: '- [ ] Ship [[Core Idea]]\n- [x] Draft outline\nSee [[Core Idea|core]]',
    },
    {
      id: 'n2',
      title: 'Core Idea',
      content: 'Main concept',
    },
    {
      id: 'n3',
      title: 'Lonely Spark',
      content: 'No links here',
    },
  ];

  const tasks = extractAllTasks(notes);
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].done, false);
  assert.equal(tasks[0].text, 'Ship Core Idea');
  assert.equal(tasks[1].done, true);

  const orphans = findOrphanNotes(notes, [{ from: 'n1', to: 'n2' }]);
  assert.equal(orphans.length, 1);
  assert.equal(orphans[0].id, 'n3');

  const rewritten = rewriteWikiLinksOnRename(notes[0].content, 'Core Idea', 'Atomic Idea');
  assert.match(rewritten, /\[\[Atomic Idea\]\]/);
  assert.match(rewritten, /\[\[Atomic Idea\|core\]\]/);
});

test('computeNoteStats and mergeVaultStates preserve newer local edits and deletions', () => {
  const stats = computeNoteStats('One two three four five');
  assert.equal(stats.words, 5);
  assert.equal(stats.readingMin, 1);

  const serverState = {
    notes: [
      { id: 'keep', title: 'Server Old', updatedAt: '2026-12-27T10:00:00.000Z', content: 'old' },
      { id: 'deleted-by-user', title: 'Deleted', updatedAt: '2026-12-27T10:00:00.000Z', content: 'bye' },
    ],
    canvas: {
      nodes: { keep: { x: 10, y: 10 }, 'deleted-by-user': { x: 90, y: 90 } },
      frames: [],
      manualEdges: [],
    },
  };

  const localState = {
    notes: [
      { id: 'keep', title: 'Local Newer', updatedAt: '2026-12-27T10:05:00.000Z', content: 'new' },
      { id: 'local-only', title: 'User Note', updatedAt: '2026-12-27T10:06:00.000Z', content: 'mine' },
    ],
    deletedIds: ['deleted-by-user'],
    canvas: {
      nodes: { keep: { x: 200, y: 300 }, 'local-only': { x: 400, y: 120 } },
      frames: [],
      manualEdges: [],
    },
  };

  const merged = mergeVaultStates(serverState, localState);
  assert.equal(merged.needsServerSync, true);
  assert.equal(merged.notes.length, 2);
  assert.equal(merged.notes.find((n) => n.id === 'keep').title, 'Local Newer');
  assert.ok(merged.notes.some((n) => n.id === 'local-only'));
  assert.equal(merged.notes.some((n) => n.id === 'deleted-by-user'), false);
  assert.equal(merged.canvas.nodes['deleted-by-user'], undefined);
  assert.equal(merged.canvas.nodes.keep.x, 200);
});
