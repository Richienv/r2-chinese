import { neon } from '@neondatabase/serverless'
import {
  getVapidPublicKey,
  isWebPushConfigured,
  sendPushToSubscriptions,
} from '../server/web-push.js'

const VALID_MEMBERS = new Set(['richie', 'renita'])
const MAX_BODY_BYTES = 32_000

export interface PushSubscriptionRow {
  memberId: 'richie' | 'renita'
  endpoint: string
  p256dh: string
  auth: string
  userAgent?: string | null
  updatedAt: number
}

export interface PushAdapter {
  enabled: boolean
  listByMember: (memberId: 'richie' | 'renita') => Promise<PushSubscriptionRow[]>
  upsert: (row: PushSubscriptionRow) => Promise<void>
  removeByEndpoint: (endpoint: string, memberId?: 'richie' | 'renita') => Promise<number>
}

function send(res: any, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
  res.end(JSON.stringify(body))
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

function normalizeMember(raw: unknown): 'richie' | 'renita' | null {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return VALID_MEMBERS.has(s) ? (s as 'richie' | 'renita') : null
}

async function readJsonBody(req: any): Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string }> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) return { ok: false, status: 413, error: 'payload_too_large' }
      try {
        return { ok: true, data: JSON.parse(req.body) }
      } catch {
        return { ok: false, status: 400, error: 'invalid_json' }
      }
    }
    if (Buffer.isBuffer(req.body)) {
      if (req.body.byteLength > MAX_BODY_BYTES) return { ok: false, status: 413, error: 'payload_too_large' }
      try {
        return { ok: true, data: JSON.parse(req.body.toString('utf8')) }
      } catch {
        return { ok: false, status: 400, error: 'invalid_json' }
      }
    }
    return { ok: true, data: req.body }
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buf.byteLength
    if (size > MAX_BODY_BYTES) return { ok: false, status: 413, error: 'payload_too_large' }
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return { ok: true, data: {} }
  try {
    return { ok: true, data: JSON.parse(text) }
  } catch {
    return { ok: false, status: 400, error: 'invalid_json' }
  }
}

export function createPushHandler(
  adapterOrFactory: PushAdapter | (() => PushAdapter),
  opts: {
    env?: Record<string, string | undefined>
    sendNotification?: (sub: any, payload: string, options: any) => Promise<unknown>
  } = {},
) {
  return async function handler(req: any, res: any): Promise<void> {
    const env = opts.env ?? process.env
    const url = new URL(req.url ?? '/', 'http://localhost')
    const action = (url.searchParams.get('action') || '').trim().toLowerCase()
    const adapter = typeof adapterOrFactory === 'function' ? adapterOrFactory() : adapterOrFactory

    if (req.method === 'GET') {
      const member = normalizeMember(url.searchParams.get('member') || url.searchParams.get('profile'))
      const publicKey = getVapidPublicKey(env)
      const configured = isWebPushConfigured(env)
      let count = 0
      let partnerCount = 0
      if (adapter.enabled && member) {
        try {
          const [mine, partner] = await Promise.all([
            adapter.listByMember(member),
            adapter.listByMember(member === 'richie' ? 'renita' : 'richie'),
          ])
          count = mine.length
          partnerCount = partner.length
        } catch {
          count = 0
          partnerCount = 0
        }
      }
      return send(res, 200, {
        ok: true,
        configured,
        publicKey: configured ? publicKey : '',
        subscriptionCount: count,
        partnerSubscriptionCount: partnerCount,
        dbEnabled: adapter.enabled,
      })
    }

    if (req.method === 'DELETE') {
      const bodyRes = await readJsonBody(req)
      const body = bodyRes.ok && isPlainRecord(bodyRes.data) ? bodyRes.data : {}
      const endpoint =
        (typeof body.endpoint === 'string' && body.endpoint.trim()) ||
        (url.searchParams.get('endpoint') || '').trim()
      const member = normalizeMember(body.member ?? url.searchParams.get('member'))
      if (!endpoint) {
        return send(res, 400, { ok: false, error: 'missing_endpoint' })
      }
      if (!adapter.enabled) {
        return send(res, 200, { ok: true, removed: 0, dbEnabled: false })
      }
      try {
        const removed = await adapter.removeByEndpoint(endpoint, member ?? undefined)
        return send(res, 200, { ok: true, removed })
      } catch {
        return send(res, 503, { ok: false, error: 'push_storage_unavailable' })
      }
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST, DELETE')
      return send(res, 405, { ok: false, error: 'method_not_allowed' })
    }

    const bodyRes = await readJsonBody(req)
    if (!bodyRes.ok) return send(res, bodyRes.status, { ok: false, error: bodyRes.error })
    if (!isPlainRecord(bodyRes.data)) return send(res, 400, { ok: false, error: 'invalid_body' })
    const body = bodyRes.data

    const effectiveAction = action || (typeof body.action === 'string' ? body.action.trim().toLowerCase() : 'subscribe')

    if (effectiveAction === 'test') {
      const member = normalizeMember(body.member ?? body.profile)
      if (!member) return send(res, 400, { ok: false, error: 'invalid_member' })
      if (!adapter.enabled) {
        return send(res, 200, { ok: true, configured: isWebPushConfigured(env), totalSubscriptions: 0, sentCount: 0 })
      }
      try {
        const subs = await adapter.listByMember(member)
        const result = await sendPushToSubscriptions(
          subs,
          {
            title: '✨ Notifikasi Yulu aktif!',
            body: `Panggilan & pengingat belajar untuk ${member === 'renita' ? 'Renita' : 'Richie'} siap masuk ke layar kunci 🌸`,
            url: '/?tab=couple',
            tag: 'yulu-push-test',
            data: { kind: 'test', member },
          },
          {
            env,
            sendNotification: opts.sendNotification,
            onDeleteExpired: (ep: string) => adapter.removeByEndpoint(ep),
          },
        )
        return send(res, 200, { ok: true, ...result })
      } catch {
        return send(res, 503, { ok: false, error: 'push_test_failed' })
      }
    }

    // Default POST: subscribe
    const member = normalizeMember(body.member ?? body.profile)
    if (!member) return send(res, 400, { ok: false, error: 'invalid_member' })
    const subObj = isPlainRecord(body.subscription) ? body.subscription : body
    const keysObj = isPlainRecord(subObj.keys) ? subObj.keys : {}
    const endpoint = typeof subObj.endpoint === 'string' ? subObj.endpoint.trim() : ''
    const p256dh = typeof keysObj.p256dh === 'string' ? keysObj.p256dh.trim() : ''
    const auth = typeof keysObj.auth === 'string' ? keysObj.auth.trim() : ''
    if (!endpoint.startsWith('https://') || !p256dh || !auth) {
      return send(res, 400, { ok: false, error: 'invalid_subscription' })
    }
    if (!adapter.enabled) {
      return send(res, 200, { ok: true, saved: false, dbEnabled: false })
    }
    try {
      const ua = typeof body.userAgent === 'string' ? body.userAgent.slice(0, 260) : null
      await adapter.upsert({
        memberId: member,
        endpoint,
        p256dh,
        auth,
        userAgent: ua,
        updatedAt: Date.now(),
      })
      const subs = await adapter.listByMember(member)
      return send(res, 200, { ok: true, saved: true, subscriptionCount: subs.length })
    } catch {
      return send(res, 503, { ok: false, error: 'push_subscribe_failed' })
    }
  }
}

let pushSchemaUrl = ''
let pushSchemaPromise: Promise<void> | null = null

export async function ensurePushSchema(url: string, sql: ReturnType<typeof neon>): Promise<void> {
  if (pushSchemaPromise && pushSchemaUrl === url) return pushSchemaPromise
  pushSchemaUrl = url
  pushSchemaPromise = (async () => {
    await sql`CREATE SCHEMA IF NOT EXISTS yulu`
    await sql`
      CREATE TABLE IF NOT EXISTS yulu.push_subscriptions (
        endpoint TEXT PRIMARY KEY,
        member_id TEXT NOT NULL,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        user_agent TEXT,
        updated_at BIGINT NOT NULL
      )
    `
    await sql`CREATE INDEX IF NOT EXISTS idx_yulu_push_member ON yulu.push_subscriptions (member_id)`
  })().catch((err) => {
    pushSchemaPromise = null
    throw err
  })
  return pushSchemaPromise
}

export function getNeonPushAdapter(): PushAdapter {
  const url = (process.env.YULU_DATABASE_URL || process.env.DATABASE_URL || '').trim()
  if (!url) {
    return {
      enabled: false,
      listByMember: async () => [],
      upsert: async () => {},
      removeByEndpoint: async () => 0,
    }
  }
  const sql = neon(url)
  return {
    enabled: true,
    listByMember: async (memberId) => {
      await ensurePushSchema(url, sql)
      const rows = (await sql`
        SELECT member_id, endpoint, p256dh, auth, user_agent, updated_at
        FROM yulu.push_subscriptions
        WHERE member_id = ${memberId}
        ORDER BY updated_at DESC
        LIMIT 20
      `) as Array<{
        member_id: 'richie' | 'renita'
        endpoint: string
        p256dh: string
        auth: string
        user_agent: string | null
        updated_at: string | number
      }>
      return rows.map((r) => ({
        memberId: r.member_id,
        endpoint: r.endpoint,
        p256dh: r.p256dh,
        auth: r.auth,
        userAgent: r.user_agent,
        updatedAt: Number(r.updated_at ?? 0),
      }))
    },
    upsert: async (row) => {
      await ensurePushSchema(url, sql)
      await sql`
        INSERT INTO yulu.push_subscriptions (endpoint, member_id, p256dh, auth, user_agent, updated_at)
        VALUES (${row.endpoint}, ${row.memberId}, ${row.p256dh}, ${row.auth}, ${row.userAgent ?? null}, ${row.updatedAt})
        ON CONFLICT (endpoint) DO UPDATE SET
          member_id = EXCLUDED.member_id,
          p256dh = EXCLUDED.p256dh,
          auth = EXCLUDED.auth,
          user_agent = EXCLUDED.user_agent,
          updated_at = EXCLUDED.updated_at
      `
    },
    removeByEndpoint: async (endpoint, memberId) => {
      await ensurePushSchema(url, sql)
      if (memberId) {
        const res = (await sql`
          DELETE FROM yulu.push_subscriptions
          WHERE endpoint = ${endpoint} AND member_id = ${memberId}
          RETURNING endpoint
        `) as Array<{ endpoint: string }>
        return res.length
      }
      const res = (await sql`
        DELETE FROM yulu.push_subscriptions
        WHERE endpoint = ${endpoint}
        RETURNING endpoint
      `) as Array<{ endpoint: string }>
      return res.length
    },
  }
}

export default createPushHandler(getNeonPushAdapter)
