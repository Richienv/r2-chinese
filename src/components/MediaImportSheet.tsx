import { useEffect, useMemo, useRef, useState } from 'react'
import { CloseIcon } from './Icons'
import type { MediaLesson } from '../data/songs/index.ts'
import { useCoupleProfile } from '../lib/coupleProfile'
import {
  fetchImportCapabilities,
  probeLocalVideoFile,
  readFileAsBase64,
  requestMediaImport,
  saveLocalVideoBlob,
  type ImportCapabilities,
} from '../lib/mediaLessons'
import { extractMediaSource, formatMediaTime } from '../lib/mediaUrl'

const IMPORT_STAGES = [
  'Membaca tautan & metadata video…',
  'Mengambil audio & teks Mandarin…',
  'Memecah kata, Pinyin, arti & tag HSK…',
  'Menyusun pelajaran interaktif & menyimpan…',
] as const

export function MediaImportSheet({
  open,
  onClose,
  onImported,
}: {
  open: boolean
  onClose: () => void
  onImported: (lesson: MediaLesson) => void
}) {
  const { activeId } = useCoupleProfile()
  const [tab, setTab] = useState<'url' | 'upload'>('url')
  const [rawInput, setRawInput] = useState('')
  const [sliceStartMin, setSliceStartMin] = useState('')
  const [sliceEndMin, setSliceEndMin] = useState('')
  const [showSlice, setShowSlice] = useState(false)

  // Direct Upload state
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [fileMeta, setFileMeta] = useState<{
    durationSec: number
    aspectRatio: '16:9' | '9:16' | '1:1'
  } | null>(null)
  const [clipTitle, setClipTitle] = useState('')
  const [clipCreator, setClipCreator] = useState('')
  const [clipPlatform, setClipPlatform] = useState<'upload' | 'xiaohongshu'>('upload')

  // Optional pasted transcript fallback (works even if video has no CC & GEMINI_API_KEY not yet set)
  const [showTranscriptFallback, setShowTranscriptFallback] = useState(false)
  const [manualTranscript, setManualTranscript] = useState('')

  // Status & 4-stage progress
  const [capabilities, setCapabilities] = useState<ImportCapabilities | null>(null)
  const [busy, setBusy] = useState(false)
  const [stageIdx, setStageIdx] = useState(0)
  const [notice, setNotice] = useState<{ kind: 'error' | 'info'; text: string } | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    void fetchImportCapabilities().then(setCapabilities)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (busy) {
          abortRef.current?.abort()
          abortRef.current = null
          setBusy(false)
        }
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, busy, onClose])

  useEffect(() => {
    if (!busy) return
    setStageIdx(0)
    const t1 = window.setTimeout(() => setStageIdx(1), 900)
    const t2 = window.setTimeout(() => setStageIdx(2), 2600)
    const t3 = window.setTimeout(() => setStageIdx(3), 5500)
    return () => {
      window.clearTimeout(t1)
      window.clearTimeout(t2)
      window.clearTimeout(t3)
    }
  }, [busy])

  const detected = useMemo(() => {
    if (!rawInput.trim()) return null
    return extractMediaSource(rawInput)
  }, [rawInput])

  if (!open) return null

  function handleCancelRequest() {
    abortRef.current?.abort()
    abortRef.current = null
    setBusy(false)
    setNotice({ kind: 'info', text: 'Proses impor dibatalkan. Kamu bisa ubah tautan atau coba lagi.' })
  }

  async function handleFilePicked(file: File | null) {
    setNotice(null)
    if (!file) return
    const maxBytes = 50 * 1024 * 1024
    if (file.size > maxBytes) {
      setNotice({ kind: 'error', text: 'Ukuran berkas melebihi 50 MB. Pilih klip pendek maksimal 3 menit ya.' })
      return
    }
    setSelectedFile(file)
    if (!clipTitle.trim()) {
      setClipTitle(file.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 60))
    }
    const meta = await probeLocalVideoFile(file)
    setFileMeta({ durationSec: meta.durationSec, aspectRatio: meta.aspectRatio })
    if (meta.durationSec > 195) {
      setNotice({
        kind: 'error',
        text: `Durasi klip ini ${formatMediaTime(meta.durationSec)} (batas unggah 3 menit). Potong dulu klipnya agar cepat diproses.`,
      })
    }
  }

  async function handleSubmitUrl() {
    setNotice(null)
    const parsed = extractMediaSource(rawInput)
    if (!parsed.ok) {
      setNotice({ kind: 'error', text: parsed.messageId })
      return
    }

    const startSec = sliceStartMin.trim() ? Math.max(0, Math.round(Number(sliceStartMin) * 60)) : 0
    const endSec = sliceEndMin.trim() ? Math.max(0, Math.round(Number(sliceEndMin) * 60)) : 0

    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true)

    const res = await requestMediaImport(
      manualTranscript.trim() && showTranscriptFallback
        ? {
            mode: 'transcript',
            rawInput,
            manualTranscript: manualTranscript.trim(),
            titleHint: clipTitle.trim() || undefined,
            createdByProfile: activeId,
          }
        : {
            mode: 'url',
            rawInput,
            ...(endSec > startSec ? { startOffsetSec: startSec, endOffsetSec: endSec } : {}),
            createdByProfile: activeId,
          },
      controller.signal,
    )

    abortRef.current = null
    setBusy(false)

    if (res.ok && res.lesson) {
      setRawInput('')
      setManualTranscript('')
      setShowTranscriptFallback(false)
      onImported(res.lesson)
      return
    }

    if (res.code === 'xhs_use_upload') {
      if (res.parsed?.titleHint) setClipTitle(res.parsed.titleHint)
      if (res.parsed?.authorHint) setClipCreator(res.parsed.authorHint)
      setClipPlatform('xiaohongshu')
      setTab('upload')
      setNotice({ kind: 'info', text: res.messageId || 'Lanjut unggah klip Xiaohongshu di tab ini.' })
      return
    }

    if (res.code === 'needs_gemini_or_transcript') {
      if (res.meta?.title) setClipTitle(res.meta.title)
      setShowTranscriptFallback(true)
      setNotice({
        kind: 'info',
        text:
          res.messageId ||
          'Video ini belum punya teks Mandarin (CC) bawaan. Tempel transkrip singkat di bawah atau pasang GEMINI_API_KEY di Vercel.',
      })
      return
    }

    if (res.code === 'video_too_long') {
      setShowSlice(true)
      setSliceStartMin('0')
      setSliceEndMin('2.5')
      setNotice({ kind: 'info', text: res.messageId || 'Pilih potongan 2–3 menit agar proses cepat.' })
      return
    }

    if (res.code !== 'aborted') {
      setNotice({
        kind: 'error',
        text: res.messageId || 'Gagal memproses tautan. Periksa koneksi lalu coba ulangi.',
      })
    }
  }

  async function handleSubmitUpload() {
    setNotice(null)
    if (!selectedFile && !manualTranscript.trim()) {
      setNotice({ kind: 'error', text: 'Pilih file video MP4/MOV terlebih dahulu.' })
      return
    }
    if (fileMeta && fileMeta.durationSec > 195) {
      setNotice({ kind: 'error', text: 'Klip unggahan maksimal 3 menit.' })
      return
    }

    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true)

    try {
      let localBlobId: string | undefined
      let videoBase64: string | undefined

      if (selectedFile) {
        localBlobId = `blob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
        await saveLocalVideoBlob(localBlobId, selectedFile)

        // Direct inline upload works smoothly up to 3.8 MB without requiring Vercel Blob token
        if (selectedFile.size <= 3.8 * 1024 * 1024) {
          videoBase64 = await readFileAsBase64(selectedFile)
        } else if (!manualTranscript.trim()) {
          setBusy(false)
          setShowTranscriptFallback(true)
          setNotice({
            kind: 'info',
            text: `Video ini ${(selectedFile.size / (1024 * 1024)).toFixed(1)} MB (di atas batas kirim langsung 3.8 MB sebelum Vercel Blob aktif). Kamu tetap bisa langsung belajar dengan menempel teks Mandarin singkatnya di bawah, atau pilih klip di bawah 3.8 MB!`,
          })
          return
        }
      }

      const res = await requestMediaImport(
        {
          mode: 'upload',
          uploadedFileName: selectedFile?.name || 'klip-mandarin.mp4',
          videoMimeType: selectedFile?.type || 'video/mp4',
          ...(videoBase64 ? { videoBase64 } : {}),
          ...(localBlobId ? { localBlobId } : {}),
          durationSec: fileMeta?.durationSec || undefined,
          aspectRatio: fileMeta?.aspectRatio || '9:16',
          titleHint: clipTitle.trim() || undefined,
          creatorName: clipCreator.trim() || undefined,
          sourcePlatform: clipPlatform,
          ...(manualTranscript.trim() ? { manualTranscript: manualTranscript.trim() } : {}),
          createdByProfile: activeId,
        },
        controller.signal,
      )

      abortRef.current = null
      setBusy(false)

      if (res.ok && res.lesson) {
        setSelectedFile(null)
        setFileMeta(null)
        setClipTitle('')
        setClipCreator('')
        setManualTranscript('')
        setShowTranscriptFallback(false)
        onImported(res.lesson)
        return
      }

      if (res.code === 'ai_not_configured' || res.code === 'no_speech_detected') {
        setShowTranscriptFallback(true)
      }
      if (res.code !== 'aborted') {
        setNotice({
          kind: 'error',
          text: res.messageId || 'Klip belum berhasil ditranskrip. Coba ulangi atau tempel transkrip singkatnya.',
        })
      }
    } catch {
      abortRef.current = null
      setBusy(false)
      setNotice({ kind: 'error', text: 'Gagal membaca berkas video. Coba pilih ulang berkas MP4/MOV kamu.' })
    }
  }

  return (
    <div
      className="song-sheet-scrim"
      role="presentation"
      onClick={(e) => {
        if (e.target !== e.currentTarget) return
        if (busy) {
          abortRef.current?.abort()
          abortRef.current = null
          setBusy(false)
        }
        onClose()
      }}
    >
      <div
        className="song-sheet imm-import-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Belajar dari Link atau Video"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="song-sheet-handle" aria-hidden="true" />
        <div className="imm-import-head">
          <div>
            <h2>Belajar dari Link / Video</h2>
            <p>Ubah YouTube, Xiaohongshu, atau klip MP4 menjadi pelajaran Mandarin interaktif.</p>
          </div>
          <button
            type="button"
            className="yulu-close-x"
            aria-label="Tutup panel impor"
            onClick={() => {
              if (busy) {
                abortRef.current?.abort()
                abortRef.current = null
                setBusy(false)
              }
              onClose()
            }}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <div className="imm-import-tabs" role="tablist" aria-label="Metode impor video">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'url'}
            className={`imm-import-tab${tab === 'url' ? ' is-on' : ''}`}
            disabled={busy}
            onClick={() => {
              setTab('url')
              setNotice(null)
            }}
          >
            Tempel Link
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'upload'}
            className={`imm-import-tab${tab === 'upload' ? ' is-on' : ''}`}
            disabled={busy}
            onClick={() => {
              setTab('upload')
              setNotice(null)
            }}
          >
            Unggah Klip (MP4/MOV)
          </button>
        </div>

        {busy ? (
          <div className="imm-progress-panel" role="status" aria-live="polite">
            <div className="imm-progress-title">Sedang menyusun pelajaran…</div>
            <ol className="imm-stage-list">
              {IMPORT_STAGES.map((label, idx) => {
                const state = idx < stageIdx ? 'done' : idx === stageIdx ? 'active' : 'pending'
                return (
                  <li key={label} className={`imm-stage-item is-${state}`}>
                    <span className="imm-stage-dot" aria-hidden="true">
                      {state === 'done' ? '✓' : idx + 1}
                    </span>
                    <span>{label}</span>
                  </li>
                )
              })}
            </ol>
            <button type="button" className="scene-secondary-btn" onClick={handleCancelRequest}>
              Batalkan
            </button>
          </div>
        ) : (
          <div className="imm-import-body">
            {tab === 'url' ? (
              <>
                <label className="imm-field-label" htmlFor="imm-url-input">
                  Tautan YouTube, Shorts, atau teks bagikan Xiaohongshu
                </label>
                <textarea
                  id="imm-url-input"
                  className="imm-textarea"
                  rows={3}
                  placeholder="Contoh: https://youtube.com/shorts/... atau langsung tempel teks share 小红书 (xhslink.com)"
                  value={rawInput}
                  onChange={(e) => {
                    setRawInput(e.target.value)
                    setNotice(null)
                  }}
                />

                {detected && (
                  <div className={`imm-detect-pill ${detected.ok ? 'is-ok' : 'is-warn'}`}>
                    {detected.ok ? (
                      detected.platform === 'youtube' ? (
                        <span>
                          ✓ {detected.isShort ? 'YouTube Shorts' : 'YouTube'} terdeteksi ({detected.youtubeId})
                        </span>
                      ) : (
                        <span>
                          ✓ Xiaohongshu terdeteksi
                          {detected.authorHint ? ` · ${detected.authorHint}` : ''}
                          {detected.titleHint ? ` — “${detected.titleHint.slice(0, 34)}”` : ''}
                        </span>
                      )
                    ) : (
                      <span>{detected.messageId}</span>
                    )}
                  </div>
                )}

                {detected?.ok && detected.platform === 'youtube' && (
                  <div className="imm-slice-wrap">
                    <button
                      type="button"
                      className="imm-text-link"
                      onClick={() => setShowSlice((v) => !v)}
                    >
                      {showSlice ? 'Sembunyikan pilihan potongan waktu' : 'Video panjang? Pilih potongan 2–3 menit'}
                    </button>
                    {showSlice && (
                      <div className="imm-slice-grid">
                        <label>
                          <span>Mulai (menit)</span>
                          <input
                            type="number"
                            min={0}
                            step={0.5}
                            placeholder="0"
                            value={sliceStartMin}
                            onChange={(e) => setSliceStartMin(e.target.value)}
                          />
                        </label>
                        <label>
                          <span>Selesai (menit)</span>
                          <input
                            type="number"
                            min={0.5}
                            step={0.5}
                            placeholder="2.5"
                            value={sliceEndMin}
                            onChange={(e) => setSliceEndMin(e.target.value)}
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/mp4,video/quicktime,video/webm,audio/mp4,audio/mpeg"
                  className="imm-sr-file"
                  onChange={(e) => void handleFilePicked(e.target.files?.[0] ?? null)}
                />
                <button
                  type="button"
                  className={`imm-dropzone${selectedFile ? ' has-file' : ''}`}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {selectedFile ? (
                    <>
                      <strong>{selectedFile.name}</strong>
                      <span>
                        {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
                        {fileMeta?.durationSec ? ` · ${formatMediaTime(fileMeta.durationSec)}` : ''}
                        {fileMeta?.aspectRatio ? ` · ${fileMeta.aspectRatio}` : ''} · Ketuk untuk ganti
                      </span>
                    </>
                  ) : (
                    <>
                      <strong>Pilih Klip MP4 / MOV dari perangkat</strong>
                      <span>
                        Simpan video dari Xiaohongshu lalu unggah di sini (maks 3 menit ·{' '}
                        {capabilities?.blobConfigured ? 'hingga 50 MB' : 'transkrip otomatis langsung hingga 3.8 MB'})
                      </span>
                    </>
                  )}
                </button>

                <div className="imm-meta-inputs">
                  <input
                    type="text"
                    className="imm-input"
                    placeholder="Judul klip (opsional)"
                    value={clipTitle}
                    onChange={(e) => setClipTitle(e.target.value)}
                  />
                </div>
              </>
            )}

            <div className="imm-fallback-toggle-row">
              <button
                type="button"
                className="imm-text-link"
                onClick={() => setShowTranscriptFallback((v) => !v)}
              >
                {showTranscriptFallback
                  ? 'Sembunyikan kotak teks Mandarin'
                  : 'Punya lirik / teks Mandarin sendiri? Tempel di sini'}
              </button>
            </div>

            {showTranscriptFallback && (
              <div className="imm-transcript-box">
                <label className="imm-field-label" htmlFor="imm-transcript-input">
                  Teks / transkrip Mandarin (opsional — boleh pakai timestamp mis. 0:05 你好)
                </label>
                <textarea
                  id="imm-transcript-input"
                  className="imm-textarea"
                  rows={4}
                  placeholder={'0:00 今天带你们来看一家咖啡店\n0:05 这家店拍照真的太出片了'}
                  value={manualTranscript}
                  onChange={(e) => setManualTranscript(e.target.value)}
                />
              </div>
            )}

            {notice && (
              <div className={`imm-notice is-${notice.kind}`} role="status">
                {notice.text}
              </div>
            )}

            {capabilities && (
              <div className="imm-cap-row" aria-label="Status mesin transkrip">
                <span className={`imm-cap-chip${capabilities.geminiConfigured ? ' is-on' : ''}`}>
                  {capabilities.geminiConfigured
                    ? `Gemini Aktif (${capabilities.geminiModel})`
                    : 'Slot Gemini Siap (opsional di Vercel)'}
                </span>
                <span className={`imm-cap-chip${capabilities.openaiConfigured ? ' is-on' : ''}`}>
                  {capabilities.openaiConfigured ? 'OpenAI Aktif' : 'Kamus Lokal Aktif'}
                </span>
              </div>
            )}

            <div className="imm-import-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="yulu-modal-later-btn"
                onClick={onClose}
              >
                Nanti Saja
              </button>
              <button
                type="button"
                className="scene-primary-btn"
                style={{ flex: '1 1 auto' }}
                onClick={() => {
                  if (tab === 'url') void handleSubmitUrl()
                  else void handleSubmitUpload()
                }}
              >
                {tab === 'url'
                  ? manualTranscript.trim() && showTranscriptFallback
                    ? 'Buat Pelajaran dari Teks'
                    : 'Analisis & Buat Pelajaran'
                  : 'Transkrip & Buka Pelajaran'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
