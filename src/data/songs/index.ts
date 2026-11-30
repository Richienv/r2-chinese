import { CLASSIC_SONGS } from './classics.ts'
import { POP_SONGS } from './pop.ts'
import type { MandarinSong, SongFilterId } from './types.ts'
import { VIRAL_SONGS } from './viral.ts'

export * from './types.ts'

export const ALL_SONGS: readonly MandarinSong[] = [
  ...VIRAL_SONGS,
  ...POP_SONGS,
  ...CLASSIC_SONGS,
]

export const SONGS_BY_ID: Record<string, MandarinSong> = Object.fromEntries(
  ALL_SONGS.map((s) => [s.id, s]),
)

export const SONG_FILTERS: ReadonlyArray<{ id: SongFilterId; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'viral', label: 'Viral TikTok' },
  { id: 'santai', label: 'Santai' },
  { id: 'pemula', label: 'Ramah Pemula' },
]
