# Synapse — Visual Second Brain

A local-first **Visual Second Brain** combining an **Infinite Spatial Canvas**, a **Force-Directed Knowledge Graph**, and **Bi-directional Markdown Notes** stored directly on disk as `.md` files.

## Features

- **Infinite Spatial Canvas**: Pan, zoom, double-click anywhere to drop a thought, drag note cards freely, group ideas inside resizable **Cluster Frames**, and draw direct visual connections or `[[WikiLinks]]`.
- **Force-Directed Knowledge Graph**: Interactive physics simulation sized by connection count, color-coded by note type (`Concept`, `Project`, `Source`, `MOC`, `Fleeting`), with neighbor highlighting and a **Local Neighborhood** filter.
- **Split View**: Edit spatially on the left while watching the live knowledge graph on the right.
- **Bi-Directional Markdown Editor**:
  - Live `[[` wikilink autocomplete
  - Split / Write / Preview modes with interactive checklists
  - **Outgoing Links**, **Backlinks** (with context snippets), and **Unlinked Mentions** (1-click auto-linking)
- **Command Palette (`Ctrl+K`)**: Jump to any note, create notes, switch views, or run canvas actions.
- **Local Vault Storage**: Every note is saved as plain-text Markdown with YAML frontmatter in `vault/notes/*.md`, and spatial positions are persisted in `vault/canvas.json`.

## Running

```bash
npm start
```

Then open `http://127.0.0.1:4173` in your browser.

## Testing

```bash
npm test
```
