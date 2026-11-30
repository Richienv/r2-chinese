/**
 * Learn Through Songs (`听歌学中文`) — modular chorus-first mini-series types.
 * Each entry focuses on one iconic 25–45s chorus/hook synced to an official embeddable YouTube video,
 * paired with full offline clear-speech (TTS) fallback per line and word-level contextual notes.
 */

export type SongTag = 'viral' | 'santai' | 'galau' | 'klasik'
export type SongFilterId = 'all' | 'viral' | 'santai' | 'pemula'
export type SongLevel = 'HSK 1–2' | 'HSK 2–3' | 'HSK 3–4'

export interface SongToken {
  zh: string
  pinyin: string
  meaningId: string
  meaningEn: string
  /** Optional compact 1–2 word Indonesian gloss aligned right beneath this Hanzi chunk on the active lyric line. */
  chunkGlossId?: string
  /** Optional exact cue timestamp (seconds) within the track when this chunk starts being sung. */
  atSec?: number
  hskTag?: string
  /** 1 concise Indonesian sentence explaining why this word/expression is used in this lyric line. */
  contextNote: string
  /** Set false for non-Chinese words (e.g. "Baby", "Super Idol") or punctuation. Defaults to true. */
  learnable?: boolean
}

export interface SongLine {
  id: string
  /** Optional Apple Music-style song section marker shown above the first line of a section. */
  section?: 'Intro' | 'Verse 1' | 'Pre-Chorus' | 'Chorus' | 'Verse 2' | 'Bridge' | 'Outro'
  startSec: number
  endSec: number
  zh: string
  pinyin: string
  translationId: string
  tokens: SongToken[]
}

export interface MandarinSong {
  id: string
  titleZh: string
  titlePinyin: string
  titleId: string
  artist: string
  tag: SongTag
  tagLabel: string
  level: SongLevel
  beginnerFriendly: boolean
  /** Official embeddable YouTube video ID (verified via YouTube oEmbed + playableInEmbed). */
  youtubeId: string
  /** Full track duration in seconds (optional metadata for UI display). */
  durationSec?: number
  /** Optional timestamp where the iconic chorus/reff starts (used only when user taps "Lompat ke Reff"). */
  chorusStartSec: number
  chorusEndSec: number
  /** Concise 1-line note on why this song is great to learn. */
  blurbId: string
  lines: SongLine[]
}
