// Pure transforms for building HSK 3.0 curriculum word lists from the
// complete-hsk-vocabulary dataset (drkameleon/complete-hsk-vocabulary, MIT).
// The IO/DB wrapper is build-hsk-vocab.mjs; this module is unit-tested.
//
// Dataset entry shape (only the fields we use):
//   { simplified, level: ["new-4", ...], frequency,
//     forms: [{ transcriptions: { pinyin }, meanings: [..] }] }
// "new-N" is the HSK 3.0 (2021) band a word belongs to.

// A meanings array → a short curriculum gloss: the first two senses, trimmed.
// (CC-CEDICT-style dumps are long; a flashcard wants something scannable.)
export function cleanHskMeaning(meanings) {
  const list = (Array.isArray(meanings) ? meanings : []).map(m => (m || '').trim()).filter(Boolean)
  return list.slice(0, 2).join('; ')
}

// A gloss that carries no learnable meaning on its own — a cross-reference to
// another character, a bare surname, or a pure sound. These are usually rare
// readings of a common character (与 "variant of 欤", 于 "surname Yu", 因 "old
// variant of 因"); the useful sense lives on a different, lower-level entry, so
// we skip these and let a real word take the slot.
export function isDegenerateMeaning(meaning) {
  const m = (meaning || '').trim().toLowerCase()
  if (!m) return true
  return /^(variant of |old variant of |see |surname |used in )/.test(m)
    || /^\((onom\.?|phonetic|particle)\)/.test(m)
}

// The dictionary form a card should teach. Upstream keeps one form per reading
// and lists them in dictionary order, so the FIRST one is as likely to be a
// surname, a place name or a rare reading as the word a learner needs: 加
// "Canada", 页 xié "head", 现代 "Hyundai". Rank them instead:
//
//   1. a form with no usable sense is out;
//   2. a proper noun (capitalised pinyin) loses to an ordinary word;
//   3. the form with the most usable senses wins;
//   4. a tie keeps upstream order.
//
// This is right most of the time, not every time: 更 gēng and 差 chā have as
// many senses as the reading everybody uses. A person decides those, in
// data/vocabulary-corrections.chinese.json, and build-hsk-vocab.mjs applies that
// file after this one.
export function pickForm(forms) {
  const ranked = (Array.isArray(forms) ? forms : [])
    .map((form) => {
      const reading = (form?.transcriptions?.pinyin || '').trim()
      const senses = (Array.isArray(form?.meanings) ? form.meanings : [])
        .filter(sense => !isDegenerateMeaning(sense))
      const proper = reading !== '' && reading[0] !== reading[0].toLowerCase()
      return { reading, senses, proper }
    })
    .filter(form => form.reading && form.senses.length)
  // Array.prototype.sort is stable, so equal forms stay in upstream order.
  ranked.sort((a, b) => (a.proper - b.proper) || (b.senses.length - a.senses.length))
  return ranked[0] || null
}

// One dataset entry → a seed row { word, reading, meaning }, or null if it's
// missing any of the three, or no form of it has a usable sense.
export function hskEntryToRow(entry) {
  const word = (entry?.simplified || '').trim()
  const form = pickForm(entry?.forms)
  if (!word || !form) return null
  return { word, reading: form.reading, meaning: cleanHskMeaning(form.senses) }
}

// The dataset carries THREE band assignments per word, and picking the wrong
// one silently builds the wrong curriculum:
//
//   old-N     HSK 2.0                      150/150/299/601/1298/2500
//   new-N     HSK 3.0, 2021 draft          506/750/953/972/1059/1123
//   newest-N  HSK 3.0, 2025 syllabus       294/197/487/972/1547/1684
//
// The 2025 syllabus (published 15 Nov 2025, in force since 18 Nov) is the one
// learners are examined against, and it deliberately LOWERED the beginner and
// intermediate requirements — level 2 introduces 200 words, not 750. Building
// against `new-` therefore hands a beginner three times the vocabulary the exam
// asks for, which is why this defaults to `newest` and the caller has to opt out
// on purpose.
export const TAG_SETS = { old: 'old-', draft2021: 'new-', official2025: 'newest-' }

// The seed rows for one HSK level, ordered by frequency (most common first —
// lower `frequency` = more common), capped at `cap`, excluding any word in
// `exclude` (words already in the deck at any level, so the same word never
// lands at two levels).
export function buildLevelRows(dataset, level, { cap = 500, exclude = new Set(), tagPrefix = TAG_SETS.official2025 } = {}) {
  const tag = tagPrefix + level
  const picked = (Array.isArray(dataset) ? dataset : [])
    .filter(e => Array.isArray(e.level) && e.level.includes(tag))
    .sort((a, b) => (a.frequency ?? Infinity) - (b.frequency ?? Infinity))
  const rows = []
  const seen = new Set()
  for (const e of picked) {
    const row = hskEntryToRow(e)
    if (!row) continue
    if (exclude.has(row.word) || seen.has(row.word)) continue
    seen.add(row.word)
    rows.push(row)
    if (rows.length >= cap) break
  }
  return rows
}
