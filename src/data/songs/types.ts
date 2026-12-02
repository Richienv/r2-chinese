/**
 * Immersion Lab (`Tonton & Serap` / `听歌学中文`) — unified schema covering:
 * - Curated Mandarin songs (`classics.ts`, `pop.ts`, `viral.ts`)
 * - Curated Lilu-style authentic short clips (`clips.ts`, 100% China-ready without VPN)
 * - User-imported YouTube / YouTube Shorts lessons
 * - User-imported Xiaohongshu (`小红书`) & direct uploaded MP4/MOV video clips
 *
 * Strictly backward-compatible with legacy `MandarinSong` records.
 */

export type SongTag = 'viral' | 'santai' | 'galau' | 'klasik' | 'harian' | 'kerja' | 'kuliner' | 'gaul'
export type SongFilterId = 'all' | 'viral' | 'santai' | 'pemula'
export type SongLevel = 'HSK 1–2' | 'HSK 2–3' | 'HSK 3–4' | 'HSK 4–5' | 'HSK 5–6'

export type MediaLessonKind =
  | 'song'
  | 'short_clip'
  | 'youtube_import'
  | 'xhs_import'
  | 'video_upload'

export type MediaSourcePlatform = 'youtube' | 'xiaohongshu' | 'upload' | 'curated'

export type MediaPlayback =
  | {
      type: 'youtube'
      youtubeId: string
    }
  | {
      type: 'video'
      videoUrl: string
      posterUrl?: string
      aspectRatio?: '16:9' | '9:16' | '1:1'
      /** Optional IndexedDB blob key for instant local playback on this device. */
      localBlobId?: string
    }
  | {
      type: 'tts_story'
      /** Short atmospheric scene badge shown on the warm editorial audio stage. */
      sceneBadge?: string
      /** Optional ambient location label (e.g. "Kafe Shanghai", "MRT Hangzhou"). */
      locationLabel?: string
    }

export interface MediaChapter {
  id: string
  titleId: string
  startSec: number
  endSec: number
}

export interface SongToken {
  zh: string
  pinyin: string
  meaningId: string
  meaningEn: string
  /** Optional compact 1–2 word Indonesian gloss aligned right beneath this Hanzi chunk on the active line. */
  chunkGlossId?: string
  /** Optional exact cue timestamp (seconds) within the track/video when this chunk starts. */
  atSec?: number
  hskTag?: string
  /** 1 concise Indonesian sentence explaining why this word/expression is used in this line. */
  contextNote: string
  /** Set false for non-Chinese words (e.g. "Baby", "Super Idol") or punctuation. Defaults to true. */
  learnable?: boolean
}

export interface SongLine {
  id: string
  /** Optional song or video section marker shown above the first line of a section. */
  section?: 'Intro' | 'Verse 1' | 'Pre-Chorus' | 'Chorus' | 'Verse 2' | 'Bridge' | 'Outro' | string
  /** Optional speaker tag for conversational short clips (e.g. "Barista", "Teman"). */
  speaker?: string
  startSec: number
  endSec: number
  zh: string
  pinyin: string
  translationId: string
  translationEn?: string
  tokens: SongToken[]
}

export interface MediaLesson {
  id: string
  /** Content kind — defaults to `'song'` for legacy curated song records. */
  kind?: MediaLessonKind
  titleZh: string
  titlePinyin: string
  titleId: string
  artist: string
  tag: SongTag
  tagLabel: string
  level: SongLevel
  beginnerFriendly: boolean
  /** Official embeddable YouTube video ID (empty string for local uploads / TTS-native clips). */
  youtubeId: string
  /** Unified playback source. When omitted, falls back to `{ type: 'youtube', youtubeId }`. */
  playback?: MediaPlayback
  /** Optional chapter breakdown for videos longer than 90s (30–60s study chunks). */
  chapters?: MediaChapter[]
  /** Original source link (YouTube / Xiaohongshu). */
  sourceUrl?: string
  sourcePlatform?: MediaSourcePlatform
  creatorName?: string
  createdByProfile?: 'richie' | 'renita'
  createdAt?: number
  thumbnailUrl?: string
  transcriptSource?: 'youtube_captions' | 'gemini_native' | 'openai_fallback' | 'curated' | 'manual_transcript'
  /** Full track/clip duration in seconds. */
  durationSec?: number
  /** Optional timestamp where the iconic chorus/highlight starts. */
  chorusStartSec: number
  chorusEndSec: number
  /** Concise 1-line Indonesian note on why this clip/song is great to learn. */
  blurbId: string
  lines: SongLine[]
}

/** Backward-compatible alias so all existing song modules and imports keep working seamlessly. */
export type MandarinSong = MediaLesson

/** Resolve the effective playback mode for both legacy songs and unified MediaLessons. */
export function resolveLessonPlayback(lesson: MediaLesson): MediaPlayback {
  if (lesson.playback) return lesson.playback
  if (lesson.youtubeId && lesson.youtubeId.trim()) {
    return { type: 'youtube', youtubeId: lesson.youtubeId.trim() }
  }
  return { type: 'tts_story', sceneBadge: lesson.tagLabel }
}

/** Resolve the effective kind for both legacy songs and new MediaLessons. */
export function resolveLessonKind(lesson: MediaLesson): MediaLessonKind {
  if (lesson.kind) return lesson.kind
  return 'song'
}

/** Resolve a concise Indonesian badge for source platform display on Hub cards. */
export function resolveSourceBadge(lesson: MediaLesson): string {
  const kind = resolveLessonKind(lesson)
  if (kind === 'youtube_import' || lesson.sourcePlatform === 'youtube') return 'YouTube'
  if (kind === 'xhs_import' || lesson.sourcePlatform === 'xiaohongshu') return 'Xiaohongshu'
  if (kind === 'video_upload' || lesson.sourcePlatform === 'upload') return 'Klip Upload'
  if (kind === 'short_clip') return 'Klip Harian'
  return 'Lagu'
}
