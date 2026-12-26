import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  CORRECTIONS_FILE, MIGRATION_FILE, REVIEW_FILE, SEED_LEVELS,
  applyToSeed, glossSenses, migrationSql, plainReading, reviewMarkdown, unsourcedSenses,
} from './vocabularyCorrections.mjs'
import { DIRECTIONAL_CHECKS, syllableCount } from './vocabularyIntegrity.mjs'
import { numberedPinyinToMarks } from './src/cedict.js'

// HD-AUD-006. HSK 3-6 taught the first dictionary form of each word, which was
// often a surname, a town or a rare reading. These specs hold three things: the
// words the audit named are right in the lists the app is seeded from, every
// corrected sense can be traced to the dictionary, and the four generated copies
// still say what the reviewed file says.

const data = JSON.parse(readFileSync(CORRECTIONS_FILE, 'utf8'))
const seed = Object.fromEntries(SEED_LEVELS.map(level => [level, JSON.parse(readFileSync('data/hsk' + level + '.json', 'utf8'))]))
const card = word => Object.values(seed).flat().find(row => row.word === word)

describe('the words the audit found wrong', () => {
  it.each([
    ['加', 'jiā', 'to add'],
    ['页', 'yè', 'page'],
    ['中', 'zhōng', 'middle'],
    ['行', 'xíng', 'OK'],
    ['云', 'yún', 'cloud'],
    ['孙子', 'sūn zi', 'grandson'],
    ['成功', 'chénggōng', 'to succeed'],
    ['联想', 'lián xiǎng', 'to associate'],
    ['友好', 'yǒu hǎo', 'friendly'],
    ['现代', 'xiàndài', 'modern'],
    ['大众', 'dàzhòng', 'the masses'],
    ['网络', 'wǎngluò', 'Internet'],
  ])('%s teaches %s, "%s"', (word, reading, sense) => {
    const row = card(word)
    expect(row, word + ' is not in the seed lists').toBeTruthy()
    expect(row.reading).toBe(reading)
    expect(row.meaning).toContain(sense)
  })

  it('no seeded card is only a name, a surname or a cross-reference', () => {
    const vocabulary = Object.values(seed).flat().map((row, i) => ({ ...row, id: i }))
    for (const id of ['proper-noun-reading', 'degenerate-sense', 'cut-off-meaning', 'reading-has-digit']) {
      const found = DIRECTIONAL_CHECKS.find(check => check.id === id).collect({ vocabulary })
      expect(found.map(v => v.detail), id).toEqual([])
    }
  })
})

describe('every correction can be checked by a person', () => {
  it('names a card once, changes something and says why', () => {
    const keys = data.corrections.map(c => c.level + c.word)
    expect(new Set(keys).size).toBe(keys.length)
    for (const c of data.corrections) {
      expect(c.reading.old !== c.reading.new || c.meaning.old !== c.meaning.new, c.word + ' changes nothing').toBe(true)
      expect(c.why.trim(), c.word + ' has no reason').not.toBe('')
    }
  })

  it('quotes the dictionary for every sense it puts on a card', () => {
    const loose = data.corrections.filter(c => c.meaning.old !== c.meaning.new).flatMap(c => unsourcedSenses(c).map(sense => c.word + ': ' + sense))
    expect(loose, 'a sense nobody can trace').toEqual([])
    for (const c of data.corrections) {
      for (const s of c.source) expect(Object.keys(data.sources), c.word + ' quotes an unnamed release').toContain(s.release)
    }
  })

  it('teaches the reading of the entry it quotes, or asks about it', () => {
    // The dictionary lists 小偷 where the card has 小偷儿, so the final r is left out.
    const plain = (text, word) => text.normalize('NFC').toLowerCase().replace(/[ '’]/g, '').replace(word.endsWith('儿') ? /r$/ : /$^/, '')
    for (const c of data.corrections) {
      if (plain(c.reading.old, c.word) === plain(c.reading.new, c.word) || c.question) continue
      const entries = c.source.map(s => plain(numberedPinyinToMarks((/\[([^\]]+)\]/.exec(s.entry) || [])[1] || ''), c.word))
      expect(entries, c.word + ' ' + c.reading.new).toContain(plain(c.reading.new, c.word))
    }
  })

  it('would notice a sense that is not in the quote', () => {
    const correction = { meaning: { new: 'to add; to fly' }, source: [{ senses: ['to add; plus (the + sign)'] }] }
    expect(unsourcedSenses(correction)).toEqual(['to fly'])
    expect(glossSenses('a (b; c); d')).toEqual(['a (b; c)', 'd'])
  })

  it('has one syllable in the reading for each character', () => {
    for (const c of data.corrections) {
      const characters = [...c.word].filter(ch => /[\u4e00-\u9fff]/.test(ch)).length
      const erhua = c.word.endsWith('儿') ? 1 : 0
      const n = c.reading.new.trim().includes(' ') ? c.reading.new.trim().split(/\s+/).length : syllableCount(c.reading.new)
      expect([characters, characters - erhua], c.word + ' ' + c.reading.new).toContain(n)
    }
  })

  it('shows the word in every new example, short enough for a card and in simplified characters', () => {
    for (const { word, new: ex } of data.examples.filter(e => e.new)) {
      expect(ex.sentence, word).toContain(word)
      expect(ex.sentence.length, word + ' is too long for a card').toBeLessThanOrEqual(44)
      expect(ex.reading.trim() && ex.translation.trim(), word + ' lacks its reading or translation').toBeTruthy()
      expect(/[妳牠]|甚么|著(?=[一-龥])(?!名|作|者|称|述|录)/.test(ex.sentence), word + ': ' + ex.sentence).toBe(false)
    }
  })
})

describe('the generated copies', () => {
  it('are what the reviewed file produces (run: node build-vocab-corrections.mjs)', () => {
    expect(readFileSync(MIGRATION_FILE, 'utf8') === migrationSql(data), MIGRATION_FILE + ' is stale').toBe(true)
    expect(readFileSync(REVIEW_FILE, 'utf8') === reviewMarkdown(data), REVIEW_FILE + ' is stale').toBe(true)
    for (const level of SEED_LEVELS) expect(applyToSeed(seed[level], data, level)).toEqual(seed[level])
  })

  it('correct a seed row by level and word, and leave its neighbours alone', () => {
    const fix = {
      corrections: [{ level: 3, word: '加', reading: { new: 'jiā' }, meaning: { new: 'to add' } }],
      applied_readings: [{ level: 4, word: '把', reading: 'bà' }],
    }
    const rows = [{ word: '加', reading: 'Jiā', meaning: 'Canada', extra: 1 }, { word: '把', reading: 'bǎ', meaning: 'x' }]
    expect(applyToSeed(rows, fix, 3)).toEqual([{ word: '加', reading: 'jiā', meaning: 'to add', extra: 1 }, rows[1]])
    expect(applyToSeed(rows, fix, 4)).toEqual([rows[0], { word: '把', reading: 'bà', meaning: 'x' }])
  })

  it('put every question first in the list a Chinese reader gets', () => {
    const list = reviewMarkdown(data)
    const questions = list.slice(list.indexOf('## Questions'), list.indexOf('## Meanings and readings'))
    for (const q of [...data.open_questions.map(o => o.question), ...data.corrections.filter(c => c.question).map(c => c.question)]) {
      expect(questions).toContain(q.replace(/\|/g, '\\|'))
    }
  })
})

describe('the migration', () => {
  const sql = migrationSql(data)
  const code = sql.split('\n').filter(line => !line.startsWith('--')).join('\n')

  it('updates vocabulary text and clip status, and does nothing else', () => {
    expect(code.match(/^(insert|delete|drop|alter|create|truncate|grant)\b/gim)).toBeNull()
    expect(code.match(/^update public\.\w+/gm)).toEqual([
      'update public.vocabulary', 'update public.vocabulary', 'update public.vocabulary', 'update public.tts_audio'])
    expect(code).not.toMatch(/is_active|is_easy|ease_factor|public\.cards/)
  })

  it('names the old value in every update, so a second run or a later edit is left alone', () => {
    expect(code).toContain('v.reading = fix.old_reading and v.meaning = fix.old_meaning')
    expect(code).toContain('v.example_sentence is not distinct from fix.old_sentence')
    expect(code).toContain('v.example_translation is not distinct from fix.old_translation')
    expect(code).toContain('v.audio_path = fix.old_path')
    expect(code).toContain('t.source_text is distinct from v.example_sentence')
  })

  it('keeps the typed answer in step with the reading', () => {
    expect(plainReading('zuò hào')).toBe('zuohao')
    expect(plainReading("nǚ'ér")).toBe('nuer')
    expect(code).toContain("(3, '加', '" + data.corrections.find(c => c.word === '加').reading.old + "', 'jiā', 'jia', ")
  })

  it('quotes an apostrophe instead of ending the string', () => {
    const tiny = { corrections: [], examples: [{ level: 1, word: 'x', old: { sentence: null, translation: "it's" }, new: null }], mute_audio: [] }
    expect(migrationSql(tiny)).toContain("(1, 'x', null, 'it''s', null, null, null)")
  })
})
