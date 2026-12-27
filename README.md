<div align="center">

# 🧠 Synapse

### Your thoughts, wired together.

*A local-first visual second brain where notes become neurons and links become sparks.*

`Capture` → `Connect` → `Discover` → `Remember`

</div>

---

Folders ask where an idea belongs. Synapse asks what it connects to. Scatter thoughts across an infinite canvas, watch them pull into constellations, and keep every one as a plain `.md` file on your own disk.

## ⚡ Wake it up

```bash
npm start
```

Open <http://127.0.0.1:4173>, then click `?` for the in-app Quick-Start Guide.

**Your first spark**

1. Double-click the canvas to drop a thought.
2. Type `[[` in the editor to link it to another note.
3. Press `2` to see your notes as a graph.

## 🔭 One mind, four lenses

Press `1`–`4` to switch views.

| Key | View | What it's for |
|:---:|---|---|
| `1` | **Spatial Canvas** | Arrange and connect ideas freely |
| `2` | **Knowledge Graph** | See the structure of your vault |
| `3` | **Split View** | Canvas and graph side by side, in sync |
| `4` | **3D Neural Constellation** | Explore and discover missing links |

- 🗺️ **The Desk:** pan, zoom, snap to grid, drag note cards, group them in resizable **Cluster Frames**, and draw connections or `[[WikiLinks]]`.
- 🕸️ **The Web:** a force-directed layout with nodes sized by connection count and colored by type (`Concept`, `Project`, `Source`, `MOC`, `Fleeting`). Highlight neighbors or filter to a **Local Neighborhood**.
- 🌌 **The Sky:** an interactive orbital starfield with synaptic pulse waves. **Serendipity Radar** finds related but unlinked notes and bridges them in one click.

## ✍️ Write, and watch it wire itself

- **Read, Edit and Split modes.** Notes open for reading; double-click to edit.
- **Rich Markdown:** `[[WikiLinks]]` with autocomplete, `==cloze==` highlights, fenced code blocks and interactive checklists.
- **Safe renaming:** change a note's title and `[[WikiLinks]]` to it update across your vault.
- **Connections drawer:** outgoing links, backlinks with snippets, and unlinked mentions you can link in one click.

## 🕯️ The Sanctuary: think deeply, forget less

Press `S` to open the **Focus Sanctuary**.

- **Focus timer:** 15, 25 or 50 minutes, with a completion chime.
- **Ambient soundscapes:** Cosmic Drone, Warm Rain or 40Hz Gamma, generated in the browser.
- **Active Recall:** SM-2 spaced-repetition flashcards built automatically from your notes.
- **Global tasks:** every open `- [ ]` item in one list, checkable in place.
- **Vault health:** surfaces orphan notes that have no links.

Flashcards come from three patterns:

```markdown
Q: What does a backlink show?
A: Which notes point to this one.

Spaced repetition schedules reviews at ==increasing intervals==.

## Headings become cards too
```

## 🧰 The toolkit

- **Command palette (`Ctrl+K`):** jump to notes, create them from `Source`, `Project` or `Concept` templates, and switch between dark and light themes.
- **Import and export:** bring in `.md` files or `.json` vault bundles.
- **Offline fallback:** Synapse uses `localStorage` when offline.

## ⌨️ Reflexes

| Key | Action |
|---|---|
| `1`–`4` | Switch view |
| `+` / `-` | Zoom the canvas (or scroll) |
| `S` | Focus Sanctuary |
| `Ctrl+K` | Command palette |

## 🩺 Brain scan (tests)

```bash
npm test
```

---

<div align="center">

*One thought is a dot. Two linked thoughts are the start of an idea.*

</div>
