import { useEffect, useMemo, useRef, useState } from 'react'
import { AudioNoticeInline } from '../components/AudioStatus'
import { CloseIcon, PauseIcon, PlayIcon, StarIcon, VolumeIcon } from '../components/Icons'
import type { MandarinSong, SongLine, SongToken } from '../data/songs/index.ts'
import { registerVocab } from '../lib/content'
import { useCoupleProfile } from '../lib/coupleProfile'
import {
  activeLineIndexAt,
  activeTokenIndexAt,
  buildYouTubePlayerVars,
  estimateClearLineDurationSec,
  pickSongRecallWords,
  readSongProgress,
  recordSongPlayed,
  recordSongRecallStarted,
  removeSongWordEntry,
  saveSongWordEntry,
  subscribeSongProgress,
} from '../lib/songs'
import { prefetchQueue, speak, speakLines, stopSpeech, unlockSpeech } from '../lib/speech'
import { useStore } from '../store/store'
import '../styles/songs.css'

interface YtPlayerInstance {
  playVideo: () => void
  pauseVideo: () => void
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void
  setPlaybackRate: (rate: number) => void
  getCurrentTime: () => number
  getPlayerState: () => number
  destroy: () => void
}

interface YtGlobal {
  Player: new (
    el: HTMLElement | string,
    opts: {
      videoId: string
      playerVars?: Record<string, number | string>
      events?: {
        onReady?: (e: { target: YtPlayerInstance }) => void
        onStateChange?: (e: { data: number }) => void
        onError?: () => void
      }
    },
  ) => YtPlayerInstance
}

let ytApiPromise: Promise<YtGlobal> | null = null

function loadYouTubeIframeApi(): Promise<YtGlobal> {
  if (typeof window === 'undefined') return Promise.reject(new Error('no-window'))
  const w = window as unknown as { YT?: YtGlobal; onYouTubeIframeAPIReady?: () => void }
  if (w.YT?.Player) return Promise.resolve(w.YT)
  if (!ytApiPromise) {
    ytApiPromise = new Promise<YtGlobal>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        ytApiPromise = null
        reject(new Error('youtube-timeout'))
      }, 6500)
      const prev = w.onYouTubeIframeAPIReady
      w.onYouTubeIframeAPIReady = () => {
        window.clearTimeout(timeout)
        prev?.()
        if (w.YT?.Player) resolve(w.YT)
        else reject(new Error('youtube-missing'))
      }
      const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]')
      if (!existing) {
        const tag = document.createElement('script')
        tag.src = 'https://www.youtube.com/iframe_api'
        tag.async = true
        tag.onerror = () => {
          window.clearTimeout(timeout)
          ytApiPromise = null
          reject(new Error('youtube-script-error'))
        }
        document.head.appendChild(tag)
      }
    })
  }
  return ytApiPromise
}

function shortChunkGloss(tok: SongToken): string {
  if (tok.chunkGlossId?.trim()) return tok.chunkGlossId.trim()
  const primary = tok.meaningId.split(/[/,;]/)[0]?.trim() ?? tok.meaningId
  return primary.length > 18 ? `${primary.slice(0, 17).trimEnd()}…` : primary
}

export function SongPlayer({
  song,
  onPracticeWords,
  onClose,
}: {
  song: MandarinSong
  onPracticeWords: (words: string[], title: string) => void
  onClose: () => void
}) {
  const store = useStore()
  const { activeId } = useCoupleProfile()
  const pinyinFirst = activeId === 'renita'

  const [songProgress, setSongProgress] = useState(readSongProgress)
  useEffect(() => subscribeSongProgress(setSongProgress), [])

  const [showPinyin, setShowPinyin] = useState(true)
  const [sourceMode, setSourceMode] = useState<'youtube' | 'clear'>('youtube')
  const [slowMode, setSlowMode] = useState(false)
  const [loopLine, setLoopLine] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [activeLineIdx, setActiveLineIdx] = useState(0)
  const [activeTokenIdx, setActiveTokenIdx] = useState(-1)
  const [clearReadingLineIdx, setClearReadingLineIdx] = useState<number | null>(null)
  const [ytStatus, setYtStatus] = useState<'loading' | 'ready' | 'fallback'>('loading')
  const [iosTapHint, setIosTapHint] = useState(false)
  const [selectedToken, setSelectedToken] = useState<{ token: SongToken; line: SongLine } | null>(null)

  const ytMountRef = useRef<HTMLDivElement>(null)
  const ytPlayerRef = useRef<YtPlayerInstance | null>(null)
  const hasEnteredPlayingRef = useRef(false)
  const iosCheckTimerRef = useRef<number | null>(null)
  const lineRefs = useRef<Array<HTMLDivElement | null>>([])
  const loopLineRef = useRef(loopLine)
  loopLineRef.current = loopLine
  const activeLineRef = useRef(activeLineIdx)
  activeLineRef.current = activeLineIdx
  const activeTokenRef = useRef(activeTokenIdx)
  activeTokenRef.current = activeTokenIdx
  const slowModeRef = useRef(slowMode)
  slowModeRef.current = slowMode
  const clearLineStartPerfRef = useRef(0)
  const ytClockRef = useRef<{ ytSec: number; perfMs: number }>({
    ytSec: 0,
    perfMs: 0,
  })

  const ttsRate = slowMode ? -26 : -8

  function clearIosCheckTimer() {
    if (iosCheckTimerRef.current !== null) {
      window.clearTimeout(iosCheckTimerRef.current)
      iosCheckTimerRef.current = null
    }
  }

  useEffect(() => {
    recordSongPlayed(song.id)
    setActiveLineIdx(0)
    setActiveTokenIdx(-1)
    setIosTapHint(false)
    hasEnteredPlayingRef.current = false
    return () => {
      clearIosCheckTimer()
      stopSpeech()
    }
  }, [song.id])

  // Load & mount YouTube IFrame API in FULL SONG mode (zero forced start/end cuts, iOS Safari safe)
  useEffect(() => {
    if (sourceMode !== 'youtube') return
    let cancelled = false
    hasEnteredPlayingRef.current = false
    setIosTapHint(false)
    setYtStatus('loading')

    void loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !ytMountRef.current) return
        ytMountRef.current.innerHTML = ''
        const inner = document.createElement('div')
        ytMountRef.current.appendChild(inner)
        const player = new YT.Player(inner, {
          videoId: song.youtubeId,
          playerVars: buildYouTubePlayerVars(
            typeof window !== 'undefined' ? window.location.origin : undefined,
          ),
          events: {
            onReady: (e) => {
              if (cancelled) return
              ytPlayerRef.current = e.target
              setYtStatus('ready')
            },
            onStateChange: (e) => {
              if (cancelled) return
              // 1 = PLAYING, 2 = PAUSED, 0 = ENDED
              if (e.data === 1) {
                clearIosCheckTimer()
                hasEnteredPlayingRef.current = true
                setIosTapHint(false)
                // iOS Safari safety: ONLY apply playbackRate AFTER player enters PLAYING state
                if (slowModeRef.current) {
                  try {
                    ytPlayerRef.current?.setPlaybackRate(0.75)
                  } catch {
                    /* ignore */
                  }
                }
                setActiveTokenIdx((t) => (t < 0 ? 0 : t))
                setIsPlaying(true)
              } else if (e.data === 2) {
                setIsPlaying(false)
              } else if (e.data === 0) {
                // Song finished naturally — stay paused cleanly (never force chorus cut loop)
                setIsPlaying(false)
                setActiveTokenIdx(-1)
              }
            },
            onError: () => {
              if (cancelled) return
              clearIosCheckTimer()
              setYtStatus('fallback')
              setIsPlaying(false)
            },
          },
        })
        ytPlayerRef.current = player
      })
      .catch(() => {
        if (cancelled) return
        clearIosCheckTimer()
        setYtStatus('fallback')
        setIsPlaying(false)
      })

    return () => {
      cancelled = true
      clearIosCheckTimer()
      hasEnteredPlayingRef.current = false
      try {
        ytPlayerRef.current?.destroy()
      } catch {
        /* ignore destroy errors */
      }
      ytPlayerRef.current = null
    }
  }, [song.youtubeId, sourceMode])

  // Silky 60fps Apple Music Lyrics word-by-word sync across the FULL song (+ optional A–B line loop)
  useEffect(() => {
    if (sourceMode !== 'youtube' || !isPlaying || ytStatus !== 'ready') return
    let rafId = 0
    let lastRawYtSec = -1
    ytClockRef.current = {
      ytSec: 0,
      perfMs: 0,
    }

    const tick = (nowMs: number) => {
      const p = ytPlayerRef.current
      if (!p) return
      let rawSec = lastRawYtSec
      try {
        rawSec = p.getCurrentTime()
      } catch {
        rafId = window.requestAnimationFrame(tick)
        return
      }

      const rate = slowModeRef.current ? 0.75 : 1
      if (Math.abs(rawSec - lastRawYtSec) > 0.015 || ytClockRef.current.perfMs === 0) {
        lastRawYtSec = rawSec
        ytClockRef.current = { ytSec: rawSec, perfMs: nowMs }
      }
      const deltaSec = Math.min(0.45, Math.max(0, (nowMs - ytClockRef.current.perfMs) / 1000)) * rate
      const cur = ytClockRef.current.ytSec + deltaSec

      if (loopLineRef.current) {
        const target = song.lines[activeLineRef.current]
        if (target && (cur >= target.endSec || cur < target.startSec - 0.4)) {
          p.seekTo(target.startSec, true)
          lastRawYtSec = target.startSec
          ytClockRef.current = { ytSec: target.startSec, perfMs: nowMs }
          if (activeTokenRef.current !== 0) setActiveTokenIdx(0)
          rafId = window.requestAnimationFrame(tick)
          return
        }
      }

      const nextLine = activeLineIndexAt(song, cur)
      if (nextLine !== activeLineRef.current) {
        activeLineRef.current = nextLine
        setActiveLineIdx(nextLine)
      }
      const nextTok = activeTokenIndexAt(song.lines[nextLine], cur)
      if (nextTok !== activeTokenRef.current) {
        activeTokenRef.current = nextTok
        setActiveTokenIdx(nextTok)
      }
      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [sourceMode, isPlaying, ytStatus, song])

  // Smooth word-by-word karaoke sweep during `Baca jelas` chorus or per-line speaker playback
  useEffect(() => {
    if (clearReadingLineIdx === null) return
    const line = song.lines[clearReadingLineIdx]
    if (!line) return
    let rafId = 0
    const speechSpeedMultiplier = slowMode ? 0.65 : 1
    const estDur = estimateClearLineDurationSec(line, speechSpeedMultiplier)
    const lineSpan = Math.max(0.25, line.endSec - line.startSec)

    const tick = (nowMs: number) => {
      const elapsedSec = Math.max(0, (nowMs - clearLineStartPerfRef.current) / 1000)
      const ratio = Math.min(1, elapsedSec / estDur)
      const mappedSec = line.startSec + ratio * lineSpan
      const nextTok = activeTokenIndexAt(line, mappedSec)
      if (nextTok !== activeTokenRef.current) {
        activeTokenRef.current = nextTok
        setActiveTokenIdx(nextTok)
      }
      if (ratio < 1) {
        rafId = window.requestAnimationFrame(tick)
      }
    }

    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [clearReadingLineIdx, song, slowMode])

  // Reset active token highlight cleanly when neither track nor line speaker is playing
  useEffect(() => {
    if (!isPlaying && clearReadingLineIdx === null) {
      setActiveTokenIdx(-1)
    }
  }, [isPlaying, clearReadingLineIdx])

  // Smoothly center the active lyric line & proactively prefetch the next 2–3 clear-speech chorus lines
  useEffect(() => {
    const el = lineRefs.current[activeLineIdx]
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
    const nextLines = song.lines
      .slice(activeLineIdx, activeLineIdx + 3)
      .map((l) => ({ text: l.zh, rate: ttsRate }))
    if (nextLines.length > 0) prefetchQueue(nextLines)
  }, [activeLineIdx, song.lines, ttsRate])

  function pauseAllPlayback() {
    clearIosCheckTimer()
    stopSpeech()
    try {
      ytPlayerRef.current?.pauseVideo()
    } catch {
      /* ignore */
    }
    setClearReadingLineIdx(null)
    setActiveTokenIdx(-1)
    setIsPlaying(false)
  }

  function scheduleIosAutoplayCheck() {
    clearIosCheckTimer()
    iosCheckTimerRef.current = window.setTimeout(() => {
      let state = -1
      try {
        state = ytPlayerRef.current?.getPlayerState() ?? -1
      } catch {
        state = -1
      }
      // 1 = PLAYING, 3 = BUFFERING
      if (state !== 1 && state !== 3) {
        setIosTapHint(true)
        setIsPlaying(false)
      }
    }, 900)
  }

  function togglePlaySong() {
    if (isPlaying) {
      pauseAllPlayback()
      return
    }
    if (sourceMode === 'youtube' && ytStatus === 'ready' && ytPlayerRef.current) {
      stopSpeech()
      setClearReadingLineIdx(null)
      setIosTapHint(false)
      try {
        // Play naturally from current position (0:00 full song default); only seek if looping 1 line
        if (loopLine && song.lines[activeLineIdx]) {
          ytPlayerRef.current.seekTo(song.lines[activeLineIdx].startSec, true)
        }
        // NEVER call setPlaybackRate() before PLAYING state on iOS Safari — onStateChange(1) handles it!
        ytPlayerRef.current.playVideo()
        scheduleIosAutoplayCheck()
      } catch {
        setIosTapHint(true)
      }
      return
    }

    // Clear Mandarin speech playback (96kbps Edge Neural TTS — works 100% on iPhone & without YouTube!)
    unlockSpeech()
    setIosTapHint(false)
    setIsPlaying(true)
    const linesToSpeak = loopLine && song.lines[activeLineIdx]
      ? [song.lines[activeLineIdx]]
      : song.lines.slice(activeLineIdx)
    const startOffset = activeLineIdx
    clearLineStartPerfRef.current = performance.now()
    setClearReadingLineIdx(startOffset)
    setActiveTokenIdx(0)
    void speakLines(
      linesToSpeak.map((l) => ({ text: l.zh, rate: ttsRate })),
      {
        group: `song-clear-${song.id}`,
        onLine: (i) => {
          const idx = startOffset + i
          clearLineStartPerfRef.current = performance.now()
          setActiveLineIdx(idx)
          setClearReadingLineIdx(idx)
          setActiveTokenIdx(0)
        },
      },
    ).finally(() => {
      setClearReadingLineIdx(null)
      setActiveTokenIdx(-1)
      setIsPlaying(false)
    })
  }

  function handleJumpToChorus() {
    const chorusIdx = Math.max(0, activeLineIndexAt(song, song.chorusStartSec))
    setActiveLineIdx(chorusIdx)
    if (sourceMode === 'youtube' && ytStatus === 'ready' && ytPlayerRef.current) {
      try {
        ytPlayerRef.current.seekTo(song.chorusStartSec, true)
        ytClockRef.current = { ytSec: song.chorusStartSec, perfMs: performance.now() }
        setActiveTokenIdx(0)
        if (!isPlaying) {
          ytPlayerRef.current.playVideo()
          scheduleIosAutoplayCheck()
        }
      } catch {
        setIosTapHint(true)
      }
    } else if (sourceMode === 'clear') {
      const targetLine = song.lines[chorusIdx]
      if (targetLine) speakClearLine(targetLine, chorusIdx)
    }
  }

  function handleSpeedToggle() {
    const nextSlow = !slowMode
    setSlowMode(nextSlow)
    // iOS Safari safety: only call setPlaybackRate once YouTube player has actually entered PLAYING
    if (sourceMode === 'youtube' && ytStatus === 'ready' && hasEnteredPlayingRef.current && ytPlayerRef.current) {
      try {
        ytPlayerRef.current.setPlaybackRate(nextSlow ? 0.75 : 1)
      } catch {
        /* ignore */
      }
    }
  }

  function handleLineJump(idx: number) {
    setActiveLineIdx(idx)
    const line = song.lines[idx]
    if (!line) return
    if (sourceMode === 'youtube' && ytStatus === 'ready' && ytPlayerRef.current) {
      try {
        ytPlayerRef.current.seekTo(line.startSec, true)
        ytClockRef.current = { ytSec: line.startSec, perfMs: performance.now() }
        setActiveTokenIdx(0)
        if (!isPlaying) {
          ytPlayerRef.current.playVideo()
          scheduleIosAutoplayCheck()
        }
      } catch {
        /* ignore */
      }
    }
  }

  function speakClearLine(line: SongLine, idx: number) {
    unlockSpeech()
    clearIosCheckTimer()
    try {
      ytPlayerRef.current?.pauseVideo()
    } catch {
      /* ignore */
    }
    setIsPlaying(false)
    setActiveLineIdx(idx)
    clearLineStartPerfRef.current = performance.now()
    setClearReadingLineIdx(idx)
    setActiveTokenIdx(0)
    void speak(line.zh, { rate: ttsRate, key: `song-line-${line.id}` }).finally(() => {
      setClearReadingLineIdx((curr) => (curr === idx ? null : curr))
    })
  }

  function handleTapToken(token: SongToken, line: SongLine, idx: number) {
    if (token.learnable === false) return
    pauseAllPlayback()
    setActiveLineIdx(idx)
    setSelectedToken({ token, line })
  }

  function isTokenSaved(zh: string): boolean {
    return Boolean(songProgress.savedWords[zh]) || store.isStarred(zh)
  }

  function toggleSaveSelectedWord() {
    if (!selectedToken) return
    const { token, line } = selectedToken
    const already = isTokenSaved(token.zh)
    if (already) {
      removeSongWordEntry(token.zh)
      if (store.isStarred(token.zh)) store.toggleStar(token.zh, 0)
      return
    }
    registerVocab(
      { zh: token.zh, pinyin: token.pinyin, en: token.meaningId, pos: '', note: token.contextNote },
      { zh: line.zh, pinyin: line.pinyin, en: line.translationId },
      { id: token.meaningId, en: token.meaningEn },
    )
    saveSongWordEntry({
      zh: token.zh,
      pinyin: token.pinyin,
      meaningId: token.meaningId,
      meaningEn: token.meaningEn,
      songId: song.id,
      contextNote: token.contextNote,
      lineZh: line.zh,
      lineEn: line.translationId,
    })
    if (!store.isStarred(token.zh)) store.toggleStar(token.zh, 0)
    store.encounterWord(token.zh, 0)
  }

  const recallCandidates = useMemo(
    () => pickSongRecallWords(song, songProgress.savedWords, 6),
    [song, songProgress.savedWords],
  )

  function handlePracticeSongWords() {
    pauseAllPlayback()
    for (const { token, line } of recallCandidates) {
      registerVocab(
        { zh: token.zh, pinyin: token.pinyin, en: token.meaningId, pos: '', note: token.contextNote },
        { zh: line.zh, pinyin: line.pinyin, en: line.translationId },
        { id: token.meaningId, en: token.meaningEn },
      )
      store.encounterWord(token.zh, 0)
    }
    recordSongRecallStarted(song.id)
    onPracticeWords(
      recallCandidates.map((c) => c.token.zh),
      song.titleZh,
    )
  }

  return (
    <div className="overlay song-overlay" role="dialog" aria-modal="true" aria-label={song.titleZh}>
      <header className="song-head">
        <button type="button" className="focus-icon" aria-label="Tutup lagu" onClick={onClose}>
          <CloseIcon size={20} />
        </button>
        <div className="song-head-title-wrap">
          <span className="song-head-title" lang="zh-CN">
            {song.titleZh}
          </span>
          <span className="song-head-sub">{song.artist}</span>
        </div>
        <button
          type="button"
          className={`song-pinyin-toggle${showPinyin ? ' is-on' : ''}`}
          aria-pressed={showPinyin}
          onClick={() => setShowPinyin((v) => !v)}
        >
          Pinyin
        </button>
      </header>
      <AudioNoticeInline />

      <section className="song-player-deck" aria-label="Pemutar lagu penuh">
        <div className="song-player-inner">
          <div className="song-mode-row">
            <div className="song-source-tabs" role="tablist" aria-label="Sumber audio">
              <button
                type="button"
                role="tab"
                aria-selected={sourceMode === 'youtube'}
                className={sourceMode === 'youtube' ? 'is-on' : ''}
                onClick={() => {
                  pauseAllPlayback()
                  setSourceMode('youtube')
                }}
              >
                Lagu asli
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sourceMode === 'clear'}
                className={sourceMode === 'clear' ? 'is-on' : ''}
                onClick={() => {
                  unlockSpeech()
                  pauseAllPlayback()
                  setSourceMode('clear')
                }}
              >
                Baca jelas
              </button>
            </div>
            <div className="song-mode-right">
              <a
                href={`https://www.youtube.com/watch?v=${song.youtubeId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="song-yt-ext-link"
              >
                Buka di YouTube ↗
              </a>
              <span className="song-row-level">{song.level}</span>
            </div>
          </div>

          <div className={`song-yt-shell${sourceMode !== 'youtube' ? ' is-hidden' : ''}`}>
            <div ref={ytMountRef} className="song-yt-mount" />
          </div>

          {iosTapHint && sourceMode === 'youtube' && (
            <p className="song-ios-hint" role="status">
              Ketuk tombol ▶ pada video di atas 1× untuk menyalakan suara di iPhone
            </p>
          )}

          {ytStatus === 'fallback' && sourceMode === 'youtube' && (
            <div className="song-yt-fallback-bar" role="status">
              <span>YouTube tidak terjangkau di jaringan ini.</span>
              <button
                type="button"
                className="song-fallback-switch-btn"
                onClick={() => {
                  unlockSpeech()
                  setSourceMode('clear')
                }}
              >
                Putar Baca jelas (TTS)
              </button>
            </div>
          )}

          <div className="song-controls-row">
            <button type="button" className="song-play-btn" onClick={togglePlaySong}>
              {isPlaying ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
              <span>{isPlaying ? 'Jeda' : 'Putar'}</span>
            </button>
            <button
              type="button"
              className="song-ctrl-btn"
              onClick={handleJumpToChorus}
            >
              Lompat ke Reff
            </button>
            <button
              type="button"
              className={`song-ctrl-btn${slowMode ? ' is-on' : ''}`}
              aria-pressed={slowMode}
              onClick={handleSpeedToggle}
            >
              {slowMode ? '0.75×' : '1.0×'}
            </button>
            <button
              type="button"
              className={`song-ctrl-btn${loopLine ? ' is-on' : ''}`}
              aria-pressed={loopLine}
              onClick={() => setLoopLine((v) => !v)}
            >
              Ulang 1 baris
            </button>
          </div>
        </div>
      </section>

      <main className="song-body">
        <p className="song-lyrics-hint">
          Lagu penuh · Ketuk kata mana saja untuk melihat arti & simpan ke Kata Saya.
        </p>

        <div className="song-lyrics-stream" aria-label="Lirik sinkron">
          {song.lines.map((line, idx) => {
            const active = idx === activeLineIdx
            const karaokeLive = active && (isPlaying || clearReadingLineIdx === idx) && activeTokenIdx >= 0
            return (
              <div key={line.id}>
                {line.section && (
                  <div className="song-section-divider" aria-label={`Bagian ${line.section}`}>
                    <span>{line.section}</span>
                  </div>
                )}
                <div
                  ref={(el) => {
                    lineRefs.current[idx] = el
                  }}
                  className={`song-lyric-line${active ? ' is-active' : ''}`}
                >
                <div className="song-lyric-top">
                  <div className="song-tokens-wrap">
                    {line.tokens.map((tok, ti) => {
                      const sungCls = karaokeLive
                        ? ti === activeTokenIdx
                          ? ' is-sung-now'
                          : ti < activeTokenIdx
                            ? ' is-sung-past'
                            : ' is-sung-upcoming'
                        : ''
                      return tok.learnable === false ? (
                        <span key={`${line.id}-t-${ti}`} className={`song-token-static${sungCls}`}>
                          {tok.zh}
                        </span>
                      ) : (
                        <button
                          key={`${line.id}-t-${ti}`}
                          type="button"
                          className={`song-token-btn${pinyinFirst ? ' is-pinyin-first' : ''}${active ? ' is-active-chunk' : ''}${sungCls}${selectedToken?.token.zh === tok.zh && selectedToken?.line.id === line.id ? ' is-selected' : ''}${isTokenSaved(tok.zh) ? ' is-saved' : ''}`}
                          onClick={() => handleTapToken(tok, line, idx)}
                        >
                          {showPinyin && <span className="song-token-py">{tok.pinyin}</span>}
                          <span className="song-token-zh" lang="zh-CN">
                            {tok.zh}
                          </span>
                          {active && <span className="song-token-gloss">{shortChunkGloss(tok)}</span>}
                        </button>
                      )
                    })}
                  </div>
                  <button
                    type="button"
                    className="song-line-speak-btn"
                    aria-label={`Dengar baris ${idx + 1} secara jelas`}
                    title="Dengar pelafalan jelas"
                    onClick={() => speakClearLine(line, idx)}
                  >
                    <VolumeIcon size={16} />
                  </button>
                </div>
                <p className="song-lyric-tr" onClick={() => handleLineJump(idx)}>
                  {line.translationId}
                </p>
                </div>
              </div>
            )
          })}
        </div>
      </main>

      <footer className="song-footer">
        <button type="button" className="scene-primary-btn" onClick={handlePracticeSongWords}>
          Latih {recallCandidates.length} Kata Lagu Ini
        </button>
      </footer>

      {/* Contextual Word Bottom Sheet */}
      {selectedToken && (
        <div
          className="song-sheet-scrim"
          role="presentation"
          onClick={() => setSelectedToken(null)}
        >
          <div
            className="song-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={`Arti ${selectedToken.token.zh}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="song-sheet-handle" aria-hidden="true" />
            <div className="song-sheet-top">
              <div className="song-sheet-word">
                <span className="song-sheet-zh" lang="zh-CN">
                  {selectedToken.token.zh}
                </span>
                <span className="song-sheet-py">{selectedToken.token.pinyin}</span>
                {selectedToken.token.hskTag && (
                  <span className="song-sheet-tag">{selectedToken.token.hskTag}</span>
                )}
              </div>
              <button
                type="button"
                className="scene-mini-audio-btn"
                onClick={() => {
                  unlockSpeech()
                  void speak(selectedToken.token.zh, { rate: -15, key: `song-tok-${selectedToken.token.zh}` })
                }}
              >
                <VolumeIcon size={15} />
                <span>Dengar nada asli</span>
              </button>
            </div>

            <div className="song-sheet-meanings">
              <p className="song-sheet-id">{selectedToken.token.meaningId}</p>
              <p className="song-sheet-en">{selectedToken.token.meaningEn}</p>
            </div>

            <p className="song-sheet-context">
              <strong>Kenapa dipakai di sini</strong>
              {selectedToken.token.contextNote}
            </p>

            <div className="song-sheet-actions">
              <button
                type="button"
                className={isTokenSaved(selectedToken.token.zh) ? 'scene-secondary-btn' : 'scene-primary-btn'}
                onClick={toggleSaveSelectedWord}
              >
                <StarIcon size={16} filled={isTokenSaved(selectedToken.token.zh)} />
                <span>
                  {isTokenSaved(selectedToken.token.zh)
                    ? 'Tersimpan di Kata Saya'
                    : 'Simpan ke Kata Saya'}
                </span>
              </button>
              <button
                type="button"
                className="scene-secondary-btn"
                style={{ width: 'auto', paddingInline: 16 }}
                onClick={() => setSelectedToken(null)}
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
