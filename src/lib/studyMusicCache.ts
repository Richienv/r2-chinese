import { STUDY_TRACKS, type StudyTrack } from './studyTracks.ts'

export const MUSIC_CACHE_NAME = 'study-music-offline-v1'
export const MUSIC_INDEX_VERSION = 1
const MUSIC_IDB_NAME = 'study-music-idb-v1'
const MUSIC_IDB_STORE = 'tracks'
const MAX_WARM_BLOB_URLS = 4

export interface IndexedMusicTrack extends StudyTrack {
  version: number
  cached: boolean
}

export interface MusicCacheSnapshot {
  tracks: IndexedMusicTrack[]
  cachedCount: number
  totalCount: number
  shortCachedCount: number
  shortTotalCount: number
  downloadingId: string | null
  downloadingAll: boolean
  persisted: boolean
  ready: boolean
}

const cachedIds = new Set<string>()
const blobUrls = new Map<string, string>()
const listeners = new Set<() => void>()

let activeTrackId: string | null = null
let downloadingId: string | null = null
let downloadingAll = false
let includeLargeMixes = false
let persisted = false
let ready = false
let prefetchStarted = false
let priorityOverride: { id: string; allowLarge: boolean } | null = null
let queueRunning = false

function emit() {
  listeners.forEach((fn) => fn())
}

function makeSnapshot(): MusicCacheSnapshot {
  const shortTracks = STUDY_TRACKS.filter((t) => t.category === 'track')
  const shortCachedCount = shortTracks.filter((t) => cachedIds.has(t.id)).length
  return {
    tracks: STUDY_TRACKS.map((t) => ({
      ...t,
      version: MUSIC_INDEX_VERSION,
      cached: cachedIds.has(t.id),
    })),
    cachedCount: cachedIds.size,
    totalCount: STUDY_TRACKS.length,
    shortCachedCount,
    shortTotalCount: shortTracks.length,
    downloadingId,
    downloadingAll,
    persisted,
    ready,
  }
}

export function getMusicCacheSnapshot(): MusicCacheSnapshot {
  return makeSnapshot()
}

export function subscribeMusicCache(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Pin the currently active track ID so its active blob: URL is NEVER revoked during eviction. */
export function setActiveMusicTrack(trackId: string | null): void {
  activeTrackId = trackId
}

export function getActiveMusicTrack(): string | null {
  return activeTrackId
}

/** Pure eviction helper (exported for unit tests): never evicts activeTrackId or keepId. */
export function evictOldestBlobUrl(
  map: Map<string, string>,
  keepIds: readonly (string | null | undefined)[],
  maxSize = MAX_WARM_BLOB_URLS,
  revokeFn?: (url: string) => void,
): string | null {
  if (map.size < maxSize) return null
  const protectedSet = new Set(keepIds.filter((id): id is string => Boolean(id)))
  for (const key of map.keys()) {
    if (protectedSet.has(key)) continue
    const oldUrl = map.get(key)
    map.delete(key)
    if (oldUrl && revokeFn) {
      try {
        revokeFn(oldUrl)
      } catch {
        /* ignore */
      }
    }
    return key
  }
  return null
}

function versionedUrl(src: string): string {
  return `${src}?v=${MUSIC_INDEX_VERSION}`
}

async function openCacheStorage(): Promise<Cache | null> {
  if (typeof window === 'undefined' || !('caches' in window)) return null
  try {
    return await window.caches.open(MUSIC_CACHE_NAME)
  } catch {
    return null
  }
}

function openMusicIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(MUSIC_IDB_NAME, MUSIC_INDEX_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(MUSIC_IDB_STORE)) {
          db.createObjectStore(MUSIC_IDB_STORE)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function idbGetBlob(src: string): Promise<Blob | null> {
  const db = await openMusicIdb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MUSIC_IDB_STORE, 'readonly')
      const req = tx.objectStore(MUSIC_IDB_STORE).get(versionedUrl(src))
      req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : null)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function idbPutBlob(src: string, blob: Blob): Promise<boolean> {
  const db = await openMusicIdb()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MUSIC_IDB_STORE, 'readwrite')
      const req = tx.objectStore(MUSIC_IDB_STORE).put(blob, versionedUrl(src))
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
      req.onerror = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

async function idbHasKey(src: string): Promise<boolean> {
  const db = await openMusicIdb()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MUSIC_IDB_STORE, 'readonly')
      const req = tx.objectStore(MUSIC_IDB_STORE).count(versionedUrl(src))
      req.onsuccess = () => resolve((req.result ?? 0) > 0)
      req.onerror = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

export async function hydrateMusicCacheIndex(): Promise<MusicCacheSnapshot> {
  if (typeof window === 'undefined') return makeSnapshot()
  const cache = await openCacheStorage()
  for (const track of STUDY_TRACKS) {
    let hit = false
    if (cache) {
      try {
        const matched = (await cache.match(versionedUrl(track.src))) ?? (await cache.match(track.src))
        if (matched && matched.ok) hit = true
      } catch {
        /* ignore single cache lookup failure */
      }
    }
    if (!hit) {
      hit = await idbHasKey(track.src)
    }
    if (hit) cachedIds.add(track.id)
  }
  // Pre-warm blob URL ONLY for the active track if already cached so first tap plays synchronously.
  const targetId = activeTrackId ?? priorityOverride?.id ?? null
  if (targetId && cachedIds.has(targetId)) {
    const t = STUDY_TRACKS.find((x) => x.id === targetId)
    if (t) void resolvePlayableAudioUrl(t)
  }
  ready = true
  emit()
  return makeSnapshot()
}

/** Synchronous cache lookup for iOS user-gesture audio.play() compliance. */
export function getSyncPlayableAudioUrl(trackId: string): string | null {
  return blobUrls.get(trackId) ?? null
}

export async function getCachedAudioBlob(track: Pick<StudyTrack, 'id' | 'src'>): Promise<Blob | null> {
  if (typeof window === 'undefined') return null
  const cache = await openCacheStorage()
  if (cache) {
    try {
      const res = (await cache.match(versionedUrl(track.src))) ?? (await cache.match(track.src))
      if (res && res.ok) {
        const blob = await res.blob()
        if (blob.size > 0) {
          cachedIds.add(track.id)
          emit()
          return blob
        }
      }
    } catch {
      /* fallback to IDB */
    }
  }
  const idbBlob = await idbGetBlob(track.src)
  if (idbBlob && idbBlob.size > 0) {
    cachedIds.add(track.id)
    emit()
    return idbBlob
  }
  return null
}

/** Cache-first source resolver: returns instant offline blob: URL if cached, or falls back cleanly to network URL. */
export async function resolvePlayableAudioUrl(track: Pick<StudyTrack, 'id' | 'src'>): Promise<string> {
  const existingUrl = blobUrls.get(track.id)
  if (existingUrl) return existingUrl

  const blob = await getCachedAudioBlob(track)
  if (blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    evictOldestBlobUrl(
      blobUrls,
      [activeTrackId, track.id],
      MAX_WARM_BLOB_URLS,
      (oldUrl) => URL.revokeObjectURL(oldUrl),
    )
    const objUrl = URL.createObjectURL(blob)
    blobUrls.set(track.id, objUrl)
    return objUrl
  }

  // Trigger non-blocking on-demand cache for the requested track (including played long mixes)
  prioritizeMusicTrackCache(track.id, { allowLarge: true })
  return track.src
}

async function fetchAndStoreTrack(track: StudyTrack): Promise<boolean> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return false
  if (cachedIds.has(track.id)) return true
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false

  downloadingId = track.id
  emit()
  try {
    const response = await fetch(track.src, { cache: 'default' })
    if (!response.ok) return false

    const contentType = response.headers.get('content-type') || 'audio/mp4'
    const cloneForCache = response.clone()
    let stored = false

    const cache = await openCacheStorage()
    if (cache) {
      try {
        const headers = new Headers(cloneForCache.headers)
        if (!headers.has('content-type')) headers.set('content-type', contentType)
        const normalized = new Response(cloneForCache.body, {
          status: 200,
          statusText: 'OK',
          headers,
        })
        await cache.put(versionedUrl(track.src), normalized)
        stored = true
      } catch {
        stored = false
      }
    }

    if (!stored) {
      const blob = await response.blob()
      if (blob.size > 0) {
        stored = await idbPutBlob(track.src, blob)
      }
    }

    if (stored) {
      cachedIds.add(track.id)
      // IMPORTANT: NEVER eagerly allocate/evict blob URLs for background tracks;
      // only warm an ObjectURL if this track is the active track!
      if (track.id === activeTrackId && !blobUrls.has(track.id)) {
        void resolvePlayableAudioUrl(track)
      }
    }
    return stored
  } catch {
    return false
  } finally {
    if (downloadingId === track.id) downloadingId = null
    emit()
  }
}

/** Smart download order: auto-prefetch ONLY lightweight short tracks (1-3 MB); long mixes (40-44 MB) only on demand or explicit opt-in. */
export function buildSmartDownloadOrder(opts: {
  tracks?: readonly StudyTrack[]
  cached?: ReadonlySet<string>
  priorityTrackId?: string
  allowPriorityLarge?: boolean
  includeAllLarge?: boolean
}): StudyTrack[] {
  const list = opts.tracks ?? STUDY_TRACKS
  const done = opts.cached ?? cachedIds
  const ordered: StudyTrack[] = []
  const seen = new Set<string>()
  const add = (track?: StudyTrack) => {
    if (!track || seen.has(track.id) || done.has(track.id)) return
    seen.add(track.id)
    ordered.push(track)
  }

  if (opts.priorityTrackId) {
    const target = list.find((t) => t.id === opts.priorityTrackId)
    if (target && (target.category === 'track' || opts.allowPriorityLarge || opts.includeAllLarge)) {
      add(target)
    }
  }
  // Auto-prefetch lightweight short tracks (1.3-3.4 MB each, ~25 MB total)
  for (const t of list) {
    if (t.category === 'track') add(t)
  }
  // Long mixes (40-44 MB each) ONLY when explicitly requested ("Simpan semua offline")
  if (opts.includeAllLarge) {
    for (const t of list) {
      if (t.category !== 'track') add(t)
    }
  }
  return ordered
}

async function runCacheQueue(initialPriority?: { id: string; allowLarge: boolean }) {
  if (queueRunning) return
  queueRunning = true
  try {
    await hydrateMusicCacheIndex()
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      try {
        persisted = await navigator.storage.persist()
        emit()
      } catch {
        /* persistence request is best-effort */
      }
    }

    let nextPriority = initialPriority
    while (true) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) break
      const activePriority = priorityOverride ?? nextPriority
      priorityOverride = null
      nextPriority = undefined

      const queue = buildSmartDownloadOrder({
        priorityTrackId: activePriority?.id,
        allowPriorityLarge: activePriority?.allowLarge,
        includeAllLarge: includeLargeMixes,
      })
      const nextTrack = queue[0]
      if (!nextTrack) break

      await fetchAndStoreTrack(nextTrack)
      await new Promise((r) => setTimeout(r, 220))
    }
  } finally {
    queueRunning = false
    downloadingId = null
    if (cachedIds.size >= STUDY_TRACKS.length) {
      downloadingAll = false
    } else if (includeLargeMixes) {
      downloadingAll = false
    }
    emit()
  }
}

/** Non-blocking background pre-cacher for lightweight short tracks only (never auto-drains 189 MB on boot). */
export function initStudyMusicCache(priorityTrackId?: string): void {
  if (typeof window === 'undefined') return
  if (priorityTrackId) setActiveMusicTrack(priorityTrackId)
  if (prefetchStarted) {
    if (priorityTrackId) prioritizeMusicTrackCache(priorityTrackId, { allowLarge: false })
    return
  }
  prefetchStarted = true
  if (priorityTrackId) priorityOverride = { id: priorityTrackId, allowLarge: false }

  const kickOff = () => {
    void runCacheQueue(priorityTrackId ? { id: priorityTrackId, allowLarge: false } : undefined)
  }

  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(kickOff, { timeout: 1600 })
  } else {
    globalThis.setTimeout(kickOff, 700)
  }
}

/** Prioritize caching a specific track (pass allowLarge: true when user actively plays a 40 MB mix). */
export function prioritizeMusicTrackCache(
  trackId: string,
  opts?: { allowLarge?: boolean },
): void {
  if (typeof window === 'undefined') return
  const allowLarge = opts?.allowLarge ?? false
  if (cachedIds.has(trackId)) return
  const track = STUDY_TRACKS.find((t) => t.id === trackId)
  if (!track) return
  if (track.category !== 'track' && !allowLarge && !includeLargeMixes) return
  priorityOverride = { id: trackId, allowLarge }
  if (!queueRunning) {
    void runCacheQueue({ id: trackId, allowLarge })
  }
}

/** Explicit user opt-in to download all 14 tracks including the 4 long mixes (~189 MB total) for offline use. */
export function downloadAllTracksOffline(): void {
  if (typeof window === 'undefined') return
  includeLargeMixes = true
  downloadingAll = cachedIds.size < STUDY_TRACKS.length
  emit()
  if (!queueRunning) {
    void runCacheQueue(activeTrackId ? { id: activeTrackId, allowLarge: true } : undefined)
  }
}
