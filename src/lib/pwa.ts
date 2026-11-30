/**
 * Active Service Worker registration + VAPID Web Push helpers for Yulu PWA.
 * Uses network-first navigation in `/sw.js` so iPhone Home Screen PWA never gets stuck on stale HTML,
 * while enabling Lock-Screen Web Push notifications between Richie & Renita.
 */
import type { CoupleMemberId } from './coupleProfile'
import { isQaSandboxMode } from './qaSandbox'

export const SW_UPDATE_READY_EVENT = 'yulu:sw-update-ready'

let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null

function notifySwUpdateReady(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(SW_UPDATE_READY_EVENT))
}

export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(null)
  }

  const purgeStaleCaches = () => {
    if ('caches' in window) {
      void window.caches
        .keys()
        .then((keys) =>
          Promise.all(
            // Preserve offline study-music storage and active v4 caches
            keys
              .filter(
                (key) =>
                  key.startsWith('yulu-') &&
                  !key.includes('v4-yulu-push-sin1') &&
                  !key.startsWith('study-music-'),
              )
              .map((key) => window.caches.delete(key)),
          ),
        )
        .catch(() => {})
    }
  }

  window.addEventListener('vite:preloadError', () => {
    purgeStaleCaches()
  })

  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        // Check for SW updates silently without ever forcing a hard page refresh
        void reg.update().catch(() => {})
        if (reg.waiting) {
          if (navigator.serviceWorker.controller) notifySwUpdateReady()
          reg.waiting.postMessage({ type: 'skip-waiting' })
        }
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing
          if (!installing) return
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              notifySwUpdateReady()
              installing.postMessage({ type: 'skip-waiting' })
            }
          })
        })
        return reg
      })
      .catch(() => null)
  }

  return swRegistrationPromise
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export interface YuluPushStatus {
  supported: boolean
  configured: boolean
  permission: NotificationPermission | 'unsupported'
  subscribed: boolean
  subscriptionCount: number
  partnerSubscriptionCount: number
  publicKey: string
}

export async function fetchYuluPushStatus(member: CoupleMemberId): Promise<YuluPushStatus> {
  const supported = isWebPushSupported()
  const permission: NotificationPermission | 'unsupported' =
    supported && typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'

  if (isQaSandboxMode()) {
    return {
      supported,
      configured: true,
      permission,
      subscribed: false,
      subscriptionCount: 0,
      partnerSubscriptionCount: 1,
      publicKey: '',
    }
  }

  let configured = false
  let publicKey = ''
  let subscriptionCount = 0
  let partnerSubscriptionCount = 0
  let subscribed = false

  try {
    const res = await fetch(`/api/push?action=config&member=${encodeURIComponent(member)}`, {
      cache: 'no-store',
    })
    if (res.ok) {
      const data = (await res.json()) as {
        configured?: boolean
        publicKey?: string
        subscriptionCount?: number
        partnerSubscriptionCount?: number
      }
      configured = Boolean(data.configured)
      publicKey = data.publicKey ?? ''
      subscriptionCount = Number(data.subscriptionCount ?? 0)
      partnerSubscriptionCount = Number(data.partnerSubscriptionCount ?? 0)
    }
  } catch {
    /* offline */
  }

  if (supported) {
    try {
      const reg = (await registerServiceWorker()) ?? (await navigator.serviceWorker.ready)
      const sub = await reg?.pushManager.getSubscription()
      subscribed = Boolean(sub)
    } catch {
      subscribed = false
    }
  }

  return {
    supported,
    configured,
    permission,
    subscribed,
    subscriptionCount,
    partnerSubscriptionCount,
    publicKey,
  }
}

export async function subscribeYuluPush(
  member: CoupleMemberId,
): Promise<{ ok: boolean; error?: string; subscriptionCount?: number }> {
  if (!isWebPushSupported()) {
    return { ok: false, error: 'Browser belum mendukung Web Push. Tambahkan Yulu ke Home Screen iPhone terlebih dahulu.' }
  }
  if (isQaSandboxMode()) {
    return { ok: true, subscriptionCount: 1 }
  }
  const status = await fetchYuluPushStatus(member)
  if (!status.configured || !status.publicKey) {
    return { ok: false, error: 'Kunci VAPID server belum dikonfigurasi.' }
  }
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') {
    return { ok: false, error: 'Izin notifikasi belum diaktifkan di perangkat ini.' }
  }
  const reg = (await registerServiceWorker()) ?? (await navigator.serviceWorker.ready)
  if (!reg) return { ok: false, error: 'Service Worker belum siap.' }

  let sub = await reg.pushManager.getSubscription()
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(status.publicKey) as unknown as BufferSource,
    })
  }
  const res = await fetch('/api/push?action=subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      member,
      subscription: sub.toJSON(),
      userAgent: navigator.userAgent,
    }),
  })
  const json = (await res.json().catch(() => null)) as { ok?: boolean; subscriptionCount?: number } | null
  if (!res.ok || !json?.ok) {
    return { ok: false, error: 'Gagal menyimpan langganan notifikasi ke server.' }
  }
  return { ok: true, subscriptionCount: json.subscriptionCount ?? 1 }
}

export async function unsubscribeYuluPush(member: CoupleMemberId): Promise<boolean> {
  if (!isWebPushSupported()) return false
  try {
    const reg = await navigator.serviceWorker.getRegistration('/')
    const sub = await reg?.pushManager.getSubscription()
    if (!sub) return true
    const endpoint = sub.endpoint
    await sub.unsubscribe()
    if (!isQaSandboxMode()) {
      await fetch('/api/push?action=unsubscribe', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ member, endpoint }),
      })
    }
    return true
  } catch {
    return false
  }
}

export async function sendTestYuluPush(
  member: CoupleMemberId,
): Promise<{ ok: boolean; sentCount: number; totalSubscriptions: number }> {
  if (isQaSandboxMode()) {
    return { ok: true, sentCount: 1, totalSubscriptions: 1 }
  }
  const res = await fetch('/api/push?action=test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ member }),
  })
  const json = (await res.json().catch(() => null)) as {
    ok?: boolean
    sentCount?: number
    totalSubscriptions?: number
  } | null
  return {
    ok: Boolean(res.ok && json?.ok),
    sentCount: Number(json?.sentCount ?? 0),
    totalSubscriptions: Number(json?.totalSubscriptions ?? 0),
  }
}
