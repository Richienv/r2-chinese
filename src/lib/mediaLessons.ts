/**
 * Client-side persistence & API bridge for user-imported Immersion Lab lessons:
 * - LocalStorage cache (`yulu.media-lessons.v1`) for instant startup & offline reading
 * - Cloud sync with Neon Postgres (`/api/media-lessons`) so Richie & Renita share imported videos
 * - IndexedDB local video blob cache (`yulu-media-blobs`) so uploaded MP4/MOV clips play smoothly
 *   on this device even when Vercel Blob is not yet enabled.
 */

import { ALL_CURATED_BY_ID, type MediaLesson } from '../data/songs/index.ts'
import { validateAndNormalizeLesson } from './mediaUrl.ts'

export const IMPORTED_LESSONS_KEY = 'yulu.media-lessons.v1'
export const IMPORTED_LESSONS_EVENT = 'yulu:media-lessons-updated'

const IDB_NAME = 'yulu-media-blobs'
const IDB_STORE = 'clips'

export interface ImportCapabilities {
  geminiConfigured: boolean
  geminiModel: string
  openaiConfigured: boolean
  blobConfigured: boolean
  extractorConfigured: boolean
  dbConfigured: boolean
  maxUploadMb: number
  maxYoutubeMinutes: number
}

export interface MediaImportResponse {
  ok: boolean
  cached?: boolean
  track?: string
  lesson?: MediaLesson
  code?: string
  messageId?: string
  detail?: string
  meta?: {
    youtubeId?: string
    title?: string
    creatorName?: string
    durationSec?: number
    thumbnailUrl?: string
    canonicalUrl?: string
  }
  parsed?: {
    canonicalUrl?: string
    noteId?: string
    titleHint?: string
    authorHint?: string
  }
}

export function readImportedLessons(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage,
): MediaLesson[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(IMPORTED_LESSONS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((x): x is MediaLesson => Boolean(x) && typeof x === 'object' && typeof x.id === 'string' && Array.isArray(x.lines))
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
  } catch {
    return []
  }
}

export function writeImportedLessons(
  lessons: MediaLesson[],
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage,
): MediaLesson[] {
  const deduped = new Map<string, MediaLesson>()
  for (const item of lessons) {
    if (!item?.id || !Array.isArray(item.lines)) continue
    deduped.set(item.id, item)
  }
  const ordered = [...deduped.values()].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, 80)
  if (storage) {
    try {
      storage.setItem(IMPORTED_LESSONS_KEY, JSON.stringify(ordered))
    } catch {
      /* ignore quota */
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(IMPORTED_LESSONS_EVENT))
  }
  return ordered
}

export function upsertImportedLessonLocal(lesson: MediaLesson): MediaLesson[] {
  const clean = validateAndNormalizeLesson(lesson)
  const existing = readImportedLessons()
  const filtered = existing.filter((x) => x.id !== clean.id && (!clean.sourceUrl || x.sourceUrl !== clean.sourceUrl))
  return writeImportedLessons([clean, ...filtered])
}

export function removeImportedLessonLocal(id: string): MediaLesson[] {
  const existing = readImportedLessons()
  return writeImportedLessons(existing.filter((x) => x.id !== id))
}

export function subscribeImportedLessons(cb: (lessons: MediaLesson[]) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const fire = () => cb(readImportedLessons())
  const onStorage = (e: StorageEvent) => {
    if (e.key === IMPORTED_LESSONS_KEY || e.key === null) fire()
  }
  window.addEventListener(IMPORTED_LESSONS_EVENT, fire)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(IMPORTED_LESSONS_EVENT, fire)
    window.removeEventListener('storage', onStorage)
  }
}

/** Resolve any lesson ID from curated songs, curated short clips, or user-imported lessons. */
export function resolveMediaLessonById(id: string): MediaLesson | null {
  if (!id) return null
  if (ALL_CURATED_BY_ID[id]) return ALL_CURATED_BY_ID[id]
  return readImportedLessons().find((l) => l.id === id) ?? null
}

// ---------------------------------------------------------------------------
// IndexedDB Local Video Blob Cache (zero-fail local playback for uploaded clips)
// ---------------------------------------------------------------------------

function openBlobDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function saveLocalVideoBlob(blobId: string, file: Blob): Promise<boolean> {
  const db = await openBlobDb()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      tx.objectStore(IDB_STORE).put(file, blobId)
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

export async function loadLocalVideoBlobUrl(blobId: string): Promise<string | null> {
  const db = await openBlobDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly')
      const req = tx.objectStore(IDB_STORE).get(blobId)
      req.onsuccess = () => {
        const val = req.result
        if (val instanceof Blob) {
          resolve(URL.createObjectURL(val))
        } else {
          resolve(null)
        }
      }
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function deleteLocalVideoBlob(blobId: string): Promise<void> {
  const db = await openBlobDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      tx.objectStore(IDB_STORE).delete(blobId)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

// ---------------------------------------------------------------------------
// Server API Bridges (`/api/media-import` & `/api/media-lessons`)
// ---------------------------------------------------------------------------

export async function fetchImportCapabilities(): Promise<ImportCapabilities | null> {
  try {
    const resp = await fetch('/api/media-import', { method: 'GET', cache: 'no-store' })
    if (!resp.ok) return null
    const data = (await resp.json()) as { ok?: boolean; capabilities?: ImportCapabilities }
    return data.ok && data.capabilities ? data.capabilities : null
  } catch {
    return null
  }
}

export async function syncCloudMediaLessons(): Promise<MediaLesson[]> {
  const local = readImportedLessons()
  try {
    const resp = await fetch('/api/media-lessons?limit=60', { method: 'GET', cache: 'no-store' })
    if (!resp.ok) return local
    const data = (await resp.json()) as { ok?: boolean; enabled?: boolean; lessons?: MediaLesson[] }
    if (!data.ok || !Array.isArray(data.lessons)) return local
    // Merge cloud lessons with local-only lessons (preserving localBlobId for local uploads)
    const byId = new Map<string, MediaLesson>()
    for (const l of local) byId.set(l.id, l)
    for (const c of data.lessons) {
      const prev = byId.get(c.id)
      const prevLocalBlob = prev?.playback?.type === 'video' ? prev.playback.localBlobId : undefined
      if (prevLocalBlob && c.playback?.type === 'video' && !c.playback.localBlobId) {
        byId.set(c.id, { ...c, playback: { ...c.playback, localBlobId: prevLocalBlob } })
      } else {
        byId.set(c.id, c)
      }
    }
    return writeImportedLessons([...byId.values()])
  } catch {
    return local
  }
}

export async function deleteMediaLesson(lesson: MediaLesson): Promise<MediaLesson[]> {
  if (lesson.playback?.type === 'video' && lesson.playback.localBlobId) {
    void deleteLocalVideoBlob(lesson.playback.localBlobId)
  }
  const next = removeImportedLessonLocal(lesson.id)
  try {
    await fetch(`/api/media-lessons?id=${encodeURIComponent(lesson.id)}`, { method: 'DELETE' })
  } catch {
    /* local deletion already applied */
  }
  return next
}

export async function requestMediaImport(
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<MediaImportResponse> {
  try {
    const resp = await fetch('/api/media-import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    })
    const data = (await resp.json().catch(() => null)) as MediaImportResponse | null
    if (!data) {
      return {
        ok: false,
        code: 'invalid_response',
        messageId: 'Respons server belum bisa dibaca. Coba ulangi beberapa detik lagi.',
      }
    }
    if (data.ok && data.lesson) {
      upsertImportedLessonLocal(data.lesson)
    }
    return data
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, code: 'aborted', messageId: 'Impor dibatalkan.' }
    }
    return {
      ok: false,
      code: 'network_error',
      messageId: 'Koneksi sempat terputus. Periksa jaringan atau VPN lalu coba lagi.',
    }
  }
}

/** Read a File into base64 string cleanly (used for inline small clip uploads). */
export function readFileAsBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : ''
      resolve(res.replace(/^data:[^;]+;base64,/, ''))
    }
    reader.onerror = () => reject(new Error('file_read_error'))
    reader.readAsDataURL(file)
  })
}

/** Probe local MP4/MOV video metadata (duration + aspect ratio) in browser before upload. */
export function probeLocalVideoFile(
  file: File,
): Promise<{ durationSec: number; width: number; height: number; aspectRatio: '16:9' | '9:16' | '1:1' }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.preload = 'metadata'
    video.muted = true
    video.playsInline = true
    const cleanup = () => URL.revokeObjectURL(url)
    video.onloadedmetadata = () => {
      const durationSec = Number.isFinite(video.duration) ? Math.round(video.duration) : 0
      const width = video.videoWidth || 16
      const height = video.videoHeight || 9
      const ratio = width / Math.max(1, height)
      const aspectRatio: '16:9' | '9:16' | '1:1' = ratio < 0.85 ? '9:16' : ratio > 1.2 ? '16:9' : '1:1'
      cleanup()
      resolve({ durationSec, width, height, aspectRatio })
    }
    video.onerror = () => {
      cleanup()
      resolve({ durationSec: 0, width: 16, height: 9, aspectRatio: '16:9' })
    }
    video.src = url
  })
}
