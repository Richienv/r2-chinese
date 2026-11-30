/**
 * Comprehensible Input (`i + 1`) Recommendation Engine — 70–90% Sweet Spot.
 *
 * Computes real-time `comprehensionPct` (0–100%) and `newWordsCount` across:
 * - Living Scenes (`ALL_SCENES`)
 * - Mandarin Songs (`ALL_SONGS`)
 * - HSK Lesson Dialogues / Vocab lists
 *
 * Groups items into 3 calm zones:
 * - `70–90%` (`sweet_spot` -> "Pas untukmu"): optimal `i + 1` where grammar enters on autopilot
 * - `> 90%`  (`easy`       -> "Santai"): great for reflex warmup & fluency
 * - `< 70%`  (`challenge`  -> "Tantangan"): openable anytime with honest `Paham X% · Y kata baru`
 *
 * Also closes the High-Frequency → Real Input loop at the end of `Ingatan` & `WordsSession`.
 * Pure TypeScript — runs cleanly in both Vite and `node --experimental-strip-types --test`.
 */

import { ALL_SCENES, type LivingScene } from '../data/scenes/index.ts'
import { ALL_SONGS, type MandarinSong } from '../data/songs/index.ts'
import type { CoupleMemberId } from './coupleProfile.ts'
import type { Hsk1ProgressState } from './hsk1.ts'
import type { Card } from './srs.ts'

export type InputZone = 'sweet_spot' | 'easy' | 'challenge'

export const INPUT_ZONE_LABEL: Record<InputZone, string> = {
  sweet_spot: 'Pas untukmu',
  easy: 'Santai',
  challenge: 'Tantangan',
}

export interface InputComprehension {
  knownCount: number
  totalCount: number
  comprehensionPct: number
  newWordsCount: number
  newWords: string[]
  zone: InputZone
  zoneLabel: string
  /** Concise calm single-line status, e.g. "Paham 78% · 3 kata baru" */
  summaryLine: string
}

export interface KnownKnowledgeSources {
  mastery?: Record<string, unknown>
  cards?: Record<string, Card>
  hsk1?: Pick<Hsk1ProgressState, 'provenWords' | 'srsCards'> | null
  extraKnown?: readonly string[]
}

/**
 * Ultra-basic HSK 1 function words/pronouns assumed familiar for HSK 4 learners (Richie)
 * so `% Paham` reflects real vocabulary gaps instead of flagging `我/你/的` as unknown.
 */
export const BASIC_HSK1_GLUE = new Set<string>([
  '我', '你', '他', '她', '的', '了', '在', '是', '不', '也', '这', '那', '有', '没', '没有', '都',
  '吗', '吧', '啊', '很', '去', '来', '看', '说', '吃', '喝', '好', '大', '小', '多', '少',
  '人', '天', '会', '能', '要', '想', '和', '跟', '对', '给', '让', '就', '才', '爱', '我们',
])

/** Build a unified known-word Set from live FSRS/mastery/HSK1 state. */
export function buildKnownWordSet(
  sources: KnownKnowledgeSources,
  memberId: CoupleMemberId = 'richie',
): Set<string> {
  const known = new Set<string>()
  if (memberId === 'richie') {
    for (const w of BASIC_HSK1_GLUE) known.add(w)
  }
  if (sources.mastery) {
    for (const k of Object.keys(sources.mastery)) {
      if (k.trim()) known.add(k.trim())
    }
  }
  if (sources.cards) {
    for (const [k, c] of Object.entries(sources.cards)) {
      if (c && (c.reps > 0 || c.interval >= 1)) known.add(k.trim())
    }
  }
  if (sources.hsk1) {
    for (const w of sources.hsk1.provenWords ?? []) {
      if (w.trim()) known.add(w.trim())
    }
    for (const [k, c] of Object.entries(sources.hsk1.srsCards ?? {})) {
      if (c && c.reps > 0) known.add(k.trim())
    }
  }
  if (sources.extraKnown) {
    for (const w of sources.extraKnown) {
      if (w.trim()) known.add(w.trim())
    }
  }
  return known
}

/** Classify a 0–100 comprehension percentage into the 3 calm `i + 1` zones. */
export function classifyInputZone(comprehensionPct: number): InputZone {
  if (comprehensionPct >= 70 && comprehensionPct <= 90) return 'sweet_spot'
  if (comprehensionPct > 90) return 'easy'
  return 'challenge'
}

export function evaluateWordsComprehension(
  words: readonly string[],
  knownSet: ReadonlySet<string>,
): InputComprehension {
  const unique = [...new Set(words.map((w) => w.trim()).filter(Boolean))]
  let knownCount = 0
  const newWords: string[] = []
  for (const w of unique) {
    if (knownSet.has(w)) {
      knownCount++
    } else {
      newWords.push(w)
    }
  }
  const totalCount = unique.length
  const comprehensionPct = totalCount > 0 ? Math.round((knownCount / totalCount) * 100) : 0
  const zone = classifyInputZone(comprehensionPct)
  const zoneLabel = INPUT_ZONE_LABEL[zone]
  const summaryLine =
    newWords.length > 0
      ? `Paham ${comprehensionPct}% · ${newWords.length} kata baru`
      : `Paham ${comprehensionPct}% · Semua sudah akrab`
  return {
    knownCount,
    totalCount,
    comprehensionPct,
    newWordsCount: newWords.length,
    newWords,
    zone,
    zoneLabel,
    summaryLine,
  }
}

/** Extract vocabulary units representing a Living Scene for `i + 1` comprehension scoring. */
export function wordsInLivingScene(scene: LivingScene, memberId: CoupleMemberId = 'richie'): string[] {
  const base =
    memberId === 'renita'
      ? [...scene.hsk1Words, ...scene.hsk4Words.slice(0, 2)]
      : [...scene.hsk4Words, ...scene.kerjaWords, ...scene.hsk1Words]
  return [...new Set(base.map((w) => w.trim()).filter(Boolean))]
}

export function evaluateSceneInput(
  scene: LivingScene,
  knownSet: ReadonlySet<string>,
  memberId: CoupleMemberId = 'richie',
): InputComprehension {
  return evaluateWordsComprehension(wordsInLivingScene(scene, memberId), knownSet)
}

/** Extract learnable vocabulary tokens representing a Song for `i + 1` comprehension scoring. */
export function wordsInSong(song: MandarinSong): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const line of song.lines) {
    for (const tok of line.tokens) {
      if (tok.learnable === false) continue
      const k = tok.zh.trim()
      if (!k || seen.has(k)) continue
      seen.add(k)
      out.push(k)
    }
  }
  return out
}

export function evaluateSongInput(
  song: MandarinSong,
  knownSet: ReadonlySet<string>,
): InputComprehension {
  return evaluateWordsComprehension(wordsInSong(song), knownSet)
}

/** Evaluate an HSK lesson dialogue/vocab list for `i + 1` comprehension scoring. */
export function evaluateLessonInput(
  lessonWords: readonly string[],
  knownSet: ReadonlySet<string>,
): InputComprehension {
  return evaluateWordsComprehension(lessonWords, knownSet)
}

/**
 * Zone priority score for `i + 1` sorting:
 * - `sweet_spot` (70–90%) ALWAYS ranks first (rank 0), sorted closest to 80% ideal center.
 * - Non-sweet-spot items keep rank 1 so caller tie-breakers (e.g. viral top-5 or member arena priority) stay respected!
 */
export function sweetSpotRank(ev: InputComprehension): number {
  return ev.zone === 'sweet_spot' ? 0 : 1
}

export function distanceFromIdealIPlusOne(ev: InputComprehension): number {
  return Math.abs(ev.comprehensionPct - 80)
}

export interface RealWorldInputRecommendation {
  kind: 'scene' | 'song'
  id: string
  title: string
  subtitle: string
  matchedWords: string[]
  evaluation: InputComprehension
}

/**
 * Close the `High-Frequency Words → Real Context Input` loop at the end of `Ingatan` or `WordsSession`.
 * Returns at most ONE calm recommendation — preferring a Living Scene or Song in the `70–90%` `Pas untukmu`
 * sweet spot that contains at least one word the user just practiced.
 */
export function recommendRealWorldInputForWords(
  practicedWords: readonly string[] | undefined,
  knownSet: ReadonlySet<string>,
  memberId: CoupleMemberId = 'richie',
): RealWorldInputRecommendation | null {
  const cleanWords = [...new Set((practicedWords ?? []).map((w) => w.trim()).filter(Boolean))]
  if (cleanWords.length === 0) return null

  const candidates: Array<{ rec: RealWorldInputRecommendation; score: number }> = []

  // 1. Check Living Scenes
  for (const scene of ALL_SCENES) {
    const sceneText = scene.dialogue.map((d) => d.zh).join(' ')
    const sceneWordPool = new Set([...scene.hsk4Words, ...scene.hsk1Words, ...scene.kerjaWords])
    const matched = cleanWords.filter((w) => sceneWordPool.has(w) || (w.length >= 2 && sceneText.includes(w)))
    if (matched.length === 0) continue

    const evaluation = evaluateSceneInput(scene, knownSet, memberId)
    let score = matched.length * 14
    if (evaluation.zone === 'sweet_spot') score += 50
    else if (evaluation.zone === 'easy') score += 20
    else score += Math.max(0, evaluation.comprehensionPct * 0.25)
    score -= distanceFromIdealIPlusOne(evaluation) * 0.15
    if (memberId === 'renita' && scene.renitaFriendly) score += 8

    candidates.push({
      score,
      rec: {
        kind: 'scene',
        id: scene.id,
        title: scene.title,
        subtitle: `Adegan Nyata · ${evaluation.summaryLine}`,
        matchedWords: matched.slice(0, 3),
        evaluation,
      },
    })
  }

  // 2. Check Mandarin Songs
  for (const song of ALL_SONGS) {
    const songTokens = new Set(wordsInSong(song))
    const songText = song.lines.map((l) => l.zh).join(' ')
    const matched = cleanWords.filter((w) => songTokens.has(w) || (w.length >= 2 && songText.includes(w)))
    if (matched.length === 0) continue

    const evaluation = evaluateSongInput(song, knownSet)
    let score = matched.length * 14
    if (evaluation.zone === 'sweet_spot') score += 50
    else if (evaluation.zone === 'easy') score += 20
    else score += Math.max(0, evaluation.comprehensionPct * 0.25)
    score -= distanceFromIdealIPlusOne(evaluation) * 0.15
    if (memberId === 'renita' && song.beginnerFriendly) score += 8

    candidates.push({
      score,
      rec: {
        kind: 'song',
        id: song.id,
        title: `${song.titleZh} — ${song.artist}`,
        subtitle: `Lagu · ${evaluation.summaryLine}`,
        matchedWords: matched.slice(0, 3),
        evaluation,
      },
    })
  }

  if (candidates.length === 0) return null
  candidates.sort((a, b) => b.score - a.score)
  return candidates[0].rec
}
