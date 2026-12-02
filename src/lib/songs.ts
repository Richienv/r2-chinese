/**
 * Learn Through Songs (`听歌学中文`) — persistence (`yulu.songs.v1`), real-time `% Paham` comprehension
 * computation from live mastery/HSK1/FSRS state, profile-adaptive sorting, and recall word bridge.
 *
 * Strictly additive — never mutates existing HSK 4, HSK 1, or couple data.
 */

import { ALL_SONGS, type MandarinSong, type SongFilterId, type SongLine, type SongToken } from '../data/songs/index.ts'
import { CLOUD_HYDRATED_EVENT, LOCAL_PROGRESS_EVENT } from './autoSync.ts'
import {
  BASIC_HSK1_GLUE,
  buildKnownWordSet,
  classifyInputZone,
  distanceFromIdealIPlusOne,
  INPUT_ZONE_LABEL,
  sweetSpotRank,
  type InputZone,
} from './comprehensibleInput.ts'
import type { CoupleMemberId } from './coupleProfile.ts'
import type { Hsk1ProgressState } from './hsk1.ts'
import type { Card } from './srs.ts'

export const SONGS_STORAGE_KEY = 'yulu.songs.v1'
export const SONGS_UPDATED_EVENT = 'yulu:songs-updated'

export interface SavedSongWord {
  zh: string
  pinyin: string
  meaningId: string
  meaningEn: string
  songId: string
  contextNote: string
  lineZh: string
  lineEn: string
  savedAt: number
}

export interface SongProgressState {
  playedSongIds: string[]
  savedWords: Record<string, SavedSongWord>
  completedRecallSongs: string[]
  /** Additive daily immersion seconds keyed by local YYYY-MM-DD for the daily progress strip. */
  dailyStudySec?: Record<string, number>
  updatedAt: number
}

const EMPTY_SONGS: SongProgressState = {
  playedSongIds: [],
  savedWords: {},
  completedRecallSongs: [],
  dailyStudySec: {},
  updatedAt: 0,
}

export function todayDateKey(now = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function normalizeSongProgress(raw: unknown): SongProgressState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...EMPTY_SONGS, playedSongIds: [], savedWords: {}, completedRecallSongs: [], dailyStudySec: {} }
  }
  const obj = raw as Record<string, unknown>
  const playedSongIds = Array.isArray(obj.playedSongIds)
    ? [...new Set(obj.playedSongIds.filter((s): s is string => typeof s === 'string' && s.length > 0))]
    : []
  const completedRecallSongs = Array.isArray(obj.completedRecallSongs)
    ? [...new Set(obj.completedRecallSongs.filter((s): s is string => typeof s === 'string' && s.length > 0))]
    : []
  const savedWords: Record<string, SavedSongWord> = {}
  if (obj.savedWords && typeof obj.savedWords === 'object' && !Array.isArray(obj.savedWords)) {
    for (const [k, v] of Object.entries(obj.savedWords as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue
      const r = v as Partial<SavedSongWord>
      if (typeof r.zh === 'string' && r.zh.trim()) {
        savedWords[k] = {
          zh: r.zh,
          pinyin: typeof r.pinyin === 'string' ? r.pinyin : '',
          meaningId: typeof r.meaningId === 'string' ? r.meaningId : '',
          meaningEn: typeof r.meaningEn === 'string' ? r.meaningEn : '',
          songId: typeof r.songId === 'string' ? r.songId : '',
          contextNote: typeof r.contextNote === 'string' ? r.contextNote : '',
          lineZh: typeof r.lineZh === 'string' ? r.lineZh : '',
          lineEn: typeof r.lineEn === 'string' ? r.lineEn : '',
          savedAt: typeof r.savedAt === 'number' && Number.isFinite(r.savedAt) ? r.savedAt : 0,
        }
      }
    }
  }
  const dailyStudySec: Record<string, number> = {}
  if (obj.dailyStudySec && typeof obj.dailyStudySec === 'object' && !Array.isArray(obj.dailyStudySec)) {
    for (const [dateKey, sec] of Object.entries(obj.dailyStudySec as Record<string, unknown>)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey) && typeof sec === 'number' && Number.isFinite(sec) && sec > 0) {
        dailyStudySec[dateKey] = Math.round(sec)
      }
    }
  }
  return {
    playedSongIds,
    savedWords,
    completedRecallSongs,
    dailyStudySec,
    updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0,
  }
}

export function addImmersionStudySeconds(deltaSec: number): SongProgressState {
  const safeDelta = Math.max(0, Math.min(120, Math.round(deltaSec)))
  const prev = readSongProgress()
  if (safeDelta <= 0) return prev
  const key = todayDateKey()
  const cur = prev.dailyStudySec?.[key] ?? 0
  return writeSongProgress({
    ...prev,
    dailyStudySec: {
      ...(prev.dailyStudySec ?? {}),
      [key]: cur + safeDelta,
    },
  })
}

export function getTodayImmersionSeconds(progress: SongProgressState): number {
  return progress.dailyStudySec?.[todayDateKey()] ?? 0
}

export function readSongProgress(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage,
): SongProgressState {
  if (!storage) return normalizeSongProgress(null)
  try {
    const raw = storage.getItem(SONGS_STORAGE_KEY)
    if (!raw) return normalizeSongProgress(null)
    return normalizeSongProgress(JSON.parse(raw))
  } catch {
    return normalizeSongProgress(null)
  }
}

export function writeSongProgress(
  next: SongProgressState,
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage,
): SongProgressState {
  const clean: SongProgressState = {
    ...normalizeSongProgress(next),
    updatedAt: Date.now(),
  }
  if (storage) {
    try {
      storage.setItem(SONGS_STORAGE_KEY, JSON.stringify(clean))
    } catch {
      /* ignore quota error */
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SONGS_UPDATED_EVENT))
    window.dispatchEvent(new Event(LOCAL_PROGRESS_EVENT))
  }
  return clean
}

export function recordSongPlayed(songId: string): SongProgressState {
  const prev = readSongProgress()
  if (prev.playedSongIds.includes(songId)) return prev
  return writeSongProgress({
    ...prev,
    playedSongIds: [...prev.playedSongIds, songId],
  })
}

export function saveSongWordEntry(entry: Omit<SavedSongWord, 'savedAt'>): SongProgressState {
  const prev = readSongProgress()
  return writeSongProgress({
    ...prev,
    savedWords: {
      ...prev.savedWords,
      [entry.zh]: { ...entry, savedAt: Date.now() },
    },
  })
}

export function removeSongWordEntry(zh: string): SongProgressState {
  const prev = readSongProgress()
  if (!prev.savedWords[zh]) return prev
  const next = { ...prev.savedWords }
  delete next[zh]
  return writeSongProgress({ ...prev, savedWords: next })
}

export type SongVocabRegistrar = (
  word: { zh: string; pinyin: string; pos: string; en: string; note: string },
  example?: { zh: string; pinyin: string; en: string },
  bilingual?: { id: string; en: string },
) => void

/**
 * Re-register persisted song words into the shared vocab registry so SavedWords
 * and ReviewFlow keep full pinyin + bilingual Indonesian/English glosses after reload.
 */
export function hydrateSavedSongWords(
  registerFn: SongVocabRegistrar,
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage,
): number {
  const state = readSongProgress(storage)
  let count = 0
  for (const item of Object.values(state.savedWords)) {
    registerFn(
      {
        zh: item.zh,
        pinyin: item.pinyin,
        pos: '',
        en: item.meaningId || item.meaningEn,
        note: item.contextNote || '',
      },
      item.lineZh ? { zh: item.lineZh, pinyin: '', en: item.lineEn } : undefined,
      { id: item.meaningId, en: item.meaningEn || item.meaningId },
    )
    count++
  }
  return count
}

export function recordSongRecallStarted(songId: string): SongProgressState {
  const prev = readSongProgress()
  if (prev.completedRecallSongs.includes(songId)) return prev
  return writeSongProgress({
    ...prev,
    completedRecallSongs: [...prev.completedRecallSongs, songId],
  })
}

export function subscribeSongProgress(cb: (state: SongProgressState) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const fire = () => cb(readSongProgress())
  const onStorage = (e: StorageEvent) => {
    if (e.key === SONGS_STORAGE_KEY || e.key === null) fire()
  }
  window.addEventListener(SONGS_UPDATED_EVENT, fire)
  window.addEventListener(CLOUD_HYDRATED_EVENT, fire)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(SONGS_UPDATED_EVENT, fire)
    window.removeEventListener(CLOUD_HYDRATED_EVENT, fire)
    window.removeEventListener('storage', onStorage)
  }
}

export interface KnownWordSources {
  mastery?: Record<string, unknown>
  cards?: Record<string, Card>
  starred?: readonly string[]
  hsk1?: Pick<Hsk1ProgressState, 'provenWords' | 'srsCards'> | null
  songProgress?: SongProgressState
}

/** Collect unique learnable Mandarin tokens from a song. */
export function uniqueSongTokens(song: MandarinSong): Array<{ token: SongToken; line: SongLine }> {
  const seen = new Set<string>()
  const out: Array<{ token: SongToken; line: SongLine }> = []
  for (const line of song.lines) {
    for (const token of line.tokens) {
      if (token.learnable === false) continue
      const key = token.zh.trim()
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push({ token, line })
    }
  }
  return out
}

export interface SongComprehension {
  knownCount: number
  totalCount: number
  pct: number
  comprehensionPct: number
  newWordsCount: number
  newWords: SongToken[]
  zone: InputZone
  zoneLabel: string
  summaryLine: string
}

/**
 * Compute real-time comprehension % & `i + 1` zone from the learner's live FSRS/mastery/HSK1 knowledge.
 * Richie (HSK 4 track) automatically counts ultra-basic HSK 1 pronouns/particles + all tracked words;
 * Renita (HSK 1 track) counts strictly her proven HSK 1 words + tracked mastery/cards.
 */
export function computeSongComprehension(
  song: MandarinSong,
  sources: KnownWordSources,
  memberId: CoupleMemberId = 'richie',
): SongComprehension {
  const known = buildKnownWordSet(
    {
      mastery: sources.mastery,
      cards: sources.cards,
      hsk1: sources.hsk1,
    },
    memberId,
  )

  const tokens = uniqueSongTokens(song)
  let knownCount = 0
  const newWords: SongToken[] = []
  for (const { token } of tokens) {
    if (known.has(token.zh)) {
      knownCount++
    } else {
      newWords.push(token)
    }
  }
  const totalCount = tokens.length
  const pct = totalCount > 0 ? Math.round((knownCount / totalCount) * 100) : 0
  const zone = classifyInputZone(pct)
  const zoneLabel = INPUT_ZONE_LABEL[zone]
  const summaryLine =
    newWords.length > 0
      ? `Paham ${pct}% · ${newWords.length} kata baru`
      : `Paham ${pct}% · Semua sudah akrab`
  return {
    knownCount,
    totalCount,
    pct,
    comprehensionPct: pct,
    newWordsCount: newWords.length,
    newWords,
    zone,
    zoneLabel,
    summaryLine,
  }
}

export function filterSongs(songs: readonly MandarinSong[], filter: SongFilterId): MandarinSong[] {
  if (filter === 'all') return [...songs]
  if (filter === 'viral') return songs.filter((s) => s.tag === 'viral')
  if (filter === 'santai') return songs.filter((s) => s.tag === 'santai' || s.tag === 'klasik')
  if (filter === 'pemula') return songs.filter((s) => s.beginnerFriendly || s.level === 'HSK 1–2')
  return [...songs]
}

/**
 * Comprehensible Input (`i + 1`) + profile-adaptive ordering:
 * 1. Songs inside the `70–90%` (`Pas untukmu`) sweet spot ALWAYS rise to the top!
 * 2. Within the same zone:
 *    - Richie (HSK 4): preserves top viral curated order (落泪, 在加纳共和国离婚, 回头看, 过了几天, 你的答案, …), then HSK 3–4 richness.
 *    - Renita (HSK 1): beginner-friendly songs with highest `% Paham` first.
 */
export function sortSongsForMember(
  songs: readonly MandarinSong[],
  memberId: CoupleMemberId,
  comprehensionById: Record<string, SongComprehension>,
): MandarinSong[] {
  return [...songs].sort((a, b) => {
    const ca = comprehensionById[a.id]
    const cb = comprehensionById[b.id]
    if (ca && cb) {
      const sa = sweetSpotRank({
        ...ca,
        newWords: ca.newWords.map((t) => t.zh),
      })
      const sb = sweetSpotRank({
        ...cb,
        newWords: cb.newWords.map((t) => t.zh),
      })
      if (sa !== sb) return sa - sb
      if (sa === 0) {
        // Inside sweet spot: for Renita prefer beginner-friendly; for Richie preserve top viral order when close
        if (memberId === 'renita' && a.beginnerFriendly !== b.beginnerFriendly) {
          return a.beginnerFriendly ? -1 : 1
        }
        const da = distanceFromIdealIPlusOne({ ...ca, newWords: ca.newWords.map((t) => t.zh) })
        const db = distanceFromIdealIPlusOne({ ...cb, newWords: cb.newWords.map((t) => t.zh) })
        if (Math.abs(da - db) >= 6) return da - db
      }
    }

    if (memberId === 'renita') {
      if (a.beginnerFriendly !== b.beginnerFriendly) return a.beginnerFriendly ? -1 : 1
      const pa = ca?.pct ?? 0
      const pb = cb?.pct ?? 0
      if (pa !== pb) return pb - pa
      const la = a.level === 'HSK 1–2' ? 0 : a.level === 'HSK 2–3' ? 1 : 2
      const lb = b.level === 'HSK 1–2' ? 0 : b.level === 'HSK 2–3' ? 1 : 2
      return la - lb
    }
    // Richie: viral top-5 preserved at top, then HSK 3-4 richness, preserving curated order
    const va = a.tag === 'viral' ? 0 : a.level === 'HSK 3–4' ? 1 : 2
    const vb = b.tag === 'viral' ? 0 : b.level === 'HSK 3–4' ? 1 : 2
    if (va !== vb) return va - vb
    return ALL_SONGS.indexOf(a) - ALL_SONGS.indexOf(b)
  })
}

/** Pick 3–6 key/saved words from a song to practice immediately in Auto-Proximity Recall. */
export function pickSongRecallWords(
  song: MandarinSong,
  savedWords: Record<string, SavedSongWord>,
  limit = 6,
): Array<{ token: SongToken; line: SongLine }> {
  const all = uniqueSongTokens(song)
  const savedFirst = all.filter(({ token }) => Boolean(savedWords[token.zh]))
  const richWords = all.filter(
    ({ token }) => !savedWords[token.zh] && token.zh.length >= 2,
  )
  const fallbackSingles = all.filter(
    ({ token }) => !savedWords[token.zh] && token.zh.length === 1 && !BASIC_HSK1_GLUE.has(token.zh),
  )
  return [...savedFirst, ...richWords, ...fallbackSingles].slice(0, Math.max(3, limit))
}

/**
 * Build iOS Safari & HTTPS Vercel-safe YouTube IFrame playerVars for FULL SONG playback.
 * Never sets `start` or `end` so full songs play naturally from 0:00 until finish.
 */
export function buildYouTubePlayerVars(origin?: string): Record<string, number | string> {
  const vars: Record<string, number | string> = {
    enablejsapi: 1,
    playsinline: 1,
    rel: 0,
    controls: 1,
    modestbranding: 1,
  }
  const cleanOrigin =
    typeof origin === 'string' && origin.trim()
      ? origin.trim()
      : typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : ''
  if (cleanOrigin) vars.origin = cleanOrigin
  return vars
}

/** Pick 1 featured song for the Home music-player card, preferring the `i + 1` sweet spot or #1 hit. */
export function pickFeaturedSongForHome(
  sources: KnownWordSources,
  memberId: CoupleMemberId = 'richie',
): { song: MandarinSong; comp: SongComprehension } {
  const compById: Record<string, SongComprehension> = {}
  for (const s of ALL_SONGS) {
    compById[s.id] = computeSongComprehension(s, sources, memberId)
  }
  const ordered = sortSongsForMember(ALL_SONGS, memberId, compById)
  const song = ordered[0] ?? ALL_SONGS[0]
  return {
    song,
    comp: compById[song.id] ?? computeSongComprehension(song, sources, memberId),
  }
}

/** Find which lyric line is active at a given playback time in seconds (stays anchored during instrumental breaks). */
export function activeLineIndexAt(song: MandarinSong, currentSec: number): number {
  if (song.lines.length === 0) return 0
  let latestStarted = -1
  for (let i = 0; i < song.lines.length; i++) {
    const line = song.lines[i]
    if (currentSec >= line.startSec - 0.15 && currentSec < line.endSec) {
      return i
    }
    if (currentSec >= line.startSec - 0.15) {
      latestStarted = i
    }
  }
  if (latestStarted >= 0) return latestStarted
  return 0
}

const HAN_CHAR_RE = /\p{Script=Han}/gu

function spokenWeightOfToken(token: SongToken): number {
  const hanCount = (token.zh.match(HAN_CHAR_RE) ?? []).length
  if (hanCount > 0) return hanCount
  const words = token.zh.trim().split(/\s+/).filter(Boolean).length
  return Math.max(1, words)
}

/**
 * Compute which word/chunk token inside the active lyric line is currently being sung/spoken.
 * Supports explicit per-token `atSec` cues when present, or smooth Hanzi-weighted interpolation
 * across `[line.startSec .. line.endSec]`.
 */
export function activeTokenIndexAt(line: SongLine | undefined, currentSec: number): number {
  if (!line || line.tokens.length === 0) return -1
  const tokens = line.tokens
  const n = tokens.length
  if (n === 1) return 0

  // 1. Honor explicit per-token `atSec` timestamps if supplied
  if (tokens.some((t) => typeof t.atSec === 'number' && Number.isFinite(t.atSec))) {
    let best = 0
    for (let i = 0; i < n; i++) {
      const cue = tokens[i].atSec
      if (typeof cue === 'number' && Number.isFinite(cue) && currentSec >= cue - 0.04) {
        best = i
      }
    }
    return best
  }

  // 2. Smooth Hanzi/syllable-weighted interpolation inside [startSec .. endSec]
  const rawDur = Math.max(0.25, line.endSec - line.startSec)
  // Leave a subtle 8% breathing cushion at the tail so the last word glows comfortably
  const effectiveDur = rawDur * 0.92
  const elapsed = currentSec - line.startSec
  if (elapsed <= 0) return 0
  if (elapsed >= effectiveDur) return n - 1

  const weights = tokens.map(spokenWeightOfToken)
  const totalWeight = weights.reduce((sum, w) => sum + w, 0) || n
  const targetWeight = (elapsed / effectiveDur) * totalWeight
  let acc = 0
  for (let i = 0; i < n; i++) {
    acc += weights[i]
    if (targetWeight < acc) return i
  }
  return n - 1
}

/** Estimate clear Mandarin TTS playback duration (seconds) for smooth word sweep in `Baca jelas` mode. */
export function estimateClearLineDurationSec(line: SongLine, rate = 1): number {
  const hanCount = (line.zh.match(HAN_CHAR_RE) ?? []).length || Math.max(2, line.tokens.length * 2)
  const pauseCount = (line.zh.match(/[，,。！？?!、\s]+/g) ?? []).length
  const safeRate = Math.max(0.5, Math.min(1.5, rate))
  return Math.max(1.1, (hanCount * 0.34 + pauseCount * 0.22 + 0.28) / safeRate)
}
