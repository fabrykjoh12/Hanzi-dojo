// Writes everything that is generated from the hand-reviewed vocabulary
// corrections (data/vocabulary-corrections.chinese.json): the migration, the
// seed lists for HSK 3-6 and the list a Chinese reader checks.
//
//   node build-vocab-corrections.mjs           write the files
//   node build-vocab-corrections.mjs --check   exit 1 if one of them is stale
//
// It reads and writes files in this repo only. It never connects to a database;
// the migration it writes is applied like any other, after somebody approved it.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import {
  CORRECTIONS_FILE, MIGRATION_FILE, REVIEW_FILE, SEED_LEVELS,
  applyToSeed, migrationSql, reviewMarkdown,
} from './vocabularyCorrections.mjs'

const check = process.argv.includes('--check')
const data = JSON.parse(readFileSync(CORRECTIONS_FILE, 'utf8'))

const outputs = [[MIGRATION_FILE, migrationSql(data)], [REVIEW_FILE, reviewMarkdown(data)]]
for (const level of SEED_LEVELS) {
  const path = 'data/hsk' + level + '.json'
  const rows = JSON.parse(readFileSync(path, 'utf8'))
  outputs.push([path, JSON.stringify(applyToSeed(rows, data, level), null, 2) + '\n'])
}

let stale = 0
for (const [path, text] of outputs) {
  const same = existsSync(path) && readFileSync(path, 'utf8') === text
  if (same) { console.log('  up to date  ' + path); continue }
  stale += 1
  if (check) { console.log('  STALE       ' + path); continue }
  writeFileSync(path, text)
  console.log('  wrote       ' + path)
}
if (check && stale) {
  console.error('Run: node build-vocab-corrections.mjs')
  process.exit(1)
}
