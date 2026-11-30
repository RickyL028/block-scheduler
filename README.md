# Block Scheduler

A weekly timetable of time **blocks** for Obsidian. Blocks can be dragged to any time or day, but they never disappear: a block's full length still has to be done. If a block's time passes and it isn't marked done, it becomes **missed** and stays visible until you move it to a new slot or mark it done. Blocks in **auto-done** categories (Light, Class and Recovery by default) are the exception: once their time is over they count as done.

There are no dashboards or legend, just the timetable. Statistics are recorded quietly in the background (see [Statistics](#statistics)) but never shown.

## Install

1. Build it (see below), or take `main.js`, `manifest.json` and `styles.css` from a build.
2. Copy those three files into `<vault>/.obsidian/plugins/block-scheduler/`.
3. In Obsidian, go to **Settings → Community plugins**, reload the list, and enable **Block Scheduler**.

Open it from the ribbon (calendar-clock icon) or with the command **Open Block Scheduler**.

## Develop

Requires Node 20 or later.

```bash
npm install
npm run dev      # rebuilds main.js on every save (watch mode)
npm test         # vitest: scheduling logic, Week A/B, routine instances
npm run build    # type-check + production build
npm run lint     # eslint with Obsidian's plugin rules
```

**Hot reload:** install the [Hot Reload](https://github.com/pjeby/hot-reload) plugin (for example through BRAT), and keep this folder inside `<vault>/.obsidian/plugins/`. The `.hotreload` file in this folder tells Hot Reload to reload the plugin whenever `npm run dev` rewrites `main.js` or `styles.css`. To develop outside the vault, symlink this folder to `<vault>/.obsidian/plugins/block-scheduler`.

`npm run lint` reports three warnings on purpose:

- The command name contains the plugin name, because it is named "Open Block Scheduler" as specified.
- The settings tab uses the classic `display()` API. That keeps it working before Obsidian 1.13 and lets it host the class-cycle grid. The trade-off is that its settings don't show up in Obsidian's settings search.

## Using it

| Do this | To |
| --- | --- |
| Drag a block | Move it (snaps to 15 minutes). **Esc** cancels. |
| Double-click a block | Toggle done (completing it plays a short animation) |
| Right-click a block | Edit, Mark done/undone, Split, Move back, Delete |
| Drag on empty space | Create a block of that length |
| Drag a chip from **Unplaced** | Give it a slot |
| Click the week title | Jump to today |
| Click **Edit** | Turn edit mode on or off |

Commands: **Open Block Scheduler**, **New block**, **Toggle edit mode**, **Go to today**, **Next week**, **Previous week**.

A title is optional. An untitled block shows its category name, for example *Deep*.

### Edit mode

Edit mode is for laying out a week quickly. While it's on:

| Do this | To |
| --- | --- |
| Drag a category from the palette onto the grid | Add a 1h untitled **weekly routine** of that category: it repeats on that weekday every week (Week A and Week B), from that day on |
| Click a category in the palette | Open the editor for a weekly routine with that category picked |
| Drag on empty space | Open the editor for a weekly routine of that length |
| Drag a block's bottom edge | Change its length (snaps to 15 minutes). On a routine, this changes every occurrence. |
| Drag a routine | Re-plan the routine itself: it starts at the new time from now on, and dropping it on another weekday moves that weekday (in both weeks). No ghost is left. |
| Drag a one-time block | Re-plan it, like changing its date or time in the editor, so no ghost is left |
| Double-click a block | Open the editor |
| Hover a block and click **×** | Delete a one-time block, or remove a routine from that weekday (the routine is deleted with its last day) |

Classes can be dragged, stretched and removed in edit mode too. Outside edit mode they stay fixed. A routine that runs on several weekdays shares one start time and length, so changing one of its days changes them all, and you get a notice when that happens.

### Block types

- **One-time:** a date and an optional start time. With no start time the block goes into the **Unplaced** strip above the grid. The strip only appears when it has something in it.
- **Routine:** repeats on chosen days of a 14-day cycle (Week A Mon–Sun, Week B Mon–Sun) at a default start time. Each date is its own instance, so moving, completing, splitting or deleting one occurrence never affects the others. A new routine starts on the day you create it, so it doesn't fill past weeks with missed blocks.
- **Class:** a routine in the built-in *Class* category, edited under **Settings → Class cycle**. Classes are fixed: they can't be dragged and are never missed. Once a class is over it shows as done.

### Auto-done categories

Each category has an **Auto-done** switch under **Settings → Categories**. It's on for Light, Class and Recovery by default. Blocks in an auto-done category are never missed: once their time is over, they count as done. You can still double-click one to mark it done early. Classes are always auto-done.

### States

| State | Looks like |
| --- | --- |
| Upcoming | Solid category colour, dark text |
| In progress | Solid colour with a light inner ring and a glow |
| Done | Grey, a check mark, and the title crossed out |
| Missed | Faded category colour with an outline, and a red alert icon |
| Moved | A dashed grey ghost at the original slot, labelled `Title → Thu`; the block itself shows at its new time |

Classes are drawn as see-through diagonal stripes in the class colour, and the stripes turn grey once the class is over. Every block's title and time are centred.

A **drag** counts as a move and leaves a ghost: always when the day changes, and on the same day only when the old and new slots don't overlap. **Changing the date or time in the editor** re-plans the block instead, so no ghost is left. Dropping an Unplaced block onto the grid also counts as planning it.

### Must finish by

Each block has a deadline, counted from its *original* date: **Same day**, **End of week**, or **Before next occurrence** (routines only: the start of the routine's next instance).

- A missed block stays at its slot, flagged as missed.
- Until its deadline, a block missed in an earlier week also shows in the strip above the grid, so you can drag it into the current week.
- After the deadline it stays flagged as missed in its own week. Nothing is ever deleted automatically.
- Moving a block past its deadline is allowed. You just get a notice.

### Splitting

With **Allow splitting into pieces of at least 30m** turned on, right-click offers **Split**. It cuts the block into two blocks whose lengths add up to the original, for example 1h 30m → 45m + 45m. The second piece starts where the first ends, so you can drag it somewhere else. Splitting a routine instance turns that one occurrence into two one-time pieces, and they keep the routine's deadline.

## Statistics

The plugin keeps a history of what you do and how each day went, in case you want statistics later. Nothing in the plugin reads or shows it.

It lives in **`stats.jsonl`** in the plugin folder (`<vault>/.obsidian/plugins/block-scheduler/stats.jsonl`). The file is created with the first record. Each line is one JSON object, and lines are only ever added, never changed. You can read it with any JSON Lines tool, for example `jq`, pandas (`pd.read_json(path, lines=True)`), or a short script. Deleting the file just starts a fresh history.

Recording starts on the day this feature was installed; earlier days aren't backfilled. Times use the same conventions as `data.json`: local `YYYY-MM-DD` dates and minutes since midnight. `at` and `recordedAt` are ISO timestamps in UTC.

There are two kinds of line.

**`event`**: written the moment you change a block.

```json
{"type":"event","at":"2026-10-27T22:15:03.120Z","local":{"date":"2026-10-28","minute":555},"action":"done",
 "block":{"id":"mvq1…","kind":"routine","date":"2026-10-28","title":"Deep","categoryId":"deep","duration":60,"slot":{"date":"2026-10-28","start":540}}}
```

| Field | Meaning |
| --- | --- |
| `action` | `create`, `edit`, `done`, `undone`, `move`, `move-back`, `replan` (edit-mode drag), `resize`, `split`, `skip` (delete one occurrence), `delete` (a one-time block or a whole routine), `remove-weekday` |
| `block` | The block **before** the change (for `create` and `edit`: after it). `kind` is `one-time`, `routine` or `class`. `date` is set for a routine occurrence (its original date) and missing for a whole routine. `slot` is where it sat: `null` when unplaced, or for a whole routine. `title` falls back to the category name. |
| `to` | `move` / `replan`: where it was dropped |
| `length` | `resize`: the new length in minutes (`block.duration` is the old one) |
| `weekday` | `remove-weekday`: 0 = Mon … 6 = Sun |

Changes made in **Settings** (categories, class cycle ×) aren't logged as events, but their effect still shows up in the day records.

**`day`**: written once a day has ended, the first time the plugin runs after midnight. It's checked on startup and every 10 minutes. If Obsidian was closed for a while, the missed days are all written at once, up to 400 of them.

```json
{"type":"day","date":"2026-10-27","week":"A","recordedAt":"2026-10-27T13:05:00.000Z",
 "blocks":[{"id":"…","kind":"one-time","title":"Essay","categoryId":"deep","duration":90,
            "slot":{"date":"2026-10-27","start":540},"state":"done","markedDone":true,"autoDone":false}, …]}
```

Each entry in `blocks` has the same fields as an event's `block`, plus:

| Field | Meaning |
| --- | --- |
| `state` | `done` or `missed` for blocks that sat on that day. `moved` for a block planned that day but dragged to another slot, with `movedTo` saying where. `upcoming` only for an unplaced block whose day hasn't passed. |
| `markedDone` | You marked it done, as opposed to it counting as done because it's auto-done (Light, Class, Recovery…) |
| `autoDone` | It's in an auto-done category, or is a class |
| `movedFrom` | Its planned slot, when it was dragged here from elsewhere |

Things to keep in mind when you analyse it:

- **Don't double count moved blocks.** A block moved from Monday to Wednesday shows as `moved` in Monday's record and with its real outcome in Wednesday's. Skip `moved` entries when you add up time.
- **A day is a snapshot from when it was written.** If you later complete or move a missed block, the day record doesn't change, but the event log has the change.
- **Duplicates are possible.** If the vault syncs between two devices that both run the plugin, the same day can be written twice. Keep the latest `recordedAt` for each `date`.

Example: minutes done per category last week, with `jq`:

```bash
jq -s '[.[] | select(.type=="day" and .date>="2026-10-26" and .date<="2026-11-01") | .blocks[]
        | select(.state=="done")] | group_by(.categoryId) | map({(.[0].categoryId): (map(.duration)|add)}) | add' stats.jsonl
```

## Code layout

```
src/
  main.ts                plugin lifecycle: store, view, ribbon, commands, settings tab, stats.jsonl
  constants.ts           view id, defaults, grid metrics
  store.ts               SchedulerStore: loadData/saveData, mutations, change events, stats logging
  model/                 pure TypeScript, no 'obsidian' imports (unit-tested)
    types.ts             data model
    dates.ts             YYYY-MM-DD and minutes helpers (DST-safe), formatting, parsing
    cycle.ts             Week A/B, cycle index, routine instance generation, override keys
    schedule.ts          resolveBlocks(): the "minutes can't vanish" rule
    mutations.ts         move / done / split / skip / delete / editor drafts
    migrate.ts           schema versioning and defaults
    layout.ts            side-by-side lanes for overlapping blocks
    stats.ts             stats records: events and day outcomes (written to stats.jsonl)
  ui/
    view.ts              the timetable ItemView
    drag.ts              pointer gestures: move, place, create, Esc
    block-modal.ts       block editor and confirm dialog
    settings-tab.ts      hours, Week A date, categories, class cycle
tests/                   vitest specs
```

### Data

Everything is stored in `data.json` through `loadData`/`saveData`:

```ts
{
  version: 3,
  settings:   { weekAStart: "2026-10-26", dayStartHour: 7, dayEndHour: 23 },
  categories: [{ id, name, color, autoDone }],
  routines:   [{ id, title, categoryId, duration, start, days: [0..13], finishBy, allowSplit, from? }],
  blocks:     [{ id, title, categoryId, duration, date, start | null, moved | null, done, finishBy, allowSplit, anchor?, routineId? }],
  overrides:  { "<routineId>:<YYYY-MM-DD>": { moved?, done?, skipped?, split? } },
  statsThrough: "2026-10-27"   // last day written to stats.jsonl
}
```

Times are minutes since midnight. `days` uses 0–6 for Week A Mon–Sun and 7–13 for Week B. Week A/B for a date is `floor(days since weekAStart / 7) mod 2`. When the shape changes, bump `SCHEMA_VERSION` in `constants.ts` and add a step to `model/migrate.ts`.
