# CAIL Slides

CAIL Slides makes presentations with open AI models and gives people a full editor for changing them by hand. It runs at
[tools.ailab.gc.cuny.edu/slides/](https://tools.ailab.gc.cuny.edu/slides/) behind CUNY Login, as an unlisted beta of the
[CUNY AI Lab](https://ailab.gc.cuny.edu/).

- **Start from anything**: a sentence, an outline, a PDF or Word file, images, or nothing at all.
- **Plan first**: the points appear as a list to change before any slide is made.
- **Edit by hand**: write, move, resize, recolor; change a chart's numbers; add images, videos and web pages. What a person
  changed by hand stays as they made it when the model changes the rest.
- **Old PowerPoints**: open one as it is, or have it redesigned with every word, number, image and table kept. A program
  compares each redesigned slide with the original and says what differs.
- **Facts**: each factual claim is checked against the sources given. The ones no source backs up are listed.
- **Present and share**: full screen, a speaker view with notes, and a public page anyone can open. Download as PowerPoint,
  PDF or a single web page.

Models are reached through the CAIL Gateway and charged to the signed-in person's own allowance.

## Run it

Needs Node 24.7 or later.

```bash
npm ci
npm run dev          # http://127.0.0.1:8787/slides/ with scripted answers; set CAIL_API_KEY for real models
npm run check        # types, tests, build, dry-run deploy
npm run e2e          # browser tests (npx playwright install chromium first)
```

[AGENTS.md](AGENTS.md) explains how it is built and released. The design is in
[docs/superpowers/specs](docs/superpowers/specs). The earlier Slide Maker is at the tag `slide-maker-v1`.

AGPL-3.0-or-later.
