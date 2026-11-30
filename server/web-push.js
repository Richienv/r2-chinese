// Server-only VAPID Web Push delivery helper for Yulu (ESM .js for Vercel function compatibility).
// Never prints secrets; degrades cleanly when VAPID env vars are unset or no subscriptions exist.
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const webPush = require('web-push')

export function getVapidPublicKey(env = process.env) {
  return String(env.YULU_VAPID_PUBLIC_KEY || env.VAPID_PUBLIC_KEY || '').trim()
}

export function getVapidPrivateKey(env = process.env) {
  return String(env.YULU_VAPID_PRIVATE_KEY || env.VAPID_PRIVATE_KEY || '').trim()
}

export function getVapidSubject(env = process.env) {
  return String(env.YULU_VAPID_SUBJECT || env.VAPID_SUBJECT || 'mailto:richie@yulu.trolive.id').trim()
}

export function isWebPushConfigured(env = process.env) {
  return Boolean(getVapidPublicKey(env) && getVapidPrivateKey(env))
}

let vapidConfiguredKey = ''

export function ensureVapidConfigured(env = process.env) {
  const pub = getVapidPublicKey(env)
  const priv = getVapidPrivateKey(env)
  if (!pub || !priv) return false
  const cacheSig = `${pub.slice(0, 12)}:${priv.length}`
  if (vapidConfiguredKey === cacheSig) return true
  try {
    webPush.setVapidDetails(getVapidSubject(env), pub, priv)
    vapidConfiguredKey = cacheSig
    return true
  } catch {
    return false
  }
}

/**
 * Send a Web Push notification to all active subscriptions for a member ('richie' | 'renita').
 * Automatically prunes expired 404/410 subscriptions.
 */
export async function sendPushToSubscriptions(
  subs,
  payload,
  opts = {},
) {
  const env = opts.env ?? process.env
  const sender = opts.sendNotification ?? webPush.sendNotification.bind(webPush)
  const onDeleteExpired = opts.onDeleteExpired

  const configured = opts.sendNotification ? true : ensureVapidConfigured(env)
  if (!configured) {
    return { configured: false, totalSubscriptions: subs.length, sentCount: 0 }
  }
  if (!Array.isArray(subs) || subs.length === 0) {
    return { configured: true, totalSubscriptions: 0, sentCount: 0 }
  }

  const targetUrl = payload.url || '/?tab=couple'
  const bodyJson = JSON.stringify({
    title: payload.title || 'Yulu · Ruang Berdua',
    body: payload.body || 'Ada panggilan manis dari pasanganmu ✨',
    url: targetUrl,
    tag: payload.tag || 'yulu-couple',
    data: { ...(payload.data || {}), url: targetUrl },
  })

  let expiredCount = 0
  const settled = await Promise.allSettled(
    subs.map(async (sub) => {
      try {
        await sender(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          bodyJson,
          { TTL: 86_400, urgency: 'high' },
        )
        return true
      } catch (err) {
        const statusCode = err && typeof err === 'object' ? err.statusCode : undefined
        if ((statusCode === 404 || statusCode === 410) && typeof onDeleteExpired === 'function') {
          expiredCount++
          await Promise.resolve(onDeleteExpired(sub.endpoint)).catch(() => {})
        }
        return false
      }
    }),
  )

  const sentCount = settled.filter((r) => r.status === 'fulfilled' && r.value === true).length
  return {
    configured: true,
    totalSubscriptions: subs.length,
    sentCount,
    expiredCount,
  }
}
