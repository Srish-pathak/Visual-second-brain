import { BrainStore, TYPE_META, getAllTags } from './store.js';
import { SpatialCanvasView } from './canvasView.js';
import { KnowledgeGraphView } from './graphView.js';
import { ConstellationView } from './constellationView.js';
import { FocusSanctuary } from './sanctuary.js';
import { EditorPanel } from './editorPanel.js';
import { CommandPalette } from './commandPalette.js';

const store = new BrainStore();
const canvasView = new SpatialCanvasView(store);
const graphView = new KnowledgeGraphView(store);
const constellationView = new ConstellationView(store);
const sanctuary = new FocusSanctuary(store, locateNote);

const sidebar = document.getElementById('sidebar');
const sidebarSearch = document.getElementById('sidebarSearch');
const typeFiltersEl = document.getElementById('typeFilters');
const tagCloudEl = document.getElementById('tagCloud');
const noteListEl = document.getElementById('noteList');
const visibleCountEl = document.getElementById('visibleCount');
const stageEl = document.getElementById('stage');
const canvasPane = document.getElementById('canvasPane');
const graphPane = document.getElementById('graphPane');
const constellationPane = document.getElementById('constellationPane');

function locateNote(id) {
  canvasView.focusNote(id);
}

const editorPanel = new EditorPanel(store, locateNote);

async function openDailyNote() {
  const today = new Date().toISOString().slice(0, 10);
  const title = `Daily ${today}`;
  const existing = store.resolveNoteByTitleOrId(title);
  if (existing) {
    store.setActiveNote(existing.id);
    locateNote(existing.id);
    return;
  }
  await store.createNote({
    title,
    type: 'fleeting',
    tags: ['daily'],
    content: `# ${title}\n\n## Top Focus\n- [ ] Capture key ideas and link them to evergreen notes\n\n## Notes & Sparks\n- `,
  });
}

function toggleTheme() {
  const html = document.documentElement;
  const next = html.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
  html.setAttribute('data-theme', next);
  localStorage.setItem('synapse_theme', next);
  graphView.draw();
}

function exportVault() {
  window.location.href = '/api/export';
}

const cmdPalette = new CommandPalette(store, {
  locateNote,
  zoomToFit: () => canvasView.zoomToFit(),
  autoLayout: () => canvasView.autoLayout(),
  openDailyNote,
  toggleTheme,
  exportVault,
  openSanctuary: (tab) => sanctuary.open(tab),
});

function renderSidebar() {
  const { graphEdges } = store.getConnectionsIndex();
  const tagCounts = new Map();
  for (const n of store.notes) {
    for (const tag of getAllTags(n)) {
      tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    }
  }

  document.getElementById('statNotes').textContent = store.notes.length;
  document.getElementById('statLinks').textContent = graphEdges.length;
  document.getElementById('statTags').textContent = tagCounts.size;

  // Type chips
  const types = [
    ['all', 'All'],
    ['pinned', 'Pinned'],
    ...Object.entries(TYPE_META).map(([k, v]) => [k, v.label]),
  ];
  typeFiltersEl.innerHTML = '';
  for (const [key, label] of types) {
    const btn = document.createElement('button');
    btn.className = `filter-chip${store.filters.type === key ? ' active' : ''}`;
    btn.textContent = label;
    btn.addEventListener('click', () => store.setFilters({ type: key }));
    typeFiltersEl.appendChild(btn);
  }

  // Tag cloud
  tagCloudEl.innerHTML = '';
  const sortedTags = Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1]);
  for (const [tag, count] of sortedTags) {
    const pill = document.createElement('button');
    pill.className = `tag-pill${store.filters.tag === tag ? ' active' : ''}`;
    pill.textContent = `#${tag} (${count})`;
    pill.addEventListener('click', () => {
      store.setFilters({ tag: store.filters.tag === tag ? null : tag });
    });
    tagCloudEl.appendChild(pill);
  }

  // Filtered note list
  const filtered = store.getFilteredNotes();
  visibleCountEl.textContent = filtered.length;
  noteListEl.innerHTML = '';
  for (const note of filtered) {
    const meta = TYPE_META[note.type] || TYPE_META.concept;
    const li = document.createElement('li');
    li.className = `note-list-item${note.id === store.activeNoteId ? ' active' : ''}`;
    li.innerHTML = `
      <div class="note-item-main">
        <span class="type-dot" style="background:${meta.color}"></span>
        <span class="note-item-title"></span>
      </div>
      <span class="note-item-meta">${note.pinned ? '★' : ''}</span>
    `;
    li.querySelector('.note-item-title').textContent = note.title;
    li.addEventListener('click', () => {
      store.setActiveNote(note.id);
      canvasView.focusNote(note.id);
    });
    noteListEl.appendChild(li);
  }
}

function applyViewMode(mode) {
  document.querySelectorAll('.view-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === mode);
  });
  stageEl.classList.toggle('split-mode', mode === 'split');
  canvasPane.classList.toggle('active', mode === 'canvas' || mode === 'split');
  graphPane.classList.toggle('active', mode === 'graph' || mode === 'split');
  constellationPane.classList.toggle('active', mode === 'constellation');
  requestAnimationFrame(() => {
    graphView.resize();
    graphView.draw();
    constellationView.resize();
  });
}

// Wire topbar & sidebar events
document.getElementById('toggleSidebarBtn').addEventListener('click', () => {
  sidebar.classList.toggle('collapsed');
  setTimeout(() => graphView.resize(), 200);
});

document.querySelectorAll('.view-tab').forEach((btn) => {
  btn.addEventListener('click', () => store.setViewMode(btn.dataset.view));
});

sidebarSearch.addEventListener('input', () => {
  store.setFilters({ query: sidebarSearch.value });
});

document.getElementById('newNoteBtn').addEventListener('click', () => {
  store.createNote({ title: 'New Note', type: 'concept' });
});

document.getElementById('dailyNoteBtn').addEventListener('click', openDailyNote);
document.getElementById('themeToggleBtn').addEventListener('click', toggleTheme);
document.getElementById('exportBtn').addEventListener('click', exportVault);

// Global keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    cmdPalette.open();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    store.createNote({ title: 'New Note', type: 'concept' });
  } else if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'SELECT') {
    if (e.key === '1') store.setViewMode('canvas');
    if (e.key === '2') store.setViewMode('graph');
    if (e.key === '3') store.setViewMode('split');
    if (e.key === '4') store.setViewMode('constellation');
    if (e.key.toLowerCase() === 's') sanctuary.open('focus');
    if (e.key.toLowerCase() === 'b') sidebar.classList.toggle('collapsed');
  }
});

// Store subscriptions
store.addEventListener('loaded', renderSidebar);
store.addEventListener('notesChanged', renderSidebar);
store.addEventListener('filters', renderSidebar);
store.addEventListener('selection', renderSidebar);
store.addEventListener('viewMode', (e) => applyViewMode(e.detail.mode));

// Apply saved theme & boot
const savedTheme = localStorage.getItem('synapse_theme');
if (savedTheme === 'light' || savedTheme === 'dark') {
  document.documentElement.setAttribute('data-theme', savedTheme);
}

store.load();
