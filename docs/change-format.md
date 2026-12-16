# The change document the review page reads (v2)

Status: internal. The spec field is `"cocheck.changes/2"`. This is the form the review page reads: one document says what changed between two states of an item, in the same shape for every file type. **A connector does not send it.** Connectors answer `cocheck.changes/1` ([public-kit/spec/v1.md](../public-kit/spec/v1.md)), and CoCheck refuses anything else when it records a step. When the page opens a step, CoCheck converts the stored v1 list (see "Reading v1 documents"). What is stored does not change, so steps recorded by earlier versions open the same way.

Below, "a connector" means whoever the facts in the document come from.

A connector reports the facts that need knowledge of the format: what changed, in the item's own words (an address, a name, the old value, the new value), what sort of change it is, where it sits on pictures, and the pictures themselves, made by the real app. CoCheck works out everything that needs no knowledge of the format: picture sizes; page numbers; which changes open and which fold; counts; and every word of the page's own furniture. If a fact can be computed from other keys, the connector does not send it. CoCheck never compares the pictures itself: what changed, and whether a place looks the same on both sides, is the connector's answer.

There are no sentences anywhere in a document. Each change is drawn as a chip: a name, an address, and its values.

## The minimum

```json
{
  "spec": "cocheck.changes/2",
  "changes": [
    { "label": "Note n1", "before": "buy milk", "after": "buy oat milk" },
    { "label": "Note n3", "after": "call the bank" }
  ]
}
```

Each change needs only `label`. With `before` and `after` it is a full chip. Every other key is optional.

## The keys

32 keys, by where they sit. The same name at two places (`before` on a change, a box and a view) is counted once per place. Rect coordinates (`x`, `y`, `w`, `h`) are geometry, not keys.

| where | keys | count |
| --- | --- | --- |
| document | `spec`, `changes`, `views`, `more`, `notCompared`, `status`, `drawnBy` | 7 |
| status | `kind`, `side`, `evidence` | 3 |
| change | `label`, `name`, `before`, `after`, `mark`, `kind`, `count`, `causedBy`, `id`, `boxes`, `refs`, `error` | 12 |
| box | `view`, `before`, `after` | 3 |
| view | `id`, `label`, `before`, `after` | 4 |
| envelope (CoCheck writes it) | `source`, `name`, `nothingChanged` | 3 |

The set is closed. A key the spec does not name is refused, with one exception: any key starting with `x-`, at any place, is the connector's own data. The page and the check never read an `x-` key, and no future standard key will start with `x-`.

### Document

| key | required | meaning |
| --- | --- | --- |
| `spec` | yes | `"cocheck.changes/2"` |
| `changes` | yes | the list of changes, in reading order. Chip order and next-change follow it. Empty when nothing changed |
| `views` | no | before and after pictures made by the real app, as pairs. Without views the page draws chips only |
| `more` | no | a whole number from 0: how many changes are not listed. See "Truncation" |
| `notCompared` | no | a list of the parts of the item the connector did not compare. Each entry is a short noun ("Macros", "Pivot caches") or `{ "name": "<short noun>", "detail": "<text>" }`, `name` a non-empty string and `detail` an optional string shown on hover. Drawn as one grey chip per noun. See "How the page draws `notCompared`" |
| `status` | no | the app could not show the item. See below |
| `drawnBy` | no | one line naming what drew the pictures: the app, its version, the system ("Spreadsheet app 16.89, macOS 15.2") |

`more` above 0, `notCompared`, and `status` each mean the page never says "nothing changed" for the step.

#### How the page draws `notCompared`
The page draws no sentence for a caveat. Each entry is one short grey chip in the step's grey line, showing the noun (`name`); hovering it shows the `detail`. Entries whose chip text is the same collapse into one chip whose hover lists each detail. A plain string longer than 40 characters is not a noun: the page draws it as a chip reading "Not compared" with the whole string on hover (this is how a v1 list and a connector that wrote sentences are drawn). Write short nouns, and put the explanation in `detail`.

### Status

| key | required | meaning |
| --- | --- | --- |
| `kind` | yes | `prompt` (the app stops at a question), `refused` (the app would not open it), `failed` (the app broke or gave no answer), `busy` (not ready; CoCheck asks again and owns the retry count) |
| `side` | no | `before` or `after`: the side the app could not show. Absent: both |
| `evidence` | no | the app's own words or dialog text, shown as it is |

### Change

| key | required | meaning |
| --- | --- | --- |
| `label` | yes | the address, in the item's own notation ("Summary!B2", "paragraph 7", "Slide 2 / Title 1", "lines 12-14"). Always drawn, small and grey |
| `name` | no | the noun the chip leads with ("Total sales"), copied from the item or the app (see "Names"). Absent: the label leads |
| `before`, `after` | no | the values, as short strings in the item's own notation. A side left out means the thing does not exist on that side; both left out means changed, values not given |
| `mark` | no | `added`, `removed`, `changed` or `moved`. Absent, it is derived: only `after` is added, only `before` is removed, anything else is changed. Write it only for `moved`, or for an add or remove that has no values |
| `kind` | no | one of the eleven kinds below. Absent: `content` |
| `count` | no | a whole number from 1: how many alike changes this one entry stands for (a value recalculated in 40 cells). Drawn as ×N. Absent: 1 |
| `causedBy` | no | the `id` of the change this one follows from (a recalculated total, renumbered items). A cause chain may not loop |
| `id` | no | needed only when another change's `causedBy` names it. Unique in the document |
| `boxes` | no | where the change sits on views |
| `refs` | no | other places the change reads or points at, as boxes on views. Drawn as outlines while the chip is hovered; a ref is never a change of its own |
| `error` | no | `after`, `before` or `both`: which side of the change is in a state the item's own app or toolchain reports as an error. Absent: neither side. See "Errors" |

### Errors

`error` reports a fact the format holds, never the connector's judgement. Set it only when the format's own machinery says the thing is an error: an error value a spreadsheet cell shows, a document field showing its app's own error text, a module the resolver cannot find, a test the runner marks failed, a config the program's parser or schema refuses, a notebook cell whose saved output is an error. Warnings, lint and "this looks wrong" are not errors.

- `after`: the change broke it (an error now, not before). The change opens; see "The page's rule".
- `before`: the change fixed it. `both`: it was already an error and still is. Neither changes what opens.
- An error the change did not touch is not a change, so it is not in the document.

The page marks every side named in `error` wherever that side's value is drawn: a red outline on the value and a red error glyph on the chip, with no words. A removed change has no `after` side, so its `error` can only be `before`; an added change has no `before` side, so its `error` can only be `after`.

Alike errors that spread from one cause (one error copied through 40 dependent places) go in one entry with `count`, so they open as one chip.

### Box

A box is used in `boxes` and in `refs`.

| key | required | meaning |
| --- | --- | --- |
| `view` | yes | the `id` of a view in `views` |
| `before`, `after` | at least one | the place on that side. On a picture: `{ "x", "y", "w", "h" }` in picture pixels (w and h above 0), or a list of them (lines of prose). On text: `[from, to]`, line numbers from 1. All boxes on one view use the same form |

A box with only one side marks something that exists only on that side; the page marks that side alone. On an added change a before-side box marks where it was inserted (on a removed change, an after-side box marks where it was); the page shows that place while the change is in focus. A box side must sit on a side the view has a picture for.

### View

| key | required | meaning |
| --- | --- | --- |
| `id` | yes | what boxes name. Unique in the document |
| `label` | no | the tab name ("Summary", "Page 2"). Views next to each other with the same label are one tab, read as pages; the page counts them |
| `before`, `after` | at least one | each side's picture: a path relative to the connector folder, or a `data:` URL. A PNG or JPEG is a picture; UTF-8 text is drawn by CoCheck as a text diff. `null` or left out: this side has no such page |

When CoCheck stores a document it moves each picture into its own store and rewrites the side to point there.

### Envelope

CoCheck writes `source` when it stores a document; a connector's answer never carries it.

| key | meaning |
| --- | --- |
| `source` | holds the two keys below |
| `name` | the connector's id |
| `nothingChanged` | copied from the connector's `hello`. The only licence for the page's "saved again, nothing changed" line |

## The eleven kinds

The kind gives the chip of a step with no pictures its icon and word; on a step with pictures the word shows only when the change has no values. It does not decide whether a chip opens, except `outward`.

| kind | for |
| --- | --- |
| `content` | values and text |
| `logic` | formulas, code, rules, validation, macros |
| `look` | formatting, styles, page setup |
| `layout` | position, order, size, shown or hidden, rows and pages inserted or removed |
| `link` | references, names, links to other data, dependencies |
| `access` | protection, permissions, sharing, the executable bit |
| `setting` | how the item behaves or computes: calculation mode, encoding, autosave |
| `note` | comments and notes |
| `info` | properties, metadata, author, timestamps |
| `outward` | an effect that left the item and cannot be taken back by undoing a file: a message sent, a payment made, a deploy, a published post |
| `other` | none of the above |

A new sort of change picks the nearest kind. The check accepts a kind it does not know (one from a later version of this spec), and the page draws it as `other`.

## The page's rule

The page decides what opens. A connector does not set it and cannot override it. The rule is the same for every format:

The first rule that matches decides:

1. **It breaks**: its `error` is `after`. It opens, as its own chip in the step's header row, whatever its `causedBy`, its kind or its boxes. A box it has is still marked. If it has `causedBy`, its chip carries the cause link glyph.
2. **Outward**: its kind is `outward`. It opens.
3. **Caused**: it has `causedBy`. It folds under the cause at the top of its chain and is counted there (a box it has on a picture is still marked, with its own number).
4. **Not seen**: it has no box on the document's views, or the connector said that every one of its boxes looks the same on both sides (v1 `looksSame`). It opens.
5. Everything else is visible on a picture, so it is marked on its box.

On a step with pictures the header row lists every marked change as well as the open ones, all numbered in page order (docs/timeline.md, "How a change is drawn").

The page draws the changes the connector listed. CoCheck does not look for others.

What does not open folds into one grey line per step, counted by kind (`+7 · 3 look · 2 layout · 2 info`), with `+N not listed` for `more` and the `notCompared` nouns. Folded is never hidden. A change that opened because it breaks is not counted in the grey line nor under its cause: it is drawn once, open.

Any side named in `error` is marked wherever its value is drawn, whichever rule placed the change.

CoCheck masks chip values that match its secret scan before they are stored or drawn.

## Truncation

`more` counts changes that are not listed. A listed change with `count` stands for that many changes, so they are not part of `more`.

A connector that sets `more` lists every change without a box, every `outward` change and every change with `error: "after"`; `more` counts only boxed changes that are not `outward` and do not break. A boxed change that looks the same on both sides opens too when its connector says so (`looksSame` in v1), so list it as well; the check cannot tell when one is missing.

What the check can tell:

- From the document alone, `more` above 0 with no views is refused: no unlisted change can have a box, so every one of them would open.
- With views, an unlisted change cannot be seen in the document, so the document alone cannot show the rule broken. A harness that holds the full list (for example, a connector run once without its cap) checks it with `checkListedBeforeMore(full, cut)`: every unboxed, `outward` or `error: "after"` change in the full list must be in the cut list (with the same values and `error`), and `more` must equal the changes left out.

## Names

`label` is the address and is always drawn. `name` is the noun and leads the chip when present.

- Copy, never compose. `name` is text that appears in the item or in the app's own interface, copied as it is: never a paraphrase, summary, translation or join of several labels.
- Parts of the item take the item's own name for them, by a link the item records: a defined name, a table column header, the heading a paragraph sits under, a slide title, a shape's name, a function or class name, a key. A connector may also use a label the item's layout ties to the address (the row's own label in a two-column summary) when its README states the rule.
- Settings take the app's own word for them ("Calculation", "Protect Sheet", "Permissions").
- When no rule fits, leave `name` out. The label leads.

## Examples

A spreadsheet: a cell edit, the total it changed, manual calculation, and a sheet's protection turned off.

```json
{
  "spec": "cocheck.changes/2",
  "drawnBy": "Spreadsheet app 16.89, macOS 15.2",
  "views": [
    { "id": "sum", "label": "Summary", "before": "before-summary.png", "after": "after-summary.png" },
    { "id": "data", "label": "Data", "before": "before-data.png", "after": "after-data.png" }
  ],
  "changes": [
    { "id": "c1", "label": "Data!C7", "name": "Sales", "before": "1,200", "after": "1,350",
      "boxes": [{ "view": "data", "before": { "x": 412, "y": 188, "w": 96, "h": 22 }, "after": { "x": 412, "y": 188, "w": 96, "h": 22 } }] },
    { "label": "Summary!B2", "name": "Total sales", "before": "48,210", "after": "48,360", "causedBy": "c1",
      "boxes": [{ "view": "sum", "before": { "x": 180, "y": 44, "w": 110, "h": 22 }, "after": { "x": 180, "y": 44, "w": 110, "h": 22 } }],
      "refs": [{ "view": "data", "after": { "x": 412, "y": 66, "w": 96, "h": 880 } }] },
    { "label": "Workbook", "name": "Calculation", "kind": "setting", "before": "Automatic", "after": "Manual" },
    { "label": "Data", "name": "Protect Sheet", "kind": "access", "before": "On", "after": "Off" }
  ]
}
```

Calculation and Protect Sheet have no box, so they come last in the header. The two cell changes are marked on their boxes; hovering the total outlines the column it adds up.

A script: three lines edited and the file made executable.

```json
{
  "spec": "cocheck.changes/2",
  "views": [{ "id": "t", "label": "deploy.sh", "before": "state/before.txt", "after": "state/after.txt" }],
  "changes": [
    { "label": "lines 12-14", "kind": "logic", "before": "rsync -a dist/ $HOST:/srv", "after": "rsync -a --delete dist/ $HOST:/srv",
      "boxes": [{ "view": "t", "before": [12, 12], "after": [12, 14] }] },
    { "label": "deploy.sh", "name": "Permissions", "kind": "access", "before": "rw-r--r--", "after": "rwxr-xr-x" }
  ]
}
```

A lockfile, with no pictures. Every change opens, so every change is listed; alike changes are one entry with `count`.

```json
{
  "spec": "cocheck.changes/2",
  "notCompared": ["Integrity hashes"],
  "changes": [
    { "label": "node_modules/left-pad", "name": "left-pad", "kind": "link", "after": "1.3.0" },
    { "label": "node_modules/request", "name": "request", "kind": "link", "before": "2.88.2" },
    { "label": "node_modules/*", "name": "resolved", "kind": "link", "mark": "changed", "count": 212 }
  ]
}
```

A source file whose import now names a module the compiler cannot find. It opens because it breaks, though it has a box.

```json
{
  "spec": "cocheck.changes/2",
  "views": [{ "id": "t", "label": "cart.ts", "before": "state/before.txt", "after": "state/after.txt" }],
  "changes": [
    { "label": "line 3", "kind": "link", "before": "import { pay } from \"./billing\"", "after": "import { pay } from \"./biling\"", "error": "after",
      "boxes": [{ "view": "t", "before": [3, 3], "after": [3, 3] }] }
  ]
}
```

A message sent by an agent. It opens because it is `outward`.

```json
{
  "spec": "cocheck.changes/2",
  "changes": [
    { "label": "Outbox", "name": "To", "kind": "outward", "mark": "added", "after": "team@example.com" }
  ]
}
```

The app stopped at a prompt on the after side.

```json
{
  "spec": "cocheck.changes/2",
  "status": { "kind": "prompt", "side": "after", "evidence": "This workbook contains links to one or more external sources that could be unsafe. [Update] [Don't Update]" },
  "views": [{ "id": "sum", "label": "Summary", "before": "before-summary.png" }],
  "changes": [
    { "label": "Workbook", "name": "External links", "kind": "link", "after": "[Prices.xlsx]Sheet1" }
  ]
}
```

## The check

`checkChangesV2` in the CoCheck source checks a document and names the field path of every problem. It refuses:

- a key not named here that does not start with `x-`, at any place, including the v1 keys `say`, `risk`, `aspect`, `caveats`, `pictures`, `text`, `lines`, `issues` and `private`;
- a mark or status kind outside its list, or a kind that is not a string;
- `mark: "added"` with only a `before` value, and `mark: "removed"` with only an `after` value;
- `error` outside `after`, `before` and `both`; `after` or `both` on a removed change, and `before` or `both` on an added change (the mark as written or derived);
- a box naming a view that does not exist, a box side on a view side with no picture, two anchor forms on one view, a line range on a PNG or JPEG side and a rect on a text side (known by a `.png`, `.jpg`, `.jpeg` or `.txt` ending, or a `data:image/` or `data:text/` URL), and a rect with no width or height;
- a `causedBy` that names no other change, or loops;
- `more` above 0 with no views;
- `source` in a connector's answer.

`cocheck connector test` checks a connector's answers by the v1 check, not this one.

## Reading v1 documents

CoCheck converts a `cocheck.changes/1` document to v2 each time it serves one to the page. The stored document stays v1. The converted document passes the check as a stored document. It maps:

| v1 | v2 |
| --- | --- |
| `aspect` | `kind` (`formula` becomes `logic`; the rest keep their name) |
| `kind` (open string) | dropped |
| `mark: "described"` | no mark (derived); `changed` when only one value is given |
| `pictures` | `views`: paired by `group` and `order`, else the same `label`, else by position. `src` becomes the side's picture; `absent` makes that side `null`; `grid` and `html` pictures and pictures without `src` are dropped with their boxes |
| picture `renderedBy` | `drawnBy` |
| picture `status` | `status` with `side`, when the document has none |
| `rect` | a rect on the box side of the picture's side; one change's boxes on one view merge into one box |
| `highlights` | with a `rect`: not in the document, served beside it as `highlights` (the changed words, marked inside the box). With no `rect`: a list of rects, as the box |
| `lines`, `range` | `[from, to]` (a range keeps its line only) |
| box `absent` | on an added change's before side or a removed change's after side, that side of the box (where it was inserted or deleted); elsewhere dropped |
| box `caption` | dropped: the chip carries the values |
| box `looksSame` | beside the document: a box whose every v1 box says it counts as looking the same on both sides, and its change opens (see the page's rule) |
| `cell` boxes | dropped |
| `refs` | `refs`, keeping only their boxes |
| `caveats` | `notCompared`, as written |
| `issues` | joined to the change labelled with its `where` (with no `where`, the change it sat on); with no such change, a change of its own, labelled by `where` (else the picture it sat on). Its `side` is named in the change's `error` (`both` when issues sit on both sides), except a side the change does not have |
| `text`, `lines`, `detail`, `say`, issue text | not in the document: shown on hover only. No value is read out of a sentence |
| `status` `hang`, `crash`, `unavailable` | `status` `failed` |
| `pendingRetry` | `status` `busy`, when there is no status |
| `more` (document and change) | `more`, summed |
| `parent` | `causedBy`. In list order, a `causedBy` (from `parent` or written as v1 `causedBy`) that would close a loop with those kept before it is dropped on the change that closes it |
| `private` | `x-private`; its `count` above 1 becomes `count`; its `name`, a string that is not blank, becomes `name` (v1 has no key for the noun, so a v1 connector that knows the item's or app's own name for a change puts it there) |
| `source` `by`, `level` | dropped |
| picture `width`, `height`, `unchanged`, `changed`, `reflowed`, `hidden`, `note`, `page`, `pageCount`, `rows`, `cols`; change `unplaced` | dropped: CoCheck computes them, or the page never drew them |
