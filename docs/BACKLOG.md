# 🛠️ Engineering backlog

Granular fixes, tech-debt, and ops tasks. **Internal — not community-facing.**
The public plan lives in [`ROADMAP.md`](../ROADMAP.md), which posts to the
`#roadmap` Discord channel once merged to `main`; keep raw bug detail and
dashboard-only steps here so that stays clean. (This file has its own pinned
post in the private `#backlog` channel, on the same merge-to-`main` trigger.) Move items to **Done** as they land (or promote user-facing
ones to the roadmap).

Active milestone, task assignments, ownership boundaries and merge order live in
[`docs/PM-BOARD.md`](PM-BOARD.md) (not Discord-synced). This file stays the
long-lived engineering backlog; the board holds short-lived execution state.

### The task-contract floor covers a pattern's own root (FAB-60)

A `dir/**` entry does not cover its own root — `covers('.git/**', '.git')` is false and so is the reverse — so a contract naming `.git`, `.agent/tasks` or `.claude/hooks` in ordinary `allowed_paths` used to be refused by nothing: not `npm run verify:tasks`, not `contractSecurityViolations`, not the resolved floor loop, and the scope test then matched it exactly and **allowed the write**. In a git worktree `.git` is a regular file holding a gitdir pointer, and `/parallel` uses worktrees, so it was a real write rather than a curiosity.

Closed in one change across the three modules that refuse a tier — `tools/verify-task-contracts.mjs`, `.claude/hooks/task-scope-policy.mjs` and `tools/review-protocol.mjs` — through `isSubtreeRoot`, asked directly where a concrete path is judged and folded into `reachesTier` where a contract entry is. `covers()` itself is unchanged: its semantics are right, it is at parity between the two modules, and widening it would grant more rather than less.

A second shape went the same way: a path hanging BELOW an exact floor file (`.agent/roles.json/sub`, or the same path spelled `.../sub/**`) is related to `.agent/roles.json` by neither predicate, so a contract could name it and the guard said allow — the write failed only with ENOTDIR from the kernel, which is the tree refusing rather than the floor. `hangsBelow` asks it structurally now, in `reachesTier` and as its own branch in each of the four `decide()` loops.

**Still nameable, deliberately:** an entry naming an *ancestor* of a tier root (`.agent`, above `.agent/tasks/**`). It buys one directory path and nothing beneath it — pinned by a spec that drives a non-floor descendant, since a floor one would be refused by the tier before the scope test is reached and would prove nothing. Whether writing that directory then fails is an observation about the tree, not something the guard enforces, and `docs/AUTOMATION-AUTHORITY.md` records it on that footing.

### The vocabulary integrity gate (FAB-36)

`check-vocabulary-integrity.mjs` + `vocabularyIntegrity.mjs` + `data/vocabulary-integrity-baseline.json`, dispatched as **Actions → Content utilities → `vocab-integrity`** (compare-only) and **`vocab-integrity-accept`** (writes the baseline, refuses to run on `main`). Read-only against the database; it repairs nothing.

**THE CORPUS IS THE CURRICULUM.** `vocabulary` is not a curated table: `dict_add_to_deck` (`20260719130000`) inserts a row for any dictionary word a learner saves — `level null, sort_order 0`, no `audio_path`, and a meaning that falls back to the headword when CC-CEDICT has no definition — and Dictionary, the story reader and the reader core all call it. Measuring those as curriculum debt would red the gate on ordinary use (one save grows `no-audio`) and could red the HARD tier on CC-CEDICT content nobody here can fix. So every content check reads rows **with a level**, and the level-null rows get one check of their own. All three level-null rows in production today have the SHAPE of a dictionary save (`sort_order 0`), which is what the check tests and all it can establish. It is not their provenance: `docs/VOCAB-INGESTION.md` calls the same three ingestion orphans, and two of them carry ready `tts_audio` rows that `dict_add_to_deck` never writes.

**Ten HARD checks** — all clean in production as of 2026-09-07, measured before the tier was assigned. Any violation fails the run: blank or untrimmed `word`/`reading`/`reading_plain`/`meaning`; a placeholder gloss or one that just repeats the word; two curriculum rows sharing a `word`; a level-null row shadowing a curriculum row for the same word (a learner cannot cause it — `dict_add_to_deck` reuses an existing active row, `order by level nulls last` — but `seed-vocab.mjs` dedupes with `.eq('level', level)` and cannot see a level-null row, so a reseed can); a `level` outside 1-9; a level-null row whose shape is not that of a dictionary save (`sort_order <> 0`), which is how a curriculum row that lost its level is caught rather than silently dropping out of the corpus; `u:` or `v` in `reading` (the ASCII transliteration `20260724120000` removed); a syllable count that does not match the character count, allowing erhua; a card pointing at no vocabulary row at all; a `tts_audio` row marked `ready` with no `storage_path`.

Two of those ten cannot currently fire, and it is worth knowing which: `card-orphan` is a tautology while `cards.vocab_id` keeps its foreign key, and `level-range` is one while `vocabulary_level_check` holds. They stay because a floor that rests on a constraint should notice the constraint going away.

**Nine DIRECTIONAL checks** — real debt, counted against the committed baseline. Shrinking is free, growing fails: stale `reading_plain` (`20260907030000` repairs them, and it is on the `claude/fab-36-reading-plain-drift` branch rather than in this one), words with no playable audio (the great majority of HSK 3-6 — a paid TTS run; see the 🟡 白 data-defect entry further down for why that number contradicts two older statements and which one is right), `tts_audio` rows whose word is gone, glosses carrying a truncated cross-reference (needs a Chinese reader), numeric tones in `reading`, and the four signs of a card that teaches the wrong thing (HD-AUD-006): a capitalised reading on a word that is not a name, a sense that is only a surname or a cross-reference, a meaning cut off inside a parenthesis, and an example that does not contain its word. The last four reach zero when `20261224150000` is applied; run `vocab-integrity-accept` after it so they stay there. The counts are whatever `data/vocabulary-integrity-baseline.json` holds; do not restate them here, because a restated number goes stale silently.

**Before the reseed, deactivate the level-null 白 — otherwise it is excluded from the curriculum forever.** `data/hsk-curriculum-bands.json` puts 白 at HSK 5, no built word list carries it, and production holds it only as a level-null row. It is tempting to read that as a collision waiting to happen; it is the opposite. `build-hsk-vocab.mjs`'s dedupe (`existingWords()`) selects `word` filtered by language, system and `is_active` and **not** by level, so the active level-null 白 is in the exclude set, `buildLevelRows` skips it, and the rebuild in `docs/VOCAB-INGESTION.md` step 2 leaves 白 out of `data/hsk5.json` — after which step 5 inserts nothing and 白 never becomes a curriculum row. That is precisely the failure the active-only filter was written to prevent ("so a deactivated word can be re-seeded rather than being excluded forever by a row the app no longer shows"), reappearing through a row that has no level rather than no `is_active`. So: `is_active = false` on the level-null row (§7.1 — never a delete) BEFORE the rebuild, not as part of the reseed and not after it — and only once step 1 has landed. 白 is one of the `forms[0]` casualties: its first form is *"surname Bai"*, which `isDegenerateMeaning` rejects, so a rebuild without the `hskEntryToRow` fix produces no 白 for a second, independent reason. Deactivate, rebuild without step 1, and the row simply does not appear — and its absence says nothing about whether the deactivation took, because the degenerate `forms[0]` alone is enough to keep it out. `docs/VOCAB-INGESTION.md` currently lists those three orphan rows as out of scope for the reseed; this is the one that is not.

Two scoping decisions worth not re-deriving: **card-orphan and tts-orphan read every vocabulary id**, not the chinese/hsk_3 slice — a learner's other-track card is not a broken reference, and §7.1 deactivates rather than deletes, so scoping them to the active corpus would make the sanctioned repair (`is_active = false`) grow the count and red the gate. And the **`u:`/`v` check reads `reading` only**: two rows still carry `u:` in `reading_plain`, which the directional drift check already counts. Both are asserted, not left to the comment.

The **answer-key comparison is deliberately stricter than the app's grader**: it ignores space, apostrophe and case, where `lenientPinyin` also ignores digits, `v`/`ü` and punctuation including `:`. Being stricter can only over-report drift, never miss it. It over-reports at least the two `hulu:e` rows, and by two further mechanisms the module's own comment sets out: `normalizePinyin` drops every combining mark (so it folds `ǹ`→`n` where the table does not) and folds `v` as well as `ü`. Which rows make up that count is not settled by that — it is settled by the dry run — so "at least", not "exactly".

The script refuses to run at all if the corpus comes back empty. A checker that fetched nothing reports every check clean, which in a log is indistinguishable from a pass.

### Two branches add the same two toast icons

`src/Toasts.jsx` maps a toast's `kind` to an icon and falls back to `Award` for
anything it does not know, so an unmapped kind arrives wearing an achievement
medal. Two branches noticed this independently and added the identical
`info: Info, warn: TriangleAlert` entries: `claude/fab-30-honest-import-results`
(the "we couldn't add your earlier words" apology) and
`claude/fab-26-narrow-client-grants` (the dictionary limit toasts). Whichever
merges second will conflict on that one line, and either side of the conflict is
the right resolution.

Noted here rather than in a comment in `Toasts.jsx`: a branch name in shipped
source is stale the moment either branch merges, and nobody deletes it.

### A word-list import that fails halfway reports as if nothing landed

`seedClaim` writes in batches of 500 and throws on the first failure, so a claim
larger than one batch can leave rows written and still show "Could not save.
Please try again." (`src/KnownWords.jsx`). Retrying is safe — the upsert ignores
duplicates — but it then honestly reports those rows as already in the deck,
which reads as if the first attempt did nothing.

The error now carries `insertedBeforeFailure` so a caller can say something
truer; nothing consumes it yet, because the useful message ("N of M saved, try
again for the rest") is a copy decision rather than a code one. Recorded so the
next person does not have to rediscover which half of the claim landed.

### The client-bundle guards match text, so prose can trip them

`src/tts/serverOnly.test.js` scans raw source for tokens that must not be
imported into a browser-reachable file — `'node:'`, `migration/legacyClaim`, a
credential name. It does not distinguish code from comments, so a file that
merely *writes about* one of those paths fails a check about what the bundle
contains. That happened once in this session: a comment in `knowledgeState.js`
naming where the historical claim rows came from made that file a "violation".

**Left as-is deliberately, and the comment was reworded instead.** Stripping
comments first is only correct with a real lexer: a naive pass gets `/*` inside
a line comment, or `//` inside a template or regex literal, wrong — and getting
it wrong deletes real code from the scanned text, so a genuine violating import
would pass. A guard about credentials reaching the bundle should not become an
approximation to accommodate prose. If the false positives ever become common,
the fix is a parser (the repo already has one — the Vite/OXC toolchain), not a
regex.

### Every roadmap item is cut at its first em-dash before it reaches Discord

`.github/scripts/roadmap-render.mjs` does `item.replace(/ — [\s\S]*$/, '')` and
explains it as "This is why ROADMAP.md items are written `**Title.** —
description`: the em-dash is the cut point."

**`ROADMAP.md` is not written that way and has not been for a long time.** Its
items are paragraphs of prose that use em-dashes mid-sentence, so the renderer
cuts most of them somewhere arbitrary. That is usually just a truncation; it is
worse than that whenever the first half describes a problem and the second half
describes the fix, because the pinned public `#roadmap` message then announces
the bug and stops. Check what an item actually publishes as before merging one:

```
node -e "const l=require('fs').readFileSync('ROADMAP.md','utf8').split('\n').find(x=>x.startsWith('- [x] **Your title'));console.log(l.replace(/ — [\s\S]*$/,''))"
```

Two ways out, neither taken yet: rewrite the renderer to keep the whole item
(the cap is on item count, not length, so length is not the reason), or move the
cut to a marker that cannot occur mid-sentence. Until then, write anything
load-bearing before the first em-dash.


### Reading a red check: CI is authoritative, a sandbox is not

Three kinds of red look identical in a terminal and mean completely different
things. Classify before you debug:

1. **A GitHub CI failure is real.** `check` (lint + unit + build) and
   `playwright` on a PR are the authority. Fix the code.
2. **A Playwright failure inside a remote Claude sandbox is usually the
   environment** — timing or font rasterisation, not behaviour. See the section
   directly below. **A snapshot diff produced against CI baselines on different
   font rendering is not a regression**, and app code must never be changed to
   make sandbox-only pixels match.
3. **The two `Workers Builds` checks are dead and not fixable from this repo** —
   see the Cloudflare entry under *Auth / email / hosting*. They fail in zero
   seconds because there is no wrangler config here, and there must not be one:
   adding it would turn every push to `main` into an automatic Worker deploy of
   a backend that ships by hand. The fix is two dashboard clicks outside this
   repo. **Do not spend a session trying to make them green from application or
   CI code.**

### Playwright in a remote sandbox is slower than the 30s default allows

A remote Claude session runs the e2e suite against a cold Vite dev server on a
shared container. Individual navigations that take ~1s on the GitHub runner take
10–15s here, so any spec doing several `page.goto`s inside one test blows the
30s default timeout and fails as a *timeout*, not an assertion — which reads
exactly like a product regression and is not one.

Observed 2026-08-15 on the release-integration branch: `home-v3-geometry.spec.js`
(three navigations per test) failed 6/6, and `home.spec.js`'s back-navigation
test failed 3/3, at the default timeout. Both passed **7/7 and 8/8** with
`--timeout=180000`, and both were green on GitHub CI for the same commit.

- **Do not raise the timeout in `playwright.config.js`.** CI passes at 30s;
  raising it globally would hide a real slowdown from the runner that matters.
  Pass `--timeout` on the command line in a sandbox instead.
- **`visual.spec.js` cannot pass here at all.** Its baselines are captured on
  the CI runner image (see the config comment); sandbox font rasterisation
  differs by ~5% of pixels against a 2% threshold. Two specs — `landing mobile`
  and `trust pages privacy desktop` — fail locally by design. CI is the only
  authority for those.
- Before calling a local e2e failure a regression, re-run it with a raised
  timeout and check the same test on GitHub CI.

### An art-fetch commit lands without CI (know it before you merge)

`manhua-art-fetch` commits the panels it downloads back to the branch, using the
workflow's own `GITHUB_TOKEN`. **GitHub does not trigger workflows for a push
made with that token** — deliberately, so a workflow cannot loop by pushing. So
the commit at the head of a manhua PR is routinely one that `ci.yml` and
`e2e.yml` never saw, and the PR's check list will look thin rather than red.

Two consequences worth carrying:

- Do not read "no failing checks" as "CI passed" on one of these PRs. Look at
  which commit the checks are attached to.
- To get a real run, push one more commit yourself (any real change on top), or
  verify the exact tree locally with lint + test + build before merging. The
  art-fetch commit only adds `.webp` files, so the risk is low — but "low" is
  not the same as "checked", and this project has already shipped blank panels
  once by assuming.

### The SPA rewrite makes a missing file look like a 200 (fixed, but know it)

`vercel.json` rewrites `/(.*)` → `/index.html`. That is what makes deep links
work on refresh, and it also means **a request for a file that does not exist
returns 200 with the app shell, not 404.** Two things were built on the wrong
assumption before this was understood:

- `public/sw.js` cached that HTML under the asset's URL (cache-first stores
  anything `ok`), so an image that shipped late stayed broken on every device
  that had asked for it early. Fixed in v7: `isShellHtml` refuses to store it and
  drops an existing poisoned hit, and the version bump clears the old caches.
- `publish-manhua.mjs`'s art preflight checked `res.ok` only, so it would have
  passed on every missing panel. It now requires `content-type: image/*`.

**Anything else that probes for a file's existence over HTTP has the same trap.**
Check the content type, not the status.

## Database
- [x] **`20260906120000_grade_card_rejects_stale_replay.sql` — APPLIED 2026-10-27 (FAB-28 finding 3).** `grade_card` applies `p_updates` as absolute values under `coalesce(...)` with no ordering guard, so a stale offline grade overwrites a newer one and **`reps` can go down**. Sequence, all ordinary use: Monday the phone grades offline (`reps 4 → 5`) and the op sits in the outbox; Tuesday the web grades the same card (`reps 5 → 6`); Wednesday the phone reconnects and replays Monday's op, putting the row back to `reps 5` with Monday's `stability` and `due_at`. The `client_op_id` de-dupe does not help — a stale op is not a replay, it has never been applied.

  **The ordering key is `reps`, not `last_review`, and that matters.** A first draft compared `last_review`, which is stamped by the *device* clock — and `20260822160000` already ruled that two timestamps from two clock domains must not be ordered by the database. It fails both ways: a slow phone clock makes the guard discard a genuinely newer grade (while still writing its review-log row, so the log count then exceeds `reps` — the same disagreement, inverted), and a fast one lets the stale write land anyway. `reps` is not a clock: `srs.schedule()` increments the row the client read, so a newer grade always carries `existing + 1`. The guard also lives inside the `UPDATE`'s own `WHERE` and the `ON CONFLICT DO UPDATE`'s `WHERE`, not in a separate `SELECT` first, so a grade committing concurrently cannot slip between a check and a write.

  **Applied 2026-10-27, after a local run against a replica of production.** The replica was built from the live catalog (the `cards`, `review_logs` and `daily_activity` columns, constraints, indexes and triggers, and `grade_card` verbatim from `pg_get_functiondef`) on a throwaway PostgreSQL 16, and the same nine scenarios ran before and after the migration. Before, a stale op took a card from `reps 6` to `reps 5`, restored its old stability and due date, wrote a review log and overwrote the day's count; a stale op without a card id took `reps 7` to `reps 1`. After, both are refused with `stale: true`, no log and the day count untouched, while a genuine next grade, an op-id replay, a brand-new card, a first calibration grade on a claim, a call carrying no `reps` (fail-open), another user's card (`Card not found`) and an anonymous caller (no execute) all behave as before. Applying it twice is a no-op. Verified on production afterwards: the live definition carries the guard and returns `stale`, there is one `grade_card`, `authenticated` can execute it and `anon` cannot. Live multi-connection concurrency was not exercised; the guard's single-statement placement is what covers it.

  **What it does NOT close.** Four client paths write `cards` scheduler columns without going through `grade_card` — `src/Study.jsx`'s undo (which writes the client's pre-grade snapshot straight over whatever the server holds), `src/Study.jsx`'s `resetCard`, `src/Test.jsx`, and `src/CreativeMode.jsx`. "`reps` can go down" is therefore narrowed by this migration, not eliminated. Separate work.

  `resetCard` interacts with the guard rather than merely sitting beside it: it writes `reps 0`, so after a reset an outbox op carrying `reps 5` satisfies `5 > 0` and is **admitted as newer**, resurrecting the pre-reset scheduler state with the guard's blessing. PR #241's reset outbox drop is what closes that, by deleting those ops when the reset happens. The guard cannot: `reps` is not monotonic across a reset, and nothing in the row records that one occurred.

  **The guard is only half in the database.** A refused write comes back with `stale: true`, and `gradeCardWrite` surfaces it while keeping `ok: true` — the op is settled and must not be retried, but the caller's local card is behind the server's. Four things in `Study.jsx` had to stop treating it as an applied grade, and each is its own way of undoing the guard:

  - it no longer **reinserts** the card into the queue carrying state the server declined, so the next grade is not computed from a state that exists nowhere;
  - it no longer offers **undo**, which writes the pre-grade snapshot to `cards` with a bare `UPDATE` that `grade_card` never sees — one tap would have restored exactly what the guard refused, offered at the moment the learner is most likely to press it;
  - it no longer commits the day counts. Study sends **absolute** counts (`mode: 'set'`), so committing them would have put the refused card into the number the *next* successful grade writes, undoing `not v_stale` one statement later;
  - it rolls back the **recap tally**, which runs before the write and feeds `qualifiesForReward`.

  The notice has its own channel rather than `setSaveError`. That one renders the fatal "your progress is not being saved … run the migration SQL in your Supabase SQL Editor" banner — false here (progress *is* saving; one superseded answer was not), never cleared because nothing sets it back to null, and it tells a store-app learner to open a database console.

  **An op the server can never apply now leaves the outbox.** Narrowing `isMissingRpc` was right, but on its own it stranded a `Card not found` op forever: it used to classify as a missing RPC, fall to the legacy path, match zero rows without error and be deleted. `isUnreplayable` makes that drop deliberate and narrow — SQLSTATE P0001 with that message only — because otherwise `pendingWrites()` never reaches zero and the sync pill reads "Syncing 1 saved review…" on every mount, forever. A transient failure (serialization, RLS, network) is still left in place; a spec pins both directions.

  **`isMissingRpc` had to be narrowed for any of this to hold.** `grade_card` raises `'Card not found'` for an op naming a row that is gone — an undo of a new card, or a language reset, leaves exactly such an op in the outbox — and `isMissingRpc` matched a bare `'not found'`. That classified a deliberate application error as "the RPC isn't deployed", latched `rpcUnavailable` for the whole page load, and dropped every later grade to the legacy path: a bare `UPDATE` with no guard at all. One deleted card disabled this migration's entire guarantee until reload.

  **Blast radius, before applying.** Nothing here repairs rows already damaged by past stale replays, and the superseded state is not recoverable. This counts the accounts affected:

  ```sql
  select c.user_id, count(*) as cards_with_more_logs_than_reps
  from public.cards c
  where (select count(*) from public.review_logs l where l.card_id = c.id) > c.reps
  group by c.user_id order by 2 desc;
  ```
- [x] **HSK 3-6 vocabulary audio was unreachable in production — `20260921000000_repair_hsk3_6_audio_paths.sql` APPLIED 2026-09-21, and 1,168 words got their audio back.** Before it, measured live: **4,491 of the 4,498** active HSK 3-6 words carry an `audio_path` pointing at an object that does not exist. Only 7 resolve. HSK 1 and 2 are fine — 497 of 497 resolve.

  **The recordings exist.** 1,871 of them, across `level_3`..`level_6`, under the level directory and index of an OLDER word list: `audio_path` is written as `level_<current level>/<current sort_order>_<slug>.mp3`, so the re-seed and re-levelling (`docs/VOCAB-INGESTION.md`) left every path naming a file nobody ever wrote. The directories say it outright — `level_3` holds 457 files and only **72** of them belong to a word that is at level 3 today; `level_6` holds 465 and 259 do.

  **It is worse than a silent speaker.** `src/Listen.jsx:19` builds its question pool with `pool.filter(v => v.audio_path)` — a NON-NULL test, not a reachable one — so the listening exercise keeps choosing these words and then plays nothing. `src/ttsAudio.js:105` falls back to the same column for every level with no `tts_audio` row, which is all of HSK 3-6 (25 rows between the four levels, against 4,498 words).

  **The repair splits three ways, and only the first is safe to automate.** **1,168** words can be re-pointed by the pinyin slug in the filename, and the migration takes only those where the slug is unique on BOTH sides — one file in the whole tree, one active word in the whole course. **796** more have a candidate file whose slug is shared; they are left alone deliberately, because attaching another word's recording to a card is worse than attaching none — a learner cannot hear that a clip is the wrong word, so the card teaches the error with the app's authority behind it. Resolving those needs the word→file mapping from the original generation run (not in this repo) or regeneration. **2,502** have no candidate file at all and need a paid TTS run.

  **Idempotent, and it cannot take working audio away**, by the same clause: it only writes a row whose current path resolves to nothing, so after it runs those rows resolve and a second run matches nothing. Levels 1-2 are excluded as targets but their FILES are candidates (the re-levelling moved words both ways), and their words count in the uniqueness test, so a level-5 word can never be handed the clip a level-1 homophone is using. `audioPathRepair.test.mjs` pins the two HAVINGs, the unscoped word side, and the dead-path guard; mutation-tested — each of the three plausible "simplifications" fails its own spec.

  **Verified after applying, against the live bucket rather than the row count.** HSK 3-6 words whose `audio_path` resolves to a real object went from **7 to 1,175** — exactly the 1,168 predicted, no more and no less. Re-running the statement now changes **0** rows, which is the idempotence claim proved rather than asserted. HSK 1-2 are untouched and still resolve 497 of 497, so nothing was taken away to pay for this. Spot-checked end to end: 世界 → `level_3/012_shijie.mp3`, 了解 → `level_4/005_liaojie.mp3`, 兴趣 → `level_4/164_xingqu.mp3`, 冰箱 → `level_4/485_bingxiang.mp3`, 丢 → `level_5/055_diu.mp3` — note how many crossed a level boundary, which is the re-levelling this repair undoes.

  **3,323 HSK 3-6 words are still silent**, and that number is the honest headline: 796 whose candidate clip's pinyin is shared and which must not be guessed at, and 2,502 with no recording at all. The second group needs a paid TTS run; the first needs the original generation run's word→file mapping, or regeneration alongside it.

  **Not fixed here:** the missing guard. Nothing in `vocabularyIntegrity.mjs` checks that an `audio_path` resolves, which is why this survived a word-list re-seed unnoticed; and `Listen.jsx` should pick on reachability rather than non-null. Both are follow-ups, neither belongs in a data repair.

- [x] **The 3,323 dead HSK 3-6 audio paths are nulled, Listen and Tones only ask about words they can play, and the gate now refuses a dead path — `20261028090000_null_unreachable_audio_paths.sql` — APPLIED 2026-10-28 (FAB-64, FAB-65).** Measured after: 0 active Chinese words with a dead path (was 3,323); 3,323 rows in the backup table; reachable paths per level unchanged at L1 300, L2 197, L3 70, L4 293, L5 500, L6 312; no non-Chinese row touched; `anon` and `authenticated` cannot read the backup. Every screen read a non-null `audio_path` as playable, so after the repair above 3,323 active words (L3 383, L4 636, L5 995, L6 1,309; HSK 1-2 none) still claimed audio they did not have: Listen and Tones played silence and marked the learner wrong, and Speaking, the chat missions and the story reader never reached their speech fallback, which runs only on an empty path or an error.

  The migration nulls exactly the paths with no object behind them, Chinese only, after copying each value to `vocabulary_unreachable_audio_path` (RLS on, no client grants) so it is one `UPDATE … FROM` to undo. It is safe for future recordings because they land in `tts_audio` through `tts-generate.mjs`, which never reads this column. The one generator that does, `generate-audio.mjs`, skips a null path, and it is run only for HSK 1-2, where nothing was nulled. Do NOT point it at HSK 3-6 expecting it to fill these words: it would skip every one. FAB-66 is the run that records them.

  Listen and Tones no longer read the column themselves. `src/listenQuiz.js` decides playability through `flashcardAudio(v).word` — a generated clip first, then the stored file, the same answer the flashcards give — so a word voiced only through `tts_audio` counts, and a word with nothing to play never becomes a question. Distractors stay drawn from the whole level, because they are read, not heard. Below four playable words the screen says the level has too little audio instead of showing a silent card.

  The integrity gate gains a HARD check, `audio-path-resolves`: any non-null path naming no stored file fails the run. It is hard rather than directional because the count is now zero, so any dead path is a new one; a NULL path is not a violation (that is `no-audio`'s directional count). The gate already listed the bucket, so this needed no new credential. `no-audio`'s count is unchanged by the nulling, because it already required the file to exist.

  Still open, and recorded rather than widened into this change: `prefetch.js`, Speaking, the chat missions and the story reader still read `audio_path` directly instead of `flashcardAudio`, so they ignore a word voiced only through `tts_audio`. After the nulling they are correct for every word that has a stored file and fall back to device speech for the rest, which is the right behaviour today and becomes a gap only once FAB-66 records words into `tts_audio`.

- [ ] **NEEDS THE SUPABASE DASHBOARD — `pg_net` is reachable by `anon`, and no migration can close it (FAB-26 finding 1).** `pg_net`'s twelve `net.*` functions carry Postgres's default function ACL, which grants EXECUTE to **PUBLIC**, so `anon` and `authenticated` both have it. Verified live: `has_schema_privilege('anon','net','USAGE')` and `has_function_privilege('anon', net.http_post, 'EXECUTE')` are both **true**, and `proacl` on every `net.*` function is NULL. Anyone who reaches one makes *the database* issue arbitrary outbound HTTP — an SSRF primitive inside Supabase's network. The only thing stopping it today is that PostgREST does not expose the `net` schema, which is a **config value, not a grant**.

  **A migration was written for this and then deleted, because it could not have worked.** The catalog settles it: `net`'s schema, all twelve functions and the `pg_net` extension are owned by **`supabase_admin`**; `net`'s `nspacl` is `{supabase_admin=UC/supabase_admin, =U/supabase_admin, postgres=U/supabase_admin, anon=U/supabase_admin, …}` — every grant made *by* `supabase_admin`, none carrying a grant option; and the `postgres` role a migration applies as is not a superuser and `pg_has_role('postgres','supabase_admin','MEMBER')` is **false**. A `REVOKE` issued by a role that is neither the grantor nor a member of it does not error in Postgres — it emits `WARNING: no privileges could be revoked` and returns success. The migration would have applied cleanly, been ticked off, and changed nothing: precisely the "no-op that looked like a fix" its own header warned about, arrived at by a different route.

  **What actually closes it**, in order of preference: disable the `pg_net` extension from the Supabase dashboard (Database → Extensions), which runs as `supabase_admin` and removes the schema and functions outright — `pg_net` is unused here, `20260825120000` removed its only `public` consumer, no trigger on `feedback` remains, no `public` function references `net.http`, and there is no `supabase_functions` schema at all, so Database Webhooks are not enabled and nothing else reaches it through the PUBLIC grant. Failing that, a support request to revoke as `supabase_admin`. Either way, **also confirm from the dashboard that PostgREST's exposed-schema list excludes `net`** — that setting is the entire current mitigation and it is not visible from the MCP surface.

- [x] **APPLIED 2026-09-14 — `20260907001000_scope_story_children_to_published.sql` (FAB-26 finding 2).** `stories` was correctly scoped to `is_published`; three sibling tables never joined back to it. `story_utterances` and `story_questions` were `USING (true)` for authenticated (115 utterances and 45 questions of unpublished stories, `correct_index` included), and `tts_audio` was readable by **anon** at `status = 'ready'` — so an unauthenticated caller holding the publishable key read the text of unreleased chapters via `source_text`. 33 of 295 stories are unpublished. An embargo boundary, not a privacy one, and it was live right up until this was applied.

  **Verified as `anon` and as a non-admin `authenticated` role, not by reading the policy text back.** Anon now sees **0** `source_type = 'story_utterance'` rows in `tts_audio`, down from 230, and all 9,506 vocabulary clips — so the signed-out pronunciation surface is untouched. A non-admin signed-in user sees 5,931 of 6,046 utterances and 678 of 723 questions: exactly the published-only sets, with the 115 and the 45 gone. The policy enumeration this entry asks for below returns **eight** SELECT policies across the four tables — the predicted six plus this migration's two admin escapes, no strays.

  **The storage half of the worry is answered, and the answer is better than feared.** `anon` cannot enumerate the public `audio` bucket: `storage.objects` carries no SELECT policy for `bucket_id = 'audio'` at all (its only three policies are for `dojo-attachments`), and a real `set local role anon` count over that bucket returns 0. So hiding the `tts_audio` row hides a path that cannot be discovered by listing. An exact, already-known path stays fetchable because the bucket is public by design — a different and much smaller problem than enumeration, and not one this migration claimed to solve.

  **On staging, check the SIGNED-OUT path first.** The reader flows are the ones the analysis is most confident about: every client read of the child tables is `.eq('story_id', story.id)` where the story already came from an `is_published = true` query, `src/tts/**` runs under the service key which bypasses RLS, and `admins can read all tts_audio` is untouched — the migration now adds the same admin escape to `story_utterances` and `story_questions`, which had none. The anonymous path is still the one to watch, but not for that reason any more: the anon `tts_audio` policy is now `status = 'ready' and source_type = 'vocabulary'` with **no subquery at all**. An earlier draft gave it a published-story branch, which was dead by construction (anon holds no SELECT policy on `story_utterances` or `stories`) and made the anon read depend on `anon` keeping table-level SELECT on two tables — a plan-time dependency whose failure is silent. That branch is gone; the predicate is equivalent today and fails closed tomorrow. **After applying, enumerate the policies.** Permissive policies OR together, so a policy created outside this migration keeps the leak open silently and dropping by name cannot see it. `select tablename, policyname, roles, cmd from pg_policies where schemaname='public' and tablename in ('stories','story_utterances','story_questions','tts_audio')` should return exactly six SELECT policies — which is what it returns today (checked 2026-09-07): one on `stories`, one each on the two child tables, and three on `tts_audio` (anon, authenticated, admins). Anything else is a stray, and the count should be seven and eight as this migration's two admin escapes land. Related and worth knowing: `stories`' own policy is committed in `supabase/schema.sql` rather than in any migration, so `grep`ping `supabase/migrations/` for it finds nothing and it is easy to mistake for dashboard-created.

  **So: signed out, confirm vocabulary audio still resolves through `tts_audio` and not the fallback.** And check the other anonymous route this does not touch: the clips themselves live in the **public** `audio` bucket (`20260808160000`), so hiding the `tts_audio` row hides the path, not the object — confirm `anon` cannot LIST `storage.objects` for that bucket, or an unreleased chapter's clips stay enumerable and the mitigation is partial. Vocabulary audio is excluded from the scoping by a whitelist (`source_type = 'vocabulary'`), not a blacklist, so a future third `source_type` fails closed.

  **Nothing here has been run anywhere.** `anonSurfaceMigrations.test.mjs` is structural and says so: it holds the migration to re-creating every policy it drops, to keeping vocabulary audio readable through a whitelist, to giving each scoped table an admin escape, and to reaching `stories.is_published` in the **three** policies that should (the fourth, anon, is asserted to reach nothing). Mutation-tested. The rest of FAB-26's findings still need their own work — findings 3 and 7 are on `claude/fab-26-narrow-client-grants`; see the Linear issue.

- [ ] **`tts_pronunciation_overrides` has the same shape of leak, deferred.** It is `authenticated … using (true)` (`20260722140000`), and its `source_text` is documented as "the context the correction came from". Whether that ever holds unpublished story text is **unverified**: every override this repo writes is word-level (`src/tts/sources.js`), so the leak is possible by the column's stated purpose rather than demonstrated. Worth checking the live rows before deciding it matters. Outside FAB-26 findings 1 and 2, and scoping it needs a join the table does not currently support (no `story_id`/`source_id`), so it was considered and left rather than half-fixed alongside the three tables above.

- [x] **`20260730090000_manhua_presentation_rename.sql` — APPLIED (verified 2026-08-03: constraint is the final `('paced','chat','scene','manhua')` form, 8 rows on `manhua`, 0 on `manga`).** The `presentationOf` alias in `src/readerMode.js` and the `LEGACY_PROGRESS_PREFIX` fallback in `src/manhuaProgress.js` are now deletable per the plan below — though the IndexedDB fallback is cheap insurance for devices that saved positions under the old key and is fine to keep a while longer. Original entry: Retags the fourth presentation `'manga'` → `'manhua'` (Chinese word for the form; the Japanese one was a slip). Idempotent: it widens `stories_presentation_check` to accept both spellings, UPDATEs the one row, then narrows the constraint to `'manhua'` alone. **Order does not matter** — `presentationOf` in `src/readerMode.js` aliases the old tag to the new one, so the app deploy and this migration can land in either order without the live episode dropping to a plain paced story in between. Once it is applied everywhere, that alias and the `LEGACY_PROGRESS_PREFIX` fallback in `src/manhuaProgress.js` (which reads reading positions saved under the old `manga:` IndexedDB key) can both be deleted.
- [x] **APPLIED 2026-07-28 — `20260728210000_fix_language_reset_missing_writing_stats.sql`.** "Reset HSK 3.0 progress" failed outright with `relation "public.writing_stats" does not exist`, so a language's progress could not be cleared. Root cause was the §10 classic: `20260605224500_add_writing_stats.sql` sat in the repo unapplied while the reset RPC that deletes from that table was applied. It cost more than the reset — `src/Writing.jsx` reads and upserts `writing_stats` on every writing answer, so writing practice was discarding its results. The fix creates the table idempotently AND guards the RPC's delete with `to_regclass`, so a missing optional table can never abort a reset again. Applied through the dashboard SQL editor (the sandbox's MCP write gate was unreachable that session). **Worth a check when convenient:** reset a language from Profile and confirm it completes, and that a writing answer now persists across a reload.

- [ ] 🟡 **Data defect: the vocabulary row `白` (bái) has `level = null`.**
  `id 77d6738b-e7f8-4608-aad0-f16404bfb291`, language `chinese`, system `hsk_3`,
  `is_active = true` — with **no `audio_path`, no Azure `tts_audio` row, and no
  `example_sentence`.** ~~It is the only Chinese vocabulary row in the database
  with no playable audio of any kind.~~ **That last sentence was wrong, and building the
  vocabulary integrity gate is what caught it.** 4,471 of the 4,998 active
  Chinese rows have no playable clip: only 504 have a file at their own
  `audio_path`, and 23 more have a ready `tts_audio` row. That measurement is
  over ALL active Chinese rows, which is wider than the gate's own corpus — the
  gate reads the 4,995 with a level, so it excludes the three level-null rows,
  among them 白 itself, this entry's subject. Only one of those three lacks a
  clip (白; the other two have a ready `tts_audio` row), so on 2026-09-07 the
  gate's `no-audio` came out one lower than the 4,471 here — not three lower.
  The ACCEPTED count is whatever `data/vocabulary-integrity-baseline.json` holds; a compare-only run may measure fewer, which passes as `shrank` without anyone editing that file. HSK 1 and 2 are
  complete (300/300 and 197/197); above them almost nothing resolves. The 2,369
  objects that DO sit under `chinese/hsk_3/` are numbered for a superseded word
  list — level 3 holds 457 files against 453 rows and exactly **2** of them are
  at a path a current row points to. Spot-checked: `001_ba.mp3` and
  `002_bei.mp3` exist, `003_wei.mp3` does not. What is special about 白 is that
  it has no `audio_path` at all, which is a different defect from the 4,471.

  This also settles `docs/TTS-RELICENSE-DRY-RUN.md`'s "4,473 rows whose ONLY
  audio is legacy Google": that measured rows with no AZURE clip, and the legacy
  Google files it assumed were behind them are not at the paths those rows name.
  Surfaced 2026-08-15 while scoping the Azure S0 re-licensing migration, and
  **deliberately kept out of it** — that migration re-renders existing audio
  under a paid tier; this row has none to re-render, so voicing it would be new
  content generation smuggled into a licensing fix.
  A null level is the more interesting half: level gates study sets, so the row
  is effectively unreachable by any learner. Decide whether it should carry a
  level (and then get audio + an example sentence) or be deactivated
  (`is_active = false` — never deleted, §7.1). **Do not repair as part of any
  audio run.**

- [ ] 🔵 **"Add to my due list" is a dead control on a prior-knowledge claim.** `src/Writing.jsx` now correctly refuses to nudge an unverified claim — its `due_at` is the calibration spread date, not a review date — but the button still renders and stays enabled, and clicking it produces no state change and no message. Better than the false green confirmation it used to show, and reachable: `studiedWords` keeps any level vocabulary with a card row, so claimed words do enter writing practice. The fix is not offering the control for a claim (or offering "check this word now" instead, which is what the learner actually wants); that is a UI decision on a screen this change did not otherwise touch.

- [ ] 🔵 **`src/Analyzer.jsx` classifies a prior-knowledge claim as `learning`.** Its card query selects `vocab_id, is_easy, state` and feeds those rows to `calculateStoryReadability` → `wordStatus` → `isPriorKnown` (`storyReading.js`), which reads `prior_known_at` and `reps` — neither of which is fetched, so the predicate is always false and a claim reads as an ordinary started card. Pre-existing and identical on `main`. `knowledgeState.PRIOR_KNOWLEDGE_COLUMNS` now exists for exactly this and does not yet reach here; `Study.jsx` and `Stories.jsx` spell the two columns literally, which works but drifts the same way. Third instance of this defect class in the repo, after `Test.jsx` (#240) and `Writing.jsx` (#243).
- [ ] 🟡 **Existing `reps` / `review_logs` drift from the old level-test write, unrepaired.** Before PR #240 the level test wrote `reps`, `stability` and `last_review` straight to `cards` with no `review_logs` row. Production carries the result: **61 cards with `reps >= 1` and no log at all, and 104 where `reps` exceeds the log count** (measured 2026-09-07). New drift is stopped — every wrong answer now goes through `grade_card`, which writes the row and the log in one statement — but nothing repairs the existing rows, and they have no owner.

  It is not cosmetic: `reps` is §7.3b's "a human graded this word", and `isLearned`, `isMastered` and the level-test gate all rest on it, so those cards read as better known than the history supports. The repair pattern already exists in this repo — `src/migration/legacyClaim*` did the same job for the prior-knowledge rows. Decide whether to backfill the missing logs (they cannot be reconstructed — the grade and the date are gone) or to leave `reps` as the record and note the gap.

- [ ] 🔵 **`review_logs` has no source tag, so one number counts two different things.** A level-test wrong answer and a study review are indistinguishable in the table, and Profile's *Review accuracy* reads both. Level tests write only their WRONG answers (a correct one reschedules nothing), so a test attempt can only push retention down and that day's review count up — up to 30 rows of `grade = 0` from one attempt. `docs/METRICS.md` documents the asymmetry. Closing it means a `source` column on `review_logs` and a metric split; dropping the log instead is not an option, because that is exactly the `reps`-without-history defect above.
- [x] **`20260907030000_repair_reading_plain_drift.sql` — APPLIED 2026-09-12.** Verified after the run: the predicate matches zero rows, the ten repaired values are 胖 `pang`, 厂 `chang`, 约 `yue`, 合 `he`, 广 `guang`, 藏 `cang`, 追 `zhui`, 圈 `quan`, 忽略 `hulue`, 策略 `celue`, and the hand-curated HSK 1 keys (`ni hao`, `Zhongguo`, `nu'er`) are untouched. FAB-36. Repairs ten `reading_plain` values left behind when `20260724120000_fix_hsk3_6_readings.sql` (applied 2026-08-03, "All 54 rows corrected in prod" per the entry further down this file) corrected `reading` on 54 rows. `reading_plain` is an **answer key** — the flashcard's typed mode (`src/typedAnswer.js`) and the Writing screen (`src/writingMatch.js`) both grade against it — so until 2026-09-12 eight of the ten accepted the *wrong* pinyin: typing **"han"** for 厂, "yan" for 广, "dui" for 追, "yao" for 约, "ge" for 合, "juan" for 圈, "pan" for 胖, "zang" for 藏. The other two (忽略, 策略) carried the ASCII `hulu:e` form and never mis-graded, because `lenientPinyin` strips `:` from both sides.

  **It is not a progression-gate hole, and an earlier version of this entry said it was.** The level test is four-option multiple choice over word and meaning (`src/Test.jsx`) and never reads `reading_plain`; `checkAnswer` in `src/testLogic.js`, which does, has no caller in the app today. The defect teaches wrong pronunciation on the words being practised — that is enough — but it unlocks nothing. The spec pins the level test's independence so the claim cannot drift back.

  The other two (忽略 `hulu:e`, 策略 `celu:e`) do **not** mis-grade — `lenientPinyin` strips `:` along with its other punctuation, so they accept the same inputs either way. They are repaired for consistency and for a clean integrity check, and the distinction is asserted rather than glossed over.

  **Order does not matter**; it depends on no other pending migration and no app change. Idempotent and self-limiting: it updates only rows that disagree, so re-running touches none. Verified against live data before writing and again after review — measured 2026-09-07, the predicate matches exactly ten rows, all of them active. Two of the 54 corrected readings look like they should qualify (转, 战略) and do not, for one reason only: **neither word is in `vocabulary` today** — queried by word 2026-09-07, both return no row in any language or system, so the predicate has nothing to match. *Why* they are absent is not established, and two drafts of this line got it wrong in opposite directions: "the corpus was reseeded" is denied by `docs/VOCAB-INGESTION.md`, and "never existed" is denied by `data/hsk3-vocab-snapshot.json`, which is a **production dump** (`docs/PM-BOARD.md`, 2026-07-24) and carries `["转","zhuǎi"]`. So that row existed in July and does not now. `src/authoredStories.test.js` records that only 50 of the snapshot's 457 older-HSK-3-draft words survive in the current level; reconciling that with §7.1 is provenance work and is out of scope for this migration, which touches neither word.

  **The column has two conventions, and a first draft would have destroyed one.** Recomputing a canonical "lowercase, no spaces, no apostrophes" form would have rewritten **21** rows, eleven of them correct: the hand-curated HSK 1 rows keep spaces (你好 "ni hao", 打电话 "da dianhua"), capitals (中国 "Zhongguo", 汉语 "Hanyu") or an apostrophe (女儿 "nu'er"), while the bulk-imported rows carry the squashed form. Both are valid answer keys because `lenientPinyin` strips all three from both sides. The comparison ignores space, apostrophe and case — the three that never change an answer key — and no more: `lenientPinyin` also ignores `:`, and folding that here would drop 忽略 and 策略 out of scope. The value written takes `reading`'s own shape — its spacing and case, tones removed — which is a statement about `reading` and not about the row's previous `reading_plain`. Three guards keep it from writing a bad key: a NULL `reading` is skipped; so is any row whose fold comes out with a non-ASCII character still in it; and so is any row whose fold has no LETTER left in it, which covers the empty reading, the whitespace-only one and every value (`'`, `·`, `-`, `.`, a bare tone digit) that would leave a key both graders reduce to `''` and drop.

- [ ] 🔴 **Vocabulary content defects above HSK 2 — see FAB-36 for the full audit.** Headline figures, measured live 2026-09-07: **4,471 of 4,998** active Chinese words have no playable audio at all (levels 1–2 complete, levels 3–6 essentially none — the bucket's objects for those levels belong to a superseded word list); roughly **36 rows** whose `meaning` still describes the reading `20260724120000_fix_hsk3_6_readings.sql` discarded (胖 glossed "healthy; at ease", 成功 glossed as a town in Taitung County, 现代 as "Hyundai"); **36** meanings carrying a Chinese cross-reference truncated to its last character, which is present verbatim in `data/hsk3.json`–`hsk6.json` and so happened upstream of this repo; **7,416** `tts_audio` rows pointing at vocabulary ids that no longer exist. Almost none of it is reachable through the level-gated study set today, because the whole user base is at HSK 1–2 and that band is clean — but the gate is the level, not the row: `dict_add_to_deck` reuses the existing curriculum row by word, so any of these rows a learner saves from the dictionary is theirs to study at once. On the ten `reading_plain` rows that was counted rather than assumed on 2026-09-07: no card points at any of them. A store release is what makes the rest of it real.

- [ ] 🔵 **The production artifact's baked Supabase key is still a console check.** `tools/verify-public-bundle.mjs`'s `privileged-jwt` rule decodes every JWT in the bundle and fails on any role other than `anon`, and it runs in `verify:pr` and now in `verify:native` too — but it cannot answer "which key is baked into the PRODUCTION build". Two reasons, both structural: CI builds with **no `VITE_SUPABASE_*` set at all** (`.github/workflows/ci.yml` says so in its own comment), so the artifact scanned in CI carries no Supabase key and the rule iterates zero tokens; and the build that does carry the key is Vercel's, which runs `DOJO_PUBLIC_BUILD=1 npm run build` and never invokes the guard.

  What the rule genuinely catches with no env at all is a privileged key **hardcoded in source** — pasted into a constant or a fallback, which is the leak that has actually happened here (the `devTools.js` email incident). A key arriving through a `VITE_`-named variable (CLAUDE.md §7.4's other prohibition) is caught only in a build that had that variable set, which by the paragraph above is not the CI build. That is worth having, and the guard's own comment now says this rather than implying the stronger claim.

  Closing it properly means either giving CI a dummy `VITE_SUPABASE_ANON_KEY` (which proves nothing about production) or running the guard against the deployed artifact — a Vercel post-build step or a scheduled fetch-and-scan. Until then, decoding the production key remains a manual check before a release.

- [ ] 🔵 **ESLint does not cover `tools/*.mjs`.** `eslint.config.js` matches `**/*.{js,jsx}`, `tools/**/*.js` and root-level `*.mjs` — none of which reach the eighteen `.mjs` files under `tools/`, including the four verifiers `verify:pr` and `verify:native` depend on. So "zero lint errors" says nothing about them, and each new one arrives unlinted. Adding `tools/**/*.mjs` to the Node-globals block is one line; the work is fixing whatever it then reports across files nobody has linted yet, which is why it is a task and not a drive-by.

- [x] **One `ease_factor` write survived in SQL rather than in `src/` — FIXED AND APPLIED 2026-09-14.** `dict_add_to_deck` (`20260719130000_flashcard_anything.sql:89`, APPLIED) inserts the column explicitly, and it is reached from client code on every dictionary add-to-deck: `src/dictSearch.js:76` → `Dictionary.jsx`, `StoryReaderImmersive.jsx`, `useStoryReaderCore.js` and thence every story reader. So pressing "add to deck" still writes the dead column even though the literal is gone from the button's own file.

  Effect is nil — 2.5 is the column's own default — so this is a truthfulness problem, not a data one. **Fixed by `20260907010000_cap_dict_add_to_deck.sql`, applied 2026-09-14**, which rewrote the function without it. Verified against the live catalog rather than the file: `pg_get_functiondef` for `dict_add_to_deck` contained `ease_factor` in the minute before applying and does not contain it now. No hand-written `ease_factor` write survives anywhere in SQL.

  `legacyColumnGuard.test.mjs` scans `src/` only and says so in its header. Extending it to migrations needs the "last definition wins" treatment `knowledgeState.test.js` uses for `cards_prior_source_check`, and would fail until that migration merges — worth doing after it does, not before.

- [x] **`20260907020000_bound_analytics_event_rows.sql` — APPLIED 2026-09-14.**
  FAB-26 finding 5. Bounds every client-supplied column on `analytics_events`
  (`name`, `session_id`, `language`, `app_version`, `level`, and `props` to a
  jsonb object of at most 2 KB), and reinstates the insert policy with two added
  clauses: an anonymous row must name a `session_id`, and no row may be dated
  more than a day into the future. **Order does not matter** — it depends on no
  other pending migration and nothing in the app changes with it.
  Validated against live data before it was written: over all 6,157 rows the
  longest `name` was 25 characters, the longest `props` 157, and there were zero
  null `session_id`s, zero future-dated rows and zero non-object `props`.
  **Re-measured immediately before applying, because this entry said to:** 6,532
  rows by then, the same two maxima, and still zero rows violating any of the
  six bounds — so it applied without rejecting or rewriting anything.
  **Proved after applying by attempting the inserts, not by reading the policy
  back.** As `anon`: a 100 KB `props` is refused by
  `analytics_events_props_bounded` (23514); a row dated two years ahead and a row
  carrying neither `user_id` nor `session_id` are both refused by the policy
  (42501); and an ordinary `landing_viewed` with a session id and a past
  timestamp is still accepted, which is the case that matters — the pre-signup
  funnel keeps working. The table is unchanged at 6,532 rows; the one accepted
  probe was rolled back.
  **What it deliberately does NOT do:** close the `user_id is null` limb. That
  limb is what makes the pre-signup funnel measurable, and 23 distinct event
  names have arrived through it — including ones fired by signed-in clients in
  the window before `setAnalyticsContext()` supplies the user id. Closing it, or
  narrowing it to a name allowlist, would drop real events **in silence**,
  because `track()` swallows every insert outcome by design. `docs/METRICS.md`
  now names exactly which dashboard numbers an anonymous inserter can move and
  which they cannot.
  **Still open after it, and not fixable in SQL:** insert *volume*. A caller
  rotating `session_id` cannot be rate-limited from inside RLS — session ids are
  client-generated, so a per-session cap is theatre. The two real levers are
  Supabase-side rate limiting on the REST endpoint (*dashboard*) and a retention
  prune of old anonymous rows (a scheduled job, not a migration). Neither has
  been set up.


## Auth / email / hosting
- [ ] **Custom SMTP — LIVE TEST PENDING.** Configured 2026-07-18: Brevo is the sending provider; `hanzi-dojo.com` shows **Authenticated** in Brevo (DKIM `brevo1/brevo2._domainkey`, `brevo-code` TXT, DMARC `p=none` — all added in Cloudflare DNS, the authoritative nameserver; Vercel only hosts). Supabase custom SMTP wired to `smtp-relay.brevo.com:587`, sender `no-reply@hanzi-dojo.com`. **Still to verify:** send a real magic-link/sign-up to an external inbox and confirm it (a) arrives (not spam) and (b) shows From `no-reply@hanzi-dojo.com`. Brevo "Branding" (the `em`/`img.em`/`r.em` CNAMEs) shows *Not branded* — optional, tracking-link cosmetics only, doesn't block sending.
- [ ] **Auth URL config** — set Site URL = `https://hanzi-dojo.com` and add redirect allowlist `https://hanzi-dojo.com/**` + `http://localhost:5173/**`. Fixes the login redirect that jumps to the raw github.io host. *(dashboard)*
- [ ] **Google sign-in shows the Supabase URL — OWNER DECISION 2026-08-07: do the FREE fix only (part 1); the custom domain is deliberately deferred.** So `bvqvturqupbggxaeihvi.supabase.co` stays the OAuth callback domain, and **every provider must be configured against it** — Apple's Services ID return URL included. Revisiting later is not just a toggle: it means re-editing the Apple Services ID, re-verifying the domain with Apple, and updating Google's authorized redirect URI, so treat this as settled unless there's a reason to pay the ~$10/mo add-on (Supabase org is on Pro, which makes the add-on available but does not include it). Original entry: the Google consent screen reads "continue to `bvqvturqupbggxaeihvi.supabase.co`" because that's Supabase's OAuth **callback** domain. NOT a code bug (`src/Auth.jsx` already sets `redirectTo` = the app origin). Two-part dashboard fix: **(1)** Google Cloud Console → APIs & Services → OAuth consent screen → set **App name** "Hanzi Dojo" + logo + authorized domain `hanzi-dojo.com`, then publish/verify → Google names the app "Hanzi Dojo" instead of the project ref (biggest visible win, free). **(2)** To remove the `…supabase.co` "continue to" line entirely, set up a **Supabase Custom Domain** (`auth.hanzi-dojo.com` — Pro add-on + a CNAME in Cloudflare), then add the new `https://auth.hanzi-dojo.com/auth/v1/callback` as an authorized redirect URI on the Google OAuth client. Re-test the full Google flow after. *(dashboard + DNS)*
- [ ] **Turn off the retired GitHub Pages site** — repo Settings → Pages → Source → None. The deploy workflow is already removed; this disables the last-built site.
- [ ] **🔴 Two Cloudflare Workers projects fail CI on every commit — ONE-TIME DASHBOARD CLICK, confirmed not fixable in code (2026-07-31).** The two red checks are named `Workers Builds: hanzi-dojo` and `Workers Builds: hanzidojo`; they are check runs posted by the **Cloudflare Workers and Pages GitHub App**, one per Worker service that has a Workers Builds git integration pointed at this repo. Verified on PR #175: both completed as `failure` with `started_at == completed_at` (a **zero-second** build) and an empty `output.text` — the signature of a build that dies before it starts, because there is **no wrangler config in the repo at all** (`wrangler.toml` / `.jsonc` / `.json` — none, and none in git history) and no deploy script. A full grep of the repo finds **nothing Cloudflare-related in CI**: no workflow, no config, no secret, so there is nothing here to delete and no repo-side switch to flip. `docs/DEPLOY.md` §Cloudflare is explicit that Cloudflare is **DNS only, not hosting** — Vercel builds and serves (`vercel.json`, production tracks `main`) — and that `worker/index.js` is deployed by hand. **Do not "fix" this by adding a wrangler config:** that would turn every push to `main` into an automatic Worker deploy of a backend that ships manually on purpose. The fix, both halves outside this repo: **(1)** Cloudflare dashboard → Workers & Pages → open `hanzi-dojo`, then `hanzidojo` → **Settings → Build** → disconnect the GitHub repository (do **both**; one alone leaves the other red), or delete the Worker services if the standalone `*.chatgpt.site` build is retired; **(2)** equivalently/bluntly, repo Settings → GitHub Apps → *Cloudflare Workers and Pages* → Configure → drop `Hanzi-dojo` from the app's repo access. Neither is merge-blocking today (`main` is unprotected, so these were never required checks) — the cost is noise that trains everyone to ignore red. Now more clearly vestigial: Dojo HQ runs on Supabase, so `worker/index.js` only serves that standalone build. *(dashboard)*

Already shipped (code side): `signUp` now sends `emailRedirectTo`; hardcoded github.io links replaced with `BRAND_URL`; app consolidated on Vercel (base `/`).

## Data safety
- [ ] 🔴 **`20260822180000_scheduler_state_requires_observation.sql` is READY TO APPLY and is NOT APPLIED — and one admin tool will break when it is.** *(FAB-26 finding 6, measured live 2026-09-07.)*

  The migration is the last step of the prior-knowledge rollout and its header says **apply this last**, because when it was written production held 594 rows in exactly the shape it forbids. **That blocker is gone.** Across all 1,899 cards today: **0** rows in `learning`/`relearning`/`review` with `reps < 1`, and **0** rows in `new` with `reps >= 1`. Confirmed absent from the database: `pg_constraint` on `public.cards` carries `cards_prior_claim_has_source`, `cards_prior_source_check`, `cards_state_check`, `cards_unverified_claim_is_inert` and `cards_verified_requires_claim`, and no `cards_scheduler_state_requires_observation`. It would apply cleanly now.

  **Before applying it, fix `devTools.js`.** `learningCardRow` (`src/devTools.js:29`) writes `state: 'learning'` with **no `reps` key**, and the column defaults to 0 — so the admin "start all as learning" tool writes precisely the shape the constraint forbids and will start failing the moment it is applied. Its sibling `masteredCardRow` sets `reps` explicitly, which is why this reads as an oversight rather than intent. Deciding what it *should* write is a judgement about a tool that cannot be exercised outside an admin account: `state: 'new'` is honest but is no longer "learning", and a fabricated `reps` is a §7.3b violation. Not decided here.

  **What applying it buys, stated exactly.** It enforces `state ∈ (learning, relearning, review) ⟹ reps >= 1`, which makes the legacy seed shape — weeks of asserted stability behind zero observations — unrepresentable, including for old store builds, which matters because there is no minimum-version gate anywhere. It does **not** stop a learner writing `state: 'review', reps: 50, stability: 999` straight through PostgREST: `reps >= 1`, so the constraint passes.

- [ ] 🟡 **Mastery is client-honoured, not server-enforced — the full write surface, mapped.** *(FAB-26 finding 6.)* `users can update own cards` permits a direct PostgREST UPDATE of every scheduler column, so `grade_card` is a convenience rather than a gate. Closing that needs a `BEFORE UPDATE` trigger keyed on `current_user = 'authenticated'` — the pattern `profiles_guard_is_admin` already uses — and a trigger needs the legitimate direct-write surface to shrink first. It is smaller than it looks. A trigger permitting only `{is_easy, due_at}` would break exactly these and **nothing else in `src/`**:

  - `src/Study.jsx:848` — undo of a grade. Writes the full 13-column bag plus `verified_at`. Always reachable; no RPC counterpart exists.
  - `src/Study.jsx:1138` — the stuck-word "Reset this card". 13 columns including `reps: 0`.
  - `src/Test.jsx:366` — level-test wrong answers: a real `schedule(card, 0)` written directly, with no `review_logs` row. **Already being fixed by PR #240**, which routes it through `gradeCardWrite`.
  - `src/CreativeMode.jsx:213` and `src/Dev.jsx:117` — the admin sandboxes (UI-gated only; RLS permits the write for any authenticated user).
  - `src/syncQueue.js:171/182/186` — the legacy fallback, reached only when `grade_card` is missing (`rpcUnavailable`, `syncQueue.js:110`).

  Everything else that touches `cards` is an INSERT (add-to-deck in `Words.jsx`, `Dictionary.jsx`, `Analyzer.jsx`, `ChatMission.jsx`, `StoryReaderImmersive.jsx`, `useStoryReaderCore.js`; the inert claim in `priorKnowledgeSeed.js`) or writes only `is_easy` and `due_at` (`practiceSignal.js:14`, `Writing.jsx:454`).

  **Order:** apply `20260822180000` → merge #240 → give Study's undo and reset RPCs of their own → then the trigger.

- [ ] 🟡 **`creativeMode.js:178` writes `reps` by hand, which CLAUDE.md §7.3b forbids.** `reps: 3` or `reps: 9`, with no `srs.schedule()` anywhere, in a file whose own comment claims it produces "exactly the shape `schedule()` produces". It reaches the table through `src/CreativeMode.jsx:213` and, via `src/devTools.js:25`, `src/Dev.jsx:117`. It is the only hand-written `reps` left in the repo — every other `reps` write is either `schedule()`'s output, a restored undo snapshot, or a documented `reps: 0`. Admin-only in the UI, and it survives the constraint above (3 and 9 are both `>= 1`), so it is a rule violation rather than a live defect. Fixing it means deciding what an admin preview tool may fabricate, which is the same open question as the `devTools.js` item above.
- [x] **Transactional grading — SHIPPED AND APPLIED (verified in prod 2026-08-07: `grade_card` function exists).** Collapsed the separate writes (card update, review log, daily activity) into the single security-definer RPC `public.grade_card()` (`20260722120000`, PR #116). The client falls back to separate writes only if the RPC is ever absent.
- [ ] **Reset races an in-flight outbox flush.** `dropQueuedWritesForTrack()` (PR #241) deletes the track's queued writes after the reset RPC returns, but it is not a lock: `flushOutbox()` sets a module-level `flushing` flag that nothing outside `syncQueue.js` can see or wait on. A flush that started before the reset can replay an op after the DELETE and before the drop, which resurrects exactly what the drop exists to prevent. The window is one replay round-trip wide and needs a real flush in progress at the moment of a reset, so it is narrow — but it is the same failure, and closing it means an actual queue lock (or a generation counter the flush re-checks per op), not another call site.
- [ ] **`ROADMAP.md` items are cut at their first em-dash before Discord sees them.** `.github/scripts/roadmap-render.mjs` does `item.replace(/ — [\s\S]*$/, '')` and explains it as "this is why ROADMAP.md items are written `**Title.** — description`". The file has not been written that way for a long time: its items are prose with em-dashes mid-sentence, so most are cut somewhere arbitrary. Harmless as truncation, actively wrong when the first half describes a bug and the second half describes the fix — the pinned public message then announces the bug and stops. Two ways out, neither taken: keep the whole item (the cap is on item count, not length), or cut on a marker that cannot occur mid-sentence. Until then, check what an item publishes as before merging it.
- [ ] **An untagged queued write cannot be attributed to a language, so resetting the track you are ON still drops it.** `queuedOpBelongsToTrack` drops a `grade`/`storyRead`/`storyClaim` op carrying no `language`/`system` tag when the track being cleaned is the learner's active one: it cannot tell whose the op is, and a silently half-undone reset is the worse failure there. Untagged is what the **current production build** queues, so until the tagging change has shipped and every queue has drained, resetting your current language can discard an unsynced grade that came from another one. This is why the reset dialog now promises nothing about the other languages.

  **Narrowed, not closed.** `shouldDropUntaggedOps` keeps untagged ops whenever the track being cleaned is *not* the active one — resetting a track you are not studying, and the remove-language panel, which by construction only ever targets a track nobody can currently start. There the trade inverts: nothing of that track's was deleted, so an untagged op resurrects nothing, and dropping it destroys a write that would have replayed correctly. That was a strict regression on the behaviour before the drop existed, and it is gone.

  **The exact fix, when it is worth doing:** an untagged op still carries the id of the thing it wrote about — `vocabId` for a grade, `storyId` for a story read — and both `vocabulary` and `stories` carry `language`/`system`. One `select id … in (…)` per reset resolves them exactly and the trade disappears. Not done here because it puts a network round-trip in the middle of a destructive path for a case that needs an old build, an offline session and a second active track at once; once the tagged build has been out a while, the case ages out instead.
- [ ] **Two admin paths delete learning rows without draining the queue that wrote them.** `src/Dev.jsx` deletes `cards` directly and, separately, every `story_reads` row for the account. Neither goes through `reset_language_progress`, so `resetCallSites.test.js` — which finds reset paths by their RPC call — does not see them, and neither drops the queued writes those rows belong to: the same stranding `dropQueuedWritesForTrack` exists to prevent, with the same poison-pill ending (a replayed grade for a deleted card raises `'Card not found'` forever). Admin-only and pre-existing, and the raw `cards` delete also sits oddly against §7.2. Left alone here rather than widened into this change; the fix is either routing both through the RPC or giving each the same drop.

- [ ] **A held foreign-account op never expires.** `flushOutbox` now skips a queued op that names a different account rather than replaying it as the signed-in one, and `pendingWrites(userId)` stops counting it — so it is invisible and harmless while that account is away. It is also permanent: nothing removes it if that account never signs in on this device again, and `outboxClear()` still runs only on account deletion. Bounded by the outbox's own size (a handful of rows per offline session), so it is storage hygiene rather than a bug, and it belongs with the same durable-write policy question as the missing attempt counter.
- [ ] **A full reset deletes all `daily_activity`, and a correctly-kept op re-creates part of it.** `reset_language_progress` with `p_reset_account_history = true` clears the user's whole `daily_activity` (`20260809090000`), which is account-wide rather than per-track. A queued grade for *another* language is correctly kept by `queuedOpBelongsToTrack`, and `reconcile()` folds its day counts back in on the next flush — so a day row reappears for a day the reset had cleared. Keeping the op is right (it is another track's unsynced work) and the effect is cosmetic: the study calendar shows a day it had forgotten, with counts that really happened. Fixing it properly means the reset and the outbox agreeing on what "account history" covers, which is a bigger question than the drop.
- [ ] **The offline caches survive a reset, so an offline app still shows pre-reset progress.** `data.js` caches the card list under `cacheSet(key, …)` and `Stories.jsx` caches a whole shelf snapshot (`cardsData`, `readsData`, `unlocksData`) — both read only when the fetch fails. Nothing clears either on reset, so a learner who resets and then loses connection sees their old cards, read marks and unlocks come back from IndexedDB. **It is not display-only, which an earlier version of this entry said.** `sessionPrep` builds the study session from `getTrackCards`, so offline that session is built from the cached deck — and grading one of those cards enqueues a grade carrying the `cardId` of a row the reset deleted. On replay that takes `grade_card`'s UPDATE branch, which filters `c.user_id = auth.uid()` and raises `'Card not found'`: the permanent poison pill, in a queue with no attempt counter. So `ROADMAP.md`'s "no longer hands your next study session a set of deleted cards" is true of the in-memory prepared slot and true online, and this is the case it does not cover. The fix is cache invalidation on reset, alongside the queue drop; `clearDownloads()` deliberately leaves the outbox alone and would need the same care in reverse.
- [x] **FAB-26 findings 3 and 7 — APPLIED 2026-09-14** (`20260907010000_cap_dict_add_to_deck.sql`, `20260907011000_revoke_anon_execute_on_private_rpcs.sql`, PR #247). ⚠️ **The ordering hazard below is now LIVE rather than hypothetical — `20260724170000` must never be applied from here on:** `20260907010000` drops `vocabulary_dict_word_uniq`, the unapplied index `20260724170000_harden_policies_and_vocab_index.sql` declares on the same key without an `is_active` limb. Applying `20260724170000` *after* it puts the weaker index back, and with both present a word deactivated by the §7.1 cleanup cannot be re-added at all — the older index is also a valid `ON CONFLICT` arbiter, `DO NOTHING` fires, the `is_active`-filtered re-select finds nothing, and the card insert then violates `vocab_id NOT NULL`. `docs/VOCAB-INGESTION.md` carries the same warning. Neither of these two depends on the other, or on the anon-surface migration on `claude/fab-26-close-anon-surface`.

  **One client dependency worth knowing at merge time:** `src/Dictionary.jsx` also writes `ease_factor` directly from the client (`.from('cards').insert`), which CLAUDE.md §10 forbids. That is fixed on `claude/fab-28-no-ease-factor-writes`, not here — deliberately, so the two branches do not edit the same line — but until both land the §10 violation survives on the same screen this migration cleans up.

  **Four of the seventeen revokes are a fix, not hardening.** `dict_search`, `dict_entry`, `dict_examples_for` and `dict_words_containing` are `language sql`, SECURITY DEFINER, and contain no `auth.uid()` — verified against the live catalog. They are unconditional reads of `dict_entries` and `dict_examples`, whose own policies are `for select to authenticated`, so the definer wrapper hands an anonymous caller with the publishable key the whole 122,981-entry dictionary and its examples, past the RLS on those tables. The data is open (CC-CEDICT, Tatoeba, both credited in the app), so this is not a confidentiality breach — it is an unauthenticated, unmetered bulk-read endpoint into the project's database and a boundary that says `to authenticated` while behaving otherwise. Do not file this migration as apply-whenever.

  **Verified after applying, and the signed-out check was done as `anon` in the database rather than by eye on staging.** `anon` now holds EXECUTE on exactly two SECURITY DEFINER functions, `public_story` and `public_assessment_vocab`, down from nineteen; both still answer as `anon` (a published Chinese story returns its title, 341 characters of content and a 300-word pool; the assessment returns 4,998 words), and `dict_search` as `anon` now raises `42501 permission denied for function dict_search`. Supabase's own `anon_security_definer_function_executable` advisor agrees independently: 19 findings before, 2 after, and those 2 are the intended public surface. `assert_admin` is revoked from PUBLIC and from `authenticated` as designed. The cap migration's partial index built instantly — re-checked immediately before applying, there were still 0 duplicate *active* level-NULL rows (3 such rows exist in total), and `vocabulary_dict_word_uniq` was confirmed absent both before and after.
- [ ] **A rate limit is not provenance: `vocabulary` cannot say who added a dictionary row.** `dict_add_to_deck` is braked twice in production as of 2026-09-14 — 200 adds per caller per 24h, and 500 new level-NULL `vocabulary` rows per 24h across everyone — which bounds the pollution *rate* but not its total, and §7.1 forbids deleting vocabulary, so cleanup after an abusive account is still "find the rows by hand and set `is_active = false`". The per-caller limb is also **resettable by the caller**: `cards` carries a delete policy the app itself uses, so 200 adds, one `DELETE`, repeat. That is why the second limb exists and why it counts `vocabulary` rows, which nobody can delete. The clean fix is attribution, and the reason it is not in that migration: a `created_by` column on `vocabulary` would publish "user X added word Y" to every reader of a world-readable table. Doing it properly means a separate provenance table with its own RLS, plus somewhere to review what was added — a schema decision rather than a patch.

  **The global limb is a denial-of-service tradeoff, taken deliberately.** One abusive account can burn the day's budget and lock legitimate dictionary adds out until it rolls. A burned day is recoverable and visible; permanently polluted shared vocabulary is neither. With 3 level-NULL rows in existence today, no real learner comes near 500.
- [ ] **Nothing stops the NEXT definer RPC arriving anon-executable.** `20260907011000` (applied 2026-09-14) revoked `anon` EXECUTE from the seventeen private RPCs by name, deliberately not via `alter default privileges in schema public revoke execute on functions from anon`. The default-privileges form would fix the recurring problem at the source — but it would also silently break the next legitimately public RPC, and the failure surfaces as a signed-out screen that returns nothing rather than as an error anyone connects to the migration. Worth deciding on its own; a CI check that diffs `proacl` against an allow-list is the other option. Now that the revoke is applied, the allow-list has a known-good value to assert against: `anon` should hold EXECUTE on `public_story` and `public_assessment_vocab` and on nothing else that is SECURITY DEFINER.
- [ ] **Real-device verification pass** — offline grade replay, iOS/Safari flashcard + reader audio, and Web Push reminders end-to-end. All built and unit-tested but never exercised on a live device.

## Admin tooling
- [x] **Dojo HQ migration APPLIED 2026-07-27.** `dojo_items`, `dojo_comments`, `dojo_attachments` exist in prod with RLS on. Still open: a second person needs `is_admin = true` before they can see the board (`/make-admin`), and the board has not been exercised end-to-end against real data.
- [x] **`_reading_backup_20260725` had RLS disabled — FIXED 2026-07-27** (`20260727150000_enable_rls_on_reading_backup.sql`, applied). The pre-fix readings snapshot was created without RLS, leaving 1,871 rows readable *and writable* by anyone with the public anon key. Found by the Supabase security advisor. Nothing reads the table, so RLS is enabled with **no policies** deliberately: PostgREST denies everyone, the service key still reaches it for a restore. **Worth a habit:** run `get_advisors` after any migration — this sat exposed since 25 July and nothing in CI would have caught it.
- [ ] **Dojo HQ — schema notes.** `/hq` is backed by the app's own Supabase project and keyed to the signed-in account (`src/dojoSupabaseClient.js`), replacing the `localStorage` device board that could never be shared. `20260727140000_add_dojo_hq.sql` created `dojo_items`, `dojo_comments`, `dojo_attachments`, all with RLS where every policy requires `exists (select 1 from profiles where id = auth.uid() and is_admin)`, plus a security-definer `dojo_hq_members()` and a private `dojo-attachments` bucket. Membership *is* `profiles.is_admin` — there is no workspace or invite system, every admin shares one board. If the tables are ever missing the screen names the migration rather than showing an empty board (CLAUDE.md §10).
- [x] **`src/devTools.js` rule violations — FIXED 2026-08-07.** `masteredCardRow` now delegates to `creativeCardRow(mode: 'mastered')` (real FSRS stability, `is_easy` false, no `ease_factor`), `learningCardRow` dropped its `ease_factor` write, and the `.claude/commands/unlock.md` SQL was rewritten the same way. Regression specs assert neither row ever carries `ease_factor` or `is_easy: true`.
- [ ] **Creative mode is untested against a real account.** The admin sandbox on `/dashboard` (level jump, learn/master N words, force N cards due, reset) is unit-tested and writes only rows matching `user_id = session.user.id`, but has never been run against live data. Exercise it on the maintainer's own account before relying on it — especially the level jump, which appends to the append-only `level_unlocks` (§7.5).

## Scheduling

- [x] **Saved words were never dealt (HD-AUD-001, fixed 2026-11-09).** A card inserted as `state 'new'` with `reps 0` — every reader's add-to-deck, Dictionary, Words, Analyzer "Add all", ChatMission — was excluded from `newItems` (its row exists) and never due (`studyAvailability` serves only learning/relearning/review), while still counting toward `introducedToday`. 88 such cards across 6 learners on production. Now `pendingSavedCards` leads the new-card slots inside the daily allowance and `introducedOn` stops unstudied saves consuming it; Home's `newCount` matches. Specs: `studyAvailability.test.js`, `sessionPrep.test.js`.
- [x] **Second offline grade of a new card was un-replayable (HD-AUD-002, fixed 2026-11-09).** Study's device-only `local-…` id reached `grade_card` as `p_card_id` and failed the uuid cast forever. `serverCardId()` drops it at the write boundary, so ops already queued on devices heal on their next flush. Spec: `syncQueue.test.js`.
- [ ] **Remaining scheduling findings from the 2026-11-09 audit** — see `release-audit/9a9f58f/FINDINGS.md`: day-count overwrite (HD-AUD-008), undo offline (038), unchecked level-unlock writes (039), "Mastered" wording (009).
- [x] **Timezone-correct reminders — ALREADY SHIPPED; this entry was stale (verified 2026-08-07).** `send-review-reminders.mjs` has not fired on a plain UTC hour for some time: the per-user "is it their hour?" decision lives in the pure, tested `src/reminderSchedule.js`, which reads the wall clock in `profiles.timezone` and de-duplicates via `reminder_last_sent_at` (so the repeated hour on a DST fall-back day can't double-send). **All four columns — `timezone`, `reminder_last_sent_at`, `reminder_hour_utc`, `reminder_enabled` — exist in prod**, so the legacy fixed-UTC fallback path is not the one running, and `App.jsx`'s `recordTimezone` keeps each profile's zone current.
  ⚠️ **Worth knowing before investing more here: nobody has reminders on.** Prod counts on 2026-08-07: **0 of 31 profiles** have `reminder_enabled = true` (9 have a timezone recorded). So this feature is live, correct, and completely unexercised — which makes it a product question (is the toggle discoverable? is the browser permission prompt the blocker?) rather than an engineering one. It also folds into the native-push work, since Web Push is dead inside an iOS app anyway (`docs/PRE-RELEASE-CHECKLIST.md` §0b).

## Learning quality
- [x] **Ordering dependency between the two reading fixes — MOOT 2026-08-03.** The migration was applied first (see below), so the hazard window is closed. `normalize-readings.mjs` itself is now style-only (see next entry) and its header documents the same ordering rule if it is ever run.
- [x] **Pronunciation pinning for spaced readings — FIXED AT THE SOURCE (entry was stale).** `readingToPhonemes` in `src/pinyin.js` now treats a space (and an apostrophe) as the syllable boundary the author wrote, so a spaced reading like `jiù shì` pins correctly as-is — verified 2026-08-03 (`readingToPhonemes('jiù shì')` → `jiu4 shi4`). No data change is needed for audio; `normalize-readings.mjs` survives only as an optional house-style joiner (its own header now recommends leaving readable spaced forms alone). The old "79% of HSK 3–6 has no phoneme hint" framing described the pre-fix helper.
- [ ] 🔴 **HSK 3–6 cards that teach the wrong meaning (HD-AUD-006) — MIGRATION WRITTEN, NOT APPLIED.** `20261224150000_correct_vocabulary_senses.sql` corrects 397 cards (加 "Canada" → "to add", 页 xié "head" → yè "page") and 400 examples, 80 of which had no good replacement and go without one. Generated from `data/vocabulary-corrections.chinese.json`; every sense is quoted from CC-CEDICT. In order: (1) apply the migration, (2) Actions → Content utilities → `vocab-integrity-accept`, (3) a Chinese reader works through `docs/VOCAB-CORRECTIONS-REVIEW.md`, the 25 questions first, (4) only then record audio for HSK 3–6. The migration marks 38 HSK 1–2 sentence clips `stale`, because the sentence changed; the next audio run remakes them.
- [x] **HSK 3–6 wrong readings — MIGRATION APPLIED 2026-08-03.** All 54 rows corrected in prod (verified: 厂→`chǎng`, 忽略→`hūlüè`, 成功→`chénggōng`, 一切→`yíqiè`, 不必→`búbì`…). **Follow-up RESOLVED 2026-08-07:** the owner added the Azure secrets and the staged `tts-flashcards` run executed — dry run verified 21 records/84 clips, confirm run generated 84/84 with 0 failures (~240 characters), and all 84 rows are verified in `tts_audio`. The 21 words now play correct Azure audio (it takes precedence over the legacy `audio_path`). A real-device listen of a couple of them (厂, 美) closes the loop. Original staging notes: the regen was staged and one click away — `regen-content.yml` now has a `tts_ids` input for targeted runs, and a dry run on 2026-08-03 confirmed it selects exactly those 21 records (84 clips, ~240 characters — pennies) — but the same run's env dump shows `AZURE_SPEECH_KEY`/`AZURE_SPEECH_REGION` are STILL unset in Actions, so a confirm run cannot bill. Once the secrets exist: Actions → Regenerate vocabulary content → task `tts-flashcards`, language `chinese`, `tts_limit` 25, `tts_confirm` ticked, and `tts_ids` = the 21 ids from `select id from vocabulary where language='chinese' and system='hsk_3' and char_length(word)=1 and word in ('厂','合','约','胖','追','圈','广','抢','藏','匹','保','台','土','朝','美','诗','神','青','井','清','塞')`. Azure clips take precedence over the legacy `audio_path` at play time. Original entry kept below for the record.
- [ ] ~~**HSK 3–6 wrong readings — MIGRATION WRITTEN, NOT APPLIED.**~~ 54 of the ~1,870 HSK 3–6 words shipped with a wrong `reading`, because HSK 3–6 came from a bulk CC-CEDICT pass while HSK 1–2 was hand-curated. Four classes: CC-CEDICT's ASCII `u:` for ü leaked in verbatim (忽略 `hū lu:è`, 战略, 策略); a rare reading beat the everyday one (厂 `hǎn` not `chǎng`, 转 `zhuǎi`, 追 `duī`, 广 `yǎn`, 藏 `Zàng`, 作, 抢, 圈, 胖, 合, 约, 匹 `pī`→`pǐ`); a proper-noun capital on ordinary words (成功 `Chéng gōng`, 和平, 美元, 网络, 资源, 大众, 通道, 时代, 现代, 将军 + 12 single chars); and **dropped tone sandhi** on 17 words (一切 `yī qiè`→`yíqiè`, 不必→`búbì`, 不见→`bújiàn`…) that HSK 1–2 gets right (一下 `yíxià`, 不错 `búcuò`). ⚠️ Precise scope of the audio impact: only the **single-character** words actually pin, so only those are currently *spoken* wrong (厂 really does say "hǎn"); the multi-syllable spaced ones never pinned, so for them the bug is the **displayed** pinyin only. Found by diffing against the CC-CEDICT `dict_entries` already in the project — note 1,864/1,871 matched *some* attested reading, which is exactly how a polyphone error hides. All replacements are CC-CEDICT-attested and yield syllable-aligned phonemes; none of the 54 is in a learner's deck yet. Fix: apply `supabase/migrations/20260724120000_fix_hsk3_6_readings.sql` (idempotent — matches on the known-bad value), **then re-run Actions → task `audio-hsk3-6`**. ⚠️ Do *not* null `audio_path` to force that: the generator's work list is `vocab.filter(v => v.audio_path)` with `upsert: true`, so clearing the path *excludes* a word. Deliberately left alone: genuine proper nouns (上帝, 圣诞节, 国会, 佛) and ~14 words where both readings are defensible in context (待 dāi/dài, 答 dā/dá, 结 jiē/jié, 泡, 档, 扇, 尽, 切, 挨, 晕, 杆, 踏, 码头, 眼里) — those want a native-speaker call, not a blind edit.
- [x] **HSK 1–2 readings audited — clean, no action needed.** All 497 words checked the same way. The 23 that differ from CC-CEDICT are *better* than it: correct tone sandhi (一下 `yíxià`, 不要 `búyào`, 不错 `búcuò`), the Hanyu Pinyin apostrophe (女儿 `nǚ'ér`), and legitimate proper-noun capitals (中国, 汉语). Worth confirming because this is the band the 157 in-deck words actually sit in.
- [ ] **FSRS parameter tuning** — optimize scheduler parameters beyond library defaults once `review_logs` + analytics have real data.
- [ ] **"Read next" weighted by slipping words.** The SRS already knows which of a learner's words are due or repeatedly failing, and `storyReading.js` already matches stories against known vocabulary — combine them so the Stories shelf quietly prefers the published story containing the most of *that learner's* due words. Reading a word in context the day it comes due is the cheapest retention win available, needs zero new UI (it's a sort order), and fits the calm philosophy: no badge, no prompt, just the right story happening to be first.

## Reference dictionary (Pleco-style)

Shipped 2026-07-20 (see Claude.md §0). Data loaded to prod Supabase: **123,465** `dict_entries` (CC-CEDICT) + **~77,045** `dict_examples` (Tatoeba, simplified, with pinyin). Deferred, non-blocking polish:
- [x] **Wire stroke-order into the entry** — DONE: `src/StrokeOrder.jsx` (one animated hanzi-writer per Han char, reuses Writer.jsx config); the entry's Strokes button toggles it.
- [ ] **得-particle pinyin** — `pinyin-pro` renders degree-complement 得 as `dé` where neutral `de` is wanted (occasional; example sentences only).
- [ ] **Capitalized-pinyin display** — CC-CEDICT proper nouns (Běijīng) render lower-cased in `src/cedict.js` (`markTarget` lowercases; display-only, search unaffected).
- [ ] **Migration hardening** — add `drop policy if exists` before the `create policy` lines in `20260719120000` (idempotent re-runs) and a partial unique index `(language,system,word) where level is null` on `vocabulary` to bound concurrent dictionary-word inserts.
- [ ] **Both-language / other-language dictionaries** — Japanese (JMdict) + Russian; the entry view + search are language-agnostic, the data + `dict_search` are Chinese-only today. *(PAUSED — non-Chinese languages are on hold until the app scales.)*
- [ ] **Operator note** — reloading examples requires `truncate public.dict_examples` first (seed-examples is insert-only). CC-CEDICT/Tatoeba downloads + `--apply` are manual (service key); see the seed script headers.
- [ ] **HSK 3-6 stories — BLOCKED on LLM quota.** Vocabulary/examples/audio shipped (via `regen-content.yml` tasks `examples-hsk3-6`, `audio-hsk3-6`; serial configs added to `generate-serial-stories.mjs` for `chinese|hsk_3|3..6`). The `serial-hsk3-6` task runs but `generate-serial-stories` "plan season" call hits Gemini free-tier **429** on every level → `Published 0`. Unblock: enable billing on the Gemini API key (cheap, big RPM jump) OR set `ANTHROPIC_API_KEY` + `LLM_MODEL_PREMIUM` GitHub secrets (the generator's premium path). Then re-run `serial-hsk3-6` (tier taste-test first, then full). **No longer the only path:** the hand-authored lane now works for Chinese (PR #112) — dispatch `authored-vocab-hsk3`, commit the dump as `data/hsk3-vocab-snapshot.json`, author into `data/authored-stories.json`, and `authoredStories.test.js` validates every chapter against the real pool with the production matcher. No LLM, no quota. *(The "HSK 1 words" tier-label bug is fixed — PR #113 keys tiers by language AND level.)*

## Content

### A3.2 policy calibrated on the frozen six (2026-08-26)

**New defaults: `costBudget 16`, `offListMax 2`, `optionalMax 3`.**

Decomposition of the six frozen plans (`sweep-1`, nothing regenerated):

| plan | q | total | off-list | central | support | optional | max/sentence |
|---|---|---|---|---|---|---|---|
| **D** | 9 | 16 | 2 | 2× cost 5 | — | 3× cost 11 | 2 |
| **B** | 6 | 12 | 2 | 2× cost 6 | — | 2× cost 6 | 1 |
| F | 6 | 17 | **3** | 2× cost 5 | — | 2× cost 12 | 1 |
| E | 9 | 25 | 2 | 2× cost 5 | 4× cost 8 | 3× cost 12 | 2 |
| A | 8 | 29 | 5 | 4× cost 11 | — | 3× cost 18 | 2 |
| C | 4 | 38 | 8 | 7× cost 17 | — | 4× cost 21 | 4 |

**The Pareto frontier has three outcomes, one minimal policy each:**

| admits | minimal policy |
|---|---|
| **B + D** | **cost 16 · offList 2 · optionalMax 3** |
| B only | cost 12 · offList 2 · optionalMax 2 · optionalCostMax 6 |
| nothing | cost 12 · offList 2 · optionalMax 1 · optionalCostMax 3 |

**F never appears in any admitted set at `offListMax 2`** — it carries three
words the learner list does not have (`offer`, `conditional`, `email`), so the
off-list cap already rejects it and no separate optional ceiling is needed for
that job. `optionalCostMax` is left off: it never produced an outcome the count
cap did not.

D earns admission on its word list: 劝 (HSK 5) and `offer` are
CENTRAL_NECESSARY — it is a story about advising someone against an offer —
against 守, 危险 and `provides` as decoration. F's two dearest words are both
OPTIONAL_COMPLEXITY.

**Caveat worth carrying: `optionalMax 3` binds exactly at D's count.** It is
Pareto-minimal on this evidence and defensible on principle, but a fourth
decorative word now fails a plan, on a sample of six.

### The provenance audit found the next problem (open)

Every non-direct in-level match was listed, and the **synonym and component
bridges are producing false in-level matches** — which *understate* cost, the
opposite direction of the bugs fixed so far:

```
job    → synonym   → 沙发 / 邮件 / 邮箱      (sofa, email, mailbox)
offer  → synonym   → 开 / 打开 / 开花        (to open, to bloom)
view   → synonym   → 手表                   (wristwatch — the object, not the act)
current→ synonym   → 礼物                   (gift)
choice → component → 不                     (not)
guidance→component → 请                     (please)
```

Correct ones exist too (`happiness → 高兴/快乐/开心`, `night → 晚`,
`peace → 安静` via derivation, `suggested → 最好` via the parenthetical), so the
bridges are not worthless — but the synonym graph links single-word senses
*within* a polysemous entry, which is the tire/累 homograph problem again, one
level up: 看 "to look; to watch" makes watch ≈ look, and something glossing
"view" then chains to 手表.

**This biases every cost downward**, so the calibrated budget may be too
generous once it is fixed. Fix the bridge, re-run `sweep-1`, and confirm the
frontier before trusting 16 as a long-term number.

### 被 is a vocabulary content defect, not a pipeline one (open, found 2026-08-26)

**Do not compensate for this inside the story pipeline.** Deferring 被 is
currently the correct behaviour: the source row does not carry the sense a
learner needs, and the published corpus offers no contrary evidence.

| | |
|---|---|
| current gloss | `quilt; to cover (with)` |
| `part_of_speech` | null |
| example sentence | 折被子。 / "Fold the quilt." — the noun sense again |
| corpus uses | **0** in published stories |
| missing | the primary HSK 3 learner sense: **passive marker**, the 被 construction (被 + agent + verb) |

The pipeline now says so explicitly rather than dismissing a quilt: the bundle
judge reported *"the primary HSK 3 use is the passive marker, which is a
grammatical structure not listed in the senses provided; teaching it here with
the given definition is misleading."*

**Repair belongs in the vocabulary row**, with provenance and tests — a
migration that adds the passive sense and an example sentence showing the
construction. Until then, nothing downstream can teach 被 correctly, and the
`storyWordSenses` role detector cannot help because it needs corpus evidence
that does not exist yet.

### Matcher repaired, and the threshold trade-off finally appears (2026-08-26)

Three classes fixed generically (`fab9-risk@6`), plus two more the audit of
those fixes turned up:

| class | before → after | guard that holds |
|---|---|---|
| irregular inflection | `gave` off-list → **给** (HSK 1) | an English irregular lexicon: ablaut, -ought/-aught, suppletion, irregular plurals |
| derivation changing POS | `helpful` off-list → **帮/帮助** | each suffix states its base's POS — agentive -er needs a VERB, so `corner` ≠ `corn` |
| parenthetical evidence | `suggested` off-list → **最好** | only phrases about doing something; 养's "(animals)"/"(children)" and 外卖's "(of a restaurant)" gain nothing |
| comparatives *(found by the audit)* | `quieter` off-list → **安静** | recognised by sentence frame ("is quieter", "than"), not by -er |
| gloss-side derivation *(audit)* | `peace` off-list → **安静** ("peaceful") | indexed separately, stays derivational evidence |

Costs fell where the matcher was wrong: D 22→16, F 29→17. B unchanged at 12.

**Corrected matrix over the same six frozen plans (`matrix-3`):**

| cost / off-list | eligible |
|---|---|
| 12/2 · 12/3 · 15/3 | B (q6) |
| **18/3 · 18/4** | **D (q9)**, B (q6), F (q6) |

**The threshold is now doing real work** — and the decisive dimension is COST,
not off-list: D carries only 2 off-list words and is blocked purely by cost 16
against a budget of 12–15.

Residual noise, honestly: C (q4, fails quality anyway) still shows `quieter`
and `deeper` as off-list — its phrasing is outside the comparative frame list,
which is finite by design.

### Sense-aware targets, and why the lexical thresholds cannot be calibrated yet (2026-08-26)

**被 was deferred as a quilt.** The vocabulary row glosses it *"quilt; to cover
(with)"*, `part_of_speech` is null, and its example sentence is 折被子. The fix
is not a 被 case: `storyWordSenses.mjs` now hands the bundle judge every sense
in the gloss (516 of 950 in-level rows carry more than one), the POS where the
dataset has it (300 of 950), the row's own example (950 of 950), and **how the
word is actually used in the published corpus** — a word that keeps standing
between a noun and a verb is doing grammatical work whatever its noun gloss
says. The window is three entries because the passive puts the agent in
between (他[被][老师][叫]).

Rerun (`bundle-2`): the same rule reports **该 as grammatical, 8 of 9 uses**,
and finds nothing for ordinary nouns. **被 is still deferred, but now for the
right reason** — the judge says the passive marker *"is a grammatical structure
not listed in the senses provided; teaching it here with the given definition
is misleading."* **被 has zero uses in the published corpus**, so there was no
usage evidence to recover either.

**That is a content bug, not a pipeline bug: 被's vocabulary row is missing its
primary HSK 3 sense.** Until the row is fixed, 被 cannot be taught correctly by
anything downstream.

Selection changed: 如果 / 需要 / **认为** → 如果 / 需要 (认为 deferred).

### Threshold sensitivity — the thresholds are not what is binding

Matrix over the six frozen plans (`matrix-1`), nothing regenerated or
re-judged:

| cost / off-list | eligible |
|---|---|
| 12 / 2 | **B (q6)** |
| 12 / 3 | **B** |
| 15 / 3 | **B** |
| 18 / 3 | **B** |
| 18 / 4 | **B** |

**The eligible set is identical at every setting.** Raising the budget by half
and doubling the off-list allowance changes nothing, because the words pushing
plans over are almost all "off-list, charged 6" — and several of them are
matcher false negatives, reproduced directly:

- **gave** → absent, while **give** → 给 (HSK 1). Irregular past tense: `gave`
  is not a prefix of `give`, so the inflection rule cannot reach it.
- **helpful** → absent, though 帮 and 帮助 gloss "to help". Tagged a noun by the
  determiner in front of it, and the only senses containing "help" are verbal —
  the known noun/verb false-negative class, now doing real damage.
- **suggested** → absent, because 最好's "(do what we suggest)" is inside a
  parenthetical, and parentheticals are stripped when senses are parsed.

Each then costs 6: off-list (4) × the OPTIONAL_COMPLEXITY weight (1.5).

**Recommendation: do not move the thresholds yet.** No configuration in the
matrix argues for a change, and the data feeding it is distorted. Fix the three
matcher classes above, re-run the same matrix, and calibrate then. Plan B sits
at exactly 12/12 today, so a more accurate matcher will move every plan's cost
down and the honest budget may well be *lower* than 12, not higher.

Necessity pricing is live and visible: B carries two CENTRAL_NECESSARY words
(offer, conditional — the story is about a conditional offer) charged 3 each
against base 4, and two OPTIONAL_COMPLEXITY words (咨询, 明确) charged 3 against
base 2. Per-sentence density found genuine clusters in F and C.

### The bridges were manufacturing in-level matches, and the calibration was fitted to them (2026-08-27)

Auditing every non-direct in-level match the A3.2 gate produced showed the
synonym and component bridges were licensing matches out of string coincidence.
Five were traced end to end against live corpus data:

| concept | route | why it is false |
|---|---|---|
| job | 岗位 *"a post; a job"* → **post** → 邮件 *"mail; post"*, 邮箱 *"post office box"*, 沙发 *"…forum post"* | one string, three unrelated senses |
| offer | 开设 *"to offer (goods or services); to open (for business etc)"* → **open** → 开, 打开, 开花 | a restricted sense used as an unrestricted synonym |
| view | 观看 *"to watch; to view"* → **watch** → 手表 | a verb edge landing on a noun sense |
| choice | 不得不 *"have no choice or option but to"* → head 不 | a word inside a sense, read as the sense |
| guidance | 请教 *"to ask for guidance; to consult"* → head 请 | the same |

Four generic invariants, one per failure mode — **sense-head locality** (a
bridge stands only on a token that IS a sense), **part of speech along the whole
chain**, **restriction checked at the landing site** (so 抱 *"to hold; to carry
(in one's arms)"* still works: its pivot, *hold*, is unrestricted), and
**semantic headedness** (the compound and its in-level head must share a sense,
which 教育/教 do and 看法/看, 分析/分, 后果/后, 点头/点 do not). Plus: a synonym
edge must land on the same **lemma**, not the same stem (riskStem strips `-ly`,
collapsing *particulars* onto *particularly*), and a **classifier gloss** yields
no edges at all — 颗 is *"classifier for small spheres, pearls, corn grains,
teeth…"*, and splitting that on commas invented a sense for every noun it counts.

An **ambiguous pivot** — a token heading senses in entries that share nothing
else — is refused. Measured, that earns its place: without it eight pinned
negatives return (job → 邮件, situation → 国家, lift → 养 *"to raise
(children)"*) to recover one correct positive, carry → 拿.

**Precision, measured.** On the pinned audit set, bridge false positives went
**24/25 → 0/25**. Exhaustively over all 3,353 above-level gloss heads in the
live corpus: the component bridge keeps 50 routes at **~96%** (only
precise/precisely → 就 is wrong), the synonym bridge 10 at **~70%**
(finance → 银行, propriety → 大小, reservation → 书 remain). Both were near 25%.

Separately, a **weak substring near-miss was outranking a real above-level
identification**: 压力 is glossed *"pressure"* at HSK 4, and the gate charged
*pressure* as off-list — the far-end price — for a concept the reader can be
handed at distance 1. The near miss now decides only when no such word exists,
so *downstairs* still pays full price for 楼梯.

Two honest losses, recorded rather than papered over. **large** is now charged
as assisted: 大 is glossed *"big"* and 大型 *"large; large-scale"*, and nothing
in the dataset licenses large → 大 — the missing link is English-side. Same class
of gap as 晚上 glossed *"evening"* with no *"night"*, and as 被. **carry** and
**lift** lose their bridges; their old evidence was 开会 *"to hold a meeting"*
and 养 *"to raise (children)"*.

### The recalibration says the plans were never feasible (2026-08-27)

Re-running the **same six frozen plans** (`bundle-plans-1`), recomputing only
the lexical matches — nothing regenerated, nothing re-judged:

| plan | q | cost before → after | off-list | assisted words | non-direct routes |
|---|---|---|---|---|---|
| D | 9 | 16 → **33** | 2 → 2 | 5 → 11 | 10 → 2 |
| A | 8 | 29 → **44** | 5 → 6 | 7 → 14 | 16 → 5 |
| E | 9 | 25 → **59** | 2 → 7 | 9 → 18 | 12 → 2 |
| B | 6 | 12 → **29** | 2 → 4 | 4 → 10 | 8 → 1 |
| F | 6 | 17 → **31** | 3 → 5 | 4 → 9 | 10 → 3 |
| C | 4 | 38 → **46** | 8 → 9 | 11 → 13 | 4 → 1 |

45 false routes disappeared. **Every plan now trips four or five caps at once**,
by two to four times: cost 29–59 against 16, 9–18 assisted words against 8, 3–4
in a single sentence against 2. Across a 384-policy sweep spanning cost 16–62
and off-list 2–10, **nothing is admitted at any setting.**

**The previous calibration (`cost 16 / offList 2 / optionalMax 3`) is void** —
it was fitted to in-level shares the matcher had inflated. Do not re-fit the
thresholds to admit these plans; that is lowering the gate to make something
pass. Treat the A3.2 defaults as unset rather than provisional.

**`optionalMax` is not justified by this data.** With the caps that bind first
relaxed so the dimension can speak, it changes the answer in 34 of 192 settings
— and in every one of them it is binary: `off` admits, any finite value ≤ 3
admits nothing. It never distinguishes one plan from another, which is the only
thing a policy dimension is for. Recommend `optionalMax: null` until an
observation exists where it separates two plans differently from `costBudget`.

**The real finding is upstream of the thresholds.** The concepts driving the
cost are English abstractions the corpus has no word for at any level —
*advice* (5 of 6 plans), *offer* (4), *conditional* (3), *choice*, *options*,
*perspective*, *pros*, *cons*, *factor*, *priority*, *guidance*. All six plans
are job-offer deliberations, because the target bundle put them there. A story
whose subject is an abstract negotiation cannot be told in HSK 3 vocabulary, and
no threshold should be bent to pretend otherwise. **The next move is the bundle
and the planner brief, not the policy.**

### The premise was infeasible before any plan existed (2026-08-27)

Traced the exact bundle behind frozen plans A-F end to end. The bundle is
`bundle-1`; its `situation` becomes `manifest.theme` verbatim in
`planner-bakeoff.mjs`, and `storyShapePrompt` printed it as `Theme:`.

| target | reading | gloss | HSK | how it entered | kind |
|---|---|---|---|---|---|
| 如果 | rú guǒ | *if; in case* | 3 | judged ROLE — "essential for presenting the dilemma" | target/reinforcement |
| 需要 | xū yào | *to need; to want; to demand; to require* | 3 | judged ROLE — "establishes the protagonist's requirement" | target/reinforcement |
| 认为 | rèn wéi | *to believe; to think; to consider; to feel* | 3 | judged ROLE — "provides the internal perspective" | target/reinforcement |

Deferred from the same pool: 被, 中, 该, 像, 生活. The pool is the next eight
unlearned HSK 3 words by `sort_order`; there was no support vocabulary and no
planner-added target. **All three targets are in level and carry ZERO lexical
cost.** The vocabulary was never the problem.

**Where the expensive concepts entered.** The bundle judge saw glosses only
(`fab9-bundle@1` — no examples, no senses) and answered:

> SITUATION: A friend asking for advice on a conditional life choice, such as
> whether to accept a new job.

Costed with the corrected matcher that one sentence is **21 points with four
unsayable words** (advice, conditional, choice, asking) before a beat exists.
Split of the assisted cost across all six plans:

| origin | charges | cost | share | words |
|---|---|---|---|---|
| target vocabulary | 0 | **0** | 0% | — |
| the premise sentence | 16 | **62** | 26% | job 22, advice 21, conditional 12, choice 7 |
| planner elaboration | 59 | **180** | 74% | offer 16, details 7, provides 6, prompting 6, hesitation 6, conflict 6, options 6, guidance 6, pros, cons |

**Both stages are defective, and the bundle one is causal.** The judge deferred
被 *because* it was "a concrete noun unrelated to the abstract/social themes of
other words" — it actively selected against concreteness — and nothing in
`bundlePrompt` asked whether the situation could be SAID at the level. The
planner then spent three times as much again inside the frame it was handed.

**Semantic necessity: none of it is required by the targets.** Scored with the
same model, the identical three words in a concrete premise:

| premise | cost | off-list |
|---|---|---|
| *"A friend asking for advice on a conditional life choice…"* (actual) | **21** | 4 |
| *"It is raining and one of them needs an umbrella to go home"* | **0** | 0 |
| *"A bicycle is broken and they think about how to get to school"* | **0** | 0 |
| *"Someone lost a key and they need to find it"* | **1** | 0 |
| *"They weigh the pros and cons of a difficult decision"* | **18** | 4 |

**The planner brief, and the smallest generic reason all six collapsed.** Four
things, none of them about job offers:

1. `Theme:` was printed as a bare requirement, so the planner had no licence to
   reframe it.
2. The theme carried a worked example — *"such as whether to accept a new
   job"* — which acted as a template. All six used a job.
3. The concreteness rule named only specialist **concrete** nouns (tools,
   equipment, machinery, food names). It never fired, because nothing in these
   plans was specialist. The class that broke them was the opposite one:
   abstractions with no picture behind them.
4. `const prompt = storyShapePrompt(...)` was built **once, outside the sampling
   loop**. Six candidates were six temperature samples of one premise —
   materially different premises were not something the harness could produce.

**The fix.** `storyPremiseRisk.mjs` (`fab9-premise@1`) scores a situation with
the story gate's own matcher and cost model — no second heuristic, no
forbidden-topic list. A premise is a sentence of English and the gate already
knows what one costs. Its budget is deliberately tiny (cost 4, one off-list
word) because whatever the premise costs, every beat elaborating it costs again.
`target-bundle` runs it on whatever the judge returns and stores the verdict;
`bundlePrompt` (`fab9-bundle@3`) asks for a scene rather than a topic and
refuses the worked example; `storyShapePrompt` offers the theme as a suggestion
that may be abandoned, names abstract nouns as unsayable alongside specialist
ones, and requires every beat to contain something photographable;
`planner-bakeoff` builds the prompt per attempt and tells each one what the
earlier attempts already used.

`planner-bakeoff` now reports **lexical feasibility before story quality** —
five of six frozen plans passed quality while being impossible to write, so the
ranking was over a set that could not exist.

Also fixed here: a determiner two tokens back was tagging a gerund as a noun, so
*"a friend ASKING for help"* put 问 out of reach. A determiner binds to the word
after it and to one behind an adjective, not across another noun — but *"the
meeting"* stays a noun.

### New candidate set on the fixed upstream — the premise problem is solved, the density one is not (2026-08-27)

`bundle-concrete-3` → `bundle-plans-2` / `bundle-plans-2j`. Caps unchanged
(cost 16, off-list 2, words 8, per-sentence 2); `optionalMax` still null.

**The premise, before and after.** Same pedagogical target family, same level,
same models, same per-model count:

| | situation | premise gate |
|---|---|---|
| bundle-1 | *"A friend asking for advice on a conditional life choice, such as whether to accept a new job."* | **cost 21, 4 unsayable** (advice, conditional, choice, asking) |
| bundle-concrete-3 | *"A student sees it's raining, realizes he needs an umbrella, and thinks he should ask a classmate to borrow one."* | **OK — cost 0, 0 off-list** |

Required 如果 / 该 / 需要, opportunity 被 / 中 / 认为.

**Candidate matrix.** All twelve costed with the corrected matcher.

| set | # | model | q | targets | cost | off | words | /sent | premise |
|---|---|---|---|---|---|---|---|---|---|
| before | 0 | qwen | 9 | 3/3 | 33 | 2 | 11 | 4 | accept a new job |
| before | 1 | qwen | 8 | 3/3 | 44 | 6 | 14 | 3 | accept a new job |
| before | 2 | qwen | 9 | 3/3 | 59 | 7 | 18 | 4 | accept a new job |
| before | 3 | gpt-oss | 6 | 3/3 | 28 | 4 | 9 | 2 | accept a new job |
| before | 4 | gpt-oss | 6 | 3/3 | 31 | 5 | 9 | 3 | accept a new job |
| before | 5 | gpt-oss | 4 | 3/3 | 46 | 9 | 13 | 4 | accept a new job |
| after | 0 | qwen | 9 | 3/3 | 40 | 6 | 13 | 4 | caught in the rain, no umbrella |
| after | 1 | qwen | 6 | 3/3 | 35 | 7 | 14 | 4 | borrowing a coat from her mother |
| after | 2 | qwen | 5 | 3/3 | 29 | 4 | 9 | 2 | a bag too heavy to carry |
| after | 3 | gpt-oss | 6 | 3/3 | 49 | 8 | 17 | 5 | needs paper to print a report |
| after | **4** | gpt-oss | 5 | 3/3 | **12** | **1** | **6** | **3** | **a locker he has lost the key to** |
| after | 5 | gpt-oss | 9 | 3/3 | — | — | — | — | forgotten lunch — UNSCORABLE, plan written in Chinese |

**Premise diversity is fixed.** Six candidates, six different scenes — rain,
a borrowed coat, a heavy bag, printer paper, a locked locker, a forgotten
lunch — against six paraphrases of one job offer.

**No candidate is feasible yet, but the failure changed shape.** Before, every
plan failed four or five caps at once by two to four times. After, candidate 4
clears **four of five** — cost 12/16, off-list 1/2, assisted words 6/8 — and
fails only per-sentence density, 3 against 2, in two sentences. Its assisted
vocabulary is all defensible: locker (nothing in the corpus at any level),
备用 spare, 钥匙 key, 条件 condition, 原来 original.

Per-sentence density is a *writing* constraint, not a premise one: the same
words spread over more sentences would clear it. That is the next thing to
work on, and it is downstream of everything this audit was about.

**Nothing here justifies moving a threshold.** No candidate is both
high-quality and feasible: the two 9s are candidate 0 (cost 40) and candidate 5
(unscorable). Calibration still waits for a viable set.

**Two false zeros found and fixed while running this.** The premise gate scored
a Chinese situation as cost 0 (`fab9-premise@2` — UNSCORED with a reason,
cost null), and `assessShapeRisk` scored a Chinese *plan* as cost 0 with zero
assisted words, which made it rank as the only feasible candidate in the set
(`fab9-risk@9` — refuses above 50% Chinese in the beat prose, excluding cast
names and quoted target words; a presence test would have thrown away three of
the six frozen plans, which legitimately write "he 认为 the new job is
dangerous"). Both were gates answering without evidence.

### Sentence density was measured on the planning representation (2026-08-27)

Candidate E of `bundle-plans-2` was the boundary case — cost 12/16, off-list
1/2, assisted words 6/8, clearing everything except density 3/2. The two
offending "sentences":

| beat | lines | the beat's whole `what` | the three concepts |
|---|---|---|---|
| 1 | **6** | *"李明 tries to open his locker and finds the key missing"* | locker (off-list, CENTRAL, 3) · key (钥匙 HSK4 +1, CENTRAL, 1) · missing (想念 HSK5 +2, CENTRAL, 2) |
| 5 | **5** | *"李明 opens his locker with the spare key and stores his books"* | locker (off-list, CENTRAL, 3) · spare (备用 HSK6 +3, CENTRAL, 3) · key (钥匙 HSK4 +1, CENTRAL, 1) |

**What the cap measured.** `sentences()` splits the beat's `what` on English
punctuation `[.!?;]`. Every beat's `what` is a ONE-SENTENCE SUMMARY of a beat
that becomes five or six Mandarin lines, so "sentence 1" was the whole beat.
The cap was reading a property of the English planning representation and
reporting it as a property of the reader's experience — and it silently
duplicated `assistedPerBeatMax` under a second name.

**Verdict: B, a measurement-layer defect.** Both clauses are compound ("… *and*
finds the key missing"), and neither set of three has to share a Mandarin
sentence: 他想打开柜子。/ 钥匙不见了。is two sentences with two taps between them,
inside a beat that has six lines to use.

**The fix.** No Mandarin exists at plan time, so the plan cannot know which
concepts share a sentence — but it does state how many lines the beat becomes,
and that is enough for a lower bound: A distinct assisted words over N lines put
at least `ceil(A/N)` in the worst line however they are distributed. The plan
now rejects only what is impossible to write within the cap, and reports
`minWorstSentence` instead of a `maxPerSentence` it never measured. A beat with
no declared line count is still treated as one sentence. Real per-line density
belongs at realization, where real lines exist — `storyRepairPlanner` already
computes per-line facts there.

**`assistedPerBeatMax` is the same defect, one layer up.** Over 60 observed
beats (mean 5.2 lines), a cap of 2 assisted words per beat implies **0.38
assisted words per line** against a per-sentence cap of 2.00 — it is 19% as
permissive as the check it duplicates. **25 of those 60 beats exceed it, and
zero of them exceed the corrected per-sentence bound.** It asserts a beat is one
sentence, which is exactly what was just disproved. Left unchanged: relaxing it
would admit candidate E, and that decision needs the maintainer.

### The calibration set could not be built (2026-08-27)

`calib-set-1` added 8 more candidates on the same cost-0 premise (2 models × 5,
qwen + gpt-oss). Combined with `bundle-plans-2j`: **14 candidates, 11 scorable,
0 feasible.** §7 asked for at least 3 feasible and 3 infeasible; the set is
uniformly infeasible, so the policy sweep §8 asks for cannot be run.

| dimension | fires | uniquely rejects | min observed | cap |
|---|---|---|---|---|
| `costBudget` | 10/11 | 0 | 12 | 16 |
| `offListMax` | 9/11 | 0 | 1 | 2 |
| `assistedWordsMax` | 10/11 | 0 | 6 | 8 |
| `assistedPerBeatMax` | 10/11 | **1** (candidate E) | 2 | 2 |
| `minWorstSentence` | **0/11** | 0 | 1 | 2 |
| `optionalMax` | — | — | — | null |

**Cost does not track quality.** The three plans scoring 9 cost 40, 25 and 23;
the two cheapest (12 and 29) both score 5. That is the correct relationship for
two independent gates — the cost gate protects comprehensibility, not story
quality — but it means quality cannot be used as the yardstick for calibrating
it. **The yardstick has to be a realized story a learner can actually read, and
none exists yet.** Until one does, every threshold is a guess, which is what the
maintainer's own sequencing already said.

**Empirically justified today:** `minWorstSentence` is provably correct but
inactive (0/11 — its regressions show it rejects a genuinely impossible beat).
No other dimension has been shown to separate a desirable plan from an
undesirable one, because nothing in the set is desirable-and-feasible.
`optionalMax` stays null.

**Planner compliance defect, separate:** 4 of 14 candidates (29%) wrote the plan
in Chinese despite the brief's first line being *"Write NO Chinese sentences:
this is a plan, in English"*. They are now correctly UNSCORABLE rather than
free, but they are wasted generations.

**Gloss-coverage gap, separate (same class as 被):** *missing* matches 想念 HSK5
*"to miss; to remember with longing"* — the wrong sense. The corpus says
"missing/gone" with 不见了 (不见 is HSK 3, and published stories use it: 苹果不见了),
but 不见's gloss is *"not to see; not to meet"*, so nothing in the data can reach
it. Costs candidate E 2 points and one assisted word. Not patched.

### assistedPerBeatMax removed; writer bakeoff built; no realized story yet (2026-08-27)

**`assistedPerBeatMax` had no independent invariant, and is gone from the
gate.** A beat is five or six Mandarin lines, so "at most N assisted words per
beat" asserts a beat is one sentence — the error `minWorstSentence` was built to
replace. Over 60 observed beats (mean 5.2 lines) a cap of 2 implied **0.38
assisted words per line** against a per-sentence cap of 2.00, rejected 25 of
those beats, and **zero of them violated the line-normalized bound**. Everything
it could legitimately protect is already covered: sentence crowding by
`minWorstSentence`, whole-story load by `assistedWordsMax`. It is now
`null` and reported as `budget.maxPerBeat`. No replacement number was invented.

**Feasible plans exist.** 35 candidates across four batches on the same cost-0
premise; with only semantically justified gates, **3 are feasible** and the rest
are not — no threshold was moved to get there.

| plan | model | q | cost | off | words | minWorst | premise |
|---|---|---|---|---|---|---|---|
| calib-3 **B** | gpt-oss | **9** | 15 | 2 | 6 | 1 | caught in the rain, needs an umbrella |
| calib-3 **C** | gpt-oss | 5 | 16 | 2 | 7 | 1 | forgot his bus card |
| 2j **E** | gpt-oss | 5 | 12 | 1 | 6 | 1 | locker he has lost the key to |
| calib-3 A | gpt-oss | 9 | 37 | 7 | 13 | 1 | phone battery low — INFEASIBLE |
| calib-2 A | qwen | 8 | 114 | 18 | 33 | 3 | clogged sink — INFEASIBLE |
| calib-2 N | qwen | 4 | 131 | 22 | 38 | 3 | formal qipao photo — INFEASIBLE |

**Models as configured.** Planner and writer are both dispatch inputs with no
committed default; the established A3 configuration is **`groq:qwen/qwen3.6-27b`
with `reasoning_effort: none` for realization and judging**, `gpt-oss-120b` for
planning comparison and line-repair fallback. **No `temperature` or `top_p` is
sent at all** — `llmDirect.mjs` posts only `model`, `max_tokens`, `messages` and
optionally `reasoning_effort`, so generation runs at the provider default.
Groq offers exactly three usable text models (`qwen3.6-27b`, `gpt-oss-120b`,
`gpt-oss-20b`); Gemini is wired into `llmDirect` and its key is present, but it
has **never been generation-probed** — a probe was dispatched and did not land.

**Writer bakeoff: harness done, evidence not.** `writer-bakeoff.mjs` freezes a
plan, hands the identical plan/manifest/vocabulary/brief to every writer, shuffles
the outputs into W1..Wn by a key derived from the PLAN (so a writer is W1 on one
plan and W2 on the next), stores the mapping in the artifact rather than beside
the stories, and judges blind with a model that is not one of the writers.
`storyRealizedDensity.mjs` reads a finished story the way the reader does and
reports per-line taps; `compareDensity` classifies the plan-time bound against
it as AGREE / FALSE_POSITIVE / FALSE_NEGATIVE.

**Five runs produced zero realized stories.** Each found a real defect, all now
fixed, and the last was pure quota exhaustion:

| run | what stopped it | disposition |
|---|---|---|
| writer-bake-1 | scaffold's 400-token budget is spent on thinking by a reasoning model | fixed — `--scaffold-tokens`, default 900 |
| writer-bake-2 | 把 (HSK 3) rejected as an uninvited *character*: its gloss says "to hold a **baby** in position for defecation" | fixed — a word names a person only when a person IS one of its senses |
| writer-bake-3 | 2 of 4 HTTP 429; 1 qwen `repair_drift`; 1 correct rejection of an infeasible plan's 充电 (HSK 5) | rate limit + a real qwen compliance failure |
| writer-bake-4 | title 李明和小红 rejected as "1 characters" — `analyzeStory` skips names, so only 和 was counted | fixed — length is the length of the title |
| writer-bake-5 | both writers HTTP 429, provider asking 518s and 1022s more | quota exhausted; infrastructure, not model evidence |

So the writer question is **INSUFFICIENT EVIDENCE**. Nothing comparable was
produced: no story reached the deterministic checks, so §9's plan-time vs
realized comparison has no data either.

**Planner language compliance (separate from writing quality):**

| planner | plans in Chinese despite an English-only contract | structural PASS |
|---|---|---|
| qwen3.6-27b | **0/14 (0%)** | 11/14 (79%) |
| gpt-oss-120b | **3/22 (14%)** | 19/22 (86%) |

gpt-oss writes the cheaper, more concrete plans (all three feasible ones) and is
the one that ignores the output-language contract. qwen never does, and its
plans cost two to eight times more. These are different failures in different
models, and neither says anything about either model as a *writer*.

**Source-data defects found here, all the same family as 被** — the vocabulary
row cannot express a word the language plainly has, so nothing downstream can
reach it:

| item | what is in the corpus | what is missing |
|---|---|---|
| 被 | *"quilt; to cover (with)"* | the passive marker, its primary HSK 3 sense |
| 不见 | *"not to see; not to meet"* | "gone / missing" — published stories already use 苹果不见了 |
| 没 | **absent entirely** (only 没有) | the ordinary negation, which blocks titles like 手机没电 |
| 公交 | absent (公交车 is HSK 2) | blocks 公交卡, the central object of a plan scored feasible |

The last one is worth its own note: plan C scored feasible because "bus" (公交车)
and "card" (卡) are both in level, but the realization needs the compound 公交卡,
which is not. **Concept-level feasibility does not guarantee compound-level
sayability**, and that gap is only visible once something is written.

### Target-bundle selection moved upstream, and the eligible set is finally non-empty (2026-08-26)

Four stored plans had been through placement viability and every one failed on
at least one of 男人 / 女人 / 关系 — always the same reason: the manifest
demanded the word and the story had no reason to say it. The fix is not in the
planner or the writer. It is that the manifest asked for five specific words at
once and left the planner to invent a reason for each.

`storyTargetBundle.mjs` chooses the words BEFORE the story is planned:
**REQUIRED** (a real communicative role, and they cohere as one story),
**OPPORTUNITY** (worth reinforcing if they fit; omitting them fails nothing),
**DEFERRED** (no compatible context yet — later, not never). The judgement asks
two separate questions, because individually storyable words can still be a bad
bundle when each needs its own subplot; selection from those answers is
deterministic. No word is blacklisted: 男人 passes the same machinery when it
tells two people at the door apart.

Deferral is recorded — times deferred, when, last real contextual exposure — and
two deferrals promote a word above anything fresher as soon as a context
appears, so difficult words are not silently starved. FSRS weakness has a field
and is left for the app side.

**First run (`bundle-1`).** Pool of 8; selected 如果 / 需要 / 认为 for *"a friend
asking for advice on a conditional life choice"*; deferred 被, 中, 该, 像, 生活
with reasons (被 was glossed "quilt" — the single-character gloss issue above).

**Candidates from that bundle (`bundle-plans-1`), same prompt and gates:**

| | structural | quality | JOINT |
|---|---|---|---|
| Qwen | 3/3 | 3/3 | **3/3** |
| gpt-oss | 3/3 | 2/3 | **2/3** |

against 0/6 and 0/6 for the original target set. **5 of 6 plans clear both bars.**

**Eligibility (`bundle-eligible-1`): plan B passes all four gates** — structural,
quality 6, A3.2 ASSISTED_OOL (4 assisted, cost 10/12), and placement viability
PASS on all three targets, each with a real role (*"marks the speaker's
subjective view, distinguishing advice from fact"*). Nothing was relaxed.

**The binding constraint has moved to lexical feasibility.** The three
highest-quality plans (qwen, 8–9) are all LEXICALLY_UNSAFE: D on 3 off-list
words against a cap of 2, E on cost 18/12 for a salary-and-advice story. The
gates are now trading quality against vocabulary — worth watching, because the
plan that survived is the one scoring 6, not the ones scoring 9.

### A3.2 is now comprehensibility, not purity (`fab9-risk@4`, 2026-08-26)

The product decision changed: a learner can tap any word, so a little
above-level vocabulary is desirable when it buys natural Chinese. Concepts are
classified IN_LEVEL or ASSISTED_OOL, and a plan is IN_LEVEL, ASSISTED_OOL or
LEXICALLY_UNSAFE. `ASSISTED_POLICY` holds the provisional budget — 4 assisted
words preferred / 8 max, 1 per beat preferred / 2 max, distance charged (+1=1,
+2=2, +3 or off-list=4, beyond=6), cost budget 12, and a 90–95%
at-or-below-level target for the finished text, which the deterministic
validator measures because there is no Chinese at plan time. Every number is
configurable per call and reported next to the verdict it produced.

**Three bugs of my own that the census caught, in order:**

1. **`-s` read as a verb.** 邻居 (HSK 3) and 谢谢 (HSK 1) were charged as
   off-list because "neighbors" and "thanks" end in -s. In beat prose that is a
   plural far more often than a verb; -ing and -ed stay.
2. **A substring coincidence counted as in-level.** "downstairs" was IN_LEVEL
   because 楼梯 is glossed "stair; staircase" — an out-of-level concept
   disguised as an in-level one, the one thing this must never do. A weak match
   is now assisted, pays the off-list price, and records the near miss.
3. **A plural gloss token collides.** "flat" (deflated) matches 公寓 "apartment
   building; block of **flats**". Still ASSISTED, so the gate is right; the
   attributed word and its cost (2 instead of 4) are wrong. **Open.**

**Known false-negative class, left deliberately.** An English noun whose Chinese
entry glosses only the verb reads as assisted: "go for a **walk**" does not
reach 走 (HSK 2, "to walk"), exactly as "the **help**" did not reach 帮助 before
the target exemption. Nothing in this dataset separates that from "a **tire**"
vs 累 "to tire", which is the bug the POS rule exists to stop. Under the new
model the cost is bounded — a false negative charges the budget instead of
declaring a plan infeasible.

**Census (`census-6/preflight.json`), original → assisted model:**

| plan | quality | before | after | assisted | cost |
|---|---|---|---|---|---|
| H | 9 | MEDIUM | **LEXICALLY_UNSAFE** | 6 | 20/12 |
| C | 9 | MEDIUM | ASSISTED_OOL | 3 | 12/12 |
| A | 7 | MEDIUM | LEXICALLY_UNSAFE | 8 | 24/12 |
| G | 6 | HIGH | **ASSISTED_OOL** | 3 | 7/12 |
| D | 9 | HIGH | LEXICALLY_UNSAFE | 7 | 26/12 |
| F | 5 | MEDIUM | ASSISTED_OOL | 3 | 10/12 |
| E, B | 8, 4 | LOW, MEDIUM | IN_LEVEL | 0 | 0/12 |

**轮胎 is recognised honestly**: off-list, cost 4 of 12 — comfortably affordable
on its own. H fails on accumulation (tire, downstairs, friendship, stronger,
flat, tool), not on one central noun. G improved from HIGH to ASSISTED, which
is the methodology change working as intended: a wrench and a repair are worth
tapping.

**Eligible set is still empty.**

### The adversarial review, and what it changed (2026-08-26)

Six reviewers went at `fab9-risk@4`; 28 of 55 claims were verified before the
run hit a session limit and 12 survived refutation. Confirmed and fixed in
`fab9-risk@5`:

- **A stem collision reopened the tire bug on the plural.** "tired" and "tires"
  both stem to `tir`, so 轮胎's plural reached 累 through the *adjective* sense
  while the verb sense was correctly blocked. Inflections may now only meet
  across a participle through a sense the gloss marks verbal.
- **The dearest word was charged, not the nearest** — cost depended on corpus
  row order, and the artifact named the wrong word.
- **A subordinate clause was a free channel** for the entire budget.
  Incidental material is charged at half: droppable, not free.
- **An UNSAFE verdict named no words**, so the one permitted replan re-ran the
  planner on identical input.
- **Off-list words outran the validator** — they arrive downstream as UNKNOWN
  words, where the gate is strict. `offListMax` (2) makes the plan-time promise
  answerable to it.
- **A partial policy override crashed** (`{costBudget: 40}` threw).

Charging incidental material then opened three smaller holes, all caught in the
next census: target **intents** ("Description", "Social bonding") were billed as
story vocabulary; legitimate inflections ("heard" vs 听见) were punished by the
weak-match rule; and `isn't` was charged as the word "isn".

**Process note.** Commit `67d58ef` swept in an `assistKey()` helper written into
the working tree by a review agent while `git add -A` ran. The code is sound and
is now read, extended and specced — but it entered under a message describing
only the `-s` fix.

### Census (`census-8`), original → assisted model

| plan | quality | before | after | assisted | cost | off-list |
|---|---|---|---|---|---|---|
| H | 9 | MEDIUM | LEXICALLY_UNSAFE | 7 | 17/12 | 4/2 |
| C | 9 | MEDIUM | LEXICALLY_UNSAFE | 5 | 16/12 | 4/2 |
| A | 7 | MEDIUM | LEXICALLY_UNSAFE | 19 | 39/12 | 10/2 |
| D | 9 | HIGH | LEXICALLY_UNSAFE | 15 | 38/12 | 12/2 |
| F | 5 | MEDIUM | LEXICALLY_UNSAFE | 11 | 23/12 | 6/2 |
| **G** | 6 | **HIGH** | **ASSISTED_OOL** | 4 | 8/12 | 1/2 |
| E | 8 | LOW | IN_LEVEL | 0 | 0/12 | 0/2 |
| B | 4 | MEDIUM | ASSISTED_OOL | 1 | 2/12 | 1/2 |

轮胎 costs **2 of 12** — affordable on its own, exactly as intended. H fails on
accumulation (downstairs, stronger, flat, tire, tool, wrench, repair) and on
carrying four words the learner list does not have at all.

**Eligible set: still empty.** G, the plan the methodology change rescued, was
judged on placement viability for the first time and failed on 女人, 男人 AND
关系 — *"a generic label for a character already established by name"* — the
same reason C failed, from the other model. **Four of the eight plans have now
been through the viability gate and every one fails on at least one of those
three words.** The required target set itself may be the thing that cannot be
placed naturally in a five-beat story.

### A3.2 matches a noun to a verb of the same spelling (open, found 2026-08-25)

`a3-H-2` ran frozen plan H — a bike-tire repair story — and stopped at the
lexical scaffold: the sketch for 帮助 in beat 1 needs to name the tire, and
**轮胎 is absent from the vocabulary at every level** (so is 修).

A3.2 had rated that beat MEDIUM, reporting `tire=supported`. Reproduced with
the real glosses:

```
tire   → supported via gloss → 累
```

累 is glossed **"tired, to tire"**. The gate matched the noun *tire* to the
verb *to tire*, concluded the object was sayable, and let a plan whose central
object cannot be named through the feasibility gate. The same collision put 累
at the top of the retrieval suggestions offered to the writer, where 自行车
(HSK 3, and the obvious way to talk around it) never appeared.

The fix is the part-of-speech agreement the synonym bridge already uses: the
glosses mark verbs with a leading "to", and a direct gloss hit should respect
that just as `buildSenseSynonyms` does. **Re-run feasibility over the stored
candidates afterwards** — H's MEDIUM may become HIGH, which would change the
eligible set.

Secondary, and real: given a correct repair brief naming 轮胎, permission to
delete it, and eight alternatives, the writer returned the identical sentence
on its retry.

**Fixed 2026-08-25 (`fab9-risk@3`).** `glossSenses()` reads each gloss sense
and its part of speech once, the index is built sense by sense, and
`senseCompatible()` gates every match. On the English side the sentence marks
the concept: a determiner in front makes a noun, an inflection without one
makes a verb, anything else stays unknown and never blocks. A word the story
TEACHES is exempt — 帮助 is glossed "assistance; aid; to help", and calling a
story's own target missing is never right.

Corrected census over all eight stored plans (`census-3/preflight.json`,
nothing re-planned, no dimension re-judged):

| | A3.2 before → after | eligible |
|---|---|---|
| H | MEDIUM → **HIGH** (flat, tire, downstairs, tool) | YES → no |
| C | MEDIUM → MEDIUM | no (viability) |
| A | MEDIUM → MEDIUM | no (viability) |
| D, G | HIGH → HIGH | no |
| F, B, E | unchanged | no |

**No candidate's verdict improved**, which is what removing false support
should look like. **Eligible set is now empty.**

**Residual false negative, in the verb direction.** C beat 4 reads "…and
thanks him", tagged a verb by its inflection; 谢谢 is glossed **"thank you"**,
which carries no "to" and so reads as non-verbal, and 谢谢 is not a target. The
beat is MEDIUM either way so nothing turned on it here. Worth noting that the
noun→verbal direction is what caught the tire, while the verb→noun direction
has so far produced one false negative and no catches.

### Target-placement viability is now a gate — and it changed the selection (2026-08-25)

`storyTargetViability.mjs` judges every target→beat placement on its own:
could a competent writer use THAT word in THAT beat, leaving the event
unchanged, without labelling the obvious, defining something so the word can
appear, or writing a line that would be cut if the word were not required.
One fatal placement makes a plan ineligible whatever its quality score.

Run over the three stored eligible candidates (`viability-1/preflight.json`,
nothing re-judged but this):

| plan | quality | verdict | failing placements |
|---|---|---|---|
| C (qwen) | 9 | **ineligible** | 女人→b1, 男人→b2, 关系→b6 |
| A (qwen) | 7 | **ineligible** | 男人→b4 |
| H (gpt-oss) | 9 | **eligible** | — (必须→b3 fails, but it is optional) |

C fails on both gender words for the general reason, not a story-specific one:
*"the reader already knows … labelling him adds no narrative value beyond
satisfying the word list"* — and 关系 too, as *"gratuitous meta-commentary"*.
The 女人 placement that happened to realize grammatically in a3-final-11 fails
the same way; passing beat realization was luck, not viability.

**Known gap, deliberately left:** the gate fails a plan only on REQUIRED
placements, as specified. H's 必须 → beat 3 was judged unwritable and H is
still eligible, yet `beat.targets` lists 必须, so the beat realizer will be
asked to use it — the same instruction that produced 那个男人就是小红. Either
optional targets should be droppable from a beat when the gate fails them, or
the gate should fail on any placement the realizer will be told to satisfy.

### A gender word placed as a label has no natural sentence (open, found 2026-08-25)

`a3-final-11` got beat 1 accepted on the first attempt (judged 6) and then lost
beat 2 twice, both times to the same contradiction:

```
a1  那个男人就是小红。   judged 1 — "calling a woman a man makes the text nonsensical"
a2  那个男人就是小红。   judged 1 — "fatal contradiction"
```

The beat gate is working. What it is enforcing is unwritable: plan C places
男人 in beat 2 with `refersTo: Li Ming` and the reason *"to identify Li Ming's
gender role when he enters the scene"*, in a beat whose only man is the
viewpoint character. The honest realization is 李明是一个男人 — a sentence with
no reason to exist — so the writer reached for a contrastive one and attached
the label to the wrong person, twice.

Both gender targets are placed this way; 女人 in beat 1 survives only because
这个女人很累 happens to read naturally. **The plan-quality judge scored this
plan targetFit 8 and overall 9.** A target with a real communicative purpose is
exactly what `target_no_intent` and the judge's targetFit dimension exist to
check, and "Description" passed both.

That is a plan-selection question, not a beat-realization one, and nothing has
been changed for it.

### Beat realization: a decorative detail and a narrated quote (open, found 2026-08-25)

`a3-final-7` is the first run to clear the lexical scaffold end to end — title
李明帮忙, five valid target sketches, six valid anchor sets — and it stopped at
`BEAT_REALIZATION_FAILED` on beat 1 after both attempts:

```
a1  ... 小红擦了擦额头上的汗。          unknown_words: 额头、汗 (2, max 1)
a2  ... 他走过去问：小红，你需要帮忙吗？  unknown_speaker: "他走过去问"
```

**a1** is the writer decorating: wiping sweat from a forehead is not in the
beat, and it costs two words the reader does not have. The limit is one and it
did not move.

**a2 was otherwise clean** — 5 lines, out-of-level 2.0%, zero unknown words,
the target present. Its only fault is form: 他走过去问：… is a narration clause
introducing a quote, and the house format is a bare name before the colon.

Worth fixing together with it: **the message is wrong.** `narrated_speaker`
only fires when the prefix is exactly a cast name (小明说), so a fuller clause
falls through to `unknown_speaker` and the writer is told the speaker is not in
the cast — which is not the problem and does not lead to the fix.

Not touched: this is the next layer, reported rather than changed.

### A3.1 sketches: a bare character where the word is a compound, and a drifting retry (open, found 2026-08-24)

`a3-final-3` re-ran frozen plan C through the corrected scaffold rules and
stopped earlier than before, at `TARGET_SCAFFOLD_FAILED` on beat 1's sketch
for 女人:

```
a1  这个女人很累，她拿着一个大绿箱子。   non-vocabulary text: 绿
a2  这个女人提着大盒子，很累。          non-vocabulary text: 提 · above-level: 盒子
```

**Everything that sentence needs is in level.** 绿色 is **HSK 2**, 箱子 is HSK 3,
拿 is HSK 2, 大 is HSK 1 — 拿着一个大箱子 was available. Two mechanisms:

1. **A bare character where the entry is a compound.** 绿 is not a vocabulary
   item; 绿色 is. Same family as the anchor fragmentation fixed in
   `fab9-scaffold@2`, but inside a sketch and against ordinary vocabulary
   rather than a frozen cast name or target.
2. **The retry drifted instead of correcting.** Told exactly which token was
   bad, the writer rewrote the whole sentence and introduced two NEW
   violations (提, absent at any level; 盒子, HSK 4) while dropping the words
   that had been fine.

Note what this is not: the beat's own risk was LOW/MEDIUM, and A3.2 was right —
the green box is incidental detail a beat can lose. The sketch stage has no way
to say so, and the deterministic gate cannot drop the word itself without
rewriting the story.

The three `fab9-scaffold@2` fixes are covered by regressions but were **not
exercised by this run** — it failed before any anchor set was generated.

### A3.1 scaffold: one bad anchor sinks the set, and the retry degenerates (open, found 2026-08-24)

`a3-final-2` ran the first eligible plan (C: structural PASS, quality 9,
A3.2 MEDIUM) and stopped at `BEAT_LEXICAL_SCAFFOLD_FAILED`, beat 3 — a beat
whose content is "Li Ming asks if the woman needs help with the box", which
its own usage sketches said perfectly (你需要我帮忙吗？ / 你需要我的帮助吗？).

Two separate defects, both in beat-anchor generation:

1. **All-or-nothing validation.** Attempt 1 returned 后来、门口、女人、拿、很重、不用
   and was rejected whole for one word: 很重 (重 is HSK 4). Five of the six were
   valid and the gate only requires three.
2. **The retry got worse, not better.** Told 重 was above level, attempt 2
   returned 李、明、女、人、拿、包 — single characters, including the cast name
   李明 and the target word 女人 broken apart. Rejected as non-vocabulary, and
   the one-retry rule ended the run.

Also seen, and not currently checked: the beat 2 sketch 李明的爸爸是大男人
passed. It introduces 爸爸, who is not in the cast — the sketch validator
checks vocabulary but never the closed cast, so a downstream stage can add a
character the plan does not have.

Nothing was fixed: the layer is identified, and which of the three to change
is a decision, not a cleanup.

### A3.2 lexical risk only sees a concept if the gloss uses that exact English word (open, found 2026-08-24)

The first full A3 run on a frozen, high-quality plan (`a3-final-1`, Qwen plan
D: structural PASS, overall 9, causality 9, chronology 10, plausibility 10)
never reached prose. It stopped at the A3.2 preflight with
`SHAPE_LEXICAL_FEASIBILITY_FAILURE`, blocking on: large, sweating, grip,
slipping, struggling, slips, falls, lift, carry.

**Some of those blocks are wrong.** `conceptSupport` matches an English
concept against the tokens of a learner-list gloss, with no synonym coverage,
so a supported action is invisible whenever the gloss uses a different English
verb. Reproduced with the real glosses:

| concept | verdict | truth |
|---|---|---|
| carry | none | 搬 is **HSK 3** — "to move (sth relatively heavy or bulky)" |
| lift | none | 搬 / 起来 (HSK 2) |
| large | none | 大 is **HSK 1** — glossed "big" |
| move | supported (搬) | the same word, found only under its own gloss word |
| hold | supported (拿) | correct |

So beat 5's HIGH ("lift, carry") is a false block. Beats 1-2 are a fair call:
sweating, grip, slipping and falls (掉 is HSK 4) have no in-level cover.

**Second, upstream:** plan selection has no lexical-feasibility signal at all.
The plan judge scores causality, chronology, plausibility, simplicity, target
fit and suitability — none of which ask whether the story can be *said* at
this level. A premise built on fine physical detail (sweating hands, a
slipping grip, a box hitting the floor) can therefore score 9/10 and win.

**Matcher fixed 2026-08-24 (`fab9-risk@2`).** Two bridges, both built from the
canonical dataset and neither hardcoded to a concept: sense synonyms (a gloss
lists alternative translations of one word, so its single-word senses are
synonyms — 抱 "to hold; to carry" gives hold ~ carry; linked only when the
senses agree in part of speech, which the glosses mark with a leading "to")
and component heads (an above-level compound whose head is an in-level word
means the reader has the simpler word — 大量 → 大). Re-run on the same frozen
plan D with the real corpus (`preflight-2/preflight.json`, 4998/4998 rows
glossed):

| beat | before | after | why |
|---|---|---|---|
| 1 | HIGH | MEDIUM | large → 大量 → 大 (HSK 1); heavy → 搬 (HSK 3) |
| 2 | HIGH | **HIGH** | slips (absent), falls (掉 is HSK 4) — genuine |
| 5 | HIGH | LOW | lift → "raise" → 起 (HSK 3); carry → "hold" → 拿 (HSK 2) |

The risk arithmetic and every threshold are unchanged, and the gate's original
cases still rate HIGH — 轮子 (wheel, HSK 6) stays a gap because 轮 is not a
word the reader has.

**Resolved 2026-08-24: feasibility is a prerequisite for selection.** Plan D
was rejected, not repaired. Ranking now sees only plans that pass the adapter,
the structural validator AND A3.2; a genuine HIGH is ineligible regardless of
quality score, and lexical risk stays a three-state verdict rather than a
number blended into quality.

Measured retrospectively over the eight stored transition-contract plans
(`eligibility-1/preflight.json`, no regeneration, no re-judging):

| | structural | quality | lexically feasible | **eligible** |
|---|---|---|---|---|
| Qwen | 4/4 | 3/4 | 3/4 | **2/4** |
| gpt-oss | 2/4 | 3/4 | 3/4 | **1/4** |

Two of the eight lose on feasibility alone: plan D (slips, falls) and plan G
(**wrench, repair** — exactly the class the gate was built for). Eligible, by
recorded quality: C (9), H (9), A (7).

### Planners omit beat-to-beat movement, and it is content, not notation (open, found 2026-08-24)

Measured on the twelve stored plans in `data/story-candidates/planner-bakeoff-1t/`
and `compile-1/compile.json`. Both planners were run on one manifest, one
prompt, one validator: **joint pass 0/6 each**. gpt-oss lost all six plans to
`unexplained_move`; Qwen lost two to unparseable JSON and two to unplaced
targets.

`storyPlanCompiler.mjs` was built to test whether that was serialization —
the plans do often say how the cast travelled, just in `what` or inside
`where` instead of in `arrivedHow`. It compiles the structural fields out of
the plan's own words and never invents any. **Answer: serialization was not
the main blocker.** It recovers exactly one plan of six (structural 0/6 → 1/6),
and joint pass stays 0/6, because that plan's story quality was 4/10 anyway.

The residual is real content: in E, G, H, B and F the cast arrives in a lobby,
a courtyard, a living room and an apartment with nothing in the plan saying
anyone went there. A planner writing a five-beat story simply does not narrate
its transitions.

**Resolved 2026-08-24 by asking the planner instead of the code.** The
planning contract now carries `location` and `transition_from_previous`
("same_place", or the movement the planner intends), and
`storySemanticShape.mjs` renames that into the strict schema with no
inference of any kind. Measured on 4 fresh plans per model
(`data/story-candidates/transition-1/`), same validator, same thresholds:

| | before | after |
|---|---|---|
| Qwen joint | 0/6 | **3/4** |
| gpt-oss joint | 0/6 | **2/4** |
| `unexplained_move` | 6/6 of gpt-oss plans | **0** |
| transitions stated | n/a | **9/9**, 0 contract violations, 0 adapter losses |

Watch one thing: Qwen's plans move much less (2 required transitions across
4 plans, against gpt-oss's 7), so part of its structural lead is staying in
one room. Its quality scores are the run's highest, so it is not buying
structure with dullness — but a planner that never leaves the kitchen would
be a regression worth catching early.

**Method note worth keeping.** The compiler's first two measured "successes"
were its own fabrications — it read "the box **has been moved** thanks **to
their teamwork**" as travel, and reused one beat's arrival for the next beat
by matching the shared word "apartment". Both were caught by reading the
compiled output, not by the specs; both are now specs. Any future harness that
derives a field must record its provenance and be read line by line before its
numbers are believed.

### Canonical segmentation splits unknown compounds into single characters (open, found 2026-08-22)

**Do not fix this without a separate investigation** — it lives in the canonical
vocabulary engine (`src/storyReading.js` → `segmentLine`, read through
`storyCorpusCalibration.analyzeStory`), which the reader, the FAB-5 coverage
audit, the calibration and the FAB-10 validator all share. Changing it would
move readability and coverage numbers **globally**, so it needs regression
examples and a measured before/after, not a quick patch.

**What happens.** A compound that is not itself a vocabulary entry can fall
apart into its characters, and each character is then judged as its own word.
Measured example (repair-2, `data/story-candidates/repair-2/`): a generated
line containing 公交站 was rejected by the per-line gate for "introducing"
公 (HSK 6) and 交 (HSK 4) — neither is a word the line uses, and the original
line's 公交车站 produced no such reading. Same class as the single-character
findings in the targetability work (被 glossed "quilt", 中 "China").

**Impact so far:** none on any decision. In repair-2 the affected candidate
scored 3/10 with the semantic judge and would have lost anyway. The risk is
false rejections in the per-line gate and inflated out-of-level counts for
stories using unlisted compounds.

**When it is investigated,** start from: which compounds in the published
corpus decompose this way, whether the fix belongs in segmentation or in
treating single-character residue as structural (as `storyTargetability.mjs`
already does for targeting), and what the change does to FAB-5's per-word
`availableByLevel` numbers.

### Targeted story generation: the free-tier ceiling (FAB-9, measured 2026-08-21)

**Anthropic is not available to this project** (no API billing), and the
fallback providers were measured rather than assumed — evidence in
`reports/llm-smoke.json` and `data/story-candidates/bench-*/`.

- **Gemini is dead, not throttled.** All 11 models probed return HTTP 429
  *"Your prepayment credits are depleted"*. Nothing on the Gemini path can run
  until credits are topped up — including the existing `serial-*` and
  `examples`/`meanings` content tasks.
- **Groq works but caps a request at 8000 tokens/minute** (`on_demand` tier).
  The pipeline inherited `max_tokens: 6000` from the serial generator, so
  prompt + budget hit HTTP 413 *"Requested 8999"* on every draft. Fixed by
  deriving the budget from the manifest (`outputBudget`), but the ceiling still
  bites: a 4-story batch spends 39-47 requests with **70-80% of them 429'd**.
  **Mass production is not viable on this tier** — that is a billing decision,
  not an engineering one.
- **Model trade-off, 5 benchmark rounds, 0/20 accepted.**
  `qwen/qwen3.6-27b` (needs `reasoning_effort=none`, or it spends its whole
  budget thinking) writes the best Chinese by a wide margin — real narration,
  character voices, genuine hooks — but ignores the constraints: 18-77 distinct
  out-of-level words against a cap of 3, and 33-87 lines against a max of 38.
  `openai/gpt-oss-120b` (needs `reasoning_effort=low`) obeys far better —
  21-23 lines, 9-16 out-of-level — but writes flat, near-all-dialogue prose and
  visibly bends sentences to force target words in (`我受到了她的笑容`).
- **Open calibration question:** `maxOutOfLevelDistinct: 3` (HSK 3) came from
  the published corpus's p75. No free-tier model got within 3× of it. Either
  the cap needs revisiting against what generation can actually achieve, or
  generation needs a two-stage write-then-simplify pass. Decide before the next
  pilot.


- [ ] **Four small letterbox bars in the two already-shipped Inkbound episodes.**
  Found on 2026-07-30 by the bar check newly added to
  `tools/manhua-contact-sheet.mjs`, which did not exist when those episodes were
  reviewed. 第一话: `panel-08-teacher` (bottom 6%), `panel-11-stroke` (top 6% and
  bottom 9%), `panel-13-watcher` (left 11%). 第二话: `panel-21-hook` (right 6%).
  All are small, all are dark-on-dark, and none of them puts a bubble on a bar —
  which is why nobody saw them. **Deliberately not fixed here:** reworking
  published art means a force re-fetch and a new commit on live episodes for a
  defect no reader has noticed, and this batch already spent three rounds on the
  bars that mattered. Worth doing the next time either episode is touched for
  another reason. The cause and the prompt wording that avoids it are in
  `docs/STORY-BIBLE.md` §6.

**Focus: Chinese only.** Japanese and Russian are paused until the app scales; the
gate lives in `PUBLIC_LANGUAGES`/`ADMIN_LANGUAGES` in `src/languageTheme.js` (add a
language key back to un-pause). The non-Chinese content items below are kept for
when we resume, not scheduled.

- [ ] **25 HSK 6 words still have no example sentence** (down from 335 on 2026-07-28; level 6 stands at 1596/1621). Levels 3, 4 and 5 are complete. Nothing is broken — this is purely a free-tier quota wall, and it does **not** clear on the hour. Two runs have now confirmed the shape of it: the 16:06 run wrote 300 and stopped at `Used 99085`; the 17:21 re-run, 65 minutes later, got only **10 more** words before stopping again at `Used 99430 / Limit 100000`, `retry-after: 3631`. Groq's tokens-per-day is a **rolling 24-hour window**, so an hourly re-run only recovers whatever trickles out of the window — roughly 10 words a run. Don't loop it. Either wait ~24h from the 16:06 bulk run for the window to clear properly and finish the last 25 in one pass, or use a key with real headroom (Gemini's daily free tier resets at midnight Pacific and would cover 25 words easily). Re-run is Actions → `examples-fill`, `language: chinese`, `level: 6`. History below.
- [ ] **335 HSK 3-6 words still have no example sentence.** ✅ *Mostly resolved 2026-07-28 — 300 of 335 filled; see the entry above.* The Tatoeba backfill (`backfill-examples.mjs --levels 3-6 --apply`, Actions task `examples-hsk3-6`) matched **4,160 of 4,495** on 2026-07-28 and is now exhausted — the remainder simply has no Tatoeba sentence containing the word. Left: level 3 ×3, level 4 ×33, level 5 ×74, level 6 ×225 (the tail is the rarest vocabulary, so it skews to level 6). Finish with the LLM path, one level at a time: Actions → `examples-fill`, `language: chinese`, `level: 3` … `6`. That path is already paged and stops early on a spent quota (`f51c626`) and reports a refusal instead of retrying it 46 times (`6834533`), so a quota wall costs one short run, not a burned hour. ⚠️ **Gemini's free daily quota is spent** — the 15:43 level-3 run got a 429 on all four attempts and wrote nothing. `llm.mjs` now fails over to Groq after three consecutive quota refusals, so the next run finishes on the standby; if both are walled, the fill simply has to wait for the daily reset. Nothing is broken meanwhile — the fill-in-the-blank question builder already filters to rows whose `example_sentence` contains the word (`src/fillBlank.js`), so a missing example just means that word never becomes a cloze question.
- [x] **Azure flashcard TTS can't run in CI — RESOLVED 2026-08-07: the owner added `AZURE_SPEECH_KEY`/`AZURE_SPEECH_REGION` as Actions secrets; run #108's env dump shows both set, and the 21-word regen ran successfully through Actions the same day (see §Learning quality). What remains open from this entry is only the optional per-level HSK 3–6 `tts-flashcards` pass for slow-word/sentence audio.** *(Re-confirmed 2026-08-03: a `tts-flashcards` dry run on that day's branch still shows both Azure vars empty in the workflow env — the 2026-08-02 story-audio batch must have run outside Actions. Adding the two secrets also unblocks the 21-word reading-fix regen in §Learning quality.)* `tts-flashcards` (`tts-generate.mjs`, the only script that spends money on speech) is wired into `regen-content.yml` with its dry-run/confirm/cap guards, but the 2026-07-28 run's env dump shows `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` **empty** — only `GOOGLE_TTS_KEY` is populated. So HSK 3-6 has zero rows in `tts_audio` (levels 1-2 have full `word` coverage from the earlier pass), which means no slow-word and no sentence audio there. ~~**This is not user-visible today:** all 4,498 words have a legacy `audio_path`, and `flashcardAudio()` falls back to it for the `word` variant, hiding the slow/sentence controls when absent.~~ ⚠️ **Corrected 2026-08-15 — that claim checked the column, not the object.** Having an `audio_path` is not the same as having a file behind it. Measured against production storage during the S0 release gate: of 4,995 active Chinese words carrying a legacy path, only **504 resolve to an object that exists**. By level, the bucket vs the references: L1 300/300, L2 198/197, L3 457/453 — complete; then **L4 468/929, L5 481/1,495, L6 465/1,621**. So **4,471 active Chinese words have no playable audio at all** — no ready `tts_audio` row and no resolvable legacy object — and they degrade to the audio-retry state rather than hiding the control.

  **Not caused by the S0 migration, and not a release blocker today.** The migration only re-rendered `tts_audio` rows and wrote under the `tts/` storage prefix; every object under `chinese/` was created between 2026-06-04 and 2026-07-20, before it ran. And the gap sits where nobody is: every Chinese learner is at HSK 1 or 2 (18 at L1, 4 at L2), where audio is complete, and the entire user base holds 5 cards at L5–L6. It becomes real the moment anyone reaches HSK 4. Fix is the deferred `tts-flashcards` run per level, not code. Fix is repo settings, not code: add `AZURE_SPEECH_KEY` / `AZURE_SPEECH_REGION` as Actions secrets, then run `tts-flashcards` per level (dry run first — `tts_confirm` unticked — then confirm; the 200-record cap needs `--override-max`, which the task adds automatically above a limit of 200).
- [ ] **Stale fix instruction above:** the HSK 3-6 reading-fix entry says "re-run Actions → task `audio-hsk3-6`". That task was **retired** in `5e65347` (it billed Google, not Azure) and now exits 1 with a pointer. Once the Azure secrets exist, the equivalent is `tts-flashcards` for the affected levels; the legacy Google `audio_path` rows it replaces are the ones carrying the wrong readings.
- [ ] **🔴 The serial-story generator cannot run on free LLM tiers — needs a funded key.** Settled empirically overnight 2026-07-29 across three batch runs (story-batch.yml #1, #3, #5). Run #5 was the clean experiment: dispatched at 07:30 UTC, half an hour after Gemini's daily reset, with the SEASON_SEEDS crash already fixed — all three levels ran real LLM calls for 27/16/16 minutes and published zero stories. Gemini's fresh daily quota exhausts mid-tier-one, failover lands on Groq, and Groq's 100k tokens-per-day is a rolling 24h window that the night's own attempts keep full (final reading: Used 98,091/100,000 with each season plan needing ~9k — it can never fit). This is structural, not timing: a season is ~100 calls and the two free tiers together cannot fund even one. The pipeline is otherwise healthy and now inherits the story canon. Fix is repo settings, not code: add a funded `ANTHROPIC_API_KEY` as an Actions secret (premiumLlm() picks it up automatically; a level costs a dollar or two on Sonnet) — or a paid-tier Gemini/Groq key. Until then, stories are hand-authored via `data/authored-stories.json` + `check-authored-stories.mjs`, which is how HSK 4-6 got their 45 chapters.
- [ ] **Chinese → HSK 7-9** (the advanced band): seed the vocab, then run `generate-meanings` → `generate-examples` → `generate-serial-stories` → `generate-audio`/`generate-story-audio`. Add tiers to `storyTiers.js` and level labels in `utils.js`. *(HSK 3-6 vocab/examples/audio already shipped; stories pending LLM quota.)*
- [ ] More graded stories at existing Chinese levels (volume, not just new levels) — improves the "read next" ladder density.
- [ ] **Eight published HSK 1-3 stories sit under their level's coverage bar.** Found by `node check-authored-stories.mjs`, which now runs the same validator the generator uses against the vocabulary lists in `data/` (no network, no API key). These predate that checker, so nothing regressed — but a learner reading them meets words that are not on their list yet:
  - `下雨天` (L1 t1) — 64% vs 85%. The worst at HSK 1: 拿着、伞、走路、树、鸟、花、美、心. Nearly every content word in it is off-list.
  - `我的早上` (L1 t1) — 74%: 刷牙洗脸、拿、包、公共汽车.
  - `放学以后` (L1 t1) — 84% (marginal): 放、以、起、公园、啊、门. `放学`/`以后`/`公园` are the recurring offenders; HSK 1 has neither.
  - `在动物园` (L2 t1) — 65% vs 90%. 狮子、熊、猴子、象、冰淇淋、拍、照片. A scene story, so the zoo animals are the point; it may be easier to re-level it to HSK 3 than to rewrite it.
  - `新的决定` (L3 t1) — 87%: 理解、紧张、支持、庆祝.
  - `坚持` (L3 t1) — 88% (marginal): 困、紧张、停止、建议、胜利.
  - `周末的电影` (L2 t1) — 88% vs 90%: 末、空、主意.
  - `2. 一个办法` (L3 t2) — 85% vs 86% (marginal): 田、秧苗、拉.
  Deliberately **not** rewritten — these are published stories and how far to push a reach word is a content call, not a lint. The marginal ones may just want a word swapped; `在动物园`, `下雨天` and `我的早上` need a decision.
  ✅ `回家的路` is FIXED (83% → above bar): 压力→累, 美丽→好看, 父母→爸爸妈妈, 幸福→家, 消失→变, and the 眼前都是光 line dropped. 村里/阳光/桥 stay as declared reach words — they are what the story is about.
  *(The three HSK 1 entries only became visible on 2026-07-29: `data/hsk1.json` was an empty file, so the checker had been silently skipping every HSK 1 story. `data/hsk1-vocab-snapshot.json` now supplies the pool.)*
- [ ] **`src/authoredStories.test.js` still has no HSK 1 pool.** `SNAPSHOT_FILES` covers `chinese|hsk_3|2` and `|3` (the latter now correctly unioned from `data/hsk2-vocab-snapshot.json` + `data/hsk3.json` — the old `data/hsk3-vocab-snapshot.json` was an obsolete draft that rejected 发现/相信/一直/然后/回答/忘记 and admitted ~400 words that are not in the database). HSK 1 has a real pool now, `data/hsk1-vocab-snapshot.json`, but wiring it in would immediately fail the three legacy HSK 1 stories listed above — this test is absolute, not a percentage. Do it in the same change that resolves them. Until then HSK 1 stories get structural checks in the suite plus the full coverage check in `check-authored-stories.mjs`.
- [x] **Cover art for all 60 new hand-authored chapters — DONE 2026-07-29, then REDONE the same day.** First pass was ten craft styles (gouache, ink wash, woodblock, riso, manhua, noir, screenprint, collage); read as tasteful but dated. Replaced with a single modern register — cinematic anime key art, lineless digital painting, volumetric light, filmic grade — varied per season by colour grade and time of day rather than by medium. That keeps the shelf coherent while the seasons stay distinguishable, and it lets the sea strand's three legs read as one arc through grade alone (cold steel → teal night → gold dawn). The manifest was swapped **in place** (same 60 keys, new URLs), not appended. Every prompt carried an explicit no-text/no-signage constraint — generated hanzi is always wrong and this is a language-learning app, so a cover must never show a character a learner might read. 16:9 to match the fixed cover slot in `Stories.jsx`.
  *Note for next time:* `data/story-covers.json` keys on `(language, system, level, story_number)` with no tier, so `story_number` has to be unique within a level — worth asserting before a batch, since two seasons at the same level can otherwise silently overwrite each other. Also: CDN URLs 403 from inside the sandbox proxy (a known-good already-applied URL 403s the same way), so don't read that as a broken link — the Actions runner fetches them fine.
- [ ] *(PAUSED)* **Japanese JLPT N4+ / Russian A2+**: same pipeline per new level; extend the level/tier config so onboarding offers them (Onboarding gates on seeded levels already). Repo already has `data/n4.json` (N4 vocab, meanings + readings) if/when we resume Japanese.
- [ ] *(PAUSED)* **Spanish track**: add a `spanish` entry to `languageTheme.js` (accent, font, system=CEFR), level list + tiers in `storyTiers.js`, seed CEFR vocab, generate content. Onboarding/data layers are already data-driven, so most of the app picks it up for free.

## Media
- [ ] **Pictures on flashcards**: generate/source one image per vocab item (image-gen pipeline → Supabase Storage `images/` bucket, mirror of the audio flow), add `image_path` to `vocabulary`, render lazily on the card back. Keep it optional so a missing image degrades cleanly.
- [ ] **Better TTS**: current narration is Google TTS (`generate-audio.mjs`, `generate-story-audio.mjs`). Evaluate more natural voices (e.g. Azure Neural, ElevenLabs, OpenAI TTS) per language, pick voices, regenerate vocab + story audio; watch blob size / offline-cache cost. A/B a sample before mass regen.

## Video (graded YouTube — the flagship idea)
Turn the current recommended-videos list (`YouTube.jsx`, `youtube_recommendations`) into graded comprehensible input — the video analog of the story reader:
- [ ] Fetch a video's **caption/transcript** by video id (YouTube timedtext / caption tracks); handle the no-captions case gracefully.
- [ ] Reuse `storyReading.js` to compute **% known** over the transcript and make words **tappable** (define / add to deck), exactly like the reader.
- [ ] **Sync the transcript to playback** (YouTube IFrame API `getCurrentTime`/state events) — highlight the current line, tap a line to seek.
- [ ] **Pre-teach flow**: surface the top-N unknown words as quick flashcards before watching.
- [ ] **Level-matched library**: tag recommendations with level + a computed "% you'll understand" badge so browsing mirrors the graded-story ladder.

## Your words & tools
- [ ] **Custom flashcards**: let users add their own cards (word, reading, meaning, optional TTS audio). Store as user-owned vocab (a `custom_vocab` table or a `source` flag on `vocabulary`), feed them into the study queue + FSRS exactly like seeded cards, and optionally group into named decks. Reuse the existing card/grading path so scheduling, offline, and XP work unchanged.
- [ ] **Built-in dictionary**: a searchable lookup over the vocabulary table, extended with an open dataset per language (CC-CEDICT for Chinese, JMdict for Japanese, an A1+ list for Russian). Search screen → result shows reading + meaning + a play button (recorded audio or TTS) + "add to deck" (which creates a custom card). Bundle/cache the dataset for offline. Pairs with the tap-to-define that already exists in the reader.

## Home & session-recap declutter (mod feedback, 2026-07-21)

Shipped 2026-07-21. From Eliazu's mod-chat review (old vs new mocks): the home and
session-complete screens were number-heavy and partly off-brand. Streamlined toward
"fewer numbers, straight to the story."
- [x] **Remove the "streak" from Home** — the Flame badge ("day streak") and the
  "Study today to keep it" guilt line are gone (they directly contradicted the *no
  streaks, no guilt* promise). *(Superseded 2026-07-22: the account-level (Lv/XP)
  badge mentioned below as staying was later removed too — see "Streak & XP system
  removal" below.)*
- [x] **Declutter the Dojo card** — removed the daily-goal ring, the mastery bar,
  "Your rhythm" dots, and the "Next 7 days" forecast. The New/Learning/Due counts
  stayed (functional, not decorative). The whole "Today's Dojo" card is now itself
  tappable (role="button", hover state, trailing chevron) — same destination as the
  "Review & unlock" CTA below — instead of a small nested pill being the only
  clickable part.
- [x] **Simplify the session recap** — dropped the XP badge and the Accuracy stat;
  collapsed the stat tiles + separate "Tomorrow" banner into two calm tiles ("Today:
  N reviewed, M new" / "Tomorrow: N due, M new"). The "Recommended next" story CTA
  (already the first action after the trimmed stats) leads straight to reading.
  *(The level-up card mentioned as "kept as-is" below was later removed too — see
  next section.)*

## Streak & XP system removal (2026-07-22)

Shipped 2026-07-22. Full removal of the streak counter, streak freezes, XP totals,
and account leveling — the mechanic itself ran against the *no streaks, no
leagues, no guilt* promise, not just its Home/recap presentation. Deleted
`src/xp.js` and `src/xpService.js` outright; trimmed `src/streak.js` down to the
two plain date helpers (`todayStr`, `daysBetween`) still needed elsewhere. Removed
the account-level badge (Home), the level-up card (session recap), the streak/
streak-freeze/account-level stat cards (Profile), the streak/level achievement
groups (`src/achievements.js`), the dev-only streak/XP debug actions (`src/Dev.jsx`),
and the "+N XP" completion copy from all 11 drill/reader screens. Deliberately kept:
`daily_activity` day-counting (feeds the Study Calendar heatmap) and a minimal
`profiles.last_studied_on` write-back in `Study.jsx` (feeds the calm "gentle return
after a break" welcome — the one non-gamified consumer of that field, previously
written only by the now-removed streak updater). DB columns (`total_xp`,
`streak_freezes`, `streak`, `longest_streak`) were left in place, unused — no
migration to drop them, since this removed the feature, not historical data.
- [ ] *(optional follow-up)* Drop the now-dead `profiles` columns (`total_xp`,
  `streak_freezes`, `streak`, `longest_streak`) once we're confident nothing else
  reads them.

## Frontend cleanup
- [x] **`Stories.jsx` shelf logic extracted to `src/storyShelves.js` (2026-07-30).** The
  screen held two closures over render scope (`shelvesForTier`, `tierInfo`) plus a
  ~70-line IIFE inside the JSX that filtered, arc-grouped and split every level of
  the open tier. All of it is pure and all of it decides what a learner can read,
  so it now lives in a module with 22 specs beside it — `shelvesForTier`,
  `tierInfo`, `defaultTier`, `splitShelf` — and the JSX renders a `LevelBlock`
  component instead. No behaviour change; the tier rules are identical.
- [ ] Continue extracting the large `Study` screen into focused hooks/components.
- [ ] Supabase generated types (gradual TypeScript adoption).
- [ ] Centralize design tokens (colors/spacing/shadows) beyond the current shared primitives.

## App icon V2 (E2 APPROVED and IMPLEMENTED 2026-08-15)

**Shipped on the icon branch:** V2 balanced brush mark + E2 shallow-inlay
vermilion lacquer, generated by the rewritten `tools/generate-app-icons.mjs`
from the locked mask (`docs/icon-v2/brush/masters/mask-V2.png`) and gated by
`tools/verify-app-icons.mjs` (8 checks incl. a mean-abs-diff match against the
approved device-gate render). iOS Any/Dark/Tinted authored in
`Contents.json`; Android full-bleed background, safe-zone foreground,
authored `<monochrome>` on both launcher XMLs, three dead template files
deleted; web icons + `favicon.svg` unified onto the same mark;
`monochrome-512.png` added to the manifest; `sw.js` bumped to v8 so cached
old icons flush. History: audit → concepts → rings → brush → device gate in
the `P14-APP-ICON-V2-*.md` docs.

Still open:

- [ ] **Device verification** (needs a phone/TestFlight): the four iOS
  appearance modes, Settings › Apps in dark mode, Android themed launchers,
  masks + parallax. Folded into the §4 device pass in PRE-RELEASE.
- [ ] **Splash screens + `Hanzi-logo.png` still show the pre-V2 mark** —
  regenerate together AFTER Home V3 lands (the web splash overlay draws
  Hanzi-logo.png; switching only one side makes the mark swap mid-launch).
- [ ] **Icon Composer `.icon`** on a Mac with Xcode 26 — an upgrade over the
  asset catalog, not a blocker. Flat layers ready in `assets/icon-composer/`.
- [ ] E1 (flat, no inlay) remains the documented fallback: set `bands: false`
  in the generator's `flatIcon()`/`markLayerPNG()` calls and re-run.

- [ ] **iOS `AppIcon.appiconset/Contents.json` declares only the Any appearance.**
  No `luminosity: dark` and no `luminosity: tinted` entry exists, and no dark or
  greyscale artwork exists anywhere in the repo to put in one — the generator's
  `DARK` constant is used by splash screens only. So iOS *synthesises* the dark
  and tinted icons from the light one, differently on different surfaces, which
  is why the icon appears to change by itself. The artwork is close to the worst
  case for that treatment: 82% of the canvas is `#FAFAF8` (luma 250) and the ink
  is *darker* than the ground (luma 87), so tinted inverts figure and ground.
- [ ] **Android has no `<monochrome>` layer**, on either `ic_launcher.xml` or
  `ic_launcher_round.xml` — themed icons (13+) are off by omission at
  `targetSdk 36`.
- [ ] **The adaptive background is inset 16.7%**, so it covers exactly the 72 dp
  mask and the 18 dp effect margin is transparent. A background layer must be
  full-bleed 108 dp. Compounding it, the foreground mark ends up at ~33% of the
  canvas inside a 66 dp safe zone. `docs/PRE-RELEASE-CHECKLIST.md` §0 records the
  inset as intentional; it isn't, and that entry needs correcting.
- [ ] **Dead Android Studio templates** still in the tree:
  `drawable/ic_launcher_background.xml` (teal grid),
  `drawable-v24/ic_launcher_foreground.xml` (the robot),
  `values/ic_launcher_background.xml`. Unreferenced, but they sit exactly where a
  future monochrome drawable goes.
- [ ] **Three reds and two marks.** `#B83A24` (product accent), `#C43A22`
  (`favicon.svg`, a geometric arc), `#E1350F` (the icon's brush artwork).
- [ ] **The current mark is an ensō — a Japanese Zen symbol** — on a
  Chinese-only product. Named as such in `tools/generate-app-icons.mjs`,
  `public/favicon.svg` and `docs/PRE-RELEASE-CHECKLIST.md`. This is the decision
  V2 actually turns on; the audit recommends a vermilion seal (印) with the ring
  reversed out of it, which fixes the appearance problem structurally at the same
  time.
- [ ] `docs/DEPLOY.md` (~132) is stale — it still describes icons as generated
  from `src/assets/Hanzi-logo.png` by an ad-hoc script.
- [ ] Follow-up, **sequenced after Home V3 lands**: `src/assets/Hanzi-logo.png`
  is the same ensō and is imported by eight screens including `Sidebar.jsx`, so
  the in-app logo and the app icon would show different marks until it follows.
  Asset swap only — no code change in those files.

## Pre-release readiness audit (2026-08-15) — 4 blockers

Full evidence table: [`docs/PRE-RELEASE-READINESS-AUDIT.md`](PRE-RELEASE-READINESS-AUDIT.md).
Research only; nothing was fixed. The five confirmed blockers:

- [x] ~~🔴 iOS cannot be built (Apple Sign-In SPM conflict)~~ — **RETRACTED
  2026-08-15, this was wrong.** It read the plugin's *upstream* manifest instead
  of what `cap sync ios` produces. Capacitor **8.4.1** shipped `fix(cli): patch
  Capacitor SPM dependency version in plugins` (#8492, `28bb2c6`); this project
  runs CLI **8.5.0**, and `node_modules/@capacitor/cli/dist/ios/update.js:49-63`
  rewrites the plugin's `from: "7.0.0"` → `from: "8.0.0"` on every sync, which
  `exact: "8.5.0"` then satisfies. `ios-testflight.yml` runs `npm ci` (:90) →
  `cap sync ios` (:126) → `xcodebuild archive` (:238), so the patch lands before
  Xcode resolves. Builds 43/44/45 prove it. This sandbox is Linux and has never
  run `cap sync`, so `node_modules` still holds the pristine manifest — reading
  it directly is **not** the build path. Now tracked as 🟠 REAL RISK: the CLI
  forces the version but warns *"built for Capacitor 7, it might cause issues"*,
  and the Apple sign-in **runtime** flow is still device-unverified. One
  successful TestFlight sign-in drops it to tech debt. **Do not downgrade
  Capacitor, vendor the plugin, or hand-patch Package.swift.**
- [ ] 🟠 **DojoHQ's code ships inside the store bundle.** Excluding `hq.html`
  (`vite.config.js:60-61`) drops only the second *entry point*; `src/App.jsx:58`
  still lazy-imports `./DojoHQ` for the in-app `/hq` route, so a
  `DOJO_PUBLIC_BUILD=1` build emits `DojoHQ-*.js` (**124 kB**) + `DojoHQ-*.css`
  (69 kB), with the `127.0.0.1:43127` bridge string inside. Access is
  server-enforced, so this is dead weight and an Apple 2.3.1(a) talking point,
  not a leak. **Fix needs `App.jsx` — do it after Codex merges.**
- [x] 🟠 **`build:public` — the bundle both stores ship — is never run in CI.**
  FIXED 2026-08-15 — `ci.yml` builds it on every PR, plus a personal-identifier
  assertion over `dist/`. Original finding:
  `ci.yml:53-54` runs `npm run build`, the *Sites* variant (emits `hq.html`).
  A store-only regression passes every PR check. Not a blocker (the native
  workflows do build it before upload) but cheap and high-value to close.
- [ ] 🔴 **No App Review demo account exists.** `docs/STORE-LISTING.md:133-136`
  holds a placeholder; Apple 2.1(a) makes a non-working login an automatic
  rejection. Needs a real seeded account, password entered in the console only.
- [ ] 🔴 **Content licensing is unproven.** *Partly closed 2026-08-15:* `LICENSE`
  (all-rights-reserved, flagged for owner confirmation), `NOTICE.md` and
  `docs/CONTENT-LICENSING.md` now exist; `/terms` no longer overclaims and
  CC-CEDICT's ShareAlike terms are properly disclosed; `public/icons.svg` is
  deleted; and new generated imagery must record its prompt and date
  (`artProvenance.mjs`). **What still blocks is owner-only:** the icon master's
  origin and the Azure Speech tier. Original finding: No LICENSE/NOTICE anywhere. Commercial-use
  rights for the Higgsfield/`nano_banana_pro` art (127 committed panels + covers),
  Azure Neural TTS audio, and LLM-generated story text are not recorded. Generation
  prompts are not archived either — `data/manhua/*.art.json` hold only `{file,url}`
  plus a prose `_style_comment`, so there is no per-image evidence the
  STORY-BIBLE "no resemblance to any franchise" constraint was applied.
  **Deep-dive 2026-08-15 → `docs/CONTENT-PROVENANCE-AUDIT.md`.** Higgsfield's
  terms came back *clean* (no ownership claim, commercial use permitted,
  sublicensable), but three harder sub-blockers surfaced: (a) the icon master
  `src/assets/86055582-…png` has **zero metadata** and no traceable origin, and
  every shipped icon is a pixel-derivative of it — the approved V2 mark is a
  cleaned raster, not a redraw; (b) `src/TrustPages.jsx:196` publicly claims
  © over that artwork; (c) Azure grants commercial rights for prebuilt neural
  voices on **paid tiers only** and the Speech resource tier is not in the repo.
  Also new: the 16 `upstairs/hsk3/ep01` panels have **no manifest at all**, and
  `public/icons.svg` ships four companies' brand marks while being referenced by
  zero app code.
- [x] 🔴 **A personal email ships in the production bundle** — FIXED 2026-08-15.
  The allowlist mechanism is gone; `/dev` gates on `profile.is_admin` inside
  `Dev.jsx`, and CI now builds `build:public` and fails if the address returns.
  Original finding: `src/devTools.js:11`
  `DEFAULT_DEV_EMAILS = 'fabrykjoh@gmail.com'`, confirmed present in
  the emitted `dist/client/assets/devTools-*.js`. Because `VITE_DEV_EMAILS` was
  unset at build time, Vite inlined the literal as the *only* surviving value.
  Related: `/dev` renders for **any** signed-in user (`src/App.jsx:690-701`) and is
  gated only inside the component, unlike `/hq` and `/dashboard` which 404.
  **Preferred fix (see `docs/RELEASE-BLOCKER-REMEDIATION.md` §3): delete the email
  allowlist entirely and gate `/dev` on `profile.is_admin` inside `Dev.jsx`** —
  closes both halves at once, and touches no file Codex is holding.
  Severity note: public-but-unprofessional, **not** a security exposure — every
  `/dev` action is RLS-scoped to the signed-in account.
- [ ] 🔴 **Play's web-accessible deletion URL.** Play requires an in-app path *and*
  a URL reachable without the app. `docs/STORE-LISTING.md:183` answers
  `/profile`, which sits behind the `!session` gate (`src/App.jsx:375-380`).
  **Decided: answer Play with `/support`**, which is already in `TRUST_PAGES`
  and already carries the in-app path plus the email fallback. What it lacks is
  Play's second half — *which data is deleted, which is kept, and any retention
  period*. Copy-only edit in `TrustPages.jsx`; no routing change, so it avoids
  `routes.js`, which Codex is editing.

Notable non-blockers worth queuing: `public/sw.js:177-178` references
`pwa-192.png`, which **does not exist** (App Icon V2 rename missed it — broken
push icon); `syncQueue.js:6-7` only enqueues when `navigator.onLine === false`,
so writes failing while nominally online are dropped; no timeout/backoff on any
Supabase call; Grammar screens degrade to *empty* rather than an error state.

Verified clean: no committed secrets, no third-party analytics/ads/crash SDK, no
advertising ID, no monetization of any kind, paused JP/RU tracks cannot leak
(both `PUBLIC_LANGUAGES` and `ADMIN_LANGUAGES` are Chinese-only), and all six
`admin_*` RPCs genuinely guard with `assert_admin()` (verified live).

## Deploy steps (apply before the feature works)
- [x] **Public story links — APPLIED (verified in prod 2026-08-07: `public_story` function exists).** Original entry: apply migration `supabase/migrations/20260716000000_add_public_story.sql` in the Supabase SQL editor. It adds the anon-callable `security-definer` RPC `public_story(uuid)` (returns one published story + its language's active vocab capped to the story's level). Until applied, `/read/:id` shows the "story not found" state (a `console.error` fires so it's diagnosable). Smoke-test: `POST $VITE_SUPABASE_URL/rest/v1/rpc/public_story` with the anon key and a published story UUID → JSON with `title` + `vocab_pool`; an unpublished id → `null`.

## Done
- [x] **A working branch can no longer overwrite `ROADMAP.md` / `docs/BACKLOG.md` on `main`.** `roadmap-live-sync.yml` used to run on branch pushes and copy those two files onto `main` with `git checkout <branch> -- <file>` + `git push` — no PR, no merge, whole-file replacement, last writer wins. It lost real content: `42e367a` deleted 83 lines of this file that `27358b5` had added from another branch an hour earlier, and `015fe1e` restored them. The workflow now runs on `main` only, holds `contents: read`, runs no git command at all, and just edits the pinned Discord messages from the canonical revision. The renderer moved out of inline `awk` into `.github/scripts/roadmap-render.mjs` (byte-identical output, now with specs); `roadmap-sync.test.mjs` fails if `contents: write`, a `git push`, a `branches-ignore` trigger or an off-`main` dispatch ever comes back. `discord-notify.yml` lost its duplicate roadmap/backlog steps — it carried a *second* renderer PATCHing the *same* pinned messages, so the channel flipped between two renderings depending on which workflow ran last.
- [x] **#needs-testing Discord feed** — `docs/TESTING.md` mirrors to a Discord **forum** channel, one thread per item (stable-id keyed, edited in place, ✅ when checked off), so testers can react/reply per item. `scripts/needs-testing-discord.mjs` (pure parser unit-tested) + `.github/workflows/needs-testing-sync.yml` (fires on push to main touching `docs/TESTING.md`). *(one-time: make #needs-testing a FORUM channel, add its webhook as secret `DISCORD_TESTING_WEBHOOK`; skips until set.)*
- [x] **Public story links** — signed-out `/read/:id` page: pick a level → "you'd understand ~X%" (canonical `calculateStoryReadability`) → teaser lines with known/new highlighting → signup gate; the reader's share card now links here. Anon funnel events (`public_story_viewed/level_picked/signup_clicked`) feed the dashboard. Pure logic in `src/publicStoryHelpers.js` + `readStoryId` in `routes.js` (tested); page code-split (lazy). *(needs the migration above applied)*
- [x] Onboarding language cards render equal width — the longer "Русский" label no longer stretches the Russian card past the two CJK cards (`src/Onboarding.jsx`).
- [x] Story reader no longer dead-ends: "learn N more to unlock the next tier" hook (`src/StoryReaderImmersive.jsx`, `nextLockedTier`).

---

## Known issues (migrated from CLAUDE.md §16)

These moved out of `CLAUDE.md` so that file stays short enough to read every
session. **Some entries predate the current state** — they were accurate when
written and have not been re-verified since. Confirm against the code or the DB
before acting, and delete an entry once it is resolved rather than annotating it.

**In progress:**
- **Apply migration `20260630000000_add_xp_and_prefs.sql`** in the Supabase SQL Editor to enable persistence of account XP and study prefs (`total_xp`, `recall_mode`, `audio_autoplay`, `furigana_default`). The app is defensive — it runs without it (defaults applied in code), but XP/prefs won't save across reloads until the columns exist.
- **Apply migration `20260630010000_add_story_questions.sql`**, then generate questions (Action `task=comprehension`, or `node --env-file=.env.script generate-comprehension.mjs`). The end-of-story comprehension card only appears once questions exist; the "new words" recap works without it.
- **Japanese example sentences (N5 Part 1 + Part 2):** 798/800 words populated. Run `node --env-file=.env.script generate-examples.mjs --japanese` to fill the remaining 2.

**Russian (new language — frontend + DB ready, content pending):**
- **Apply migration `20260701120000_add_russian_language.sql`** so the DB accepts `language='russian'` / `system='russian'` (relaxes the CHECK constraints across profiles, language_tracks, vocabulary, test_attempts, level_unlocks, stories, youtube_recommendations; RLS unchanged). Until applied, creating a Russian track fails the CHECK.
- **Seed the starter deck** (`data/russian-a1.json`, 147 A1 words) via `seed-vocab.mjs --language russian --system russian --level 1 --apply` (needs a runner with Supabase access, like HSK 2). Then run the pipeline: `generate-audio --language russian --system russian --level 1` → `generate-examples --russian` → `generate-stories --language russian --system russian --level 1`.
- The Cyrillic alphabet drill, gating of CJK-only modes, background, accent, and native name all ship in the frontend already.

**Missing content:**
- **Japanese YouTube recommendations:** None published. Chinese HSK 1 has 3.
- **HSK 2 vocabulary: COMPLETE** (Chinese HSK 3.0 level 2) — 198 words + audio + example sentences + 15 stories + comprehension questions, all live. Only missing extra: YouTube recommendations. Both HSK 1 and HSK 2 are now done.
- **JLPT N4 (level 3): 636 words seeded** (`data/n4.json`); audio/examples/stories/comprehension run via the Action. **HSK 3–9 and JLPT N3–N1:** still no vocabulary — level selection exists but shows empty study queues.

**Technical debt:**
- **Vocabulary `meaning` data is messy and sometimes wrong (TODO — deferred).**
  AI-generated glosses have junk formatting ("Good morning., Good afternoon.,
  Hello.") and some are semantically off (こんにちは listed as "good morning").
  `cleanMeaning()` tidies *display* in the reader + flashcard, but the source
  data is still messy and used elsewhere. Two follow-ups, do **#1 first**:
  1. **Deterministic DB cleanup script — DONE (`clean-meanings.mjs`).** Imports
     `src/cleanMeaning.js` (no drift) and applies the same tidy to the `meaning`
     column across all active vocab. Conventions match the `generate-*.mjs`
     scripts (`--env-file=.env.script`, SUPABASE_URL + SUPABASE_SERVICE_KEY).
     **Dry-run by default** (prints every before→after, only rows that differ);
     `--apply` writes; `--chinese`/`--japanese` filter. Free, safe, no AI — never
     blanks a meaning. **Not yet run** — run it (or via a runner that can reach
     Supabase) to fix formatting everywhere (flashcards/test/writing/stories).
  2. **Regenerate meanings** (later) — `generate-meanings.mjs` already exists
     (70B, tighter prompt, `--dry-run`/`--chinese`/`--japanese`). Easiest path is
     the one-click Action (`task=meanings`, `language=both`). Neither Chinese nor
     Japanese meanings have been regenerated yet. Costs API calls; spot-check.
- **Example sentences — Chinese regenerated; Japanese still pending.**
  The generator was upgraded (`generate-examples.mjs`: 70B model + quality
  prompt + few-shot + an anti-tautology rule). **Chinese HSK 1 (all 300 words)
  has been regenerated** via the one-click Action (`task=examples,
  language=chinese`). **Japanese is still on the old data** — run the Action with
  `task=examples, language=japanese` (or `--japanese --regen` locally) to fix it.
  Costs Groq tokens; spot-check, and consider the counter-suffix entries
  (～さい/～グラム/～たち) for deactivation since they make awkward sentences.
- **Some Japanese audio mispronounces kanji.** Fix: generate-audio.mjs already uses `v.reading` (hiragana). Delete the storage folder for the level before regenerating so files are not skipped.
- **Duplicate kanji + counter-suffix cleanup — script written (`deactivate-awkward-vocab.mjs`), not yet run.** Duplicate-reading kanji (何 = なん/なに, 私 = わたし/わたくし) create identical-looking options across Test/Listening/Fill-in-the-blank; counter-suffix entries (～さい/～グラム/～たち) are grammar fragments that make nonsense in the sentence modes. The script deactivates suffix entries (Japanese words starting with a wave dash) and the secondary reading of the listed duplicates (only if the word keeps another active row — never fully removes a word). Safe/reversible (`is_active=false` only, dry-run by default). Run via the Action (`task=deactivate-awkward`) or `node --env-file=.env.script deactivate-awkward-vocab.mjs --apply`. Reading is also already shown in Test.jsx Japanese options.
- **Unified Stories reader.** All languages route through `src/StoryReader.jsx`, now a 50-line presentation dispatcher (immersive / paced / chat / scene / manhua). The old "dead in-file `StoryReader`/`CharacterGuide`/`StoryLine` in Stories.jsx" note was stale — verified gone 2026-08-07; no dead reader code remains.
- **Mobile layout.** Below 768px the left sidebar is replaced by a fixed bottom bar (MobileNav.jsx, 5 tabs + a "More" sheet); App.jsx branches the shell via useIsMobile(). Each top-level screen (Home, Study, Test, Writing, Stories, Profile, Settings, LanguageSwitcher, YouTube) reduces its horizontal padding (~32px → ~16px) on mobile via useIsMobile(). Stat/option grids use `1fr`/`minmax(0,1fr)` columns so they compress without overflow. Further polish (font scaling, 4-col → 2-col stat grids on very small phones) is optional.
- **ESLint baseline (current): `npx eslint .` = 7 errors / 6 warnings.** The §0a "0 errors" claim from PR #40 is stale — new rules (`react-hooks` v6's `set-state-in-effect`) and new non-app files landed since. Current breakdown:
  - **4 errors — `playwright.config.js`** (`no-undef` on `process`): the flat config only declares `globals.browser`, so Node globals in the e2e config are flagged. Harmless; fix by giving that file a Node-globals config block.
  - **3 errors — `tests/fixtures/mockSupabase.js`** (1 `no-empty`, 2 `react-hooks/rules-of-hooks` on a Playwright `page.use(...)` call the rule mistakes for a React hook). Test fixture, not app code.
  - **6 warnings** — the intentional `react-hooks/exhaustive-deps` on mount-load effects + audio autoplay (unchanged since PR #40).
  - **`.claude/**` is ignored** (`eslint.config.js` `globalIgnores`) — it holds Claude Code tooling (skills/commands/worktrees), not app source; it was contributing 15 `no-undef` errors on `require`/`process`.
  - **Zero errors remain in `src/`. Keep it that way** — don't add new ones.
- **Existing ESLint hook-dependency warnings** in some files — don't add new ones.
- **Legacy DB columns** `ease_factor` and old SM-2 `learning_step` semantics are kept in the cards table but unused. Do not write to `ease_factor`.
