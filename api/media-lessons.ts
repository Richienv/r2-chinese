/**
 * Immersion Lab saved lessons API (`/api/media-lessons`):
 * - `GET /api/media-lessons`: returns all imported `MediaLesson` rows from Neon Postgres.
 * - `DELETE /api/media-lessons?id=...`: deletes an imported lesson by ID.
 *
 * Gracefully degrades to `{ ok: true, enabled: false, lessons: [] }` if DB is unconfigured.
 */

import { getMediaLessonStore } from '../server/media-db.js'

function send(res: any, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
  res.end(JSON.stringify(body))
}

export function createMediaLessonsHandler(storeFactory = () => getMediaLessonStore()) {
  return async function handler(req: any, res: any): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'DELETE') {
      res.setHeader('Allow', 'GET, DELETE')
      return send(res, 405, { ok: false, error: 'method_not_allowed' })
    }

    const store = storeFactory()
    if (!store.enabled) {
      return send(res, 200, { ok: true, enabled: false, lessons: [] })
    }

    try {
      if (req.method === 'GET') {
        const url = new URL(req.url ?? '/', 'http://localhost')
        const limitRaw = Number(url.searchParams.get('limit') ?? 60)
        const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(100, limitRaw)) : 60
        const lessons = await store.list(limit)
        return send(res, 200, { ok: true, enabled: true, lessons })
      }

      const url = new URL(req.url ?? '/', 'http://localhost')
      const id = (url.searchParams.get('id') ?? '').trim()
      if (!id || id.length > 120) {
        return send(res, 400, { ok: false, error: 'missing_id' })
      }
      const deleted = await store.remove(id)
      return send(res, 200, { ok: true, deleted, id })
    } catch (err) {
      return send(res, 500, {
        ok: false,
        error: 'media_lessons_db_error',
        detail: err instanceof Error ? err.message : String(err),
      })
    }
  }
}

export default createMediaLessonsHandler()
