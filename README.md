# Synapse — Visual Second Brain

A local-first **Visual Second Brain** combining an **Infinite Spatial Canvas**, a **Force-Directed Knowledge Graph**, a **3D Neural Constellation**, **Focus Sanctuary & Active Recall**, and **Bi-directional Markdown Notes** stored directly on disk as `.md` files.

## Features

- **4 Visual Perspectives (`1`–`4`)**:
  1. **Spatial Canvas**: Pan, zoom (`+/-` or scroll), snap-to-grid (`Grid`), double-click anywhere to drop a thought, drag note cards freely, group ideas inside resizable **Cluster Frames**, and draw visual connections or `[[WikiLinks]]`.
  2. **Knowledge Graph**: Force-directed 2D physics simulation sized by connection count, color-coded by note type (`Concept`, `Project`, `Source`, `MOC`, `Fleeting`), with neighbor highlighting and a **Local Neighborhood** filter.
  3. **Split View**: Spatial Canvas on the left synchronized with the Knowledge Graph on the right.
  4. **3D Neural Constellation & Serendipity Radar**: Interactive 3D orbital starfield with synaptic pulse waves and **Serendipity Radar** to discover and bridge unlinked related notes in 1 click.
- **Read-First Bi-Directional Markdown Editor**:
  - **Read / Edit / Split** modes (double-click Read view to edit) with `[[` wikilink autocomplete, clickable `[[WikiLinks]]`, `==cloze==` highlights, fenced code blocks, and interactive checklists.
  - **Automatic Link Propagation**: Renaming a note title automatically updates `[[WikiLinks]]` referencing it across your vault.
  - Collapsible **Connections** drawer showing **Outgoing Links**, **Backlinks** (with snippets), and **Unlinked Mentions** (1-click auto-linking).
- **Focus Sanctuary, Active Recall & Global Tasks (`S`)**:
  - Focus Timer (`25m / 50m / 15m`) with Web Audio completion chime and generative ambient soundscapes (**Cosmic Drone**, **Warm Rain**, **40Hz Gamma**).
  - **Active Recall Deck**: SM-2 spaced repetition flashcards auto-extracted from `Q:/A:`, `==cloze==`, and `## Headings`.
  - **Tasks & Vault Health**: Aggregates all `- [ ]` action items across every note (checkable directly in-place) and surfaces **Orphan Notes** with zero links.
- **Command Palette (`Ctrl+K`), Templates & Import/Export**:
  - Jump to notes, create notes from templates (`Source`, `Project`, `Concept`), switch themes (`Dark / Light`), and import `.md` or `.json` vault bundles (with automatic `localStorage` fallback when offline).
  - Click `?` anytime for the **Quick-Start Guide**.

## Running

```bash
npm start
```

Then open `http://127.0.0.1:4173` in your browser.

## Testing

```bash
npm test
```
