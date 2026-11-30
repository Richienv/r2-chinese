import { useEffect, useMemo, useState } from 'react'
import { AudioNoticeInline } from '../components/AudioStatus'
import { CloseIcon } from '../components/Icons'
import { ALL_SONGS, SONG_FILTERS, type MandarinSong, type SongFilterId } from '../data/songs/index.ts'
import { useCoupleProfile } from '../lib/coupleProfile'
import { readHsk1Progress, subscribeHsk1Progress } from '../lib/hsk1'
import {
  computeSongComprehension,
  filterSongs,
  readSongProgress,
  sortSongsForMember,
  subscribeSongProgress,
  type SongComprehension,
} from '../lib/songs'
import { useStore } from '../store/store'
import '../styles/songs.css'

export function SongHub({
  onSelectSong,
  onClose,
}: {
  onSelectSong: (song: MandarinSong) => void
  onClose: () => void
}) {
  const store = useStore()
  const { activeId } = useCoupleProfile()
  const [filter, setFilter] = useState<SongFilterId>('all')
  const [songProgress, setSongProgress] = useState(readSongProgress)
  const [hsk1Progress, setHsk1Progress] = useState(readHsk1Progress)

  useEffect(() => subscribeSongProgress(setSongProgress), [])
  useEffect(() => subscribeHsk1Progress(setHsk1Progress), [])

  const comprehensionById = useMemo(() => {
    const sources = {
      mastery: store.mastery,
      cards: store.cards,
      starred: store.starred,
      hsk1: activeId === 'renita' ? hsk1Progress : null,
      songProgress,
    }
    const map: Record<string, SongComprehension> = {}
    for (const song of ALL_SONGS) {
      map[song.id] = computeSongComprehension(song, sources, activeId)
    }
    return map
  }, [store.mastery, store.cards, store.starred, activeId, hsk1Progress, songProgress])

  const visibleSongs = useMemo(() => {
    const filtered = filterSongs(ALL_SONGS, filter)
    return sortSongsForMember(filtered, activeId, comprehensionById)
  }, [filter, activeId, comprehensionById])

  const savedCount = Object.keys(songProgress.savedWords).length

  return (
    <div className="overlay song-overlay" role="dialog" aria-modal="true" aria-label="Belajar Lewat Lagu">
      <header className="song-head">
        <button type="button" className="focus-icon" aria-label="Tutup daftar lagu" onClick={onClose}>
          <CloseIcon size={20} />
        </button>
        <div className="song-head-title-wrap">
          <span className="song-head-title">Belajar Lewat Lagu</span>
        </div>
        <span className="song-row-level" style={{ paddingRight: 4 }}>
          {savedCount > 0 ? `${savedCount} disimpan` : `${ALL_SONGS.length} lagu`}
        </span>
      </header>
      <AudioNoticeInline />

      <main className="song-body">
        <div className="song-hub-intro">
          <h1>Lagu China full pilihan</h1>
          <p>
            {activeId === 'renita'
              ? 'Putar lagu full dengan Pinyin di depan. Ketuk kata apa saja untuk tahu artinya.'
              : 'Dengar lagu viral & KTV China full dari awal sampai akhir. Ketuk kata baru lalu kunci ke Ingatan.'}
          </p>
        </div>

        <div className="song-filter-row" role="tablist" aria-label="Filter lagu">
          {SONG_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              className={`song-filter-pill${filter === f.id ? ' is-on' : ''}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="song-list">
          {visibleSongs.map((song) => {
            const comp = comprehensionById[song.id]
            return (
              <button
                key={song.id}
                type="button"
                className="song-row"
                onClick={() => onSelectSong(song)}
              >
                <div className="song-row-top">
                  <div className="song-row-title-group">
                    <span className="song-row-zh" lang="zh-CN">
                      {song.titleZh}
                    </span>
                    <span className="song-row-artist">{song.artist}</span>
                  </div>
                  <span className="song-row-level">
                    {song.tagLabel} · {song.level}
                  </span>
                </div>

                <span className="song-row-sub">{song.titleId}</span>

                {comp && (
                  <div className="song-row-comp">
                    <span className={`song-comp-label is-zone-${comp.zone}`}>
                      <span className="song-zone-tag">{comp.zoneLabel}</span>
                      {' · '}
                      {comp.summaryLine}
                    </span>
                    <span className="song-comp-bar" aria-hidden="true">
                      <i style={{ width: `${Math.max(4, comp.pct)}%` }} />
                    </span>
                  </div>
                )}
              </button>
            )
          })}
        </div>
      </main>
    </div>
  )
}
