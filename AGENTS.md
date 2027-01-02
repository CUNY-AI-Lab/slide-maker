# CAIL Slides: working notes

One Cloudflare Worker (`cail-slides`) serves the app and its API under `/slides`. CAIL Doorway is its only way in: it signs
people in and sends two signed identity headers, which the Worker checks (`worker/src/identity.ts`). Only `/slides/p/*`
(public decks and the app's static files) and `/slides/health` skip that check.

- `shared/`: types, fonts and rules both sides use.
- `worker/src/`: `routes.ts` (API), `store/DeckStore.ts` (one Durable Object per deck), `index-db.ts` (D1: who owns what, what
  is public), `prompts.ts` (every prompt), `gateway.ts` (model calls), `publish.ts`, `retention.ts`. Files are in R2.
- `client/src/engine/`: what a slide is. Slides are HTML drawn into a shadow root at 1280 by 720, each top-level child a
  "piece" with `data-piece` and `data-id`.
- `client/src/make/` runs the model steps in the browser; `editor/`, `view/`, `files/` (reading PDF, Word, PowerPoint) and
  `export/` are what they say.

## Rules

- All slide HTML and CSS, from a model, a paste or storage, goes through `engine/clean.ts` before it touches the page.
  `e2e/files.spec.ts` has a hostile deck; extend it with any new kind of piece.
- A model never overwrites what a person changed by hand. `engine/merge.ts` enforces this with `data-hand`.
- Models never write speaker notes. They are the person's own words, typed or from their PowerPoint; `parseSection` drops any a model writes.
- A public copy holds no notes, sources, file names or brief (`worker/src/publish.ts`).
- Model calls use the person's own Gateway identity. Offer only models the Gateway lists as open-weight with zero retention.
- Log no slide content, titles, file names or addresses. `scripts/check-logging.sh` checks.
- Words in the interface: sentence case, plain verbs, and the same name for an action everywhere.

## Release

`main` needs a pull request and the "Test and build" check. Then, from a clean checkout of the merged commit with a wrangler
login for the CUNY AI Lab account: `scripts/release.sh`. To go back: `npx wrangler rollback`. The mount (`/slides`) is in
`cail-tools-admission`, `apps/doorway`; deploy this Worker before changing it.

To take a public deck down: `node scripts/take-down.mjs <link>`.
