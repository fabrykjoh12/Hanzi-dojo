import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { supabase } from './supabase'
import { isOnline } from './useOnline'
import { enqueueGrade, gradeCardWrite, nextActivityCounts, newOpId, serverCardId } from './syncQueue'
import { outboxDelete } from './offline'
import { getTrackCards } from './data'
import { studyFloorLevel } from './levelScope'
import { schedule, previewLabels, endOfLocalDay } from './srs'
import { calibrationUpdates } from './calibration'
import { weakCards } from './studyAvailability'
import { buildStudySession, takePreparedSession } from './sessionPrep'
import { flipTransform, takeDeskHandoff } from './deskTransition'
import { todayStr } from './streak'
import { evaluateAchievements } from './achievements'
import { toast } from './toast'
import { languageTheme } from './languageTheme'
import { checkTypedAnswer } from './typedAnswer'
import { useIsMobile } from './useIsMobile'
import { useReadingFont } from './useReadingFont'
import { cleanMeaning } from './cleanMeaning'
import { pickRecapStory } from './storyMatch'
import { qualifiesForReward } from './storyReward'
import { claimSessionReward } from './storyRewardData'
import { tiersFor, learnedByLevel, readingGateCount } from './storyTiers'
import { reinsertSoon } from './studyQueue'
import { firstMissionCardHint } from './firstMission'
import { track as trackEvent, trackOnce, EVENTS } from './analytics'
import SessionRecap from './SessionRecap'
import ChatMission from './ChatMission'
import { buildMissionOffer } from './missionOffer'
import { computeStudyTally } from './studyTally'
import { sessionMix, bandTone, MIX_KEYS, MIX_LABELS } from './sessionMix'
import { studyLayout } from './studyLayout'
import {
  cardMarker, markerCardShadow, markerPillStyle, markerDotStyle, MARKER_DOT,
} from './cardMarker'
import { MICRO, NUM } from './designTokens'
import { useStudyAudio } from './useStudyAudio'
import { useStudyKeyboardShortcuts } from './useStudyKeyboardShortcuts'
import AudioButton from './AudioButton'
import { shouldOfferCoach, charBreakdown } from './stuckWord'
import StuckWordCoach from './StuckWordCoach'
import { loadTtsAudio, flashcardAudio } from './ttsAudio'
import { fetchPaged, fetchPagedSafe } from './supabasePaging'
import {
  Volume2, VolumeX, RotateCcw, AlertTriangle, Check,
  Sparkles, BookOpenCheck, X,
} from 'lucide-react'

const SAGE = '#6E8466'
// Grade → feedback color (Again / Hard / Good / Easy) — the post-grade flash
// ring only, kept vivid so the ring reads clearly against the card.
const GRADE_COLORS = ['#DC2626', '#D97706', '#3E63DD', '#2F9E6D']

// Grade button palette — desaturated to sit quietly on the card until pressed.
// Fixed positions + text labels carry the meaning; color is a second signal,
// never the only one (kept in sync with the icon/label per button below).
const GRADE_STYLES = [
  { bg: '#FBEDEA', border: '#E9C9C0', text: '#9B3521' }, // Again
  { bg: '#FBF1E4', border: '#EBD7B8', text: '#8A5F1E' }, // Hard
  { bg: '#E9F2EA', border: '#C4DCC7', text: '#35603C' }, // Good
  { bg: '#E7EFF3', border: '#C2D6DF', text: '#2F5A6B' }, // Easy
]

function hasKanji(text) {
  const value = text || ''
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code >= 0x3400 && code <= 0x9FFF) return true
  }
  return false
}

// Hiragana (0x3040–0x309F) and katakana (0x30A0–0x30FF, incl. the prolonged
// sound mark ー) are kana — phonetic, so they never need furigana.
function isKana(code) {
  return code >= 0x3040 && code <= 0x30FF
}

// Split a word + reading so furigana (the reading) sits ONLY over the kanji
// core. Leading/trailing kana that also appear in the reading (okurigana, e.g.
// the べる in 食べる) are rendered bare. Returns { lead, core, coreReading, trail }
// or null when there is no kanji to annotate — which covers pure hiragana and
// pure katakana words (including katakana loanwords with a hiragana reading).
function furiganaParts(word, reading) {
  const w = word || ''
  const r = reading || ''
  if (!w || !r) return null

  let wStart = 0
  let rStart = 0
  while (wStart < w.length && rStart < r.length
      && isKana(w.charCodeAt(wStart)) && w[wStart] === r[rStart]) {
    wStart += 1
    rStart += 1
  }

  let wEnd = w.length
  let rEnd = r.length
  while (wEnd > wStart && rEnd > rStart
      && isKana(w.charCodeAt(wEnd - 1)) && w[wEnd - 1] === r[rEnd - 1]) {
    wEnd -= 1
    rEnd -= 1
  }

  const core = w.slice(wStart, wEnd)
  const coreReading = r.slice(rStart, rEnd)
  if (!core || !coreReading || !hasKanji(core)) return null

  return { lead: w.slice(0, wStart), core, coreReading, trail: w.slice(wEnd) }
}


function IconButton({ icon: Icon, label, onClick, color, background, border }) {
  const [hovered, setHovered] = useState(false)
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
        border: border || '1px solid var(--border)',
        background: hovered ? 'var(--surface-2)' : (background || 'var(--surface)'),
        color: color || 'var(--text-muted)',
        height: '40px', padding: '0 14px', borderRadius: '12px',
        fontSize: '13px', fontWeight: 650, fontFamily: 'Inter, sans-serif',
        cursor: 'pointer', transition: 'background 160ms ease, transform 160ms ease',
        transform: hovered ? 'translateY(-1px)' : 'translateY(0)',
      }}
    >
      <Icon size={17} strokeWidth={1.85} color={color || 'var(--text-muted)'} />
      {label}
    </button>
  )
}

// Icon-only, compact — the header row's Exit / Undo (label is aria/title
// only, no visible text, so the row stays a single slim line).
function HeaderIconButton({ icon: Icon, label, onClick, disabled }) {
  const [hovered, setHovered] = useState(false)
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        width: '38px', height: '38px', borderRadius: '12px', flexShrink: 0,
        border: '1px solid var(--border)',
        background: hovered && !disabled ? 'var(--surface-2)' : 'var(--surface)',
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.35 : 1,
        transition: 'background 160ms ease, opacity 160ms ease',
      }}
    >
      <Icon size={18} strokeWidth={1.9} color="var(--text-muted)" />
    </button>
  )
}

// Word and interval only — no icon. Four grades sit in one row, so each button
// is a narrow column; an icon beside the label crowds it and forces the word to
// shrink or wrap. The colour already carries the meaning the icon was adding.
function GradeButton({
  grade, label, interval, bg, border, text, onClick, suggested,
  // Sizing comes from studyLayout.js so a short phone can fit all four grades
  // on screen without ever dropping below a comfortable tap target.
  minHeight = 76, labelSize = 14, intervalSize = 11,
}) {
  const [hovered, setHovered] = useState(false)
  // Hover/suggested strengthens by swapping in the button's own border tone —
  // one step darker than its resting bg, given directly by the palette rather
  // than derived, so no new shades are invented.
  const activeBg = hovered || suggested ? border : bg
  return (
    <button
      onClick={() => onClick(grade)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        gap: minHeight >= 68 ? '6px' : '3px',
        minHeight: minHeight + 'px', padding: minHeight >= 68 ? '12px 8px' : '8px 4px',
        borderRadius: '16px',
        border: (suggested ? '2px solid ' : '1.5px solid ') + border,
        background: activeBg,
        color: text, cursor: 'pointer', fontFamily: 'Inter, sans-serif',
        transition: 'background 160ms ease, border-color 160ms ease, transform 160ms ease, box-shadow 160ms ease',
        transform: hovered ? 'translateY(-2px)' : 'translateY(0)',
        boxShadow: hovered ? '0 10px 22px rgba(24,24,27,0.08)' : 'none',
      }}
    >
      <span style={{ fontSize: labelSize + 'px', fontWeight: 750 }}>
        {label}
      </span>
      <span style={{ fontSize: intervalSize + 'px', fontWeight: 650, color: 'var(--text-muted)' }}>
        {interval}
      </span>
    </button>
  )
}

export default function Study({ session, profile, track, mode = 'review', onBack, onNavigate, onProfileUpdate }) {
  const isWeak = mode === 'weak'
  // Claim the session Home prepared, before the first paint. When the build
  // already resolved (the normal tap-from-Home flow), the queue below is
  // populated from the very first render — Study opens ON the first card,
  // with no loading composition at all. `prepared` may instead be a still-
  // resolving promise (awaited in the mount effect) or null (deep link /
  // expired / weak mode), which falls back to building here.
  const [prepared] = useState(() => (isWeak ? null : takePreparedSession({ userId: session.user.id, track })))
  const preparedNow = prepared && typeof prepared.then !== 'function' ? prepared : null
  const [queue, setQueue] = useState(() => (preparedNow ? preparedNow.queue : []))
  const [loading, setLoading] = useState(() => !preparedNow)
  const [flipped, setFlipped] = useState(false)
  const [done, setDone] = useState(false)
  const [showFurigana, setShowFurigana] = useState(profile.furigana_default !== false)
  const [saveError, setSaveError] = useState(null)
  // A grade the server refused because a newer one for the same card is already
  // there. Its own state, NOT saveError: that one is the fatal "progress is not
  // being saved, run the migration SQL" banner, and this is neither fatal nor
  // anything a learner can act on. Cleared at the start of the next grade.
  const [staleNotice, setStaleNotice] = useState(null)
  const [typedValue, setTypedValue] = useState('')
  const [typedResult, setTypedResult] = useState(null)   // null | 'correct' | 'wrong'
  const [gradeColor, setGradeColor] = useState(null)     // feedback ring color
  const [gradeId, setGradeId] = useState(0)              // bumps to restart the flash
  // Guards against a rapid double-click/double-keypress grading the same card
  // twice while the first save is still in flight (which would double-schedule
  // it and, for new cards, attempt a duplicate insert).
  const gradingRef = useRef(false)
  // Snapshot of everything the last grade mutated, so a misclicked "Easy" can
  // be undone — a persistent header button now, not a timed toast, so it's
  // available for as long as it's still valid (cleared the moment a new grade
  // or an explicit undo supersedes it — see applyGrade/undoLast).
  const undoRef = useRef(null)
  const [undoVisible, setUndoVisible] = useState(false)
  // Stuck-word help: after grading Again on a word that keeps slipping, offer a
  // fresh-angle coach; `coachVocab` is the word whose coach sheet is open.
  const [stuckOffer, setStuckOffer] = useState(null)
  const [coachVocab, setCoachVocab] = useState(null)
  // Achievement stats at session start, so newly crossed thresholds can be
  // celebrated at the recap (same live-derived inputs Profile uses).
  const achieveBeforeRef = useRef(null)
  const achieveToastedRef = useRef(false)
  const lastStudiedRecordedRef = useRef(false)
  // Running counts of today's study session, persisted to daily_activity so the
  // Profile calendar can show which days were studied.
  const activityRef = useRef({ studied: 0, newC: 0, learn: 0, review: 0 })
  // Per-session tally for the end-of-session recap card.
  const sessionRef = useRef({ graded: 0, newLearned: 0, graduated: 0, again: 0, reviewedRight: 0, reviewedTotal: 0 })
  // Per-card Again presses this session (by vocab id) — drives the stuck-word
  // coach offer for words being failed repeatedly right now (FSRS lapses stays 0
  // for learning cards, so it can't).
  const againCountRef = useRef({})
  const [forecast, setForecast] = useState(null)
  const [recap, setRecap] = useState(null)   // snapshot of sessionRef at completion
  // "First Story Unlocked" recommendation for the recap (null until computed;
  // stays null offline or when no story library exists — module stays hidden).
  const [storyUnlock, setStoryUnlock] = useState(null)
  // The session's chapter reward (the flashcards → story loop): what this
  // completed session unlocked in the active series. One claim attempt per
  // session; the RPC behind it is idempotent per day anyway.
  const [chapterReward, setChapterReward] = useState(null)
  const chapterRewardRef = useRef(false)
  // True for a brand-new learner's very first session (detected in loadQueue):
  // shows first-session framing and gently caps the new-card count.
  const [firstRun, setFirstRun] = useState(false)
  // Cards graded this session (reactive), so the guided first-mission hint knows
  // which card the user is on. Only consulted during the first run.
  const [studied, setStudied] = useState(0)
  // Once-per-session analytics guards (session-scoped, not app-load-scoped).
  const analyticsRef = useRef({ started: false, completed: false })
  // Word-to-World chat mission: the level's vocab (for tap lookups) and a record
  // of which words were touched this session, so the mission can reuse today's
  // learned / weak / review words.
  const vocabRef = useRef([])
  const sessionVocabRef = useRef([])
  // Words the learner has a card for (any state) — the chat-mission offer only
  // shows missions built entirely from these (plus today's words).
  const knownWordsRef = useRef([])
  const [missionOffer, setMissionOffer] = useState(null)   // snapshot at completion
  const [mission, setMission] = useState(null)              // active running mission

  const isMobile = useIsMobile()

  // The signature entrance: when Home handed off the desk card's rectangle,
  // play a FLIP from it to this screen's card — the learner watches the same
  // card grow into the session. Runs once, only when a fresh handoff exists,
  // and never under reduced motion.
  const cardElRef = useRef(null)
  const flipPlayedRef = useRef(false)
  useLayoutEffect(() => {
    if (flipPlayedRef.current || loading || done || queue.length === 0) return
    flipPlayedRef.current = true
    const from = takeDeskHandoff()
    const el = cardElRef.current
    if (!from || !el) return
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const t = flipTransform(from, el.getBoundingClientRect())
    if (!t) return
    el.style.transformOrigin = 'top left'
    el.style.transition = 'none'
    el.style.transform = 'translate(' + t.x + 'px, ' + t.y + 'px) scale(' + t.sx + ', ' + t.sy + ')'
    requestAnimationFrame(() => {
      el.style.transition = 'transform 300ms cubic-bezier(0.2, 0, 0, 1)'
      el.style.transform = ''
      setTimeout(() => {
        el.style.transition = ''
        el.style.transformOrigin = ''
      }, 340)
    })
  }, [loading, done, queue.length])

  // The session owns the screen: while Study is mounted the ambient language
  // wallpaper steps out entirely (index.css reads this attribute), so the
  // card sits on plain paper — and matches the Home it grew out of.
  useEffect(() => {
    document.documentElement.setAttribute('data-quiet-bg', '')
    return () => document.documentElement.removeAttribute('data-quiet-bg')
  }, [])

  // The study screen is height-locked to the viewport on phones (see
  // studyLayout.js), so it has to know how tall that viewport currently is —
  // rotating the device or the address bar collapsing both change it.
  const [viewportHeight, setViewportHeight] = useState(
    typeof window !== 'undefined' ? window.innerHeight : 800
  )
  useEffect(() => {
    function onResize() { setViewportHeight(window.innerHeight) }
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
    }
  }, [])
  // The flashcard has no settings panel of its own — it simply follows the
  // reading font the learner picked in the readers, so the shape of the
  // character is the same wherever they meet it.
  const { fontFamily: charFont } = useReadingFont(track.language)
  const isTyped = profile.recall_mode === 'typed'

  const theme = languageTheme(profile.active_language)
  const accentHex = theme.accentHex
  const accent = theme.accentVar
  const isJapanese = profile.active_language === 'japanese'
  const langFont = theme.font
  const langChars = theme.languageName

  // Audio (speed pref, iOS-safe playback + fallback, autoplay-on-flip, and
  // current+next prefetch) lives in a focused hook. Behavior is unchanged.
  const { audioSpeed, audioBroken, playAudio, cycleSpeed, resetAudioBroken } = useStudyAudio({
    queue, flipped, profile, session, onProfileUpdate,
  })

  // Look up the generated clips for the cards about to be shown, before the
  // queue renders, so the speaker buttons appear in their final state instead
  // of popping in. Best-effort and non-blocking in spirit: if the lookup fails
  // (offline, or the migration is not applied yet) the cards fall back to the
  // legacy audio path and the extra controls simply stay hidden.
  async function primeTtsAudio(cards) {
    const ids = (cards || []).map(c => c.vocab && c.vocab.id).filter(Boolean)
    if (ids.length === 0) return
    try { await loadTtsAudio('vocabulary', ids) } catch { /* legacy audio still plays */ }
  }

  // Wire a built session (from sessionPrep — the queue construction itself
  // lives there now, shared with Home's desk card) into this component's
  // refs, state and analytics.
  function applySession(data) {
    vocabRef.current = data.vocabList
    knownWordsRef.current = data.knownWords
    setFirstRun(data.firstRun)
    setQueue(data.queue)
    setDone(data.queue.length === 0)
    setLoading(false)
    if (data.queue.length > 0 && !analyticsRef.current.started) {
      analyticsRef.current.started = true
      trackEvent(EVENTS.STUDY_SESSION_STARTED, { mode: 'review', first_run: data.firstRun })
    }
  }

  async function loadQueue() {
    setLoading(true)
    sessionVocabRef.current = []
    againCountRef.current = {}

    const data = await buildStudySession({ userId: session.user.id, profile, track, mode })

    // Weak-words drill: focus the cards the user keeps lapsing on, regardless
    // of their due date. No new cards; grading still feeds FSRS normally.
    if (isWeak) {
      vocabRef.current = data.vocabList
      knownWordsRef.current = data.knownWords
      const weakQueue = weakCards(data.levelCards)
        .sort((a, b) => (b.lapses - a.lapses) || ((a.stability || 0) - (b.stability || 0)))
        .slice(0, 30)
      await primeTtsAudio(weakQueue)
      setQueue(weakQueue)
      setDone(weakQueue.length === 0)
      setLoading(false)
      if (weakQueue.length > 0 && !analyticsRef.current.started) {
        analyticsRef.current.started = true
        trackEvent(EVENTS.STUDY_SESSION_STARTED, { mode: 'weak' })
      }
      return
    }

    applySession(data)
  }

  // Lifetime stats that feed achievements (cross-language, like Profile).
  // Two cheap queries: two columns of the cards table + a row count.
  async function loadAchievementStats() {
    // The cards read is paged — a lifetime deck passes the 1000-row cap and
    // an unpaged read undercounted every achievement. Display-only, so a
    // failure degrades to empty rather than throwing (fetchPagedSafe).
    const [rows, daysResult] = await Promise.all([
      fetchPagedSafe(() => supabase.from('cards')
        .select('learned, stability').eq('user_id', session.user.id)
        .order('id', { ascending: true })),
      supabase.from('daily_activity')
        .select('activity_date', { count: 'exact', head: true })
        .eq('user_id', session.user.id)
        .gt('studied_cards', 0),
    ])
    return {
      learned: rows.filter(c => c.learned).length,
      mastered: rows.filter(c => (c.stability || 0) >= 21).length,
      daysStudied: daysResult.count || 0,
    }
  }

  useEffect(() => {
    let alive = true
    async function start() {
      if (preparedNow) { applySession(preparedNow); return }
      if (prepared && typeof prepared.then === 'function') {
        const data = await prepared
        if (!alive) return
        if (data) { applySession(data); return }
      }
      if (alive) await loadQueue()
    }
    start()
    // Non-blocking before-snapshot for end-of-session achievement toasts.
    loadAchievementStats().then(stats => { achieveBeforeRef.current = stats })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Recompute the next-day forecast (reviews + new) for the recap card.
  async function loadForecast() {
    // Same scope as the session queue: every card on this track, whatever its
    // level — otherwise tomorrow's forecast under-counts the very cards the
    // session will actually serve.
    const cards = await getTrackCards(session.user.id, track, {
      columns: 'vocab_id, state, due_at',
      includeUnleveled: true,
    })
    const floorLevel = studyFloorLevel(cards, track.current_level)
    // Paged (display-only, so failure degrades to empty): the cumulative
    // window passes the 1000-row cap at HSK 4.
    const vocab = await fetchPagedSafe(() => supabase
      .from('vocabulary')
      .select('id')
      .eq('language', track.language)
      .eq('system', track.system)
      .gte('level', floorLevel)
      .lte('level', track.current_level)
      .eq('is_active', true)
      .order('id', { ascending: true }))

    const started = new Set((cards || []).map(c => c.vocab_id))
    // Reviews due AFTER today and by end of tomorrow — today's reviews are part
    // of the session just finished, so the forecast counts only what's genuinely
    // waiting for tomorrow.
    const eod = endOfLocalDay()
    const endOfTomorrow = new Date(); endOfTomorrow.setHours(23, 59, 59, 999)
    endOfTomorrow.setDate(endOfTomorrow.getDate() + 1)

    // getTrackCards already scopes to this track's language + system, so a card
    // counts whether or not its word sits inside the level window.
    const reviews = (cards || []).filter(c => {
      if (c.state !== 'review') return false
      const d = new Date(c.due_at)
      return d > eod && d <= endOfTomorrow
    }).length
    const unstarted = (vocab || []).filter(v => !started.has(v.id)).length
    const newAvail = Math.min(profile.daily_new_cards, unstarted)
    setForecast({ reviews, newAvail })
  }

  // Connect this session's words to a story the user can now read — the "First
  // Story Unlocked" recap module. Best-effort and purely additive: any failure
  // (or offline) just leaves the module hidden. Reuses the pure matcher in
  // storyMatch.js so the "% known" mirrors what the reader then shows.
  async function loadStoryUnlock() {
    try {
      // vocabulary and cards are paged — the whole track (4,995 words) and a
      // lifetime deck both pass the 1000-row cap. stories and story_reads stay
      // unpaged: both are bounded by the published-story count.
      const [vocabRows, sres, cards, rres] = await Promise.all([
        fetchPaged(() => supabase.from('vocabulary').select('id, word, level')
          .eq('language', track.language).eq('system', track.system).eq('is_active', true)
          .order('id', { ascending: true })),
        // Cumulative shelf: every level the learner has reached, not just the
        // current one — so the recap still has something to recommend at a
        // level whose own stories don't exist yet.
        supabase.from('stories').select('id, title, content, tier, story_number, level')
          .eq('language', track.language).eq('system', track.system)
          .lte('level', track.current_level).eq('is_published', true),
        fetchPaged(() => supabase.from('cards').select('vocab_id, is_easy, state, learned, reps, stability, prior_known_at')
          .eq('user_id', session.user.id)
          .order('vocab_id', { ascending: true })),
        supabase.from('story_reads').select('story_id').eq('user_id', session.user.id),
      ])
      const stories = sres.data || []
      if (stories.length === 0) { setStoryUnlock(null); return }
      const vocabMap = {}
      vocabRows.forEach(v => { vocabMap[v.word] = v })
      const userCards = {}
      cards.forEach(c => { userCards[c.vocab_id] = c })

      // Tier gating mirrors Stories exactly: each story is gated by ITS OWN
      // level's tiers and that level's learned-word count, with an already-passed
      // level counting as complete.
      const learnedPerLevel = learnedByLevel(vocabRows, cards)
      const tiersAt = (lvl) => tiersFor(track.language, lvl == null ? track.current_level : lvl)
      const learnedAt = (lvl) => {
        const level = lvl == null ? track.current_level : lvl
        return readingGateCount({
          level,
          currentLevel: track.current_level,
          learnedAtLevel: learnedPerLevel[level] || 0,
          tiers: tiersAt(level),
        })
      }

      // Distinct words actually studied this session.
      const sessionWords = [...new Set(sessionVocabRef.current.map(e => e.word))]

      const rec = pickRecapStory({
        stories,
        vocabMap,
        userCards,
        sessionWords,
        readIds: new Set((rres.data || []).map(r => r.story_id)),
        learnedCount: learnedAt(track.current_level),
        categories: tiersAt(track.current_level),
        language: track.language,
        tiersFor: tiersAt,
        learnedFor: learnedAt,
      })
      setStoryUnlock(rec)
    } catch {
      setStoryUnlock(null)
    }
  }

  // Toast any achievement seals newly earned this session (compare the live
  // stats against the snapshot taken at session start).
  async function celebrateAchievements() {
    const before = achieveBeforeRef.current
    const after = await loadAchievementStats()
    const beforeEarned = new Set(
      evaluateAchievements(before).filter(a => a.earned).map(a => a.id)
    )
    evaluateAchievements(after)
      .filter(a => a.earned && !beforeEarned.has(a.id))
      .forEach(a => {
        toast({ kind: 'seal', title: 'Seal earned — ' + a.title, body: a.desc })
        trackEvent(EVENTS.ACHIEVEMENT_UNLOCKED, { id: a.id })
      })
  }

  useEffect(() => {
    // Session-completed analytics — once per session, with the metrics.
    if (done && recap && recap.graded > 0 && !analyticsRef.current.completed) {
      analyticsRef.current.completed = true
      const accuracy = recap.reviewedTotal > 0 ? Math.round((recap.reviewedRight / recap.reviewedTotal) * 100) : null
      trackEvent(EVENTS.STUDY_SESSION_COMPLETED, {
        mode: isWeak ? 'weak' : 'review',
        first_run: firstRun,
        cards_studied: recap.graded,
        cards_learned: recap.newLearned,
        cards_reviewed: recap.reviewedTotal,
        graduated: recap.graduated,
        ...(accuracy !== null ? { accuracy } : {}),
      })
      if (firstRun) trackOnce(EVENTS.FIRST_MISSION_COMPLETED, { words_learned: recap.newLearned })
    }
    // These are async data fetches that run once the session completes; each
    // setState happens later, inside the awaited body, not synchronously here.
    // Guards (!forecast / !storyUnlock / a ref) keep them one-shot.
    if (done && recap && recap.graded > 0 && !forecast) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      loadForecast()
    }
    if (done && recap && recap.graded > 0 && !storyUnlock) {
      loadStoryUnlock()
    }
    // The chapter reward: a qualifying session claims the day's unlock for the
    // active series. Fire-and-forget with a one-shot guard — the completion
    // screen shows whatever comes back, and nothing here blocks the recap.
    if (done && recap && !chapterRewardRef.current &&
        qualifiesForReward({ mode: isWeak ? 'weak' : 'review', graded: recap.graded })) {
      chapterRewardRef.current = true
      claimSessionReward(session.user.id, track).then(res => { if (res) setChapterReward(res) })
    }
    if (done && recap && recap.graded > 0 && achieveBeforeRef.current && !achieveToastedRef.current) {
      achieveToastedRef.current = true
      celebrateAchievements()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done, recap])

  const handleGrade = async (grade) => {
    if (gradingRef.current) return
    gradingRef.current = true
    try {
      await applyGrade(grade)
    } finally {
      gradingRef.current = false
    }
  }

  // A prior-knowledge check is answered yes/no; the two buttons pass the
  // canonical grades (Easy / Again) straight into handleGrade, so the write,
  // the review log and the undo snapshot are all the ordinary grade path.

  const applyGrade = async (grade) => {
    // Last grade's refusal is about last grade's card. Cleared here rather than
    // on a timer, so it stays up while the learner is still looking at the card
    // it belongs to and never outlives it.
    setStaleNotice(null)
    const card = queue[0]
    // The learner's retention dial lives on the profile, so pass it explicitly:
    // that makes the account the source of truth and reduces srs.js's
    // device-local mirror to a fallback for when the column isn't loaded yet
    // (e.g. the migration is still unapplied). Without this a fresh device would
    // schedule at the default until Settings was opened once.
    // A calibration check is this word's FIRST real review: srs.buildFsrsCard
    // returns a fresh createEmptyCard() for any row in state 'new', so there is
    // no seeded stability to inherit. calibrationUpdates adds verified_at.
    const res = card.isCalibration
      ? calibrationUpdates(card, grade >= 2, { targetRetention: profile.target_retention })
      : schedule(card, grade, { targetRetention: profile.target_retention })
    const online = isOnline()

    // A new grade invalidates any pending undo — its snapshot predates this one.
    undoRef.current = null
    setUndoVisible(false)

    // Stuck-word help: on Again, count this session's Again presses for the card
    // and offer the coach when it's historically stuck (lapses) OR being failed
    // repeatedly right now. A correct grade clears the offer + the card's count.
    const vId = card.vocab && card.vocab.id
    if (grade === 0) {
      const n = (againCountRef.current[vId] || 0) + 1
      againCountRef.current[vId] = n
      setStuckOffer(shouldOfferCoach(card, n) ? card.vocab : null)
    } else {
      if (vId) delete againCountRef.current[vId]
      setStuckOffer(null)
    }

    // Snapshot the pre-grade world for undo. `card`/`queue` are the pre-grade
    // values; the running refs are copied before this grade's tallies land.
    const snapshot = {
      card: { ...card },
      prevQueue: queue.slice(),
      session: { ...sessionRef.current },
      activity: { ...activityRef.current },
      wasNew: !card.id,
      cardId: null,
      logId: null,
    }

    // Fire the colored grade-feedback ring (restarts via the bumped key).
    setGradeColor(GRADE_COLORS[grade])
    setGradeId(id => id + 1)

    // Pure decision: how this grade changes the session recap counters + the
    // chat-mission word metadata (see studyTally.js). The ref mutations below
    // stay here — the helper only decides, it never mutates.
    const { tally, sessionWord } = computeStudyTally({
      grade,
      previousState: card.state,
      nextState: res.updates.state,
      vocab: card.vocab,
    })

    // Record the word for the end-of-session chat mission: grade 0 (Again) marks
    // it weak; a review-state card is a mature word; otherwise it's learned today.
    if (sessionWord) sessionVocabRef.current.push(sessionWord)

    // Tally this card for the session recap (before the queue mutates).
    //
    // This runs BEFORE the write, so a grade the server later refuses has
    // already been counted. The stale branch below rolls it back — the recap
    // feeds qualifiesForReward, and a refused answer must not earn a reward.
    const s = sessionRef.current
    s.graded += tally.graded
    s.newLearned += tally.newLearned
    s.again += tally.again
    s.graduated += tally.graduated
    s.reviewedTotal += tally.reviewedTotal
    s.reviewedRight += tally.reviewedRight
    // Reactive card counter for the guided first-mission hint (no effect on SRS).
    setStudied(n => n + 1)

    // Record today as a study day (once per session) — purely factual, feeds
    // the calm "gentle return after a break" welcome, not a streak/guilt mechanic.
    if (!lastStudiedRecordedRef.current) {
      lastStudiedRecordedRef.current = true
      if (online) {
        const today = todayStr()
        supabase.from('profiles').update({ last_studied_on: today }).eq('id', session.user.id).then(() => {})
        if (onProfileUpdate) onProfileUpdate({ last_studied_on: today })
      }
    }

    // The review log for this grade — written inside the same transaction as
    // the card row, so history can never disagree with scheduling.
    const log = {
      grade,
      previous_state: card.state,
      next_state: res.updates.state,
      previous_interval_days: card.interval_days || 0,
      next_interval_days: res.updates.interval_days,
    }
    // Today's running counts AFTER this card. Committed to the ref only once
    // the write lands, so a failed grade never inflates the day's activity.
    const nextCounts = nextActivityCounts(activityRef.current, card.state)

    let cardId = card.id
    // Set when the server refuses this grade as superseded — see below.
    let staleGrade = false
    let outboxId = null
    if (online) {
      // One transaction: card row + review log + today's activity. Falls back
      // to the previous separate writes if the RPC isn't deployed yet.
      const write = await gradeCardWrite(supabase, {
        userId: session.user.id,
        cardId: card.id || null,
        vocabId: card.vocab_id,
        updates: res.updates,
        log,
        activity: {
          mode: 'set',
          date: todayStr(),
          studied: nextCounts.studied,
          new: nextCounts.newC,
          learning: nextCounts.learn,
          review: nextCounts.review,
        },
        opId: newOpId(),
      })
      if (!write.ok) {
        console.error('[Study] grade write failed', write.error)
        setSaveError(write.error && write.error.message)
        return
      }
      // The server refused this grade because a newer one for the same card is
      // already there — another device, or a tab that was ahead of this one.
      // Nothing went wrong and nothing should be retried, but everything below
      // builds on `res.updates`, which the server has just declined to store.
      // Carrying on would reinsert a card into the queue holding state that
      // does not exist anywhere, and the NEXT grade would be computed from it.
      //
      // NOT setSaveError. That renders the fatal banner — "your progress is not
      // being saved … run the migration SQL in your Supabase SQL Editor" —
      // which is false here (progress IS saving; one superseded answer was
      // not), never clears because nothing ever sets it back to null, and
      // instructs a store-app learner to open a database console. Its own
      // channel, cleared at the start of the next grade.
      staleGrade = !!write.stale
      if (staleGrade) setStaleNotice('Already reviewed on another device, so this answer wasn\u2019t saved.')
      cardId = write.cardId
      // Captured so undo can remove the log entry. On the fallback path the
      // insert is still non-blocking, so the id arrives a moment later.
      snapshot.logId = write.logId
      if (write.pendingLogId) write.pendingLogId.then(id => { if (id) snapshot.logId = id })
      // The row may already have existed (another device started this word
      // between load and grade). The RPC upserts rather than failing, so undo
      // must restore that row instead of deleting someone else's progress.
      if (write.viaRpc && !card.id && write.inserted === false) snapshot.wasNew = false
    } else {
      // Offline: grade locally (FSRS already ran above) and queue the write.
      // A brand-new card gets a throwaway local id for this session only; the
      // outbox op carries cardId:null so replay inserts it (de-duped by vocab)
      // and assigns the real server id then.
      if (!cardId) cardId = 'local-' + Date.now() + '-' + card.vocab_id
      outboxId = await enqueueGrade({
        userId: session.user.id,
        // Stamped so a progress reset can drop exactly this track's queued
        // writes without touching another language's.
        language: track.language,
        system: track.system,
        vocabId: card.vocab_id,
        // A local id (second offline grade of a new card) is device-only.
        cardId: serverCardId(card.id),
        updates: res.updates,
        log,
        day: todayStr(),
        state: card.state,
      })
    }

    // Offer undo — a persistent header button now, not a timed toast — except
    // when this grade completes the session (the recap snapshot has already
    // been taken by then).
    snapshot.cardId = cardId
    snapshot.outboxId = outboxId
    const willComplete = !res.stay && queue.length === 1
    // Never after a refused grade. undoLast writes the pre-grade snapshot
    // straight to `cards` with a bare UPDATE — it does not go through
    // grade_card, so the stale guard cannot see it — and that snapshot is
    // exactly the state the server just declined. Offering the button here
    // would hand the learner a one-tap way to wipe the other device's newer
    // review, at the moment they are most likely to press it.
    if (!willComplete && !staleGrade) {
      undoRef.current = snapshot
      setUndoVisible(true)
    }
    // The recap tally ran before the write, so a refused grade has already been
    // counted. snapshot.session is the pre-grade copy — restoring it keeps a
    // refused answer out of the recap, and out of qualifiesForReward, which
    // reads recap.graded.
    if (staleGrade) sessionRef.current = { ...snapshot.session }
    // The write landed (or was queued) — this card now counts toward today.
    // Offline these counts also ride along in the queued op and are folded into
    // the server row when the outbox flushes.
    //
    // Not for a refused grade: Study sends absolute counts (`mode: 'set'`), so
    // committing them here would put the refused card into the number the NEXT
    // successful grade writes — undoing server-side, one statement later, the
    // very thing `not v_stale` does in the migration.
    if (!staleGrade) activityRef.current = nextCounts

    setFlipped(false)
    setTypedValue('')
    setTypedResult(null)
    resetAudioBroken()

    setQueue(prev => {
      let rest = prev.slice(1)
      // A refused grade must not put a card back carrying refused state.
      if (res.stay && !staleGrade) {
        // Reinsert an "Again"-graded card soon (SRS gap), but not as the very
        // next card unless the queue is too short to allow it.
        const item = { ...card, ...res.updates, id: cardId }
        rest = reinsertSoon(rest, item, res.gap)
      }
      if (rest.length === 0) {
        setRecap({ ...sessionRef.current })
        // Snapshot the session's words into a chat-mission offer (buckets +
        // vocab). Reads refs here, never during render.
        setMissionOffer(buildMissionOffer({
          sessionVocab: sessionVocabRef.current,
          vocab: vocabRef.current,
          knownWords: knownWordsRef.current,
          language: track.language,
          level: track.current_level,
        }))
        setDone(true)
      }
      return rest
    })
  }

  // Undo the last grade: restore the card row, queue order, session tallies,
  // and daily activity to their pre-grade snapshot.
  const undoLast = async () => {
    const u = undoRef.current
    if (!u || gradingRef.current) return
    gradingRef.current = true
    undoRef.current = null
    setUndoVisible(false)
    setStuckOffer(null)
    try {
      if (u.outboxId != null) {
        // The grade was only queued offline and never reached the server — just
        // drop it from the outbox. Local session state is restored below.
        outboxDelete(u.outboxId)
      } else if (u.wasNew) {
        // This grade created the row; the user's explicit undo removes it again
        // (the card returns to the queue as a brand-new item).
        if (u.cardId) {
          await supabase.from('cards').delete().eq('id', u.cardId).eq('user_id', session.user.id)
        }
      } else {
        const c = u.card
        await supabase.from('cards').update({
          state: c.state,
          interval_days: c.interval_days,
          due_at: c.due_at,
          is_easy: c.is_easy,
          learned: c.learned,
          stability: c.stability,
          difficulty: c.difficulty,
          reps: c.reps,
          lapses: c.lapses,
          last_review: c.last_review,
          scheduled_days: c.scheduled_days,
          elapsed_days: c.elapsed_days,
          learning_step: c.learning_step,
          // Undoing a calibration check un-verifies the claim: the snapshot
          // holds verified_at as it was BEFORE the grade (null for a first
          // check), so the word returns to the calibration queue instead of
          // being left marked verified with the review taken back.
          verified_at: c.verified_at ?? null,
        }).eq('id', u.cardId)
      }
      const serverPersisted = u.outboxId == null && isOnline()
      if (serverPersisted && u.logId) supabase.from('review_logs').delete().eq('id', u.logId).then(() => {})

      sessionRef.current = u.session
      activityRef.current = u.activity
      if (serverPersisted) {
        supabase.from('daily_activity').upsert({
          user_id: session.user.id,
          activity_date: todayStr(),
          studied_cards: u.activity.studied,
          new_cards: u.activity.newC,
          learning_cards: u.activity.learn,
          review_cards: u.activity.review,
        }, { onConflict: 'user_id,activity_date' }).then(() => {})
      }

      setFlipped(false)
      setTypedValue('')
      setTypedResult(null)
      resetAudioBroken()
      setStudied(n => Math.max(0, n - 1))
      setQueue(u.prevQueue)
    } finally {
      gradingRef.current = false
    }
  }


  // In typed mode the check result implies a grade — highlight it and let Enter
  // confirm it. Flip mode defaults Enter to "Good" (the Anki convention).
  const suggestedGrade = isTyped && typedResult ? (typedResult === 'correct' ? 2 : 0) : null

  // Desktop keyboard flow lives in a focused hook (behavior unchanged; the
  // typed-mode input owns its own keys since inputs are ignored there).
  useStudyKeyboardShortcuts({
    loading, done, queue, flipped, suggestedGrade, undoRef,
    setFlipped, handleGrade, playAudio, undoLast,
  })

  // Header rail: what the session is made of right now — work done, then the
  // new / learning / due cards still ahead (sessionMix.js). `total` state is
  // still the load-time estimate; the rail's denominator comes from the live
  // queue so a growing session stays honest.
  const mix = sessionMix(queue, studied)

  // Guided first-mission coaching for the current card (progressive disclosure).
  // Null except during the first run's early cards. A calm banner above the
  // card — never over the grade buttons; auto-advances as `studied` grows.
  // Computed here (rather than at the render site) because it is one of the
  // optional banners the layout has to budget vertical space for.
  const firstMissionHint = firstRun ? firstMissionCardHint(studied, { flipped, isTyped }) : null

  // All the size arithmetic lives in studyLayout.js. On a phone this returns a
  // height-locked shell so the grade buttons can never fall below the fold.
  const layout = studyLayout({
    isMobile,
    viewportHeight,
    banners: (saveError || staleNotice ? 1 : 0) + (firstMissionHint ? 1 : 0) + (isJapanese ? 1 : 0),
  })

  // The recap and loading states are ordinary scrollable pages — only the card
  // view is locked to one viewport.
  const pageShell = {
    minHeight: '100vh',
    position: 'relative',
    overflow: 'hidden',
    padding: isMobile ? '16px 14px 28px' : '20px 32px 36px',
  }

  // The card view: a fixed-height flex column on mobile (header rail pinned,
  // card flexes, grade band pinned), the original growing page on desktop.
  const studyShell = layout.fixed
    ? {
      height: layout.shellHeight,
      maxHeight: layout.shellHeight,
      position: 'relative',
      overflow: 'hidden',
      padding: layout.shellPadding,
      display: 'flex',
      flexDirection: 'column',
    }
    : { ...pageShell, padding: layout.shellPadding }

  // Blocks above the card never shrink — the card absorbs the difference.
  const railStyle = {
    width: '100%', maxWidth: '680px', margin: '0 auto',
    marginBottom: layout.headerGap + 'px', flexShrink: 0,
  }


  if (loading) {
    // Not a loading composition — the study screen itself, one moment early:
    // the real close button, a neutral header rail, and the card with a blank
    // face. The incoming card fills the face in place; nothing here exists
    // that the loaded screen doesn't have. (This renders only without a
    // prepared session — a deep link, or a queue still resolving.)
    return (
      <div style={pageShell}>
        <span role="status" style={{ position: 'absolute', width: '1px', height: '1px', margin: '-1px', padding: 0, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0 }}>Preparing your session…</span>
        <div style={{ width: '100%', maxWidth: '680px', margin: '0 auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            {/* "Exit", the same name the loaded header's control carries — one
                control must not rename itself across the load boundary. */}
            <button type="button" onClick={onBack} aria-label="Exit" className="hd-press" style={{ width: '40px', height: '40px', flexShrink: 0, borderRadius: '12px', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text-muted)', display: 'grid', placeItems: 'center', cursor: 'pointer' }}>
              <X size={18} strokeWidth={2.2} />
            </button>
            <div aria-hidden="true" style={{ flex: 1, display: 'flex', gap: '5px' }}>
              <span style={{ flex: 3, height: '6px', borderRadius: '999px', background: 'var(--surface-2)' }} />
              <span style={{ flex: 1, height: '6px', borderRadius: '999px', background: 'var(--surface-2)' }} />
              <span style={{ flex: 2, height: '6px', borderRadius: '999px', background: 'var(--surface-2)' }} />
            </div>
            {/* Mirrors the loaded header's trailing undo button, so the rail
                keeps exactly its final length when the session arrives. */}
            <span aria-hidden="true" style={{ width: '40px', flexShrink: 0 }} />
          </div>
          <div aria-hidden="true" style={{
            marginTop: '16px', minHeight: 'min(62vh, 560px)', borderRadius: '26px',
            background: 'var(--surface)', border: '1px solid var(--border)',
            boxShadow: 'var(--shadow-2), inset 0 1px 0 var(--hairline)',
          }} />
        </div>
      </div>
    )
  }

  if (done || queue.length === 0) {
    // Word-to-World chat mission offer (snapshotted at completion, above).
    const availableMission = missionOffer ? missionOffer.mission : null

    return (
      <div style={pageShell}>
        <SessionRecap
          recap={recap}
          isWeak={isWeak}
          firstRun={firstRun}
          accentHex={accentHex}
          langFont={langFont}
          forecast={forecast}
          storyUnlock={storyUnlock}
          chapterReward={chapterReward}
          track={track}
          mission={availableMission}
          onOpenMission={() => setMission(availableMission)}
          onReadStory={(storyId) => onNavigate && onNavigate('stories', storyId ? {
            storyId,
            // Today's studied words → highlighted + reinforced inside the reader.
            todayWords: [...new Set(sessionVocabRef.current.map(e => e.word).filter(Boolean))],
            // Carry the first-mission flag so the reader shows the first-story hint.
            firstMission: firstRun,
          } : undefined)}
          onBack={onBack}
        />

        {mission && missionOffer && (
          <ChatMission
            mission={mission}
            vocab={missionOffer.vocab}
            session={session}
            track={track}
            dayBuckets={missionOffer.dayBuckets}
            onClose={() => setMission(null)}
          />
        )}
      </div>
    )
  }

  const card = queue[0]
  const v = card.vocab
  const labels = previewLabels(card)
  // Generated clips for this card (word, slow word, example sentence, slow
  // sentence). `word` falls back to the legacy audio_path, so a level that has
  // not been regenerated sounds exactly as it does today.
  const cardAudio = flashcardAudio(v)
  const audioUrl = cardAudio.word
  const canUseFurigana = isJapanese && hasKanji(v.word) && Boolean(v.reading)
  const showRuby = canUseFurigana && (showFurigana || flipped)
  const wordFuri = showRuby ? furiganaParts(v.word, v.reading) : null
  const showReadingLine = flipped && v.reading && !isJapanese
  // The character is the focal point of the redesigned card; `charFont` above
  // is whichever reading font the learner chose (readingFonts.js).
  const charFontSize = layout.wordSize + 'px'
  // Prefer the sentence the learner actually read (captured when they added the
  // word from a story) over the generic example — real context is more memorable.
  const sourceSentence = card.source_sentence || null
  const hasExample = Boolean(sourceSentence || v.example_sentence || v.example_reading || v.example_translation)

  function renderExampleSentence(sentence, word, reading) {
    if (!sentence) return null
    const idx = word ? sentence.indexOf(word) : -1
    if (idx === -1 || !word) {
      return <span>{sentence}</span>
    }
    const before = sentence.slice(0, idx)
    const after = sentence.slice(idx + word.length)
    const exFuri = isJapanese ? furiganaParts(word, reading) : null
    const wordEl = exFuri
      ? (
        <span style={{ color: accentHex }}>
          {exFuri.lead}
          <ruby>
            {exFuri.core}
            <rt style={{ fontSize: '0.65em', fontWeight: 500, color: accentHex }}>{exFuri.coreReading}</rt>
          </ruby>
          {exFuri.trail}
        </span>
      )
      : <span style={{ color: accentHex, borderBottom: '1px solid ' + accentHex + '88' }}>{word}</span>
    return (
      <span>
        {before}
        {wordEl}
        {after}
      </span>
    )
  }
  const marker = cardMarker(card)
  // Story attribution for the source sentence (requirement 7) — both new,
  // optional columns; a pre-migration DB or a non-story add just leaves them
  // null and the extra labels below don't render.
  const sourceStoryTitle = card.source_story_title || null
  const sourceTranslation = card.source_translation || null
  // Leech intervention (requirement 8) — a genuinely FSRS-tracked signal
  // (lapses), answer side only, never before reveal.
  const isLeech = flipped && (card.lapses || 0) >= 4
  const leechChars = track.language === 'chinese' ? charBreakdown(v.word, v.reading) : []
  const showLeechBreakdown = leechChars.length > 1

  function submitTyped() {
    if (!typedValue.trim()) return
    setTypedResult(checkTypedAnswer(typedValue, v, isJapanese) ? 'correct' : 'wrong')
    setFlipped(true)
  }

  // "See it in a story" — a lightweight on-demand lookup (no dependency on
  // this card happening to carry source_story_id, so it works for ANY
  // leeching word, not just ones originally added from a story).
  async function findStoryForWord() {
    try {
      const { data } = await supabase
        .from('stories')
        .select('id, title')
        .eq('language', track.language)
        .eq('system', track.system)
        .eq('is_published', true)
        .ilike('content', '%' + v.word + '%')
        .limit(1)
      const hit = data && data[0]
      if (hit) {
        onNavigate && onNavigate('stories', { storyId: hit.id, todayWords: [v.word] })
      } else {
        toast({ title: 'No story has this word yet' })
      }
    } catch {
      toast({ title: 'No story has this word yet' })
    }
  }

  // "Reset this card" — a correction action, not a grade: puts the row back
  // to the same fresh-card shape newItems uses, and lets the learner restudy
  // it immediately rather than waiting for the next session.
  async function resetCard() {
    const fresh = {
      state: 'new', learning_step: 0, due_at: new Date().toISOString(),
      is_easy: false, learned: false,
      stability: null, difficulty: null, reps: 0, lapses: 0,
      last_review: null, scheduled_days: 0, elapsed_days: 0,
    }
    if (card.id) {
      await supabase.from('cards').update(fresh).eq('id', card.id).eq('user_id', session.user.id)
    }
    setStuckOffer(null)
    setFlipped(false)
    setQueue(prev => [{ ...prev[0], ...fresh }, ...prev.slice(1)])
  }

  return (
    <div style={studyShell}>
      {staleNotice && !saveError && (
        <div role="status" style={{
          width: '100%', maxWidth: '680px', margin: '0 auto', marginBottom: '18px', flexShrink: 0,
          background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text-muted)',
          padding: '12px 16px', borderRadius: '14px', fontSize: '13px', lineHeight: 1.5,
        }}>
          {staleNotice}
        </div>
      )}

      {saveError && (
        <div style={{
          width: '100%', maxWidth: '680px', margin: '0 auto', marginBottom: '18px', flexShrink: 0,
          background: 'var(--danger-bg)', border: '1px solid var(--danger-border)', color: '#DC2626',
          padding: '14px 18px', borderRadius: '16px', fontSize: '13px', lineHeight: 1.5,
        }}>
          <strong>Card save failed</strong> - your progress is not being saved. Database error: {saveError}
          <br />Run the migration SQL in your Supabase SQL Editor, then refresh.
        </div>
      )}

      {/* The screen's h1, visually hidden — the design carries no title text,
          but heading navigation (screen-reader rotor) still needs a landmark. */}
      <h1 style={{
        position: 'absolute', width: '1px', height: '1px', padding: 0, margin: '-1px',
        overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0,
      }}>
        Study session
      </h1>

      <div style={{ ...railStyle, display: 'flex', alignItems: 'center', gap: '12px' }}>
        <HeaderIconButton icon={X} label="Exit" onClick={onBack} />
        <div style={{ flex: 1, minWidth: 0 }}>
          {/* The rail is the session's composition, not one flat number: work
              done, then the new / learning / due cards still ahead. It is fully
              painted on card one, so it never reads as an empty grey line. */}
          <div
            role="progressbar"
            aria-label="Session progress"
            aria-valuemin={0}
            aria-valuemax={mix.total}
            aria-valuenow={mix.done}
            style={{ display: 'flex', gap: '3px', height: '6px' }}
          >
            {mix.segments.filter(seg => seg.pct > 0).map(seg => (
              <div
                key={seg.key}
                style={{
                  flex: seg.pct + ' 0 0%',
                  borderRadius: '999px',
                  background: bandTone(accentHex, seg.key),
                  transition: 'flex-grow 320ms ease',
                }}
              />
            ))}
            {mix.total === 0 && (
              <div style={{ flex: 1, borderRadius: '999px', background: 'var(--border)' }} />
            )}
          </div>
          <div style={{
            display: 'flex', justifyContent: 'center', flexWrap: 'wrap',
            gap: isMobile ? '12px' : '16px', marginTop: '9px',
          }}>
            {MIX_KEYS.map(key => (
              <span key={key} style={{
                display: 'flex', alignItems: 'center', gap: '6px',
                opacity: mix.counts[key] > 0 ? 1 : 0.38,
              }}>
                <span style={{
                  width: MARKER_DOT + 'px', height: MARKER_DOT + 'px',
                  borderRadius: '999px', flexShrink: 0,
                  background: bandTone(accentHex, key),
                }} />
                <span style={{ ...NUM, fontSize: '12.5px', fontWeight: 700, color: 'var(--text)' }}>
                  {mix.counts[key]}
                </span>
                <span style={{ ...MICRO, fontSize: '9.5px', color: 'var(--text-faint)' }}>
                  {MIX_LABELS[key]}
                </span>
              </span>
            ))}
          </div>
        </div>
        <HeaderIconButton icon={RotateCcw} label="Undo last grade" onClick={undoLast} disabled={!undoVisible} />
      </div>

      {isJapanese && (
        <div style={{ ...railStyle, display: 'flex', justifyContent: 'center' }}>
          <IconButton
            icon={BookOpenCheck}
            label={showFurigana ? 'Furigana on' : 'Furigana off'}
            onClick={() => setShowFurigana(prev => !prev)}
            color={showFurigana ? accentHex : 'var(--text-muted)'}
            background={showFurigana ? accentHex + '10' : 'var(--surface)'}
            border={'1px solid ' + (showFurigana ? accentHex + '30' : 'var(--border)')}
          />
        </div>
      )}

      {firstMissionHint && (
        <div
          role="status"
          aria-live="polite"
          style={{
            ...railStyle,
            display: 'flex', alignItems: 'center', gap: '9px',
            padding: '11px 15px', borderRadius: '14px',
            background: accentHex + '10', border: '1px solid ' + accentHex + '2A',
            color: accentHex, fontSize: '13.5px', fontWeight: 650, lineHeight: 1.45,
          }}
        >
          <Sparkles size={16} strokeWidth={2} color={accentHex} style={{ flexShrink: 0 }} />
          <span>{firstMissionHint}</span>
        </div>
      )}

      {/* On mobile this is the flex column that owns the leftover height: the
          card takes it (and scrolls internally), the grade band below never
          moves. On desktop it stays the original single-column grid. */}
      <div style={layout.fixed
        ? {
          width: '100%', maxWidth: '680px', margin: '0 auto',
          display: 'flex', flexDirection: 'column',
          flex: 1, minHeight: 0,
        }
        : {
          maxWidth: '680px', margin: '0 auto',
          display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', justifyItems: 'center',
        }}
      >
        <div
          ref={cardElRef}
          onClick={() => !flipped && setFlipped(true)}
          aria-live="polite"
          role={!flipped ? 'button' : undefined}
          tabIndex={!flipped ? 0 : undefined}
          aria-label={!flipped ? langChars + ' flashcard — tap to reveal the answer' : undefined}
          style={{
            width: '100%', maxWidth: '680px',
            // Desktop keeps its fixed 420px card; on mobile the card shrinks to
            // whatever is left over instead of forcing the page to overflow.
            minHeight: layout.cardMinHeight + 'px',
            ...(layout.cardFlex ? { flex: layout.cardFlex } : {}),
            background: 'var(--surface)',
            border: '1px solid var(--border)', borderRadius: '26px',
            // The front-of-card status band — new vs. review only, never a
            // struggling/leech signal (that would bias the recall attempt;
            // see the leech panel further down, which is answer-side only).
            // Geometry and tone live in cardMarker.js.
            boxShadow: markerCardShadow(marker),
            display: 'flex', flexDirection: 'column', alignItems: 'stretch', justifyContent: 'space-between',
            cursor: flipped ? 'default' : 'pointer', padding: layout.cardPadding + 'px',
            position: 'relative', perspective: '1200px',
          }}
        >
          {gradeColor && (
            <div
              key={gradeId}
              aria-hidden
              style={{
                position: 'absolute', inset: 0, borderRadius: '26px', pointerEvents: 'none',
                ['--flash']: gradeColor, zIndex: 3,
                animation: 'hd-grade-flash 460ms ease-out forwards',
              }}
            />
          )}
          {/* State pill + audio controls share one header row: the controls
              used to float absolutely over the card, which covered the word's
              furigana on narrow screens. In flow they can't cover anything. */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', flexShrink: 0, position: 'relative', zIndex: 2 }}>
            {/* The band above carries the colour; this pill carries the word,
                so the state never depends on colour alone. The dot is the same
                mark the header legend uses, which is what ties the two. */}
            <span style={markerPillStyle()}>
              <span aria-hidden style={markerDotStyle(marker)} />
              {marker.label}
            </span>
            {audioUrl && flipped && (
              <div style={{ display: 'flex', gap: '8px' }}>
                {audioBroken ? (
                  <span
                    title="This word's audio file couldn't be loaded"
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: '7px',
                      height: '40px', padding: '0 14px', borderRadius: '13px',
                      background: 'var(--surface-2)', border: '1px solid var(--border)',
                      color: 'var(--text-faint)', fontSize: '13px', fontWeight: 650, fontFamily: 'Inter, sans-serif',
                    }}
                  >
                    <VolumeX size={18} strokeWidth={2} />
                    No audio
                  </span>
                ) : (
                <button
                  onClick={e => { e.stopPropagation(); playAudio() }}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '7px',
                    height: '40px', padding: '0 14px', borderRadius: '13px',
                    background: accentHex + '10', border: '1px solid ' + accentHex + '2A', cursor: 'pointer',
                    color: accentHex, fontSize: '13px', fontWeight: 750, fontFamily: 'Inter, sans-serif',
                    boxShadow: '0 10px 24px rgba(24,24,27,0.07)',
                  }}
                  title="Replay audio"
                  aria-label="Replay audio"
                >
                  <Volume2 size={18} strokeWidth={2} />
                  Replay
                </button>
                )}
                {/* A genuinely slower reading, not the same clip dragged out:
                    synthesized at a slower speaking rate so the tones and the
                    syllable boundaries stay natural. Only shown once that
                    variant has been generated for this word. */}
                {cardAudio.word_slow && (
                  <AudioButton
                    url={cardAudio.word_slow}
                    label={'Play ' + v.word + ' slowly'}
                    icon="slow"
                    tone="quiet"
                    accentHex={accentHex}
                    preload
                  />
                )}
                <button
                  onClick={e => { e.stopPropagation(); cycleSpeed() }}
                  style={{
                    width: '48px', height: '40px', borderRadius: '13px',
                    background: 'var(--surface)', border: '1px solid var(--border)', cursor: 'pointer',
                    color: 'var(--text-muted)', fontSize: '12px', fontWeight: 800, fontFamily: 'Inter, sans-serif',
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    boxShadow: '0 10px 24px rgba(24,24,27,0.07)',
                  }}
                  title="Playback speed"
                  aria-label="Change playback speed"
                >
                  {audioSpeed}×
                </button>
              </div>
            )}
          </div>

          <div
            key={flipped ? 'back' : 'front'}
            style={{
              flex: 1, minHeight: 0, overflowY: 'auto',
              display: 'flex', flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center', padding: layout.contentPadding,
              transformOrigin: 'center', willChange: 'transform',
              animation: 'hd-flip-in 260ms ease',
            }}
          >
            {/* Centred with auto margins, NOT justify-content: center. In a
                scroll container the latter pushes the overflow out of the TOP,
                where no scroll can reach it — on a short screen the first thing
                lost was the word itself. Auto margins centre while there is
                room and collapse to 0 when there is not. */}
            <div style={{ width: '100%', margin: 'auto 0' }}>
            {wordFuri ? (
              <div style={{
                fontSize: charFontSize, fontWeight: 400, color: 'var(--text)',
                fontFamily: charFont, lineHeight: 1.25,
              }}>
                {wordFuri.lead}
                <ruby>
                  {wordFuri.core}
                  <rt style={{ fontSize: '18px', color: 'var(--text-muted)' }}>{wordFuri.coreReading}</rt>
                </ruby>
                {wordFuri.trail}
              </div>
            ) : (
              <div style={{
                fontSize: charFontSize, fontWeight: 400, color: 'var(--text)',
                fontFamily: charFont, lineHeight: 1.08,
                overflowWrap: 'anywhere',
              }}>
                {v.word}
              </div>
            )}

            {flipped && (
              <div style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                {showReadingLine && (
                  <div style={{ fontSize: '21px', color: accent, marginTop: '18px', fontWeight: 650 }}>
                    {v.reading}
                  </div>
                )}
                <div style={{ fontSize: layout.meaningSize + 'px', color: 'var(--text-muted)', marginTop: '10px', lineHeight: 1.45, fontWeight: 550 }}>
                  {cleanMeaning(v.meaning)}
                </div>
                {hasExample && (
                  <div style={{
                    width: '100%', maxWidth: '430px',
                    marginTop: (layout.fixed ? '14px' : '22px'), paddingTop: (layout.fixed ? '12px' : '18px'),
                    borderTop: '1px solid var(--border)', textAlign: 'center',
                  }}>
                    {sourceSentence ? (
                      <>
                        <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: '8px' }}>
                          {sourceStoryTitle ? 'From "' + sourceStoryTitle + '"' : 'From a story you read'}
                        </div>
                        <div style={{ fontSize: '17px', color: 'var(--text)', lineHeight: 1.5, fontFamily: langFont }}>
                          {renderExampleSentence(sourceSentence, v.word, v.reading)}
                        </div>
                        {sourceTranslation && (
                          <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '7px', lineHeight: 1.45 }}>
                            {sourceTranslation}
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        {v.example_sentence && (
                          <div style={{
                            fontSize: '17px', color: 'var(--text)', lineHeight: 1.5,
                            fontFamily: langFont,
                          }}>
                            {renderExampleSentence(v.example_sentence, v.word, v.reading)}
                          </div>
                        )}
                        {!isJapanese && v.example_reading && (
                          <div style={{ fontSize: '13px', color: accentHex, marginTop: '7px', lineHeight: 1.45, fontWeight: 550 }}>
                            {v.example_reading}
                          </div>
                        )}
                        {v.example_translation && (
                          <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '7px', lineHeight: 1.45 }}>
                            {v.example_translation}
                          </div>
                        )}
                        {/* The sentence gets its own controls, separate from the
                            word's: hearing the word inside a real sentence is a
                            different exercise from hearing it alone. Kept quiet
                            and small so the card still leads with the word. */}
                        {cardAudio.sentence && (
                          <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', marginTop: '12px' }}>
                            <AudioButton
                              url={cardAudio.sentence}
                              label="Play the example sentence"
                              text="Sentence"
                              tone="quiet"
                              size="sm"
                              accentHex={accentHex}
                            />
                            {cardAudio.sentence_slow && (
                              <AudioButton
                                url={cardAudio.sentence_slow}
                                label="Play the example sentence slowly"
                                icon="slow"
                                tone="quiet"
                                size="sm"
                                accentHex={accentHex}
                              />
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
                {isLeech && (
                  <div style={{
                    width: '100%', maxWidth: '430px', marginTop: '18px', padding: '14px 16px',
                    borderRadius: '14px', background: '#FBF3EC', border: '1px solid #EEDCCB',
                    textAlign: 'left',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 750, color: '#8A5F1E' }}>
                      <AlertTriangle size={15} strokeWidth={2} color="#8A5F1E" style={{ flexShrink: 0 }} />
                      This one keeps slipping — missed {card.lapses} times
                    </div>
                    {showLeechBreakdown && (
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '10px' }}>
                        {leechChars.map((p, i) => (
                          <span key={i} style={{
                            display: 'inline-flex', flexDirection: 'column', alignItems: 'center',
                            padding: '5px 9px', borderRadius: '9px', background: 'var(--surface)',
                            border: '1px solid #EEDCCB',
                          }}>
                            <span style={{ fontSize: '17px', fontFamily: charFont, color: 'var(--text)' }}>{p.char}</span>
                            {p.pinyin && <span style={{ fontSize: '10.5px', color: '#8A5F1E', fontWeight: 600 }}>{p.pinyin}</span>}
                          </span>
                        ))}
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: '8px', marginTop: '12px', flexWrap: 'wrap' }}>
                      <button
                        onClick={e => { e.stopPropagation(); findStoryForWord() }}
                        style={{
                          padding: '7px 12px', borderRadius: '10px', cursor: 'pointer',
                          background: 'var(--surface)', border: '1px solid #EEDCCB',
                          color: '#8A5F1E', fontSize: '12.5px', fontWeight: 700, fontFamily: 'Inter, sans-serif',
                        }}
                      >
                        See it in a story
                      </button>
                      <button
                        onClick={e => { e.stopPropagation(); resetCard() }}
                        style={{
                          padding: '7px 12px', borderRadius: '10px', cursor: 'pointer',
                          background: 'none', border: '1px solid #EEDCCB',
                          color: '#8A5F1E', fontSize: '12.5px', fontWeight: 700, fontFamily: 'Inter, sans-serif',
                        }}
                      >
                        Reset this card
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
            </div>
          </div>

          {/* The prompt line is the first thing sacrificed on a short phone —
              the grade buttons themselves are never negotiable. */}
          {layout.showFooterHint && (
            <div style={{
              flexShrink: 0,
              minHeight: layout.footerMinHeight + 'px',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              borderTop: '1px solid var(--surface-2)', paddingTop: layout.footerPadTop + 'px',
            }}>
              <span style={{ fontSize: '12px', color: 'var(--text-faint)', fontWeight: 650 }}>
                {card.isCalibration
                  ? (flipped ? 'You told us you knew this one — did you?' : 'You told us you knew this one')
                  : (flipped ? 'How well did you remember this?' : (isTyped ? 'Type the reading, then check' : 'Recall first, then reveal'))}
              </span>
            </div>
          )}
        </div>

        <div style={{ width: '100%', maxWidth: '680px', marginTop: layout.gradeTopGap + 'px', flexShrink: 0 }}>
          {!flipped ? (
            isTyped ? (
              <div>
                <div style={{ display: 'flex', gap: '10px' }}>
                  <input
                    autoFocus
                    value={typedValue}
                    onChange={e => setTypedValue(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') submitTyped() }}
                    placeholder={isJapanese ? 'Type the reading (kana or romaji)' : 'Type the pinyin'}
                    aria-label={isJapanese ? 'Type the reading' : 'Type the pinyin'}
                    style={{
                      flex: 1, minWidth: 0, height: '54px', padding: '0 18px',
                      borderRadius: '16px', border: '1px solid var(--border)',
                      background: 'var(--surface)', color: 'var(--text)',
                      fontSize: '16px', fontFamily: 'Inter, sans-serif',
                    }}
                  />
                  <button
                    onClick={submitTyped}
                    style={{
                      flexShrink: 0, minWidth: '120px', height: '54px', borderRadius: '16px',
                      border: 'none', background: SAGE, color: '#fff',
                      fontSize: '15px', fontWeight: 750, fontFamily: 'Inter, sans-serif', cursor: 'pointer',
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                    }}
                  >
                    <Check size={18} strokeWidth={2.2} color="#fff" />
                    Check
                  </button>
                </div>
                <button
                  onClick={() => setFlipped(true)}
                  style={{
                    marginTop: '12px', width: '100%', background: 'none', border: 'none',
                    color: 'var(--text-faint)', cursor: 'pointer', fontSize: '13px',
                    fontWeight: 650, fontFamily: 'Inter, sans-serif',
                  }}
                >
                  Skip — reveal answer
                </button>
              </div>
            ) : null
          ) : (
            <div>
              {typedResult && (
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                  marginBottom: '12px', padding: '10px 16px', borderRadius: '14px',
                  background: typedResult === 'correct' ? 'var(--success-bg)' : 'var(--danger-bg)',
                  border: '1px solid ' + (typedResult === 'correct' ? 'var(--success-border)' : 'var(--danger-border)'),
                  color: typedResult === 'correct' ? '#2F9E6D' : '#DC2626',
                  fontSize: '13px', fontWeight: 700,
                }}>
                  {typedResult === 'correct'
                    ? <><Check size={16} strokeWidth={2.4} color="#2F9E6D" /> Correct — “{typedValue}”</>
                    : <><X size={16} strokeWidth={2.4} color="#DC2626" /> You typed “{typedValue}”</>}
                </div>
              )}
              {/* One row of four on every width. The 2x2 mobile grid was the
                  other half of why grading fell below the fold — two rows of
                  76px buttons plus their gap is most of a phone's card area.
                  studyLayout shrinks the buttons instead, never past 44px. */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: card.isCalibration
                  ? 'repeat(2, minmax(0, 1fr))'
                  : 'repeat(4, minmax(0, 1fr))',
                gap: layout.gradeGap + 'px',
              }}>
                {(card.isCalibration
                  ? [
                    // Binary by design: a claim is a yes/no question, and asking
                    // for a four-way self-assessment of a word the app has never
                    // taught invites noise rather than signal.
                    { grade: 0, label: 'Didn’t know it' },
                    { grade: 3, label: 'I knew it' },
                  ]
                  : [
                    { grade: 0, label: 'Again' },
                    { grade: 1, label: 'Hard' },
                    { grade: 2, label: 'Good' },
                    { grade: 3, label: 'Easy' },
                  ]).map(item => (
                  <GradeButton
                    key={item.grade}
                    grade={item.grade}
                    label={item.label}
                    interval={labels[item.grade]}
                    bg={GRADE_STYLES[item.grade].bg}
                    border={GRADE_STYLES[item.grade].border}
                    text={GRADE_STYLES[item.grade].text}
                    onClick={handleGrade}
                    suggested={suggestedGrade === item.grade}
                    minHeight={layout.gradeMinHeight}
                    labelSize={layout.gradeLabelSize}
                    intervalSize={layout.gradeIntervalSize}
                  />
                ))}
              </div>
            </div>
          )}
          {!isMobile && (
            <div style={{ textAlign: 'center', marginTop: '12px', fontSize: '12px', color: 'var(--text-faint)', fontWeight: 550 }}>
              {flipped
                ? '1–4 to grade · Enter = ' + (suggestedGrade === 0 ? 'Again' : 'Good') + ' · R to replay'
                : (isTyped ? 'Enter to check' : 'Space to reveal')}
            </div>
          )}
          {stuckOffer && (
            <div style={{ textAlign: 'center', marginTop: '10px' }}>
              <button
                onClick={() => setCoachVocab(stuckOffer)}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: '8px',
                  padding: '10px 16px', borderRadius: '999px',
                  background: accentHex + '10', border: '1px solid ' + accentHex + '33',
                  color: accentHex, fontSize: '13px', fontWeight: 700,
                  fontFamily: 'Inter, sans-serif', cursor: 'pointer',
                }}
              >
                <Sparkles size={15} strokeWidth={2} color={accentHex} />
                Struggling? See it a different way
              </button>
            </div>
          )}
        </div>
      </div>

      <StuckWordCoach vocab={coachVocab} onClose={() => setCoachVocab(null)} />
    </div>
  )
}
