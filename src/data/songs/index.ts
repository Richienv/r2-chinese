import { CLASSIC_SONGS } from './classics.ts'
import { CURATED_CLIPS } from './clips.ts'
import { POP_SONGS } from './pop.ts'
import type { MandarinSong, MediaLesson, SongFilterId } from './types.ts'
import { VIRAL_SONGS } from './viral.ts'

export * from './types.ts'
export { CURATED_CLIPS } from './clips.ts'

export const ALL_SONGS: readonly MandarinSong[] = [
  ...VIRAL_SONGS,
  ...POP_SONGS,
  ...CLASSIC_SONGS,
]

export const ALL_CURATED_LESSONS: readonly MediaLesson[] = [
  ...CURATED_CLIPS,
  ...ALL_SONGS,
]

export const SONGS_BY_ID: Record<string, MandarinSong> = Object.fromEntries(
  ALL_SONGS.map((s) => [s.id, s]),
)

export const ALL_CURATED_BY_ID: Record<string, MediaLesson> = Object.fromEntries(
  ALL_CURATED_LESSONS.map((s) => [s.id, s]),
)

export const SONG_FILTERS: ReadonlyArray<{ id: SongFilterId; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'viral', label: 'Viral TikTok' },
  { id: 'santai', label: 'Santai' },
  { id: 'pemula', label: 'Ramah Pemula' },
]

export const CLIP_LEVEL_FILTERS: ReadonlyArray<{ id: 'all' | 'beginner' | 'mid' | 'advanced'; label: string }> = [
  { id: 'all', label: 'Semua Level' },
  { id: 'beginner', label: 'HSK 1–2' },
  { id: 'mid', label: 'HSK 2–4' },
  { id: 'advanced', label: 'HSK 4–6 & Gaul' },
]
