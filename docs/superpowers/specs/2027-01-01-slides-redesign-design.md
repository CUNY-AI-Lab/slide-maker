# Slide Maker redesign

Status: draft for Stefano Morello's approval. Nothing here is built yet.

## Why

The first Slide Maker was clunky. Its model never designed a slide: it filled 7 fixed layouts with 14 block types, and people repaired the result by hand in a three-panel editor. It was retired in November 2026. The new version signs people in with CUNY Login.

Current models can design a whole slide, look at a picture of it and fix it. The new app is built around that, and it keeps full hand editing.

## Goals

- Start from anything: a topic, rough notes, a paper, a syllabus or an old PowerPoint.
- Get a well-designed first draft that is worth presenting after light edits.
- Edit everything by hand, and ask the model for changes, on the same slide. The model never undoes a hand edit.
- Run on CUNY Login, the CAIL Gateway and each person's own allowance.

## Not goals for the first version

- Several people editing at once.
- Animation, video editing, or an interactive-artifact gallery like the old app's.
- PowerPoint export that looks identical to the original. Export has real text boxes; charts and diagrams are pictures.
- AI-generated images, and searching the web for images. (My call; Stefano asked for uploads and embeds.)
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
- Anyone, signed in or not, can open the view mode of a deck its owner has made public.
- Old PowerPoints get the full treatment: the app keeps the slides and redesigns them (see "Bringing in a PowerPoint").
- People can upload images, place them on the slides they choose, and embed videos and other iframes.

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
- Making the look and first slide, then the other slides at once, with DeepSeek: one complete 7-slide deck in 169 seconds for $0.09, and it held together as one design. The first slide took 74 to 85 seconds at normal reasoning (three runs) and 45, 58 and 78 seconds at low reasoning (three runs), so low reasoning helps but does not reliably meet a 60-second target. Five of these six runs stopped after the first slide because no usable slide plan came back; in at least two of them the model left the plan out. The app should get the plan as its own structured step, which the outline already is. A full deck at low reasoning is not yet tested.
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
- Upload images and place them on any slide, by dropping them on the slide or choosing the slide. Uploaded images stay in a deck tray for reuse. Figures found in uploaded documents go in the same tray, labeled with their source.
- A first draft uses images from the tray when they fit, and the model can see them. Otherwise it designs with type, charts and diagrams, and leaves a labeled image spot only where a photo really matters. An empty spot never shows in the public or presented deck.
- Alt text is required before a deck is made public; the model can suggest it.
- Embed a video or other page by pasting a link or an iframe code. See "Embeds".
- Charts hold their data. Selecting one opens its numbers and labels in a small table.
- Labels inside diagrams and timelines can be clicked and retyped.
- Deck style: colors and fonts in one place.
- Speaker notes under each slide, written only by the person. Models never write them.
- Undo and redo cover both hand edits and model edits.
- Everything works from the keyboard.

**Asking for changes.** The request applies to the selected piece, the slide or the deck. A deck-wide request shows before and after for each changed slide, and the person accepts or rejects each one.

**Presenting.** Full-screen presenting with a speaker view (notes, next slide, clock). Export to PDF, to one HTML file that works offline (except embeds), and to PowerPoint.

**Making a deck public.** The owner presses Publish and gets a link anyone can open without signing in. The public version is a fixed copy: later edits stay private until the owner presses Update. Unpublish takes it down at once. Speaker notes, sources-in-progress and "check this" marks are never in the public copy; the owner sees a list of open "check this" marks and missing alt text before publishing. Marks warn but do not block; missing alt text blocks. Public pages ask search engines not to index them unless the owner turns that on.

## Bringing in a PowerPoint

A dropped .pptx becomes an editable deck with the same slides in the same order. The person chooses per deck, and can change it per slide:

- **Keep my look:** each slide is rebuilt as editable pieces, close to the original.
- **Redesign it:** the model redesigns each slide from its contents and a picture of it. Before and after sit side by side, and the person accepts, retries or keeps the original.
- **Use it as material:** the text feeds a new deck.

Carried over: text, lists, images, tables, notes, native charts with their data, slide order, links, and theme colors and fonts (with the nearest available font). Wording, numbers and images are the person's own: a redesign may move, split or restyle them, and the app checks that none are changed or lost. The person can separately ask for tighter wording. SmartArt and grouped drawings become editable text and shapes where the file allows it, otherwise a picture. Animations, macros and slide transitions are dropped. Imported videos become image spots with a note. The app lists everything it changed or could not carry over. Old .ppt files are refused with a message to save as .pptx.

## Embeds

A pasted link or iframe code becomes an embed piece that holds only its address, size and title; no pasted code is stored or run. Addresses must be https and may not be the Lab's own sites. Known video hosts (YouTube in its privacy-enhanced mode, Vimeo, Internet Archive, Kaltura) are recognized from ordinary links. Any other site can be embedded too; if it refuses to be framed, the app says so and offers a link instead. Embeds run in a sandboxed frame. On public decks they load only when clicked, so opening a deck does not send visitors' details to another company. Only people add embeds; the model can place and resize one but never add or change its address. PDF and PowerPoint exports show a still with the link.

## Rules the app enforces itself

1. **Hand edits are protected in code, not by asking the model.** Each piece records separately whether a person changed its content, its position and size, or its style. Charts and diagrams record this for each label and value. After a model edit, the app restores whatever the person changed, unless the request named that piece directly. Retyping a title protects its words but not its place. Deleted pieces stay deleted, and the person's slide order stands. Deck-wide colors and fonts still apply everywhere. Accepting a model change does not count as a hand edit. If a restored edit causes an overlap, the app says so.
2. **Every slide is checked before it is shown as finished:** fits the canvas, no unintended overlaps (including text inside charts and diagrams), minimum text sizes, WCAG AA contrast, every visible item is an editable piece. Then the model sees the picture and may fix it, at most twice. Anything still wrong is flagged on the slide.
3. **Facts carry their origin.** Each claim the model writes (a number, date, name, quotation or finding) is a marked span inside its text, with its source passage or link. A claim counts as sourced only if the app finds its numbers, names or quoted words in that source; otherwise it is marked "check this". The check shows that the source mentions it, not that the source is right. A bare topic triggers a Gateway web search by default, with a switch to turn it off. Marks show in the editor and never in the presented or public deck. Open marks bring a warning, not a block, before presenting, exporting or publishing.
4. **Model output is untrusted.** Slide HTML is reduced to an allowed list of elements, attributes and CSS. No scripts, no event handlers, no outside addresses. Slides render in a sandboxed frame without access to the app. Public decks are served so that they cannot use a visitor's sign-in to any Lab tool, and staff can take one down.
5. **Spending is visible.** An estimate appears before a whole deck is made, and the person's remaining allowance is on the page. Reaching the allowance keeps all work and leaves hand editing available.

## How it is built

- **Repository.** Keep `CUNY-AI-Lab/slide-maker` and its history, and replace its contents. The old code stays reachable under a tag.
- **Base.** CAIL Notebook (`CUNY-AI-Lab/cail-notebook`, also AGPL): its Worker shape, identity checks, Gateway binding, browser-side file reading, React front end and retention. Copy the parts needed; do not share a runtime.
- **Hosting.** A private Cloudflare Worker behind Doorway at `/slides/`, following the Lab's Tool Integration Contract. One Durable Object per deck, a D1 index of decks, R2 for uploaded files and images.
- **Slide format.** Each slide is stored as one HTML section on a 1280 by 720 canvas. Every visible item is a piece with an ID, a kind (text, image, chart, diagram, shape), an origin and a hand-edited flag. Deck colors and fonts are CSS custom properties. Charts store data and are drawn by the app; the model chooses the type and styling.
- **Making a deck.** Outline, then shared style plus the first slide, then the remaining slides in parallel against that style, then check and fix each slide. Kimi K3 is offered as "faster, costs more". Model IDs come from the Gateway catalog and the chosen ones are settings, not code.
- **Pictures of slides** for checking are taken in the person's browser, so no slide content goes to another service. Drafting runs from the browser and saves each slide as it finishes. Closing the tab pauses it; reopening the deck offers to continue without paying twice.
- **Public view** needs an anonymous route for published decks only, in Doorway, and staff takedown in Admission. Both live in `cail-tools-admission`, which Stephen Zweibel maintains. Site Studio's public pages are the precedent.
- **Fonts.** A curated open-licensed set, hosted by the app. No requests to Google Fonts.

## Privacy

- Decks are private to their owner until published. Publishing says plainly that anyone with the link can see the deck.
- Web search sends the search words, not the person's files, through the Gateway to AWS.
- Uploaded files are kept with the deck and deleted with it.
- A deck is deleted 400 days after last use, with a warning 30 days ahead, as in Notebook. Viewing a public deck counts as use.
- No prompts, slide text, titles or file names in logs.
- The page says not to use it for student records or identifiable research data.

## Done when

- From each of the three test briefs, the default model makes a deck with no check failures left unflagged, on five runs each.
- The first slide shows within 60 seconds and an 8-slide deck finishes within 3 minutes on the default model, in at least four of five runs.
- A default-model deck of 8 slides, with checks, costs under $0.15.
- Automated tests show that no model edit changes a hand-edited piece, for piece, slide and deck requests.
- A keyboard-only run through making, editing and presenting a deck works, and the app passes an automated accessibility check.
- Ten varied real .pptx files import with no text, number, image or note lost without being listed.
- A public deck opens in a signed-out browser, contains no notes or marks, and cannot reach a signed-in session.
- Stefano makes one real deck, redesigns one old PowerPoint, and would present both.

## Order of work

1. Make and check a deck (the risky part), with a plain viewer.
2. The editor, with hand-edit protection.
3. Images, embeds, starting from files, and facts with sources.
4. Presenting, exports and public decks.
5. PowerPoint import and redesign. This is the largest single part.
6. Unlisted beta on the Tools site. Listing it is a separate decision.

## If the speed or quality target is missed

After step 1, the builder reports the measured results to Stefano before going on. Try these in order: lower reasoning for the first slide, then Kimi K3 for the look and first slide only, then a looser time target. Changing the default model is Stefano's decision.

## Left to the builder

Component structure, the exact allowed-HTML list, the drag library, the PowerPoint export library, and the visual design of the app itself, within the Lab's existing look.
