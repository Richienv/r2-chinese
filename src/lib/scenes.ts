/**
 * Living Scenes (`场景短句 / 即时沟通`) progress persistence, profile adaptation,
 * and offline phrase/speech proximity scoring.
 *
 * Strictly additive (`yulu.scenes.v1`) — never modifies existing FSRS or HSK saves.
 */

import {
  ALL_REFLEX_ROUNDS,
  ALL_SCENES,
  ARENA_PRIORITY_BY_MEMBER,
  type LivingScene,
  type ReflexRound,
  type RoleplayCue,
} from '../data/scenes/index.ts'
import { CLOUD_HYDRATED_EVENT, LOCAL_PROGRESS_EVENT } from './autoSync.ts'
import {
  distanceFromIdealIPlusOne,
  evaluateSceneInput,
  sweetSpotRank,
  type InputComprehension,
} from './comprehensibleInput.ts'
import type { CoupleMemberId } from './coupleProfile.ts'
import { parsePinyinSyllables, zoneForScore } from './recallProximity.ts'
import type { ProximityZone } from './srs.ts'

export const SCENES_STORAGE_KEY = 'yulu.scenes.v1'
export const SCENES_UPDATED_EVENT = 'yulu:scenes-updated'

export interface ReflexSessionSummary {
  at: number
  avgSec: number
  accuracyPct: number
  passedCount: number
  totalCount: number
}

export interface SceneProgressState {
  completedScenes: string[]
  bestSceneScores: Record<string, number>
  reflexSessions: ReflexSessionSummary[]
  weakSceneIds: string[]
  weakWords: string[]
  updatedAt: number
}

const EMPTY_SCENES: SceneProgressState = {
  completedScenes: [],
  bestSceneScores: {},
  reflexSessions: [],
  weakSceneIds: [],
  weakWords: [],
  updatedAt: 0,
}

export function normalizeSceneProgress(raw: unknown): SceneProgressState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...EMPTY_SCENES, completedScenes: [], bestSceneScores: {}, reflexSessions: [], weakSceneIds: [], weakWords: [] }
  }
  const obj = raw as Record<string, unknown>
  const completedScenes = Array.isArray(obj.completedScenes)
    ? [...new Set(obj.completedScenes.filter((s): s is string => typeof s === 'string' && s.length > 0))]
    : []
  const weakSceneIds = Array.isArray(obj.weakSceneIds)
    ? [...new Set(obj.weakSceneIds.filter((s): s is string => typeof s === 'string' && s.length > 0))]
    : []
  const weakWords = Array.isArray(obj.weakWords)
    ? [...new Set(obj.weakWords.filter((s): s is string => typeof s === 'string' && s.length > 0))].slice(-60)
    : []
  const bestSceneScores: Record<string, number> = {}
  if (obj.bestSceneScores && typeof obj.bestSceneScores === 'object' && !Array.isArray(obj.bestSceneScores)) {
    for (const [k, v] of Object.entries(obj.bestSceneScores as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        bestSceneScores[k] = Math.max(0, Math.min(100, Math.round(v)))
      }
    }
  }
  const reflexSessions: ReflexSessionSummary[] = Array.isArray(obj.reflexSessions)
    ? obj.reflexSessions
        .filter((x): x is ReflexSessionSummary => {
          if (!x || typeof x !== 'object') return false
          const r = x as Record<string, unknown>
          return typeof r.at === 'number' && typeof r.avgSec === 'number' && typeof r.accuracyPct === 'number'
        })
        .slice(-25)
    : []
  return {
    completedScenes,
    bestSceneScores,
    reflexSessions,
    weakSceneIds,
    weakWords,
    updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0,
  }
}

export function readSceneProgress(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage,
): SceneProgressState {
  if (!storage) return normalizeSceneProgress(null)
  try {
    const raw = storage.getItem(SCENES_STORAGE_KEY)
    if (!raw) return normalizeSceneProgress(null)
    return normalizeSceneProgress(JSON.parse(raw))
  } catch {
    return normalizeSceneProgress(null)
  }
}

export function writeSceneProgress(
  next: SceneProgressState,
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage,
): SceneProgressState {
  const clean: SceneProgressState = {
    ...normalizeSceneProgress(next),
    updatedAt: Date.now(),
  }
  if (storage) {
    try {
      storage.setItem(SCENES_STORAGE_KEY, JSON.stringify(clean))
    } catch {
      /* ignore quota error */
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SCENES_UPDATED_EVENT))
    window.dispatchEvent(new Event(LOCAL_PROGRESS_EVENT))
  }
  return clean
}

export function recordSceneCompletion(input: {
  sceneId: string
  scorePct: number
  weakWords?: string[]
}): SceneProgressState {
  const prev = readSceneProgress()
  const scorePct = Math.max(0, Math.min(100, Math.round(input.scorePct)))
  const completedScenes = prev.completedScenes.includes(input.sceneId)
    ? prev.completedScenes
    : [...prev.completedScenes, input.sceneId]
  const weakSceneIds = scorePct >= 75
    ? prev.weakSceneIds.filter((id) => id !== input.sceneId)
    : [...new Set([...prev.weakSceneIds, input.sceneId])]
  const weakWords =
    input.weakWords && input.weakWords.length > 0
      ? [...new Set([...prev.weakWords, ...input.weakWords])].slice(-60)
      : prev.weakWords
  return writeSceneProgress({
    ...prev,
    completedScenes,
    bestSceneScores: {
      ...prev.bestSceneScores,
      [input.sceneId]: Math.max(prev.bestSceneScores[input.sceneId] ?? 0, scorePct),
    },
    weakSceneIds,
    weakWords,
  })
}

export function recordReflexSession(input: {
  avgSec: number
  accuracyPct: number
  passedCount: number
  totalCount: number
  weakSceneIds: string[]
  weakWords: string[]
}): SceneProgressState {
  const prev = readSceneProgress()
  const summary: ReflexSessionSummary = {
    at: Date.now(),
    avgSec: Math.round(input.avgSec * 10) / 10,
    accuracyPct: Math.max(0, Math.min(100, Math.round(input.accuracyPct))),
    passedCount: input.passedCount,
    totalCount: input.totalCount,
  }
  return writeSceneProgress({
    ...prev,
    reflexSessions: [...prev.reflexSessions, summary].slice(-25),
    weakSceneIds: [...new Set([...prev.weakSceneIds, ...input.weakSceneIds])].slice(-15),
    weakWords: [...new Set([...prev.weakWords, ...input.weakWords])].slice(-60),
  })
}

export function subscribeSceneProgress(cb: (state: SceneProgressState) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const fire = () => cb(readSceneProgress())
  const onStorage = (e: StorageEvent) => {
    if (e.key === SCENES_STORAGE_KEY || e.key === null) fire()
  }
  window.addEventListener(SCENES_UPDATED_EVENT, fire)
  window.addEventListener(CLOUD_HYDRATED_EVENT, fire)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(SCENES_UPDATED_EVENT, fire)
    window.removeEventListener(CLOUD_HYDRATED_EVENT, fire)
    window.removeEventListener('storage', onStorage)
  }
}

/**
 * Order living scenes according to Comprehensible Input (`70–90%` `Pas untukmu` sweet spot first
 * when learner knowledge is provided) + profile priorities (Richie: Kerja/Bisnis/Kampus; Renita: Audio-first Harian/Ngobrol).
 */
export function orderedScenesForMember(
  memberId: CoupleMemberId,
  progress?: SceneProgressState,
  knownSet?: ReadonlySet<string>,
): LivingScene[] {
  const arenaRank = new Map(ARENA_PRIORITY_BY_MEMBER[memberId].map((id, i) => [id, i]))
  const doneSet = new Set(progress?.completedScenes ?? [])
  const evalById = new Map<string, InputComprehension>()
  if (knownSet) {
    for (const scene of ALL_SCENES) {
      evalById.set(scene.id, evaluateSceneInput(scene, knownSet, memberId))
    }
  }
  return [...ALL_SCENES].sort((a, b) => {
    const da = doneSet.has(a.id) ? 1 : 0
    const db = doneSet.has(b.id) ? 1 : 0
    if (knownSet) {
      const ea = evalById.get(a.id)!
      const eb = evalById.get(b.id)!
      // Unfinished `i + 1` sweet-spot scenes (70–90%) float straight to the top!
      const sa = da === 0 ? sweetSpotRank(ea) : 2
      const sb = db === 0 ? sweetSpotRank(eb) : 2
      if (sa !== sb) return sa - sb
      if (sa === 0) {
        const distA = distanceFromIdealIPlusOne(ea)
        const distB = distanceFromIdealIPlusOne(eb)
        if (Math.abs(distA - distB) >= 4) return distA - distB
      }
    }
    if (memberId === 'renita' && a.renitaFriendly !== b.renitaFriendly) {
      return a.renitaFriendly ? -1 : 1
    }
    const ra = arenaRank.get(a.arena) ?? 99
    const rb = arenaRank.get(b.arena) ?? 99
    if (ra !== rb) return ra - rb
    if (da !== db) return da - db
    return a.order - b.order
  })
}

export function nextRecommendedScene(
  memberId: CoupleMemberId,
  progress: SceneProgressState,
): LivingScene {
  const ordered = orderedScenesForMember(memberId, progress)
  const doneSet = new Set(progress.completedScenes)
  return ordered.find((s) => !doneSet.has(s.id)) ?? ordered[0]
}

export function sceneWordBadge(scene: LivingScene, memberId: CoupleMemberId): string {
  if (memberId === 'renita') {
    const n = scene.hsk1Words.length
    return n > 0 ? `Audio-First · ${n} kata HSK 1` : 'Audio-First'
  }
  const n = scene.hsk4Words.length
  return n > 0 ? `${n} kata HSK 4` : `${scene.kerjaWords.length} kata Kerja`
}

export function sceneMappedWordsForMember(scene: LivingScene, memberId: CoupleMemberId): string[] {
  if (memberId === 'renita') return [...scene.hsk1Words]
  return [...new Set([...scene.hsk4Words, ...scene.kerjaWords])]
}

/** Pick 5 diverse spontaneous situations for the 60-second Reflex Drill. */
export function pickReflexRounds(
  memberId: CoupleMemberId,
  progress: SceneProgressState,
  count = 5,
): ReflexRound[] {
  const arenaRank = new Map(ARENA_PRIORITY_BY_MEMBER[memberId].map((id, i) => [id, i]))
  const weakSet = new Set(progress.weakSceneIds)
  const scored = ALL_REFLEX_ROUNDS.map((round) => {
    let weight = 10 - (arenaRank.get(round.scene.arena) ?? 5)
    if (weakSet.has(round.scene.id)) weight += 8
    if (memberId === 'renita' && round.scene.renitaFriendly) weight += 6
    return { round, weight }
  }).sort((a, b) => b.weight - a.weight)

  // Ensure arena diversity: take 1 per arena first, then fill remaining
  const picked: ReflexRound[] = []
  const usedArenas = new Set<string>()
  const usedIds = new Set<string>()
  for (const item of scored) {
    if (picked.length >= count) break
    if (!usedArenas.has(item.round.scene.arena)) {
      picked.push(item.round)
      usedArenas.add(item.round.scene.arena)
      usedIds.add(item.round.cue.id)
    }
  }
  for (const item of scored) {
    if (picked.length >= count) break
    if (!usedIds.has(item.round.cue.id)) {
      picked.push(item.round)
      usedIds.add(item.round.cue.id)
    }
  }
  return picked
}

export interface SceneEvalResult {
  score: number
  zone: ProximityZone
  passed: boolean
  reason: string
  matchedBy: 'hanzi' | 'pinyin' | 'chunk' | 'none'
}

const STRIP_PUNCT_RE = /[\s,.!?;:'"()（）【】，。！？、；：·…—\-~～]+/g
const HAN_RE = /\p{Script=Han}/gu

function cleanHan(raw: string): string {
  return (raw.match(HAN_RE) ?? []).join('')
}

function normalizePhrase(raw: string): string {
  return raw.trim().replace(STRIP_PUNCT_RE, '').toLowerCase()
}

function charOverlapScore(typedHan: string, targetHan: string): number {
  if (!typedHan || !targetHan) return 0
  const targetChars = [...targetHan]
  const typedChars = [...typedHan]
  const pool = [...targetChars]
  let matched = 0
  for (const ch of typedChars) {
    const idx = pool.indexOf(ch)
    if (idx !== -1) {
      matched++
      pool.splice(idx, 1)
    }
  }
  if (matched === 0) return 0
  const recall = matched / targetChars.length
  const precision = matched / typedChars.length
  return Math.round(((recall * 0.65 + precision * 0.35) * 96))
}

/**
 * Deterministic 0 ms evaluator for spoken (`🎤`) or typed living-scene replies.
 * Accepts Hanzi (full target, natural variants, or core chunks) AND Pinyin (with or without tones).
 */
export function evaluateSceneResponse(input: string, cue: RoleplayCue): SceneEvalResult {
  const trimmed = input.trim()
  if (!trimmed) {
    return {
      score: 0,
      zone: 'far',
      passed: false,
      reason: `Belum ada jawaban — coba ucapkan 「${cue.targetZh}」`,
      matchedBy: 'none',
    }
  }

  const candidates = [cue.targetZh, ...cue.acceptedVariants]
  const normIn = normalizePhrase(trimmed)
  const inHan = cleanHan(trimmed)

  // 1. Exact match against target or any accepted native variant
  for (const cand of candidates) {
    const candHan = cleanHan(cand)
    if (normIn === normalizePhrase(cand) || (inHan && candHan && inHan === candHan)) {
      return {
        score: 100,
        zone: 'exact',
        passed: true,
        reason: 'Natural banget! Persis cara orang China asli.',
        matchedBy: 'hanzi',
      }
    }
  }

  // 2. Spoken/typed Hanzi evaluation: key chunks + character overlap
  let bestScore = 0
  let bestReason = ''
  let bestBy: SceneEvalResult['matchedBy'] = 'none'

  if (inHan.length > 0) {
    const hitChunks = cue.keyChunks.filter((k) => inHan.includes(cleanHan(k)))
    const chunkRatio = cue.keyChunks.length > 0 ? hitChunks.length / cue.keyChunks.length : 0

    let maxOverlap = 0
    for (const cand of candidates) {
      const ov = charOverlapScore(inHan, cleanHan(cand))
      if (ov > maxOverlap) maxOverlap = ov
    }

    if (chunkRatio >= 1) {
      bestScore = Math.max(92, maxOverlap)
      bestReason = 'Inti frasa pas & langsung dipahami!'
      bestBy = 'chunk'
    } else if (maxOverlap >= 78 || (chunkRatio >= 0.5 && maxOverlap >= 58)) {
      bestScore = Math.max(72, Math.min(88, Math.max(maxOverlap, Math.round(chunkRatio * 84))))
      const missing = cue.keyChunks.find((k) => !inHan.includes(cleanHan(k)))
      bestReason = missing
        ? `Dikit lagi! Tambahkan bagian 「${missing}」 biar makin natural.`
        : `Dikit lagi! Versi lengkapnya: 「${cue.targetZh}」`
      bestBy = 'hanzi'
    } else if (maxOverlap >= 35 || hitChunks.length > 0) {
      bestScore = Math.max(40, Math.min(64, maxOverlap || 45))
      bestReason = `Baru sebagian cocok — coba lengkapkan 「${cue.targetZh}」`
      bestBy = 'hanzi'
    }
  }

  // 3. Pinyin evaluation (for learners typing pinyin without Hanzi IME, e.g. Renita / fast reply)
  const targetSyls = parsePinyinSyllables(cue.targetPinyin, true)
  const typedSyls = parsePinyinSyllables(trimmed, false)
  if (targetSyls.length > 0 && typedSyls.length > 0) {
    const targetBases = targetSyls.map((s) => s.base)
    const typedBases = typedSyls.map((s) => s.base)
    const pool = [...targetBases]
    let matched = 0
    let toneExact = 0
    for (let i = 0; i < typedSyls.length; i++) {
      const idx = pool.indexOf(typedSyls[i].base)
      if (idx !== -1) {
        matched++
        if (targetSyls[idx] && typedSyls[i].tone > 0 && typedSyls[i].tone === targetSyls[idx].tone) {
          toneExact++
        }
        pool.splice(idx, 1)
      }
    }
    if (matched > 0) {
      const recall = matched / targetBases.length
      const precision = matched / typedBases.length
      const basePct = recall * 0.65 + precision * 0.35
      let pyScore = Math.round(basePct * 92)
      if (recall >= 0.85 && precision >= 0.85) {
        pyScore = toneExact >= Math.ceil(matched * 0.7) ? 95 : 86
      }
      if (pyScore > bestScore) {
        bestScore = pyScore
        bestBy = 'pinyin'
        bestReason =
          pyScore >= 90
            ? 'Pinyin & nadanya pas!'
            : pyScore >= 65
              ? `Hampir tepat — dengar nadanya: ${cue.targetPinyin}`
              : `Baru sebagian suku kata cocok — coba: ${cue.targetPinyin}`
      }
    }
  }

  const finalScore = Math.max(0, Math.min(100, bestScore))
  const zone = zoneForScore(finalScore)
  return {
    score: finalScore,
    zone,
    passed: finalScore >= 65,
    reason: bestReason || `Belum cocok — coba ucapkan 「${cue.targetZh}」`,
    matchedBy: bestBy,
  }
}
