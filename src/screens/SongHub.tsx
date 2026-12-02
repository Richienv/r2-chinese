import { useEffect, useMemo, useState } from 'react'
import { AudioNoticeInline } from '../components/AudioStatus'
import { CloseIcon } from '../components/Icons'
import { MediaImportSheet } from '../components/MediaImportSheet'
import {
  ALL_SONGS,
  CLIP_LEVEL_FILTERS,
  CURATED_CLIPS,
  SONG_FILTERS,
  resolveSourceBadge,
  type MandarinSong,
  type MediaLesson,
  type SongFilterId,
} from '../data/songs/index.ts'
import { useCoupleProfile } from '../lib/coupleProfile'
import { readHsk1Progress, subscribeHsk1Progress } from '../lib/hsk1'
import {
  deleteMediaLesson,
  readImportedLessons,
  subscribeImportedLessons,
  syncCloudMediaLessons,
} from '../lib/mediaLessons'
import { formatMediaTime } from '../lib/mediaUrl'
import {
  computeSongComprehension,
  filterSongs,
  getTodayImmersionSeconds,
  readSongProgress,
  sortSongsForMember,
  subscribeSongProgress,
  type SongComprehension,
} from '../lib/songs'
import { useStore } from '../store/store'
import '../styles/songs.css'

type HubTabId = 'for_you' | 'my_videos' | 'songs'
type ClipLevelFilterId = 'all' | 'beginner' | 'mid' | 'advanced'

const DAILY_GOAL_SEC = 15 * 60 // 15-minute calm daily immersion target

export function ImmersionHub({
  onSelectSong,
  onClose,
}: {
  onSelectSong: (song: MediaLesson) => void
  onClose: () => void
}) {
  const store = useStore()
  const { activeId } = useCoupleProfile()

  const [hubTab, setHubTab] = useState<HubTabId>('for_you')
  const [songFilter, setSongFilter] = useState<SongFilterId>('all')
  const [clipFilter, setClipFilter] = useState<ClipLevelFilterId>('all')
  const [importOpen, setImportOpen] = useState(false)

  const [songProgress, setSongProgress] = useState(readSongProgress)
  const [hsk1Progress, setHsk1Progress] = useState(readHsk1Progress)
  const [importedLessons, setImportedLessons] = useState<MediaLesson[]>(readImportedLessons)

  useEffect(() => subscribeSongProgress(setSongProgress), [])
  useEffect(() => subscribeHsk1Progress(setHsk1Progress), [])
  useEffect(() => subscribeImportedLessons(setImportedLessons), [])
  useEffect(() => {
    void syncCloudMediaLessons().then(setImportedLessons)
  }, [])

  const allLessonsForComprehension = useMemo(
    () => [...CURATED_CLIPS, ...ALL_SONGS, ...importedLessons],
    [importedLessons],
  )

  const comprehensionById = useMemo(() => {
    const sources = {
      mastery: store.mastery,
      cards: store.cards,
      starred: store.starred,
      hsk1: activeId === 'renita' ? hsk1Progress : null,
      songProgress,
    }
    const map: Record<string, SongComprehension> = {}
    for (const item of allLessonsForComprehension) {
      map[item.id] = computeSongComprehension(item, sources, activeId)
    }
    return map
  }, [store.mastery, store.cards, store.starred, activeId, hsk1Progress, songProgress, allLessonsForComprehension])

  const visibleClips = useMemo(() => {
    const filtered = CURATED_CLIPS.filter((c) => {
      if (clipFilter === 'all') return true
      if (clipFilter === 'beginner') return c.level === 'HSK 1–2'
      if (clipFilter === 'mid') return c.level === 'HSK 2–3' || c.level === 'HSK 3–4'
      return c.level === 'HSK 4–5' || c.level === 'HSK 5–6' || c.tag === 'gaul'
    })
    return sortSongsForMember(filtered, activeId, comprehensionById)
  }, [clipFilter, activeId, comprehensionById])

  const visibleSongs = useMemo(() => {
    const filtered = filterSongs(ALL_SONGS, songFilter)
    return sortSongsForMember(filtered, activeId, comprehensionById)
  }, [songFilter, activeId, comprehensionById])

  const savedCount = Object.keys(songProgress.savedWords).length
  const studiedTodaySec = getTodayImmersionSeconds(songProgress)
  const remainingSec = Math.max(0, DAILY_GOAL_SEC - studiedTodaySec)
  const goalPct = Math.min(100, Math.round((studiedTodaySec / DAILY_GOAL_SEC) * 100))

  function renderLessonCard(item: MediaLesson, deletable = false) {
    const comp = comprehensionById[item.id]
    const sourceBadge = resolveSourceBadge(item)
    const isZeroVpn = item.playback?.type === 'tts_story'
    return (
      <div key={item.id} className="imm-card-wrap">
        <button
          type="button"
          className="song-row imm-card"
          onClick={() => onSelectSong(item)}
        >
          <div className="imm-card-meta-row">
            <span className="imm-source-pill">
              <span className={`imm-source-dot is-${item.sourcePlatform || 'curated'}`} aria-hidden="true" />
              <span>{sourceBadge}</span>
              {isZeroVpn && <span className="imm-meta-sep">· Tanpa VPN</span>}
            </span>
            <span className="imm-card-right-meta">
              {item.durationSec ? <span className="imm-dur-pill">{formatMediaTime(item.durationSec)}</span> : null}
              <span className="song-row-level">{item.level}</span>
            </span>
          </div>

          <div className="song-row-top">
            <div className="song-row-title-group">
              <span className="song-row-zh" lang="zh-CN">
                {item.titleZh}
              </span>
              <span className="song-row-artist">{item.creatorName || item.artist}</span>
            </div>
          </div>

          <span className="song-row-sub">{item.titleId}</span>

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

        {deletable && (
          <button
            type="button"
            className="imm-card-delete"
            aria-label={`Hapus ${item.titleId}`}
            title="Hapus video impor"
            onClick={(e) => {
              e.stopPropagation()
              void deleteMediaLesson(item).then(setImportedLessons)
            }}
          >
            Hapus
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="overlay song-overlay" role="dialog" aria-modal="true" aria-label="Immersion Lab Tonton & Serap">
      <header className="song-head">
        <button type="button" className="focus-icon" aria-label="Tutup Immersion Lab" onClick={onClose}>
          <CloseIcon size={20} />
        </button>
        <div className="song-head-title-wrap">
          <span className="song-head-title">Tonton &amp; Serap</span>
          <span className="song-head-sub">Immersion Lab · Video, Klip &amp; Lagu</span>
        </div>
        <span className="song-row-level" style={{ paddingRight: 4 }}>
          {savedCount > 0 ? `${savedCount} kata` : `${CURATED_CLIPS.length + ALL_SONGS.length} materi`}
        </span>
      </header>
      <AudioNoticeInline />

      <main className="song-body">
        <div className="imm-hub-hero">
          <div className="song-hub-intro">
            <h1>Belajar Mandarin dari konten asli</h1>
            <p>
              {activeId === 'renita'
                ? 'Pinyin tampil jelas di depan. Tonton klip singkat atau tempel link video, lalu ketuk kata apa saja.'
                : 'Serap Mandarin nyata dari YouTube, Xiaohongshu, klip harian HSK 1–6 & lagu, lalu kunci ke FSRS.'}
            </p>
          </div>
          <button
            type="button"
            className="imm-primary-import-btn"
            onClick={() => setImportOpen(true)}
          >
            <span className="imm-plus-glyph" aria-hidden="true">+</span>
            <span>Belajar dari Link / Video</span>
          </button>
        </div>

        {/* Warm Editorial Daily Progress Strip */}
        <section className="imm-progress-strip" aria-label="Progres belajar hari ini">
          <div className="imm-progress-strip-top">
            <span className="imm-timer-text">
              {remainingSec > 0
                ? `${formatMediaTime(remainingSec)} tersisa hari ini`
                : 'Target 15 menit hari ini tercapai!'}
            </span>
            <span className="imm-saved-pill">{savedCount} kata tersimpan</span>
          </div>
          <div className="imm-progress-track" aria-hidden="true">
            <i style={{ width: `${Math.max(4, goalPct)}%` }} />
          </div>
        </section>

        {/* 3 Clean Primary Navigation Tabs */}
        <div className="imm-hub-tabs" role="tablist" aria-label="Kategori Immersion Lab">
          <button
            type="button"
            role="tab"
            aria-selected={hubTab === 'for_you'}
            className={`imm-hub-tab${hubTab === 'for_you' ? ' is-on' : ''}`}
            onClick={() => setHubTab('for_you')}
          >
            Untuk Kamu ({CURATED_CLIPS.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={hubTab === 'my_videos'}
            className={`imm-hub-tab${hubTab === 'my_videos' ? ' is-on' : ''}`}
            onClick={() => setHubTab('my_videos')}
          >
            Video Saya{importedLessons.length > 0 ? ` (${importedLessons.length})` : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={hubTab === 'songs'}
            className={`imm-hub-tab${hubTab === 'songs' ? ' is-on' : ''}`}
            onClick={() => setHubTab('songs')}
          >
            Lagu Pilihan ({ALL_SONGS.length})
          </button>
        </div>

        {hubTab === 'for_you' && (
          <>
            <div className="song-filter-row" role="tablist" aria-label="Filter level klip">
              {CLIP_LEVEL_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={clipFilter === f.id}
                  className={`song-filter-pill${clipFilter === f.id ? ' is-on' : ''}`}
                  onClick={() => setClipFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="song-list">{visibleClips.map((clip) => renderLessonCard(clip, false))}</div>
            {clipFilter === 'all' && (
              <>
                <div className="imm-feed-divider">
                  <span>Lagu Viral Pilihan</span>
                  <button type="button" className="imm-text-link" onClick={() => setHubTab('songs')}>
                    Lihat semua {ALL_SONGS.length} →
                  </button>
                </div>
                <div className="song-list">
                  {ALL_SONGS.slice(0, 5).map((song) => renderLessonCard(song, false))}
                </div>
              </>
            )}
          </>
        )}

        {hubTab === 'my_videos' && (
          <>
            {importedLessons.length === 0 ? (
              <div className="imm-empty-state">
                <h3>Belum ada video impor</h3>
                <p>
                  Tempel link YouTube / YouTube Shorts / teks bagikan Xiaohongshu, atau unggah klip MP4 pendek untuk
                  langsung menghasilkan transkrip kata per kata.
                </p>
                <button
                  type="button"
                  className="scene-primary-btn"
                  onClick={() => setImportOpen(true)}
                >
                  + Impor Video Pertamamu
                </button>
              </div>
            ) : (
              <div className="song-list">{importedLessons.map((item) => renderLessonCard(item, true))}</div>
            )}
          </>
        )}

        {hubTab === 'songs' && (
          <>
            <div className="song-filter-row" role="tablist" aria-label="Filter lagu">
              {SONG_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={songFilter === f.id}
                  className={`song-filter-pill${songFilter === f.id ? ' is-on' : ''}`}
                  onClick={() => setSongFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="song-list">{visibleSongs.map((song) => renderLessonCard(song, false))}</div>
          </>
        )}
      </main>

      <MediaImportSheet
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={(lesson) => {
          setImportOpen(false)
          setImportedLessons(readImportedLessons())
          setHubTab('my_videos')
          onSelectSong(lesson)
        }}
      />
    </div>
  )
}

/** Backward-compatible export alias for existing App.tsx lazy imports. */
export const SongHub = ImmersionHub
export type { MandarinSong }
