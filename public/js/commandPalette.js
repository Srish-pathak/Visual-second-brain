export class CommandPalette {
  constructor(store, handlers) {
    this.store = store;
    this.handlers = handlers;
    this.backdrop = document.getElementById('cmdPaletteBackdrop');
    this.input = document.getElementById('cmdPaletteInput');
    this.resultsEl = document.getElementById('cmdPaletteResults');
    this.activeIdx = 0;
    this.items = [];

    this.bindEvents();
  }

  bindEvents() {
    document.getElementById('cmdPaletteBtn').addEventListener('click', () => this.open());
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });

    this.input.addEventListener('input', () => {
      this.activeIdx = 0;
      this.render();
    });

    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.close();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (this.items.length) {
          this.activeIdx = (this.activeIdx + 1) % this.items.length;
          this.highlight();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (this.items.length) {
          this.activeIdx = (this.activeIdx - 1 + this.items.length) % this.items.length;
          this.highlight();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (this.items[this.activeIdx]) {
          this.items[this.activeIdx].run();
          this.close();
        }
      }
    });
  }

  open() {
    this.backdrop.classList.remove('hidden');
    this.input.value = '';
    this.activeIdx = 0;
    this.render();
    this.input.focus();
  }

  close() {
    this.backdrop.classList.add('hidden');
  }

  buildCommands() {
    return [
      { label: 'View: Visual Board', sub: 'Command', run: () => this.store.setViewMode('canvas') },
      { label: 'View: Link Graph', sub: 'Command', run: () => this.store.setViewMode('graph') },
      { label: 'View: Split Board + Graph', sub: 'Command', run: () => this.store.setViewMode('split') },
      { label: 'View: 3D Mind Map', sub: 'Command', run: () => this.store.setViewMode('constellation') },
      { label: 'Focus: Open Timer & Ambient Sound', sub: 'Command', run: () => this.handlers.openSanctuary('focus') },
      { label: 'Focus: Practice Flashcards', sub: 'Command', run: () => this.handlers.openSanctuary('recall') },
      { label: 'Notes: Open All Tasks & Unlinked Notes', sub: 'Command', run: () => this.handlers.openSanctuary('tasks') },
      { label: 'Board: Fit All Notes', sub: 'Command', run: () => this.handlers.zoomToFit() },
      { label: 'Board: Tidy Layout', sub: 'Command', run: () => this.handlers.autoLayout() },
      { label: 'Note: Open Today Daily Note', sub: 'Command', run: () => this.handlers.openDailyNote() },
      { label: 'Template: New Book / Source Note', sub: 'Template', run: () => this.handlers.createFromTemplate('source') },
      { label: 'Template: New Project Brief', sub: 'Template', run: () => this.handlers.createFromTemplate('project') },
      { label: 'Template: New Evergreen Concept', sub: 'Template', run: () => this.handlers.createFromTemplate('concept') },
      { label: 'Theme: Toggle Dark / Light', sub: 'Command', run: () => this.handlers.toggleTheme() },
      { label: 'Help: Open Quick-Start Guide', sub: 'Guide', run: () => this.handlers.openGuide() },
      { label: 'Vault: Import Markdown / JSON', sub: 'Command', run: () => this.handlers.triggerImport() },
      { label: 'Vault: Export JSON Bundle', sub: 'Command', run: () => this.handlers.exportVault() },
    ];
  }

  render() {
    const raw = this.input.value.trim();
    const isCommandOnly = raw.startsWith('>');
    const q = (isCommandOnly ? raw.slice(1) : raw).trim().toLowerCase();

    const noteItems = isCommandOnly
      ? []
      : this.store.notes
          .filter((n) => !q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q))
          .slice(0, 10)
          .map((n) => ({
            label: n.title,
            sub: (n.type === 'moc' ? 'TOPIC HUB' : n.type === 'concept' ? 'IDEA' : n.type === 'source' ? 'BOOK / LINK' : n.type === 'fleeting' ? 'QUICK NOTE' : 'PROJECT'),
            run: () => {
              this.store.setActiveNote(n.id);
              this.handlers.locateNote(n.id);
            },
          }));

    const cmdItems = this.buildCommands().filter((c) => !q || c.label.toLowerCase().includes(q));
    this.items = [...noteItems, ...cmdItems];

    if (!isCommandOnly && q && !this.store.resolveNoteByTitleOrId(raw)) {
      this.items.push({
        label: `Create note "${raw}"`,
        sub: 'New Note',
        run: () => this.store.createNote({ title: raw, type: 'concept' }),
      });
    }

    this.resultsEl.innerHTML = '';
    this.items.forEach((item, idx) => {
      const li = document.createElement('li');
      li.className = `cmd-item${idx === this.activeIdx ? ' active' : ''}`;
      li.innerHTML = `<span></span><span class="cmd-item-sub">${item.sub}</span>`;
      li.querySelector('span').textContent = item.label;
      li.addEventListener('click', () => {
        item.run();
        this.close();
      });
      this.resultsEl.appendChild(li);
    });
  }

  highlight() {
    Array.from(this.resultsEl.children).forEach((el, idx) => {
      el.classList.toggle('active', idx === this.activeIdx);
    });
  }
}
