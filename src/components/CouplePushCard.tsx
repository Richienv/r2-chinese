import { useCallback, useEffect, useState } from 'react'
import type { CoupleMemberId } from '../lib/coupleProfile'
import {
  fetchYuluPushStatus,
  sendTestYuluPush,
  subscribeYuluPush,
  unsubscribeYuluPush,
  type YuluPushStatus,
} from '../lib/pwa'

export function CouplePushCard({
  member,
}: {
  member: CoupleMemberId
  partnerName?: string
}) {
  const [status, setStatus] = useState<YuluPushStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    const next = await fetchYuluPushStatus(member)
    setStatus(next)
  }, [member])

  useEffect(() => {
    void refresh()
  }, [refresh])

  async function handleEnable() {
    setBusy(true)
    setNote(null)
    try {
      const res = await subscribeYuluPush(member)
      setNote(res.ok ? 'Aktif ✓' : res.error || 'Belum aktif.')
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  async function handleTest() {
    setBusy(true)
    setNote(null)
    try {
      const res = await sendTestYuluPush(member)
      setNote(res.ok && res.sentCount > 0 ? 'Notif tes terkirim ✓' : 'Aktifkan dulu.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDisable() {
    setBusy(true)
    setNote(null)
    try {
      await unsubscribeYuluPush(member)
      setNote('Dimatikan')
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  const active = Boolean(status?.subscribed && status.permission === 'granted')

  return (
    <section className={`cs-push-card${active ? ' is-active' : ''}`} aria-label="Notifikasi Lock Screen">
      <div className="cs-push-head">
        <div className="cs-push-copy-col">
          <div className="cs-push-copy">
            <strong>🔔 Notifikasi HP</strong>
            {active && <span className="cs-muted-tag">Aktif</span>}
          </div>
          <p className="cs-card-desc">Terima bunyi panggilan & pengingat belajar langsung di layar HP.</p>
        </div>
        <div className="cs-push-actions">
          {!active ? (
            <button
              type="button"
              className="cs-btn-primary-sm"
              disabled={busy || status?.configured === false}
              onClick={() => void handleEnable()}
            >
              {busy ? '…' : 'Aktifkan'}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="cs-btn-ghost-sm"
                disabled={busy}
                onClick={() => void handleTest()}
              >
                Tes
              </button>
              <button
                type="button"
                className="cs-btn-ghost-sm"
                disabled={busy}
                onClick={() => void handleDisable()}
              >
                Matikan
              </button>
            </>
          )}
        </div>
      </div>
      {note && <div className="cs-inline-note" role="status">{note}</div>}
    </section>
  )
}
