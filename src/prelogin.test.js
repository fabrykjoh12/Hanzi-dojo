import { describe, it, expect } from 'vitest'
import {
  REASONS, examLabelFor, reasonLabel, encouragementFor, tastedWordsLine, initialLandingMode, previousWizardStep,
} from './prelogin'

describe('initialLandingMode', () => {
  it('sends the web to the marketing page', () => {
    expect(initialLandingMode(false)).toBe('landing')
  })

  it('sends the installed app to a welcome screen — the store listing was the pitch', () => {
    expect(initialLandingMode(true)).toBe('welcome')
  })
})

describe('previousWizardStep', () => {
  // The order a newcomer walks forward in. Back must retrace it exactly.
  const FORWARD = ['flashcard', 'story', 'firstdone', 'experience', 'purpose', 'minutes', 'building']

  it('retraces the wizard one step at a time, down to the screen the app opened on', () => {
    for (const start of ['landing', 'welcome']) {
      const walked = []
      let mode = 'building'
      while (mode !== null) {
        walked.unshift(mode)
        mode = previousWizardStep(mode, { start, experience: 'new' })
      }
      expect(walked).toEqual([start, ...FORWARD])
    }
  })

  it('has nothing before the opening screen, so Back may leave the app there', () => {
    expect(previousWizardStep('landing', { start: 'landing' })).toBe(null)
    expect(previousWizardStep('welcome', { start: 'welcome' })).toBe(null)
  })

  it('leaves sign-in by the door it was entered through', () => {
    expect(previousWizardStep('auth', { start: 'welcome', experience: null })).toBe('welcome')
    expect(previousWizardStep('auth', { start: 'welcome', experience: 'new' })).toBe('minutes')
  })
})

describe('prelogin helpers', () => {
  it('exposes the reason set', () => {
    expect(REASONS.map(r => r.key)).toEqual(['travel', 'family', 'work', 'exam', 'culture', 'curious'])
    expect(REASONS.every(r => r.label)).toBe(true)
  })

  it('maps the exam label per language', () => {
    expect(examLabelFor('chinese')).toBe('HSK')
    expect(examLabelFor('japanese')).toBe('JLPT')
    expect(examLabelFor('russian')).toBe('TORFL')
    expect(examLabelFor('klingon')).toMatch(/proficiency/i)
  })

  it('looks up a reason label', () => {
    expect(reasonLabel('travel')).toBe('Travel')
    expect(reasonLabel('nope')).toBe(null)
  })

  it('builds encouragement copy that reflects language + reason', () => {
    expect(encouragementFor('chinese', 'travel', 'Chinese')).toMatch(/travel/i)
    expect(encouragementFor('chinese', 'exam', 'Chinese')).toContain('HSK')
    expect(encouragementFor('japanese', 'exam', 'Japanese')).toContain('JLPT')
    // Unknown reason still yields a friendly, language-aware line.
    expect(encouragementFor('russian', 'zzz', 'Russian')).toMatch(/Russian/)
  })
})

describe('tastedWordsLine', () => {
  it('returns null for no words', () => {
    expect(tastedWordsLine([])).toBe(null)
    expect(tastedWordsLine(null)).toBe(null)
  })
  it('names one word', () => {
    expect(tastedWordsLine(['钱'])).toBe('You already met 钱 — nice start.')
  })
  it('names two words and stops there', () => {
    expect(tastedWordsLine(['我', '爱', '家'])).toBe('You already met 我 and 爱 — nice start.')
  })
})
