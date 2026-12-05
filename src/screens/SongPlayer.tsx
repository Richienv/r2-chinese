import { useEffect, useMemo, useRef, useState } from 'react'
import { AudioNoticeInline } from '../components/AudioStatus'
import { CloseIcon, PauseIcon, PlayIcon, StarIcon, VolumeIcon } from '../components/Icons'
import { StrokeWord } from '../components/StrokeWord'
import {
  resolveLessonKind,
  resolveLessonPlayback,
  type MandarinSong,
  type MediaLesson,
  type SongLine,
  type SongToken,
} from '../data/songs/index.ts'
import { registerVocab } from '../lib/content'
import { useCoupleProfile } from '../lib/coupleProfile'
import { loadLocalVideoBlobUrl } from '../lib/mediaLessons'
import { formatMediaTime } from '../lib/mediaUrl'
import {
  activeLineIndexAt,
  activeTokenIndexAt,
  addImmersionStudySeconds,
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
  getDuration?: () => number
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

function isRichieHighlightToken(tok: SongToken): boolean {
  const tag = (tok.hskTag || '').toUpperCase()
  return tag === 'HSK 4' || tag === 'HSK 5' || tag === 'HSK 6' || tag === 'SLANG'
}

export function ImmersionPlayer({
  song,
  onPracticeWords,
  onClose,
}: {
  song: MediaLesson
  onPracticeWords: (words: string[], title: string) => void
  onClose: () => void
}) {
  const store = useStore()
  const { activeId } = useCoupleProfile()
  const pinyinFirst = activeId === 'renita'
  const isRichie = activeId === 'richie'

  const playback = useMemo(() => resolveLessonPlayback(song), [song])
  const lessonKind = useMemo(() => resolveLessonKind(song), [song])
  const hasYouTube = playback.type === 'youtube' && Boolean(playback.youtubeId)
  const hasHtmlVideo = playback.type === 'video'

  const [songProgress, setSongProgress] = useState(readSongProgress)
  useEffect(() => subscribeSongProgress(setSongProgress), [])

  const [showPinyin, setShowPinyin] = useState(true)
  const [showMeaning, setShowMeaning] = useState(true)
  const [sourceMode, setSourceMode] = useState<'native' | 'clear'>(
    playback.type === 'tts_story' ? 'clear' : 'native',
  )
  const [slowMode, setSlowMode] = useState(false)
  const [loopLine, setLoopLine] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentSec, setCurrentSec] = useState(0)
  const [activeLineIdx, setActiveLineIdx] = useState(0)
  const [activeTokenIdx, setActiveTokenIdx] = useState(-1)
  const [activeChapterId, setActiveChapterId] = useState<string | null>(null)
  const [clearReadingLineIdx, setClearReadingLineIdx] = useState<number | null>(null)
  const [ytStatus, setYtStatus] = useState<'loading' | 'ready' | 'fallback'>('loading')
  const [iosTapHint, setIosTapHint] = useState(false)
  const [resolvedVideoSrc, setResolvedVideoSrc] = useState<string>('')
  const [selectedToken, setSelectedToken] = useState<{ token: SongToken; line: SongLine; lineIdx: number } | null>(null)
  const [popoverTab, setPopoverTab] = useState<'info' | 'stroke'>('info')
  const [autoResumeOnClose, setAutoResumeOnClose] = useState(true)

  const ytMountRef = useRef<HTMLDivElement>(null)
  const ytPlayerRef = useRef<YtPlayerInstance | null>(null)
  const videoElRef = useRef<HTMLVideoElement | null>(null)
  const hasEnteredPlayingRef = useRef(false)
  const wasPlayingBeforeTapRef = useRef(false)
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
  const ytClockRef = useRef<{ ytSec: number; perfMs: number }>({ ytSec: 0, perfMs: 0 })

  const ttsRate = slowMode ? -26 : -8
  const totalDurationSec = useMemo(() => {
    const lastLineEnd = song.lines[song.lines.length - 1]?.endSec ?? 0
    return Math.max(song.durationSec ?? 0, Math.ceil(lastLineEnd), 1)
  }, [song])

  function clearIosCheckTimer() {
    if (iosCheckTimerRef.current !== null) {
      window.clearTimeout(iosCheckTimerRef.current)
      iosCheckTimerRef.current = null
    }
  }

  // Track real active immersion study seconds quietly every 5s into daily goal strip
  useEffect(() => {
    if (!isPlaying && clearReadingLineIdx === null) return
    const timer = window.setInterval(() => {
      addImmersionStudySeconds(5)
    }, 5000)
    return () => window.clearInterval(timer)
  }, [isPlaying, clearReadingLineIdx])

  // Reset state on lesson switch
  useEffect(() => {
    recordSongPlayed(song.id)
    setActiveLineIdx(0)
    setActiveTokenIdx(-1)
    setCurrentSec(0)
    setActiveChapterId(song.chapters?.[0]?.id ?? null)
    setSourceMode(playback.type === 'tts_story' ? 'clear' : 'native')
    setIosTapHint(false)
    setSelectedToken(null)
    hasEnteredPlayingRef.current = false
    return () => {
      clearIosCheckTimer()
      stopSpeech()
    }
  }, [song.id, playback.type, song.chapters])

  // Resolve HTML5 video source (cloud URL OR local IndexedDB blob URL!)
  useEffect(() => {
    if (playback.type !== 'video') {
      setResolvedVideoSrc('')
      return
    }
    let revokedUrl: string | null = null
    let cancelled = false
    if (playback.videoUrl && /^https?:\/\//i.test(playback.videoUrl)) {
      setResolvedVideoSrc(playback.videoUrl)
      return
    }
    if (playback.localBlobId) {
      void loadLocalVideoBlobUrl(playback.localBlobId).then((url) => {
        if (cancelled) {
          if (url) URL.revokeObjectURL(url)
          return
        }
        if (url) {
          revokedUrl = url
          setResolvedVideoSrc(url)
        } else {
          // Local blob not on this device -> gracefully switch to Clear Speech TTS mode
          setSourceMode('clear')
        }
      })
    } else {
      setSourceMode('clear')
    }
    return () => {
      cancelled = true
      if (revokedUrl) URL.revokeObjectURL(revokedUrl)
    }
  }, [playback])

  // Mount YouTube IFrame API (iOS Safari safe, full-length playback, zero forced cuts)
  useEffect(() => {
    if (sourceMode !== 'native' || playback.type !== 'youtube' || !playback.youtubeId) return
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
          videoId: playback.youtubeId,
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
              if (e.data === 1) {
                clearIosCheckTimer()
                hasEnteredPlayingRef.current = true
                setIosTapHint(false)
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
        /* ignore */
      }
      ytPlayerRef.current = null
    }
  }, [playback, sourceMode])

  // 60fps silky word-by-word karaoke sync for YouTube IFrame & HTML5 <video>
  useEffect(() => {
    if (sourceMode !== 'native' || !isPlaying) return
    if (playback.type === 'youtube' && ytStatus !== 'ready') return
    if (playback.type === 'video' && !videoElRef.current) return

    let rafId = 0
    let lastRawSec = -1
    let lastClockPaintMs = 0
    ytClockRef.current = { ytSec: 0, perfMs: 0 }

    const tick = (nowMs: number) => {
      let cur = 0
      try {
        if (playback.type === 'youtube') {
          const p = ytPlayerRef.current
          if (!p) return
          const raw = p.getCurrentTime()
          if (Number.isFinite(raw)) {
            if (Math.abs(raw - lastRawSec) > 0.004 || ytClockRef.current.perfMs === 0) {
              lastRawSec = raw
              ytClockRef.current = { ytSec: raw, perfMs: nowMs }
            }
            const rate = slowModeRef.current ? 0.75 : 1
            const driftSec = Math.min(0.32, Math.max(0, ((nowMs - ytClockRef.current.perfMs) / 1000) * rate))
            cur = ytClockRef.current.ytSec + driftSec
          }
        } else if (playback.type === 'video' && videoElRef.current) {
          cur = videoElRef.current.currentTime
        }

        if (Number.isFinite(cur)) {
          if (nowMs - lastClockPaintMs > 220) {
            lastClockPaintMs = nowMs
            setCurrentSec(cur)
          }

          if (loopLineRef.current) {
            const line = song.lines[activeLineRef.current]
            if (line) {
              if (cur >= line.endSec - 0.06) {
                if (playback.type === 'youtube') ytPlayerRef.current?.seekTo(line.startSec, true)
                else if (videoElRef.current) videoElRef.current.currentTime = line.startSec
                ytClockRef.current = { ytSec: line.startSec, perfMs: nowMs }
                lastRawSec = line.startSec
                if (activeTokenRef.current !== 0) {
                  activeTokenRef.current = 0
                  setActiveTokenIdx(0)
                }
              } else {
                const tokIdx = activeTokenIndexAt(line, cur)
                if (tokIdx !== activeTokenRef.current) {
                  activeTokenRef.current = tokIdx
                  setActiveTokenIdx(tokIdx)
                }
              }
            }
          } else {
            const nextIdx = activeLineIndexAt(song, cur)
            if (nextIdx !== activeLineRef.current) {
              activeLineRef.current = nextIdx
              setActiveLineIdx(nextIdx)
            }
            const activeLine = song.lines[nextIdx]
            const nextTok = activeTokenIndexAt(activeLine, cur)
            if (nextTok !== activeTokenRef.current) {
              activeTokenRef.current = nextTok
              setActiveTokenIdx(nextTok)
            }
          }
        }
      } catch {
        /* ignore transient player read error */
      }
      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [sourceMode, playback.type, isPlaying, ytStatus, song])

  // Smooth word-by-word karaoke sweep during Clear Speech (`Suara Jelas / Tanpa VPN`) TTS playback
  useEffect(() => {
    if (clearReadingLineIdx === null) return
    const line = song.lines[clearReadingLineIdx]
    if (!line || line.tokens.length === 0) return

    clearLineStartPerfRef.current = performance.now()
    activeTokenRef.current = 0
    setActiveTokenIdx(0)
    setCurrentSec(line.startSec)

    const rateMultiplier = slowModeRef.current ? 0.78 : 0.94
    const estDurSec = estimateClearLineDurationSec(line, rateMultiplier)
    const lineSpanSec = Math.max(0.25, line.endSec - line.startSec)
    let rafId = 0

    const tick = (nowMs: number) => {
      const elapsedSec = Math.max(0, (nowMs - clearLineStartPerfRef.current) / 1000)
      const progress = Math.min(0.995, elapsedSec / estDurSec)
      const virtualSec = line.startSec + progress * lineSpanSec
      const nextTok = activeTokenIndexAt(line, virtualSec)
      if (nextTok !== activeTokenRef.current) {
        activeTokenRef.current = nextTok
        setActiveTokenIdx(nextTok)
      }
      if (progress < 0.995) {
        rafId = window.requestAnimationFrame(tick)
      }
    }

    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [clearReadingLineIdx, song, slowMode])

  // Smooth auto-scroll keeping active line comfortably centered in warm paper stream
  useEffect(() => {
    const el = lineRefs.current[activeLineIdx]
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [activeLineIdx])

  // Sync active chapter highlight
  useEffect(() => {
    if (!song.chapters?.length) return
    const match = song.chapters.find((c) => currentSec >= c.startSec - 0.2 && currentSec <= c.endSec + 0.2)
    if (match && match.id !== activeChapterId) {
      setActiveChapterId(match.id)
    }
  }, [currentSec, song.chapters, activeChapterId])

  // Prefetch next clear-speech lines in background when using Clear Speech mode
  useEffect(() => {
    if (sourceMode !== 'clear') return
    prefetchQueue(
      song.lines.slice(0, 6).map((l) => ({ text: l.zh, rate: ttsRate })),
      { rate: ttsRate },
    )
  }, [sourceMode, song.id, song.lines, ttsRate])

  function pauseAllPlayback() {
    clearIosCheckTimer()
    stopSpeech()
    setClearReadingLineIdx(null)
    if (playback.type === 'youtube') {
      try {
        ytPlayerRef.current?.pauseVideo()
      } catch {
        /* ignore */
      }
    } else if (playback.type === 'video' && videoElRef.current) {
      try {
        videoElRef.current.pause()
      } catch {
        /* ignore */
      }
    }
    setIsPlaying(false)
  }

  function startPlaybackFromLine(startIdx: number) {
    if (sourceMode === 'clear' || playback.type === 'tts_story') {
      unlockSpeech()
      stopSpeech()
      setIsPlaying(true)
      const queue = song.lines.slice(startIdx)
      if (loopLineRef.current && queue[0]) {
        const line = queue[0]
        setActiveLineIdx(startIdx)
        setClearReadingLineIdx(startIdx)
        void speak(line.zh, { rate: ttsRate, key: `imm-${song.id}-${line.id}` }).finally(() => {
          setClearReadingLineIdx((cur) => (cur === startIdx ? null : cur))
          setIsPlaying(false)
        })
        return
      }
      void speakLines(
        queue.map((l) => ({ text: l.zh, rate: ttsRate })),
        {
          rate: ttsRate,
          group: `imm-${song.id}`,
          onLine: (relIdx) => {
            const absIdx = startIdx + relIdx
            setActiveLineIdx(absIdx)
            setClearReadingLineIdx(absIdx)
          },
        },
      ).finally(() => {
        setIsPlaying(false)
        setClearReadingLineIdx(null)
        setActiveTokenIdx(-1)
      })
      return
    }

    const targetSec = song.lines[startIdx]?.startSec ?? 0
    if (playback.type === 'video' && videoElRef.current) {
      const v = videoElRef.current
      v.playbackRate = slowModeRef.current ? 0.75 : 1
      if (Math.abs(v.currentTime - targetSec) > 0.35) v.currentTime = targetSec
      void v.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false))
      return
    }

    if (playback.type === 'youtube' && ytPlayerRef.current && ytStatus === 'ready') {
      try {
        if (startIdx > 0 || Math.abs(currentSec - targetSec) > 1.2) {
          ytPlayerRef.current.seekTo(targetSec, true)
        }
        ytPlayerRef.current.playVideo()
        setIsPlaying(true)
        if (!hasEnteredPlayingRef.current) {
          clearIosCheckTimer()
          iosCheckTimerRef.current = window.setTimeout(() => {
            try {
              const st = ytPlayerRef.current?.getPlayerState()
              if (st !== 1 && st !== 3) {
                setIosTapHint(true)
                setIsPlaying(false)
              }
            } catch {
              /* ignore */
            }
          }, 950)
        }
      } catch {
        setSourceMode('clear')
      }
    }
  }

  function togglePlay() {
    if (isPlaying || clearReadingLineIdx !== null) {
      pauseAllPlayback()
      return
    }
    startPlaybackFromLine(activeLineIdx)
  }

  function handleJumpToLine(idx: number) {
    const line = song.lines[idx]
    if (!line) return
    setActiveLineIdx(idx)
    setActiveTokenIdx(0)
    setCurrentSec(line.startSec)

    if (sourceMode === 'clear' || playback.type === 'tts_story') {
      speakClearLine(line, idx)
      return
    }
    if (playback.type === 'video' && videoElRef.current) {
      videoElRef.current.currentTime = line.startSec
      videoElRef.current.playbackRate = slowModeRef.current ? 0.75 : 1
      void videoElRef.current.play().then(() => setIsPlaying(true)).catch(() => {})
      return
    }
    if (playback.type === 'youtube' && ytPlayerRef.current && ytStatus === 'ready') {
      try {
        ytPlayerRef.current.seekTo(line.startSec, true)
        ytPlayerRef.current.playVideo()
        setIsPlaying(true)
      } catch {
        speakClearLine(line, idx)
      }
    } else {
      speakClearLine(line, idx)
    }
  }

  function handleJumpToChapter(chapterId: string, startSec: number) {
    setActiveChapterId(chapterId)
    const idx = activeLineIndexAt(song, startSec + 0.05)
    handleJumpToLine(idx)
  }

  function handleJumpToChorus() {
    const idx = activeLineIndexAt(song, song.chorusStartSec + 0.05)
    handleJumpToLine(idx)
  }

  function speakClearLine(line: SongLine, idx: number) {
    unlockSpeech()
    pauseAllPlayback()
    setActiveLineIdx(idx)
    setClearReadingLineIdx(idx)
    void speak(line.zh, { rate: ttsRate, key: `imm-${song.id}-${line.id}` }).finally(() => {
      setClearReadingLineIdx((cur) => (cur === idx ? null : cur))
    })
  }

  function handleSpeedToggle() {
    const nextSlow = !slowMode
    setSlowMode(nextSlow)
    if (playback.type === 'video' && videoElRef.current) {
      videoElRef.current.playbackRate = nextSlow ? 0.75 : 1
    } else if (playback.type === 'youtube' && ytPlayerRef.current && ytStatus === 'ready' && hasEnteredPlayingRef.current) {
      try {
        ytPlayerRef.current.setPlaybackRate(nextSlow ? 0.75 : 1)
      } catch {
        /* ignore */
      }
    }
  }

  function handleTapToken(token: SongToken, line: SongLine, lineIdx: number) {
    if (token.learnable === false) return
    wasPlayingBeforeTapRef.current = isPlaying
    pauseAllPlayback()
    setActiveLineIdx(lineIdx)
    setPopoverTab('info')
    setSelectedToken({ token, line, lineIdx })
    unlockSpeech()
    void speak(token.zh, { rate: -12, key: `song-tok-${token.zh}` })
  }

  function handleClosePopover() {
    const shouldResume = autoResumeOnClose && wasPlayingBeforeTapRef.current
    const resumeIdx = selectedToken?.lineIdx ?? activeLineIdx
    setSelectedToken(null)
    wasPlayingBeforeTapRef.current = false
    if (shouldResume) {
      startPlaybackFromLine(resumeIdx)
    }
  }

  useEffect(() => {
    if (!selectedToken) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        handleClosePopover()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [selectedToken, autoResumeOnClose, activeLineIdx])

  function handleRepeatPopoverLine() {
    if (!selectedToken) return
    const targetIdx = selectedToken.lineIdx
    setSelectedToken(null)
    wasPlayingBeforeTapRef.current = false
    setLoopLine(true)
    handleJumpToLine(targetIdx)
  }

  function isTokenSaved(zh: string): boolean {
    return Boolean(songProgress.savedWords[zh]) || store.starred.includes(zh)
  }

  function toggleSaveSelectedWord() {
    if (!selectedToken) return
    const { token, line } = selectedToken
    const already = isTokenSaved(token.zh)
    if (already) {
      removeSongWordEntry(token.zh)
      if (store.starred.includes(token.zh)) store.toggleStar(token.zh, 0)
      return
    }
    registerVocab(
      { zh: token.zh, pinyin: token.pinyin, en: token.meaningId, pos: '', note: token.contextNote },
      { zh: line.zh, pinyin: line.pinyin, en: line.translationId },
      { id: token.meaningId, en: token.meaningEn },
    )
    store.encounterWord(token.zh, 0)
    if (!store.starred.includes(token.zh)) store.toggleStar(token.zh, 0)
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
  }

  const recallCandidates = useMemo(
    () => pickSongRecallWords(song, songProgress.savedWords, 5),
    [song, songProgress.savedWords],
  )

  function handlePracticeWords() {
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

  const isVerticalVideo = playback.type === 'video' && playback.aspectRatio === '9:16'
  const showClearStage = sourceMode === 'clear' || playback.type === 'tts_story'

  return (
    <div className="overlay song-overlay imm-player-shell" role="dialog" aria-modal="true" aria-label={song.titleZh}>
      <header className="song-head">
        <button type="button" className="focus-icon" aria-label="Kembali ke Immersion Lab" onClick={onClose}>
          <CloseIcon size={20} />
        </button>
        <div className="song-head-title-wrap">
          <span className="song-head-title" lang="zh-CN">
            {song.titleZh}
          </span>
          <span className="song-head-sub">
            {song.creatorName || song.artist} · {song.level}
          </span>
        </div>
        {hasYouTube ? (
          <a
            href={`https://www.youtube.com/watch?v=${playback.youtubeId}`}
            target="_blank"
            rel="noopener noreferrer"
            className="song-yt-ext-link"
            aria-label="Buka video di YouTube"
          >
            Buka di YouTube ↗
          </a>
        ) : (
          <span className="song-row-level">{song.tagLabel}</span>
        )}
      </header>
      <AudioNoticeInline />

      {/* TOP 45% MEDIA STAGE + SLEEK EDITORIAL CONTROL BAR */}
      <section className="song-player-deck imm-media-deck" aria-label="Pemutar video dan audio">
        <div className="song-player-inner">
          {/* Native YouTube stage */}
          {hasYouTube && (
            <div className={`song-yt-shell${showClearStage ? ' is-hidden' : ''}`}>
              <div ref={ytMountRef} className="song-yt-mount" />
            </div>
          )}

          {/* Native HTML5 Video stage (XHS / Uploaded MP4/MOV — controlled height for 9:16!) */}
          {hasHtmlVideo && !showClearStage && (
            <div className={`imm-video-shell${isVerticalVideo ? ' is-vertical' : ''}`}>
              {resolvedVideoSrc ? (
                <video
                  ref={videoElRef}
                  src={resolvedVideoSrc}
                  poster={playback.posterUrl}
                  playsInline
                  preload="metadata"
                  className="imm-html-video"
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => {
                    setIsPlaying(false)
                    setActiveTokenIdx(-1)
                  }}
                  onClick={togglePlay}
                />
              ) : (
                <div className="imm-video-loading">Memuat berkas video…</div>
              )}
            </div>
          )}

          {/* Warm Editorial Clear-Speech Stage (0% VPN China mode & Curated Clips) */}
          {showClearStage && (
            <div className="imm-audio-stage">
              <div className="imm-audio-stage-meta">
                <span className="imm-stage-badge">
                  {playback.type === 'tts_story'
                    ? playback.sceneBadge || song.tagLabel
                    : 'Mode Suara Jelas · Tanpa VPN'}
                </span>
                {playback.type === 'tts_story' && playback.locationLabel && (
                  <span className="imm-stage-loc">{playback.locationLabel}</span>
                )}
              </div>
              <div className="imm-audio-stage-line" lang="zh-CN">
                {song.lines[activeLineIdx]?.zh || song.titleZh}
              </div>
              <div className="imm-audio-stage-sub">
                {song.lines[activeLineIdx]?.translationId || song.blurbId}
              </div>
            </div>
          )}

          {iosTapHint && hasYouTube && !showClearStage && (
            <p className="song-ios-hint" role="status">
              Ketuk tombol ▶ pada video di atas 1× untuk menyalakan suara di iPhone
            </p>
          )}

          {ytStatus === 'fallback' && hasYouTube && !showClearStage && (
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
                Pindah ke Suara Jelas (Tanpa VPN)
              </button>
            </div>
          )}

          {/* Sleek Lilu-Style Control Bar */}
          <div className="imm-control-bar">
            <button type="button" className="song-play-btn imm-play-pill" onClick={togglePlay}>
              {isPlaying || clearReadingLineIdx !== null ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
              <span className="imm-time-readout">
                {formatMediaTime(currentSec)} / {formatMediaTime(totalDurationSec)}
              </span>
            </button>

            <div className="imm-control-pills">
              <button
                type="button"
                className={`imm-ctrl-chip${slowMode ? ' is-on' : ''}`}
                aria-pressed={slowMode}
                title="Kecepatan putar"
                onClick={handleSpeedToggle}
              >
                {slowMode ? '0.75×' : '1×'}
              </button>

              <button
                type="button"
                className={`imm-ctrl-chip${loopLine ? ' is-on' : ''}`}
                aria-pressed={loopLine}
                aria-label="Ulangi kalimat aktif"
                title="Ulangi kalimat aktif"
                onClick={() => setLoopLine((v) => !v)}
              >
                ↻ Ulang
              </button>

              <button
                type="button"
                className={`imm-ctrl-chip${showPinyin ? ' is-on' : ''}`}
                aria-pressed={showPinyin}
                aria-label="Tampilkan atau sembunyikan Pinyin"
                title="Pinyin"
                onClick={() => setShowPinyin((v) => !v)}
              >
                拼
              </button>

              <button
                type="button"
                className={`imm-ctrl-chip${showMeaning ? ' is-on' : ''}`}
                aria-pressed={showMeaning}
                aria-label="Tampilkan atau sembunyikan terjemahan Indonesia"
                title="Arti Indonesia"
                onClick={() => setShowMeaning((v) => !v)}
              >
                ID
              </button>

              {(hasYouTube || hasHtmlVideo) && (
                <div className="song-source-tabs imm-inline-source-tabs" role="tablist" aria-label="Sumber audio">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sourceMode === 'native'}
                    className={sourceMode === 'native' ? 'is-on' : ''}
                    onClick={() => {
                      pauseAllPlayback()
                      setSourceMode('native')
                    }}
                  >
                    {lessonKind === 'song' ? 'Lagu asli' : 'Video asli'}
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
                    {lessonKind === 'song' ? 'Baca jelas' : 'Suara Jelas'}
                  </button>
                </div>
              )}

              {lessonKind === 'song' && (
                <button type="button" className="imm-ctrl-chip" onClick={handleJumpToChorus}>
                  Lompat ke Reff
                </button>
              )}
            </div>
          </div>

          {/* Chapter selector for long videos (>90s) */}
          {song.chapters && song.chapters.length > 1 && (
            <div className="imm-chapter-row" role="tablist" aria-label="Pilih segmen video">
              {song.chapters.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  role="tab"
                  aria-selected={activeChapterId === ch.id}
                  className={`imm-chapter-pill${activeChapterId === ch.id ? ' is-on' : ''}`}
                  onClick={() => handleJumpToChapter(ch.id, ch.startSec)}
                >
                  {ch.titleId} · {formatMediaTime(ch.startSec)}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* BOTTOM 55% WARM PAPER (#F8F5EE) INTERACTIVE TRANSCRIPT */}
      <main className="song-body imm-paper-body">
        <p className="song-lyrics-hint">
          Ketuk kata mana saja untuk melihat arti, HSK, urutan goresan &amp; simpan ke FSRS.
        </p>

        <div className="song-lyrics-stream" aria-label="Transkrip interaktif sinkron">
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
                  className={`song-lyric-line imm-paper-line${active ? ' is-active' : ''}`}
                >
                  {line.speaker && <span className="imm-speaker-tag">{line.speaker}</span>}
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
                        const richieFocusCls = isRichie && isRichieHighlightToken(tok) ? ' is-richie-focus' : ''
                        return tok.learnable === false ? (
                          <span key={`${line.id}-t-${ti}`} className={`song-token-static${sungCls}`}>
                            {tok.zh}
                          </span>
                        ) : (
                          <button
                            key={`${line.id}-t-${ti}`}
                            type="button"
                            className={`song-token-btn imm-token-btn${pinyinFirst ? ' is-pinyin-first' : ''}${active ? ' is-active-chunk' : ''}${sungCls}${richieFocusCls}${selectedToken?.token.zh === tok.zh && selectedToken?.line.id === line.id ? ' is-selected' : ''}${isTokenSaved(tok.zh) ? ' is-saved' : ''}`}
                            onClick={() => handleTapToken(tok, line, idx)}
                          >
                            {showPinyin && <span className="song-token-py">{tok.pinyin}</span>}
                            <span className="song-token-zh" lang="zh-CN">
                              {tok.zh}
                            </span>
                            {active && showMeaning && (
                              <span className="song-token-gloss">{shortChunkGloss(tok)}</span>
                            )}
                          </button>
                        )
                      })}
                    </div>
                    <button
                      type="button"
                      className="song-line-speak-btn"
                      aria-label={`Dengar kalimat ${idx + 1} secara jelas`}
                      title="Dengar pelafalan jelas"
                      onClick={() => speakClearLine(line, idx)}
                    >
                      <VolumeIcon size={16} />
                    </button>
                  </div>

                  {showMeaning && (
                    <button
                      type="button"
                      className="song-lyric-tr imm-tr-btn"
                      onClick={() => handleJumpToLine(idx)}
                    >
                      {line.translationId}
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {/* End-of-Clip 60-Second Recall CTA */}
        <section className="imm-recall-card" aria-label="Latihan ingat cepat">
          <div className="imm-recall-copy">
            <strong>Kunci {recallCandidates.length} kata baru dari materi ini ke ingatan</strong>
            <span>Latihan kilat 60 detik langsung masuk ke sistem FSRS kamu.</span>
          </div>
          <button type="button" className="scene-primary-btn" onClick={handlePracticeWords}>
            {lessonKind === 'song'
              ? `Latih ${recallCandidates.length} Kata Lagu Ini`
              : `Latih ${recallCandidates.length} Kata Video Ini`}
          </button>
        </section>
      </main>

      {/* 1-TAP LILU-STYLE WORD POPOVER CARD (+ HSK + HANZI-WRITER STROKE ORDER + FSRS) */}
      {selectedToken && (
        <div
          className="song-sheet-scrim"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) handleClosePopover()
          }}
        >
          <div
            className="song-sheet imm-word-popover"
            role="dialog"
            aria-modal="true"
            aria-label={`Detail kata ${selectedToken.token.zh}`}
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
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  className="scene-mini-audio-btn"
                  onClick={() => {
                    unlockSpeech()
                    void speak(selectedToken.token.zh, { rate: -15, key: `song-tok-${selectedToken.token.zh}` })
                  }}
                >
                  <VolumeIcon size={15} />
                  <span>Dengar</span>
                </button>
                <button
                  type="button"
                  className="yulu-close-x"
                  aria-label="Tutup detail kata"
                  onClick={handleClosePopover}
                >
                  <CloseIcon size={18} />
                </button>
              </div>
            </div>

            {/* Clean 2-tab switch: Arti & Konteks | Urutan Goresan (hanzi-writer) */}
            <div className="imm-popover-tabs" role="tablist" aria-label="Detail kata">
              <button
                type="button"
                role="tab"
                aria-selected={popoverTab === 'info'}
                className={`imm-popover-tab${popoverTab === 'info' ? ' is-on' : ''}`}
                onClick={() => setPopoverTab('info')}
              >
                Arti &amp; Konteks
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={popoverTab === 'stroke'}
                className={`imm-popover-tab${popoverTab === 'stroke' ? ' is-on' : ''}`}
                onClick={() => setPopoverTab('stroke')}
              >
                Urutan Goresan
              </button>
            </div>

            {popoverTab === 'info' ? (
              <>
                <div className="song-sheet-meanings">
                  <p className="song-sheet-id">{selectedToken.token.meaningId}</p>
                  <p className="song-sheet-en">{selectedToken.token.meaningEn}</p>
                </div>

                <p className="song-sheet-context">
                  <strong>Catatan Konteks di Video Ini</strong>
                  {selectedToken.token.contextNote}
                </p>
              </>
            ) : (
              <div className="imm-stroke-panel">
                <StrokeWord text={selectedToken.token.zh} autoPlay showAttribution={false} />
              </div>
            )}

            <div className="imm-popover-meta-row">
              <label className="imm-resume-check">
                <input
                  type="checkbox"
                  checked={autoResumeOnClose}
                  onChange={(e) => setAutoResumeOnClose(e.target.checked)}
                />
                <span>Lanjut putar otomatis saat ditutup</span>
              </label>
            </div>

            <div className="song-sheet-actions">
              <button
                type="button"
                className={isTokenSaved(selectedToken.token.zh) ? 'scene-secondary-btn' : 'scene-primary-btn'}
                onClick={toggleSaveSelectedWord}
              >
                <StarIcon size={16} filled={isTokenSaved(selectedToken.token.zh)} />
                <span>
                  {isTokenSaved(selectedToken.token.zh) ? 'Tersimpan di FSRS' : 'Simpan ke FSRS'}
                </span>
              </button>
              <button
                type="button"
                className="scene-secondary-btn imm-repeat-btn"
                onClick={handleRepeatPopoverLine}
              >
                ↺ Ulangi Baris Ini
              </button>
              <button
                type="button"
                className="yulu-modal-later-btn"
                onClick={handleClosePopover}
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

/** Backward-compatible export alias for existing App.tsx lazy imports. */
export const SongPlayer = ImmersionPlayer
export type { MandarinSong }
