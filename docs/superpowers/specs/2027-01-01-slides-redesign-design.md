# Slide Maker redesign

Status: draft for Stefano Morello's approval. Nothing here is built yet.

## Why

The first Slide Maker was clunky. Its model never designed a slide: it filled 7 fixed layouts with 14 block types, and people repaired the result by hand in a three-panel editor. It was retired in November 2026 after the privacy review, because it ran its own password accounts outside CUNY Login.

Current models can design a whole slide, look at a picture of it and fix it. The new app is built around that, and it keeps full hand editing.

## Goals

- Start from anything: a topic, rough notes, a paper, a syllabus or an old PowerPoint.
- Get a well-designed first draft that is worth presenting after light edits.
- Edit everything by hand, and ask the model for changes, on the same slide. The model never undoes a hand edit.
- Run on CUNY Login, the CAIL Gateway and each person's own allowance.

## Not goals for the first version

- Several people editing at once.
- Animation, video editing, or an interactive-artifact gallery like the old app's.
- PowerPoint export that looks identical to the original.
- Moving over the old app's accounts or decks. Its database stays where it is, pending a separate decision.

## What would make it a failure

- People have to fix the layout before they can use a deck.
- The model overwrites something a person wrote.
- Decks all look alike, or look like generic AI slides.
- Slides state facts nobody can trace.
- Someone spends their monthly allowance without seeing it coming.

## Decided by Stefano

- A separate app (approach B below), with full manual editing.
- Different people start in different places, so there is no assumed starting point.
- DeepSeek V4.1 Flash is the default model.

## Approaches considered

| | Trade-off |
|---|---|
| A. A deck type inside Site Studio | Least to build, but that app is built around website files, so editing on the slide would be awkward. |
| **B. Its own app and editor (chosen)** | The most work. Best design and best hand editing, and the only one where a person can switch between the model and the mouse on one slide. |
| C. A PowerPoint generator | Smallest, but plainer, and every return to the model means uploading the file again. |

## What the throwaway test showed (January 1, 2027)

Three briefs (a topic, rough notes, an article), three Gateway models, 7 or 8 slides each, plus a rough editor.

- Kimi K3: 1 to 2 minutes, $0.32 to $0.67 a deck. DeepSeek V4.1 Flash: 3 to 5 minutes, $0.03 to $0.06 for the two decks that finished. GLM 5.3: about 7 minutes, $0.21, and it cannot see images.
- Three of nine runs hit a 48,000-token output limit, mostly on reasoning.
- Showing each slide's picture back to the model, all slides at once, took under a minute and fixed most layout faults. It missed overlapping labels inside one diagram, which the automatic check could not see either.
- In the one case tried, a hand-edited title survived a model edit of the rest of its slide. That relied on the model obeying an instruction.
- Charts were single blocks: their labels could not be edited by hand.
- From a bare topic, the model wrote statistics and a quotation from memory with no source.

## How it works for the person

**Starting.** One box takes typed text, pasted notes and dropped files (PDF, Word, PowerPoint, text). The app shows an outline first: the slide titles, in order, editable. With only a topic it may ask up to two questions before the outline. **Skip the outline** goes straight to slides.

**Drafting.** Slides appear as they finish. The person can read and edit finished ones while the rest arrive. Stop keeps what is done.

**Editor.**

```
+--------+------------------------------+-------------+
| 1      |  Why archives forget         | Ask for a   |
| 2  <   |  +---------+  - click text   | change to:  |
| 3      |  |  image  |    and type     | ( ) piece   |
| 4      |  +---------+  - drag, resize | ( ) slide   |
| + add  |                 or delete    | ( ) deck    |
+--------+------------------------------+-------------+
```

- Click text to type. Drag, resize, duplicate, delete, and arrow-key nudge any piece. Snap to other pieces and the margins.
- Add a text box, image, chart, shape or blank slide. Reorder, duplicate and delete slides.
- Upload a picture into any image spot; alt text is required before sharing, and the model can suggest it.
- Charts hold their data. Selecting one opens its numbers and labels in a small table.
- Labels inside diagrams and timelines can be clicked and retyped.
- Deck style: colors and fonts in one place.
- Speaker notes under each slide.
- Undo and redo cover both hand edits and model edits.
- Everything works from the keyboard.

**Asking for changes.** The request applies to the selected piece, the slide or the deck. A deck-wide request shows before and after for each changed slide, and the person accepts or rejects each one.

**Presenting and sharing.** Full-screen presenting with a speaker view (notes, next slide, clock). Export to PDF, to one HTML file that works offline, and to PowerPoint with editable text. Share a view-only link that needs CUNY Login. The owner can turn it off.

## Rules the app enforces itself

1. **Hand edits are protected in code, not by asking the model.** Each piece records whether a person changed it. After a model edit, the app puts those pieces back exactly as they were, unless the request named that piece directly. If that causes an overlap, the app says so.
2. **Every slide is checked before it is shown as finished:** fits the canvas, no unintended overlaps (including text inside charts and diagrams), minimum text sizes, WCAG AA contrast, every visible item is an editable piece. Then the model sees the picture and may fix it, at most twice. Anything still wrong is flagged on the slide.
3. **Facts carry their origin.** A fact comes from the person's material, or from a Gateway web search with its link saved, or it is marked "check this". Marks show in the editor and never in the presented deck. Quotations not found word for word in a source are marked.
4. **Model output is untrusted.** Slide HTML is reduced to an allowed list of elements, attributes and CSS. No scripts, no event handlers, no outside addresses. Slides render in a sandboxed frame without access to the app.
5. **Spending is visible.** An estimate appears before a whole deck is made, and the person's remaining allowance is on the page. Reaching the allowance keeps all work and leaves hand editing available.

## How it is built

- **Repository.** Keep `CUNY-AI-Lab/slide-maker` and its history, and replace its contents. The old code stays reachable under a tag.
- **Base.** CAIL Notebook (`CUNY-AI-Lab/cail-notebook`, also AGPL): its Worker shape, identity checks, Gateway binding, browser-side file reading, React front end and retention. Copy the parts needed; do not share a runtime.
- **Hosting.** A private Cloudflare Worker behind Doorway at `/slides/`, following the Lab's Tool Integration Contract. One Durable Object per deck, a D1 index of decks, R2 for uploaded files and images.
- **Slide format.** Each slide is stored as one HTML section on a 1280 by 720 canvas. Every visible item is a piece with an ID, a kind (text, image, chart, diagram, shape), an origin and a hand-edited flag. Deck colors and fonts are CSS custom properties. Charts store data and are drawn by the app; the model chooses the type and styling.
- **Making a deck.** Outline, then shared style plus the first slide, then the remaining slides in parallel against that style, then check and fix each slide. Kimi K3 is offered as "faster, costs more". Model IDs come from the Gateway catalog and the chosen ones are settings, not code.
- **Pictures of slides** for checking are taken in the person's browser, so no slide content goes to another service. If that proves unreliable, use Cloudflare Browser Rendering.
- **Fonts.** A curated open-licensed set, hosted by the app. No requests to Google Fonts.

## Privacy

- Decks are private to their owner until shared. Uploaded files are kept with the deck and deleted with it.
- A deck is deleted 400 days after last use, with a warning 30 days ahead, as in Notebook.
- No prompts, slide text, titles or file names in logs.
- The page says not to use it for student records or identifiable research data.

## Done when

- From each of the three test briefs, the default model makes a deck with no check failures left unflagged, on five runs each.
- The first slide shows within 60 seconds and an 8-slide deck finishes within 3 minutes on the default model, in at least four of five runs.
- A default-model deck of 8 slides, with checks, costs under $0.15.
- Automated tests show that no model edit changes a hand-edited piece, for piece, slide and deck requests.
- A keyboard-only run through making, editing and presenting a deck works, and the app passes an automated accessibility check.
- Stefano makes one real deck and would present it.

## Order of work

1. Make and check a deck (the risky part), with a plain viewer.
2. The editor, with hand-edit protection.
3. Starting from files, and facts with sources.
4. Presenting, exports, sharing.
5. Unlisted beta on the Tools site. Listing it is a separate decision.

## Left to the builder

Component structure, the exact allowed-HTML list, the drag library, the PowerPoint export library, and the visual design of the app itself, within the Lab's existing look.
