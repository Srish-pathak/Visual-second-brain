import { computeNoteStats } from './insights.js';

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class EditorPanel {
  constructor(store, onLocateNote) {
    this.store = store;
    this.onLocateNote = onLocateNote;

    this.emptyEl = document.getElementById('editorEmpty');
    this.contentEl = document.getElementById('editorContent');
    this.typeSelect = document.getElementById('noteTypeSelect');
    this.pinBtn = document.getElementById('pinNoteBtn');
    this.locateBtn = document.getElementById('focusOnCanvasBtn');
    this.deleteBtn = document.getElementById('deleteNoteBtn');
    this.titleInput = document.getElementById('noteTitleInput');
    this.tagsListEl = document.getElementById('noteTagsList');
    this.addTagInput = document.getElementById('addTagInput');
    this.saveStatus = document.getElementById('saveStatus');
    this.noteStatsLabel = document.getElementById('noteStatsLabel');
    this.bodyWrap = document.getElementById('editorBodyWrap');
    this.markdownInput = document.getElementById('noteMarkdownInput');
    this.previewPane = document.getElementById('notePreviewPane');
    this.autocompleteEl = document.getElementById('wikilinkAutocomplete');

    this.outgoingCount = document.getElementById('outgoingCount');
    this.outgoingList = document.getElementById('outgoingLinksList');
    this.backlinksCount = document.getElementById('backlinksCount');
    this.backlinksList = document.getElementById('backlinksList');
    this.mentionsCount = document.getElementById('mentionsCount');
    this.mentionsList = document.getElementById('mentionsList');
    this.connectionsShell = document.getElementById('connectionsShell');
    this.connectionsSummary = document.getElementById('connectionsSummary');
    this.toggleConnectionsBtn = document.getElementById('toggleConnectionsBtn');

    if (window.innerHeight < 760 && this.connectionsShell) {
      this.connectionsShell.classList.add('collapsed');
    }

    this.autoIndex = 0;
    this.autoOptions = [];
    this.bindEvents();
  }

  setMode(mode) {
    document.querySelectorAll('.mode-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
    this.bodyWrap.classList.remove('mode-write', 'mode-preview', 'mode-split');
    this.bodyWrap.classList.add(`mode-${mode}`);
  }

  bindEvents() {
    this.titleBeforeEdit = '';
    this.titleInput.addEventListener('focus', () => {
      this.titleBeforeEdit = this.titleInput.value.trim();
    });
    this.titleInput.addEventListener('input', () => {
      this.store.updateActiveNoteLocal({ title: this.titleInput.value });
    });
    this.titleInput.addEventListener('change', async () => {
      const nextTitle = this.titleInput.value.trim();
      if (this.titleBeforeEdit && nextTitle && this.titleBeforeEdit !== nextTitle) {
        await this.store.renameActiveNoteWithLinks(this.titleBeforeEdit, nextTitle);
        this.titleBeforeEdit = nextTitle;
      }
    });

    this.typeSelect.addEventListener('change', () => {
      this.store.updateActiveNoteLocal({ type: this.typeSelect.value });
    });

    this.pinBtn.addEventListener('click', () => {
      const note = this.store.getActiveNote();
      if (!note) return;
      this.store.updateActiveNoteLocal({ pinned: !note.pinned });
      this.pinBtn.classList.toggle('active', note.pinned);
    });

    this.locateBtn.addEventListener('click', () => {
      const note = this.store.getActiveNote();
      if (note && this.onLocateNote) this.onLocateNote(note.id);
    });

    this.deleteConfirmTimer = null;
    this.deleteBtn.addEventListener('click', async () => {
      const note = this.store.getActiveNote();
      if (!note) return;
      if (this.deleteBtn.dataset.armed !== 'true') {
        this.deleteBtn.dataset.armed = 'true';
        this.deleteBtn.classList.add('armed');
        this.deleteBtn.title = 'Click again to confirm delete';
        clearTimeout(this.deleteConfirmTimer);
        this.deleteConfirmTimer = setTimeout(() => {
          this.deleteBtn.dataset.armed = 'false';
          this.deleteBtn.classList.remove('armed');
          this.deleteBtn.title = 'Delete Note';
        }, 3000);
        return;
      }
      clearTimeout(this.deleteConfirmTimer);
      this.deleteBtn.dataset.armed = 'false';
      this.deleteBtn.classList.remove('armed');
      this.deleteBtn.title = 'Delete Note';
      await this.store.deleteNote(note.id);
    });

    this.addTagInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        const tag = this.addTagInput.value.trim().replace(/^#/, '').toLowerCase();
        const note = this.store.getActiveNote();
        if (tag && note) {
          const nextTags = Array.from(new Set([...(note.tags || []), tag]));
          this.store.updateActiveNoteLocal({ tags: nextTags });
          this.renderTags(note);
        }
        this.addTagInput.value = '';
      }
    });

    document.querySelectorAll('.mode-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setMode(btn.dataset.mode);
      });
    });

    this.previewPane.addEventListener('dblclick', (e) => {
      if (e.target.closest('button, a, input, label')) return;
      this.setMode('write');
      this.markdownInput.focus();
    });

    if (this.toggleConnectionsBtn && this.connectionsShell) {
      this.toggleConnectionsBtn.addEventListener('click', () => {
        this.connectionsShell.classList.toggle('collapsed');
      });
    }

    this.markdownInput.addEventListener('input', () => {
      this.store.updateActiveNoteLocal({ content: this.markdownInput.value });
      this.updateNoteStats();
      this.renderPreview();
      this.renderConnections();
      this.updateAutocomplete();
    });

    document.querySelectorAll('.md-tool-btn').forEach((btn) => {
      btn.addEventListener('click', () => this.applyMarkdownAction(btn.dataset.md));
    });

    this.markdownInput.addEventListener('keydown', (e) => {
      if (this.autocompleteEl.classList.contains('hidden')) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.autoIndex = (this.autoIndex + 1) % this.autoOptions.length;
        this.highlightAutocomplete();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.autoIndex = (this.autoIndex - 1 + this.autoOptions.length) % this.autoOptions.length;
        this.highlightAutocomplete();
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        if (this.autoOptions[this.autoIndex]) {
          e.preventDefault();
          this.insertWikiSuggestion(this.autoOptions[this.autoIndex].title);
        }
      } else if (e.key === 'Escape') {
        this.hideAutocomplete();
      }
    });

    this.store.addEventListener('loaded', () => this.render());
    this.store.addEventListener('selection', () => this.render());
    this.store.addEventListener('notesChanged', (e) => {
      if (!e.detail?.soft) this.render();
      else this.renderConnections();
    });
    this.store.addEventListener('saveState', (e) => {
      this.saveStatus.textContent = e.detail.status;
    });
  }

  updateAutocomplete() {
    const pos = this.markdownInput.selectionStart;
    const before = this.markdownInput.value.slice(0, pos);
    const match = before.match(/\[\[([^\]\n]*)$/);
    if (!match) {
      this.hideAutocomplete();
      return;
    }

    const query = match[1].trim().toLowerCase();
    const activeId = this.store.activeNoteId;
    this.autoOptions = this.store.notes
      .filter((n) => n.id !== activeId && n.title.toLowerCase().includes(query))
      .slice(0, 6);

    if (this.autoOptions.length === 0) {
      this.hideAutocomplete();
      return;
    }

    this.autoIndex = 0;
    this.autocompleteEl.innerHTML = '';
    this.autoOptions.forEach((opt, i) => {
      const row = document.createElement('div');
      row.className = `wiki-option${i === 0 ? ' active' : ''}`;
      row.innerHTML = `<span></span><span class="cmd-item-sub">${opt.type}</span>`;
      row.querySelector('span').textContent = opt.title;
      row.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.insertWikiSuggestion(opt.title);
      });
      this.autocompleteEl.appendChild(row);
    });
    this.autocompleteEl.classList.remove('hidden');
  }

  highlightAutocomplete() {
    Array.from(this.autocompleteEl.children).forEach((el, idx) => {
      el.classList.toggle('active', idx === this.autoIndex);
    });
  }

  hideAutocomplete() {
    this.autocompleteEl.classList.add('hidden');
    this.autoOptions = [];
  }

  insertWikiSuggestion(title) {
    const pos = this.markdownInput.selectionStart;
    const val = this.markdownInput.value;
    const before = val.slice(0, pos);
    const after = val.slice(pos);
    const startIdx = before.lastIndexOf('[[');
    if (startIdx === -1) return;

    const inserted = `[[${title}]]`;
    const nextVal = before.slice(0, startIdx) + inserted + after.replace(/^\]\]/, '');
    this.markdownInput.value = nextVal;
    const cursor = startIdx + inserted.length;
    this.markdownInput.setSelectionRange(cursor, cursor);
    this.hideAutocomplete();
    this.store.updateActiveNoteLocal({ content: nextVal });
    this.renderPreview();
    this.renderConnections();
  }

  updateNoteStats() {
    if (!this.noteStatsLabel) return;
    const { words, readingMin } = computeNoteStats(this.markdownInput.value);
    this.noteStatsLabel.textContent = `${words} ${words === 1 ? 'word' : 'words'} · ${readingMin}m`;
  }

  applyMarkdownAction(action) {
    const el = this.markdownInput;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const val = el.value;
    const selected = val.slice(start, end);

    let replacement = selected;
    let cursorOffset = 0;

    if (action === 'bold') {
      const inner = selected || 'bold text';
      replacement = `**${inner}**`;
      cursorOffset = selected ? replacement.length : 2;
    } else if (action === 'italic') {
      const inner = selected || 'italic text';
      replacement = `*${inner}*`;
      cursorOffset = selected ? replacement.length : 1;
    } else if (action === 'cloze') {
      const inner = selected || 'key idea';
      replacement = `==${inner}==`;
      cursorOffset = selected ? replacement.length : 2;
    } else if (action === 'wikilink') {
      const inner = selected || '';
      replacement = `[[${inner}]]`;
      cursorOffset = selected ? replacement.length : 2;
    } else if (action === 'h2') {
      replacement = `${start > 0 && val[start - 1] !== '\n' ? '\n' : ''}## ${selected || 'Section'}`;
      cursorOffset = replacement.length;
    } else if (action === 'task') {
      replacement = `${start > 0 && val[start - 1] !== '\n' ? '\n' : ''}- [ ] ${selected || 'Action item'}`;
      cursorOffset = replacement.length;
    } else if (action === 'quote') {
      replacement = `${start > 0 && val[start - 1] !== '\n' ? '\n' : ''}> ${selected || 'Quote'}`;
      cursorOffset = replacement.length;
    } else if (action === 'qa') {
      replacement = `${start > 0 && val[start - 1] !== '\n' ? '\n\n' : ''}Q: ${selected || 'Question?'}\nA: Answer`;
      cursorOffset = replacement.length;
    } else if (action === 'code') {
      replacement = `\n\`\`\`\n${selected || 'code'}\n\`\`\`\n`;
      cursorOffset = replacement.length;
    }

    el.value = val.slice(0, start) + replacement + val.slice(end);
    el.focus();
    const pos = start + cursorOffset;
    el.setSelectionRange(pos, pos);
    this.store.updateActiveNoteLocal({ content: el.value });
    this.updateNoteStats();
    this.renderPreview();
    this.renderConnections();
    if (action === 'wikilink') this.updateAutocomplete();
  }

  render() {
    const note = this.store.getActiveNote();
    if (!note) {
      this.emptyEl.classList.remove('hidden');
      this.contentEl.classList.add('hidden');
      return;
    }

    this.emptyEl.classList.add('hidden');
    this.contentEl.classList.remove('hidden');
    this.titleInput.value = note.title;
    this.typeSelect.value = note.type;
    this.pinBtn.classList.toggle('active', Boolean(note.pinned));
    this.markdownInput.value = note.content || '';
    this.updateNoteStats();
    this.renderTags(note);
    this.renderPreview();
    this.renderConnections();
  }

  renderTags(note) {
    this.tagsListEl.innerHTML = '';
    for (const tag of note.tags || []) {
      const chip = document.createElement('span');
      chip.className = 'editable-tag';
      chip.innerHTML = `<span>#${escapeHtml(tag)}</span><button title="Remove tag">&times;</button>`;
      chip.querySelector('button').addEventListener('click', () => {
        const nextTags = (note.tags || []).filter((t) => t !== tag);
        this.store.updateActiveNoteLocal({ tags: nextTags });
        this.renderTags(note);
      });
      this.tagsListEl.appendChild(chip);
    }
  }

  renderPreview() {
    const raw = this.markdownInput.value || '';
    const lines = raw.split('\n');
    const htmlParts = [];
    let listTag = null;
    let inCodeBlock = false;
    let codeLines = [];

    const closeList = () => {
      if (listTag) {
        htmlParts.push(`</${listTag}>`);
        listTag = null;
      }
    };

    const formatInline = (line) => {
      let s = escapeHtml(line);
      s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
      s = s.replace(/==([^=\n]+)==/g, '<mark class="cloze-mark">$1</mark>');
      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
      s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
      s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, alias) => {
        const resolved = this.store.resolveNoteByTitleOrId(target);
        const label = alias || target;
        const cls = resolved ? 'wikilink-btn' : 'wikilink-btn missing';
        return `<button class="${cls}" data-wikilink="${escapeHtml(target)}">${escapeHtml(label)}</button>`;
      });
      s = s.replace(/(^|\s)#([a-zA-Z][a-zA-Z0-9_-]*)/g, '$1<span class="inline-tag" data-tag="$2">#$2</span>');
      return s;
    };

    lines.forEach((line, lineIdx) => {
      if (line.trim().startsWith('```')) {
        closeList();
        if (!inCodeBlock) {
          inCodeBlock = true;
          codeLines = [];
        } else {
          inCodeBlock = false;
          htmlParts.push(`<pre class="preview-code"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        }
        return;
      }
      if (inCodeBlock) {
        codeLines.push(line);
        return;
      }

      const checkMatch = line.match(/^\s*-\s+\[([ xX])\]\s+(.*)$/);
      const bulletMatch = line.match(/^\s*[-*]\s+(.*)$/);
      const numMatch = line.match(/^\s*\d+\.\s+(.*)$/);

      if (checkMatch) {
        if (listTag !== 'ul') {
          closeList();
          htmlParts.push('<ul style="list-style:none;padding-left:6px">');
          listTag = 'ul';
        }
        const checked = checkMatch[1].toLowerCase() === 'x';
        htmlParts.push(
          `<li><label style="cursor:pointer"><input type="checkbox" data-check-line="${lineIdx}" ${checked ? 'checked' : ''} /> ${formatInline(checkMatch[2])}</label></li>`
        );
        return;
      }

      if (bulletMatch) {
        if (listTag !== 'ul') {
          closeList();
          htmlParts.push('<ul>');
          listTag = 'ul';
        }
        htmlParts.push(`<li>${formatInline(bulletMatch[1])}</li>`);
        return;
      }

      if (numMatch) {
        if (listTag !== 'ol') {
          closeList();
          htmlParts.push('<ol>');
          listTag = 'ol';
        }
        htmlParts.push(`<li>${formatInline(numMatch[1])}</li>`);
        return;
      }

      closeList();

      if (/^---+$/.test(line.trim())) htmlParts.push('<hr class="preview-hr" />');
      else if (line.startsWith('### ')) htmlParts.push(`<h3>${formatInline(line.slice(4))}</h3>`);
      else if (line.startsWith('## ')) htmlParts.push(`<h2>${formatInline(line.slice(3))}</h2>`);
      else if (line.startsWith('# ')) htmlParts.push(`<h1>${formatInline(line.slice(2))}</h1>`);
      else if (line.startsWith('> ')) htmlParts.push(`<blockquote>${formatInline(line.slice(2))}</blockquote>`);
      else if (line.trim() === '') htmlParts.push('<div style="height:6px"></div>');
      else htmlParts.push(`<p>${formatInline(line)}</p>`);
    });

    if (inCodeBlock) {
      htmlParts.push(`<pre class="preview-code"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
    }
    closeList();
    this.previewPane.innerHTML = htmlParts.join('');

    // Bind wikilink clicks
    this.previewPane.querySelectorAll('[data-wikilink]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const target = btn.dataset.wikilink;
        const resolved = this.store.resolveNoteByTitleOrId(target);
        if (resolved) {
          this.store.setActiveNote(resolved.id);
        } else {
          await this.store.createNote({
            title: target,
            type: 'concept',
            content: `Created from link in [[${this.store.getActiveNote()?.title || ''}]].`,
          });
        }
      });
    });

    // Bind tag clicks
    this.previewPane.querySelectorAll('[data-tag]').forEach((el) => {
      el.addEventListener('click', () => {
        this.store.setFilters({ tag: el.dataset.tag.toLowerCase() });
      });
    });

    // Bind interactive checkboxes
    this.previewPane.querySelectorAll('[data-check-line]').forEach((box) => {
      box.addEventListener('change', () => {
        const idx = Number(box.dataset.checkLine);
        const updatedLines = this.markdownInput.value.split('\n');
        if (updatedLines[idx] !== undefined) {
          updatedLines[idx] = updatedLines[idx].replace(
            /^(\s*-\s+\[)[ xX](\])/,
            `$1${box.checked ? 'x' : ' '}$2`
          );
          this.markdownInput.value = updatedLines.join('\n');
          this.store.updateActiveNoteLocal({ content: this.markdownInput.value });
        }
      });
    });
  }

  renderConnections() {
    const note = this.store.getActiveNote();
    if (!note) return;

    const { outgoingMap, backlinksMap } = this.store.getConnectionsIndex();
    const outgoing = outgoingMap.get(note.id) || [];
    const backlinks = backlinksMap.get(note.id) || [];
    const mentions = this.store.getUnlinkedMentions(note);

    this.outgoingCount.textContent = outgoing.length;
    this.backlinksCount.textContent = backlinks.length;
    this.mentionsCount.textContent = mentions.length;
    if (this.connectionsSummary) {
      const mText = mentions.length ? ` · ${mentions.length} mentions` : '';
      this.connectionsSummary.textContent = `${outgoing.length} out · ${backlinks.length} backlinks${mText}`;
    }

    // Outgoing
    this.outgoingList.innerHTML = outgoing.length === 0 ? '<div class="conn-snippet">No outgoing [[links]] yet.</div>' : '';
    for (const item of outgoing) {
      const row = document.createElement('div');
      row.className = 'conn-item';
      row.innerHTML = `<span></span>`;
      row.querySelector('span').textContent = item.resolved ? item.resolved.title : `${item.raw} (uncreated)`;
      if (!item.resolved) {
        const btn = document.createElement('button');
        btn.className = 'conn-action-btn';
        btn.textContent = 'Create';
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await this.store.createNote({ title: item.raw, type: 'concept' });
        });
        row.appendChild(btn);
      } else {
        row.addEventListener('click', () => this.store.setActiveNote(item.resolved.id));
      }
      this.outgoingList.appendChild(row);
    }

    // Backlinks
    this.backlinksList.innerHTML = backlinks.length === 0 ? '<div class="conn-snippet">No notes link here yet.</div>' : '';
    for (const bl of backlinks) {
      const row = document.createElement('div');
      row.className = 'conn-item';
      row.innerHTML = `<div style="min-width:0"><strong></strong><div class="conn-snippet"></div></div>`;
      row.querySelector('strong').textContent = bl.source.title;
      row.querySelector('.conn-snippet').textContent = bl.snippet;
      row.addEventListener('click', () => this.store.setActiveNote(bl.source.id));
      this.backlinksList.appendChild(row);
    }

    // Unlinked mentions
    this.mentionsList.innerHTML = mentions.length === 0 ? '<div class="conn-snippet">No unlinked mentions found.</div>' : '';
    for (const m of mentions) {
      const row = document.createElement('div');
      row.className = 'conn-item';
      row.innerHTML = `<div style="min-width:0"><strong></strong><div class="conn-snippet"></div></div>`;
      row.querySelector('strong').textContent = m.source.title;
      row.querySelector('.conn-snippet').textContent = m.snippet;
      const linkBtn = document.createElement('button');
      linkBtn.className = 'conn-action-btn';
      linkBtn.textContent = 'Link';
      linkBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const escaped = note.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const nextContent = m.source.content.replace(new RegExp(escaped, 'i'), `[[${note.title}]]`);
        m.source.content = nextContent;
        await this.store.saveNoteToServer(m.source);
        this.store.emit('notesChanged');
      });
      row.appendChild(linkBtn);
      row.addEventListener('click', () => this.store.setActiveNote(m.source.id));
      this.mentionsList.appendChild(row);
    }
  }
}
