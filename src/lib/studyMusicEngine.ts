/**
 * Hybrid Web Audio + HTML5 study music engine:
 * - Real Web Audio GainNodes (separate masterGain for volume + duckGain for 0.18x speech ducking)
 *   so volume slider & auto-ducking work 100% on iOS Safari & iOS Home Screen PWA (where audio.volume is read-only).
 * - Real warm Muffled filter chain (850Hz lowpass + 240Hz +3.5dB warmth lowshelf) with smooth dry/wet crossfade.
 * - Automatic iOS foreground/interruption recovery + MediaSession lock-screen metadata & controls.
 * - Zero double audio.load() on track switch.
 */
export const MUSIC_KEY = 'yulu.study-music.v1'

export interface MusicTrack {
  id: string
  src: string
  title?: string
  artist?: string
  seconds?: number
}

export interface MusicState {
  on: boolean
  loading: boolean
  trackId: string
  volume: number
  muffled: boolean
  repeat: boolean
  ducked: boolean
  error: boolean
  sleepAt: number | null
}

type Dependencies = {
  audio: () => HTMLAudioElement
  context?: () => AudioContext
  storage?: Pick<Storage, 'getItem' | 'setItem'>
  random?: () => number
  resolveSrcSync?: (track: MusicTrack) => string | null
  resolveSrc?: (track: MusicTrack) => Promise<string>
  onTrackActivate?: (track: MusicTrack, opts?: { playing?: boolean }) => void
  onConfigureAudioSession?: () => void
  isPageHidden?: () => boolean
  syncMediaSession?: (opts: {
    track: MusicTrack
    playing: boolean
    position?: number
    duration?: number
    onPlay: () => void
    onPause: () => void
    onPrev: () => void
    onNext: () => void
    onSeek: (time: number) => void
  }) => void
}

const clamp = (n: number) => Math.max(0, Math.min(1, n))

function sameAudioSrc(current: string, target: string): boolean {
  if (!current || !target) return false
  if (current === target) return true
  if (target.startsWith('/') && current.endsWith(target)) return true
  return false
}

export function createStudyMusicPlayer(tracks: readonly MusicTrack[], deps: Dependencies) {
  if (!tracks.length) throw new Error('Music library is empty')
  let state: MusicState = {
    on: false,
    loading: false,
    trackId: tracks[0].id,
    volume: 0.35,
    muffled: false,
    repeat: false,
    ducked: false,
    error: false,
    sleepAt: null,
  }
  try {
    const saved = JSON.parse(deps.storage?.getItem(MUSIC_KEY) ?? '{}')
    if (saved && typeof saved === 'object') {
      state.volume =
        typeof saved.volume === 'number' && Number.isFinite(saved.volume) ? clamp(saved.volume) : 0.35
      state.trackId = tracks.some((t) => t.id === saved.trackId) ? saved.trackId : tracks[0].id
      state.muffled = saved.muffled === true
      state.repeat = saved.repeat === true
      // Intentionally ignore saved `on`: starting always requires a user tap.
    }
  } catch {
    /* A malformed preference must not prevent studying. */
  }

  let node: HTMLAudioElement | undefined
  let context: AudioContext | undefined
  let master: GainNode | undefined
  let duckGain: GainNode | undefined
  let dry: GainNode | undefined
  let wet: GainNode | undefined
  let webAudioFailed = false
  let volumeTimer: ReturnType<typeof setInterval> | undefined
  let generation = 0
  let intended = false
  let resumeOnVisible = false
  let sleepTimer: ReturnType<typeof setTimeout> | undefined
  let lastPosSync = 0
  const duckReasons = new Set<string>()
  const listeners = new Set<() => void>()
  const emit = () => listeners.forEach((fn) => fn())

  const currentTrack = () => tracks.find((t) => t.id === state.trackId) ?? tracks[0]

  const isHidden = () =>
    deps.isPageHidden
      ? deps.isPageHidden()
      : typeof document !== 'undefined' && document.visibilityState === 'hidden'

  function save() {
    try {
      deps.storage?.setItem(
        MUSIC_KEY,
        JSON.stringify({
          volume: state.volume,
          trackId: state.trackId,
          muffled: state.muffled,
          repeat: state.repeat,
        }),
      )
    } catch {
      /* Playback still works when preference storage is full. */
    }
  }

  function ramp(param: AudioParam, value: number, time = 0.06, immediate = false) {
    if (!context) return
    const now = context.currentTime
    if (typeof param.cancelScheduledValues === 'function') {
      param.cancelScheduledValues(now)
    }
    if (immediate || typeof param.setTargetAtTime !== 'function') {
      if (typeof param.setValueAtTime === 'function') {
        param.setValueAtTime(value, now)
      }
      param.value = value
      return
    }
    param.setTargetAtTime(value, now, time)
  }

  function targetNativeVolume(): number {
    return clamp(state.volume * (state.ducked ? 0.18 : 1) * (state.muffled ? 0.65 : 1))
  }

  function syncNativeVolume(immediate = false) {
    if (!node) return
    const target = targetNativeVolume()
    if (immediate || typeof setInterval === 'undefined') {
      try {
        node.volume = target
      } catch {
        /* iOS Safari treats HTMLAudioElement.volume as read-only. */
      }
      return
    }
    clearInterval(volumeTimer)
    let step = 0
    const startVol =
      typeof node.volume === 'number' && Number.isFinite(node.volume) ? node.volume : target
    const steps = 6
    volumeTimer = setInterval(() => {
      step++
      if (!node) {
        clearInterval(volumeTimer)
        return
      }
      const nextVol = startVol + (target - startVol) * (step / steps)
      try {
        node.volume = clamp(nextVol)
      } catch {
        clearInterval(volumeTimer)
      }
      if (step >= steps) clearInterval(volumeTimer)
    }, 24)
  }

  function mix(immediate = false) {
    if (master && duckGain && dry && wet) {
      // Keep native element volume at 1.0 when Web Audio owns gain so Desktop doesn't double-attenuate
      if (node) {
        try {
          node.volume = 1
        } catch {
          /* read-only on iOS */
        }
      }
      ramp(master.gain, state.volume, 0.025, immediate)
      ramp(duckGain.gain, state.ducked ? 0.18 : 1, state.ducked ? 0.035 : 0.16, immediate)
      ramp(dry.gain, state.muffled ? 0 : 1, 0.06, immediate)
      ramp(wet.gain, state.muffled ? 1 : 0, 0.06, immediate)
      return
    }
    syncNativeVolume(immediate)
  }

  function pushMediaSession(playing: boolean) {
    if (!deps.syncMediaSession) return
    const track = currentTrack()
    const dur =
      node && typeof node.duration === 'number' && Number.isFinite(node.duration) && node.duration > 0
        ? node.duration
        : track.seconds
    const pos =
      node && typeof node.currentTime === 'number' && Number.isFinite(node.currentTime)
        ? node.currentTime
        : 0
    deps.syncMediaSession({
      track,
      playing,
      duration: dur,
      position: pos,
      onPlay: () => void play(true),
      onPause: () => void play(false),
      onPrev: () => next(-1),
      onNext: () => next(1),
      onSeek: (time) => {
        if (!node || !Number.isFinite(time)) return
        try {
          node.currentTime = Math.max(0, time)
          pushMediaSession(!node.paused)
        } catch {
          /* ignore out-of-range seek */
        }
      },
    })
  }

  function resolvePreferredSrc(track: MusicTrack): string {
    return deps.resolveSrcSync?.(track) ?? track.src
  }

  async function assignSource(audioEl: HTMLAudioElement, track: MusicTrack, reqId: number) {
    const resolved = deps.resolveSrc ? await deps.resolveSrc(track) : track.src
    if (reqId !== generation) return
    if (!sameAudioSrc(audioEl.src, resolved)) {
      audioEl.src = resolved
      audioEl.load()
    }
    deps.onTrackActivate?.(track, { playing: false })
  }

  function buildWebAudioGraph(audioEl: HTMLAudioElement) {
    if (!deps.context || context || webAudioFailed) return
    try {
      const ctx = deps.context()
      const source = ctx.createMediaElementSource(audioEl)
      const masterNode = ctx.createGain()
      const dryNode = ctx.createGain()
      const wetNode = ctx.createGain()
      const duckNode = ctx.createGain()

      // Warm cozy study muffle: 850Hz lowpass + 240Hz (+3.5dB) warmth shelf
      const lowpass = ctx.createBiquadFilter()
      lowpass.type = 'lowpass'
      lowpass.frequency.value = 850
      lowpass.Q.value = 0.85

      const warmth = ctx.createBiquadFilter()
      warmth.type = 'lowshelf'
      warmth.frequency.value = 240
      if (warmth.gain) warmth.gain.value = 3.5

      masterNode.gain.value = state.volume
      duckNode.gain.value = state.ducked ? 0.18 : 1
      dryNode.gain.value = state.muffled ? 0 : 1
      wetNode.gain.value = state.muffled ? 1 : 0

      source.connect(dryNode).connect(masterNode)
      source.connect(lowpass).connect(warmth).connect(wetNode).connect(masterNode)
      masterNode.connect(duckNode).connect(ctx.destination)

      context = ctx
      master = masterNode
      dry = dryNode
      wet = wetNode
      duckGain = duckNode

      ctx.addEventListener('statechange', () => {
        const s = String(ctx.state)
        if (s !== 'running' && state.on && !state.loading) {
          if (isHidden() || s === 'interrupted') {
            // Preserve user intent across iOS background / phone-call interruptions
            resumeOnVisible = true
            void ctx.resume().catch(() => {
              /* wait for foreground visibility return */
            })
            return
          }
          void play(false)
        } else if (s === 'running' && resumeOnVisible && intended) {
          resumeOnVisible = false
          mix(true)
          if (node && node.paused) {
            void node.play().catch(() => {})
          }
        }
      })
    } catch {
      webAudioFailed = true
    }
  }

  function prepare() {
    const track = currentTrack()
    deps.onConfigureAudioSession?.()
    if (!node) {
      node = deps.audio()
      node.preload = 'auto'
      node.id = 'yulu-study-music'
      node.src = resolvePreferredSrc(track)
      node.addEventListener('ended', () => {
        if (intended) next(1)
      })
      node.addEventListener('error', () => {
        // Ignore transient source-swap errors from stale generations
        if (!intended && !state.loading) return
        generation++
        intended = false
        resumeOnVisible = false
        state = { ...state, on: false, loading: false, error: true }
        pushMediaSession(false)
        emit()
      })
      node.addEventListener('pause', () => {
        if (!state.loading && state.on) {
          if (isHidden() && intended) {
            resumeOnVisible = true
          }
          state = { ...state, on: false }
          pushMediaSession(false)
          emit()
        }
      })
      node.addEventListener('play', () => {
        if (context && context.state !== 'running') {
          void context.resume().catch(() => {})
        }
        pushMediaSession(true)
      })
      node.addEventListener('loadedmetadata', () => {
        pushMediaSession(!node?.paused)
      })
      node.addEventListener('timeupdate', () => {
        const now = Date.now()
        if (now - lastPosSync > 4000) {
          lastPosSync = now
          pushMediaSession(!node?.paused)
        }
      })
    }
    buildWebAudioGraph(node)
    node.loop = state.repeat
    mix(true)
    return node
  }

  async function play(nextOn: boolean) {
    const request = ++generation
    intended = nextOn
    if (!nextOn) {
      resumeOnVisible = false
      state = { ...state, on: false, loading: false }
      node?.pause()
      pushMediaSession(false)
      emit()
      return
    }
    resumeOnVisible = false
    state = { ...state, loading: true, error: false }
    emit()
    try {
      const track = currentTrack()
      const audio = prepare()
      const preferredSrc = resolvePreferredSrc(track)
      if (!sameAudioSrc(audio.src, preferredSrc)) {
        audio.src = preferredSrc
        audio.load()
      }
      deps.onTrackActivate?.(track, { playing: true })

      // Invoke resume() + play() synchronously inside the same user gesture (iOS Safari requirement).
      if (context) {
        await Promise.all([context.resume(), audio.play()])
      } else {
        await audio.play()
      }
      if (request !== generation) {
        if (!intended) audio.pause()
        return
      }
      // Warm cache in background for future offline replays without interrupting active playback
      if (!deps.resolveSrcSync?.(track) && deps.resolveSrc) {
        void deps.resolveSrc(track)
      }
      mix(true)
      state = { ...state, on: !audio.paused, loading: false }
      pushMediaSession(!audio.paused)
      emit()
    } catch {
      if (request !== generation) return
      intended = false
      resumeOnVisible = false
      node?.pause()
      state = { ...state, on: false, loading: false, error: true }
      pushMediaSession(false)
      emit()
    }
  }

  function choose(id: string, opts?: { autoplay?: boolean }) {
    const track = tracks.find((t) => t.id === id)
    if (!track) return
    if (id === state.trackId) {
      if (opts?.autoplay && !state.on && !state.loading) {
        void play(true)
      }
      return
    }
    const resume = opts?.autoplay ?? intended
    const reqId = ++generation
    state = { ...state, trackId: id, on: false, loading: false, error: false }
    if (node) {
      node.pause()
      // Only assign & load here when NOT resuming — play(true) handles single-load cleanly when resuming!
      if (!resume) {
        if (deps.resolveSrc) {
          void assignSource(node, track, reqId)
        } else {
          const nextSrc = resolvePreferredSrc(track)
          if (!sameAudioSrc(node.src, nextSrc)) {
            node.src = nextSrc
            node.load()
          }
        }
      }
    }
    deps.onTrackActivate?.(track, { playing: resume })
    save()
    pushMediaSession(false)
    emit()
    if (resume) void play(true)
  }

  function next(direction: number) {
    const index = tracks.findIndex((t) => t.id === state.trackId)
    choose(tracks[(index + direction + tracks.length) % tracks.length].id)
  }

  function shuffle() {
    const other = tracks.filter((t) => t.id !== state.trackId)
    if (other.length) {
      choose(
        other[Math.min(other.length - 1, Math.floor((deps.random?.() ?? Math.random()) * other.length))].id,
      )
    }
  }

  function sleep(minutes: number) {
    clearTimeout(sleepTimer)
    const duration = Number.isFinite(minutes) && minutes > 0 ? minutes * 60000 : 0
    state = { ...state, sleepAt: duration ? Date.now() + duration : null }
    emit()
    if (duration) {
      sleepTimer = setTimeout(() => {
        state = { ...state, sleepAt: null }
        void play(false)
      }, duration)
    }
  }

  function checkSleep() {
    if (state.sleepAt && Date.now() >= state.sleepAt) {
      sleep(0)
      void play(false)
    }
  }

  function handleVisibilityReturn() {
    checkSleep()
    if (isHidden()) return
    if (!intended) return
    if (context && context.state !== 'running') {
      void context
        .resume()
        .then(() => {
          resumeOnVisible = false
          mix(true)
          if (node && node.paused && intended) {
            return node.play().then(() => {
              state = { ...state, on: !node!.paused, error: false }
              pushMediaSession(!node!.paused)
              emit()
            })
          }
        })
        .catch(() => {
          /* iOS may require a fresh tap after long OS suspension */
        })
    } else if (resumeOnVisible && node && node.paused) {
      resumeOnVisible = false
      void node
        .play()
        .then(() => {
          state = { ...state, on: !node!.paused, error: false }
          pushMediaSession(!node!.paused)
          emit()
        })
        .catch(() => {})
    }
  }

  function duckSource(reason: string, active: boolean) {
    if (active) duckReasons.add(reason)
    else duckReasons.delete(reason)
    const nextDucked = duckReasons.size > 0
    if (nextDucked === state.ducked) return
    state = { ...state, ducked: nextDucked }
    mix(false)
    emit()
  }

  return {
    snapshot: () => ({ ...state }),
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    play,
    choose,
    next,
    shuffle,
    sleep,
    checkSleep,
    handleVisibilityReturn,
    volume(value: number) {
      if (!Number.isFinite(value)) return
      state = { ...state, volume: clamp(value) }
      mix(false)
      save()
      emit()
    },
    muffle(value: boolean) {
      state = { ...state, muffled: value }
      mix(false)
      save()
      emit()
    },
    repeat(value: boolean) {
      state = { ...state, repeat: value }
      if (node) node.loop = value
      save()
      emit()
    },
    duckSource,
    duck(value: boolean) {
      duckSource('speech', value)
    },
    dispose() {
      generation++
      intended = false
      resumeOnVisible = false
      clearTimeout(sleepTimer)
      clearInterval(volumeTimer)
      node?.pause()
      void context?.close()
      listeners.clear()
    },
  }
}
