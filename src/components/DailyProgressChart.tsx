import { useEffect, useMemo, useState } from 'react'
import type { DailyProgressModel, ProgressRangeId } from '../lib/progressAnalytics'
import '../styles/daily-progress.css'

const RANGES: ReadonlyArray<{ id: ProgressRangeId; label: string }> = [
  { id: '7d', label: '7 hari' },
  { id: '14d', label: '14 hari' },
  { id: '30d', label: '30 hari' },
  { id: 'all', label: 'Semua' },
]

function formatIdDec(n: number): string {
  return n.toFixed(1).replace('.', ',')
}

export function DailyProgressChart({
  model,
  range,
  onRangeChange,
  memberId = 'richie',
}: {
  model: DailyProgressModel
  range: ProgressRangeId
  onRangeChange: (next: ProgressRangeId) => void
  memberId?: 'richie' | 'renita'
}) {
  const [showNew, setShowNew] = useState(true)
  const [showMastered, setShowMastered] = useState(true)
  const [showTarget, setShowTarget] = useState(true)
  const [selectedKey, setSelectedKey] = useState<string>('')

  const points = model.points
  useEffect(() => {
    if (!points.length) return
    if (!selectedKey || !points.some((p) => p.key === selectedKey)) {
      // Default to today (or last recorded day)
      const latestActive = [...points].reverse().find((p) => p.newWords > 0 || p.masteredWords > 0 || p.cards > 0)
      setSelectedKey(latestActive?.key ?? points[points.length - 1].key)
    }
  }, [points, selectedKey])

  const selectedIdx = useMemo(() => {
    const idx = points.findIndex((p) => p.key === selectedKey)
    return idx >= 0 ? idx : Math.max(0, points.length - 1)
  }, [points, selectedKey])

  const selectedPoint = points[selectedIdx] ?? points[points.length - 1]

  // Theme-aware calm colors matching R2 Fit clarity
  const newColor = memberId === 'renita' ? '#ec4899' : '#10b981'
  const masteredColor = memberId === 'renita' ? '#9d174d' : '#0f766e'
  const targetColor = '#d97706'

  // SVG layout coordinates (clean responsive viewBox)
  const W = 340
  const H = 164
  const padX = 14
  const padTop = 14
  const padBottom = 14
  const plotW = W - padX * 2
  const plotH = H - padTop - padBottom

  const maxVal = useMemo(() => {
    let m = showTarget ? model.dailyTargetWords : 4
    for (const p of points) {
      if (showNew && p.newWords > m) m = p.newWords
      if (showMastered && p.masteredWords > m) m = p.masteredWords
    }
    return Math.max(4, Math.ceil(m * 1.18))
  }, [points, showNew, showMastered, showTarget, model.dailyTargetWords])

  const xAt = (i: number) =>
    points.length <= 1 ? W / 2 : padX + (i / (points.length - 1)) * plotW
  const yAt = (v: number) =>
    padTop + plotH - (Math.max(0, v) / maxVal) * plotH

  const newPath = useMemo(
    () => points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(p.newWords).toFixed(1)}`).join(' '),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [points, maxVal],
  )
  const masteredPath = useMemo(
    () => points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(p.masteredWords).toFixed(1)}`).join(' '),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [points, maxVal],
  )

  const targetY = yAt(model.dailyTargetWords)
  const selectedX = xAt(selectedIdx)
  const midIdx = Math.floor((points.length - 1) / 2)
  const dotRadius = points.length > 25 ? 3 : 4

  return (
    <section className="r2-daily-card" aria-labelledby="daily-progress-heading">
      <div className="r2-daily-head">
        <h2 id="daily-progress-heading">Hari per hari</h2>
        <span>{model.recordedDaysCount} hari tercatat</span>
      </div>

      {/* Calm projection & coverage box (R2 Fit inner panel) */}
      <div className="r2-proj-box">
        <p className="r2-proj-headline">
          Kalau 14 hari terakhir berulang:{' '}
          <strong>+{model.weeklyWordsPace} kata/minggu</strong>
        </p>
        <p className="r2-proj-sub">
          rata-rata {formatIdDec(model.avgNewPerDay)} kata baru/hari · {model.totalMastered} kata dikuasai ·
          cakupan obrolan harian {model.coveragePct}% ({model.coreKnownCount.toLocaleString('id-ID')}/1.000 kata inti)
        </p>
        <div className="r2-proj-grid" aria-label="Proyeksi penguasaan kata">
          {model.projections.map((p) => (
            <div key={p.days} className="r2-proj-col">
              <small>{p.days} hari</small>
              <strong>{p.projectedMastered} kata</strong>
              <span>{p.projectedCoveragePct}% obrolan</span>
            </div>
          ))}
        </div>
        <p className="r2-proj-milestone">{model.milestone.sentence}</p>
      </div>

      {/* Range filter pills */}
      <div className="r2-range-row" role="tablist" aria-label="Rentang waktu grafik">
        {RANGES.map((r) => (
          <button
            key={r.id}
            type="button"
            role="tab"
            aria-selected={range === r.id}
            className={`r2-range-pill${range === r.id ? ' is-on' : ''}`}
            onClick={() => onRangeChange(r.id)}
          >
            {r.label}
          </button>
        ))}
      </div>

      {/* From / To date strip */}
      <div className="r2-dates-row">
        <div className="r2-date-field">
          <small>Dari</small>
          <div className="r2-date-pill">{model.fromDateLabel}</div>
        </div>
        <div className="r2-date-field">
          <small>Sampai</small>
          <div className="r2-date-pill">{model.toDateLabel}</div>
        </div>
      </div>

      {/* Toggleable legend pills */}
      <div className="r2-legend-row" role="group" aria-label="Tampilkan garis grafik">
        <button
          type="button"
          className={`r2-legend-pill${showNew ? '' : ' is-off'}`}
          aria-pressed={showNew}
          onClick={() => setShowNew((v) => !v)}
        >
          <i className="r2-legend-dash" style={{ background: newColor }} aria-hidden="true" />
          <span>Kata baru</span>
        </button>
        <button
          type="button"
          className={`r2-legend-pill${showMastered ? '' : ' is-off'}`}
          aria-pressed={showMastered}
          onClick={() => setShowMastered((v) => !v)}
        >
          <i className="r2-legend-dash" style={{ background: masteredColor }} aria-hidden="true" />
          <span>Dikuasai</span>
        </button>
        <button
          type="button"
          className={`r2-legend-pill${showTarget ? '' : ' is-off'}`}
          aria-pressed={showTarget}
          onClick={() => setShowTarget((v) => !v)}
        >
          <i className="r2-legend-dash" style={{ background: targetColor }} aria-hidden="true" />
          <span>Target harian</span>
        </button>
      </div>

      {/* Interactive SVG multi-line chart */}
      <div className="r2-svg-wrap">
        <svg
          className="r2-svg"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="Grafik kata baru dan dikuasai per hari"
        >
          {/* Faint horizontal gridlines */}
          {[0, 0.33, 0.66, 1].map((frac, idx) => {
            const y = padTop + plotH * frac
            return (
              <line
                key={idx}
                x1={padX}
                x2={W - padX}
                y1={y}
                y2={y}
                stroke="var(--line)"
                strokeWidth="1"
                opacity="0.7"
              />
            )
          })}

          {/* Vertical dashed selection line */}
          {points.length > 0 && (
            <line
              x1={selectedX}
              x2={selectedX}
              y1={padTop - 4}
              y2={H - padBottom + 4}
              stroke="var(--muted)"
              strokeWidth="1.2"
              strokeDasharray="3.5 3.5"
              opacity="0.55"
            />
          )}

          {/* Target reference line */}
          {showTarget && (
            <line
              x1={padX}
              x2={W - padX}
              y1={targetY}
              y2={targetY}
              stroke={targetColor}
              strokeWidth="2"
              opacity="0.82"
            />
          )}

          {/* New words line + dots */}
          {showNew && points.length > 1 && (
            <path
              d={newPath}
              fill="none"
              stroke={newColor}
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {showNew &&
            points.map((p, i) => (
              <circle
                key={`n-${p.key}`}
                cx={xAt(i)}
                cy={yAt(p.newWords)}
                r={i === selectedIdx ? dotRadius + 1.4 : dotRadius}
                fill={newColor}
                stroke="#fff"
                strokeWidth="1.8"
              />
            ))}

          {/* Mastered (Aman) words line + dots */}
          {showMastered && points.length > 1 && (
            <path
              d={masteredPath}
              fill="none"
              stroke={masteredColor}
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {showMastered &&
            points.map((p, i) => (
              <circle
                key={`m-${p.key}`}
                cx={xAt(i)}
                cy={yAt(p.masteredWords)}
                r={i === selectedIdx ? dotRadius + 1.4 : dotRadius}
                fill={masteredColor}
                stroke="#fff"
                strokeWidth="1.8"
              />
            ))}

          {/* Generous invisible tap columns for effortless finger selection on mobile */}
          {points.map((p, i) => {
            const cx = xAt(i)
            const halfStep = points.length <= 1 ? W / 2 : plotW / (points.length - 1) / 2
            return (
              <rect
                key={`hit-${p.key}`}
                x={Math.max(0, cx - halfStep)}
                y={0}
                width={Math.max(14, halfStep * 2)}
                height={H}
                fill="transparent"
                style={{ cursor: 'pointer' }}
                role="button"
                tabIndex={0}
                aria-label={`${p.displayLabel}: ${p.newWords} kata baru, ${p.masteredWords} dikuasai`}
                onClick={() => setSelectedKey(p.key)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setSelectedKey(p.key)
                  }
                }}
              />
            )
          })}
        </svg>

        {/* Clean 3-label X axis */}
        {points.length > 0 && (
          <div className="r2-xaxis" aria-hidden="true">
            <span>{points[0].axisLabel}</span>
            <span>{points[midIdx]?.axisLabel}</span>
            <span>{points[points.length - 1].axisLabel}</span>
          </div>
        )}
      </div>

      {/* Selected Day 2×2 Detail Card (R2 Fit Kemarin style) */}
      {selectedPoint && (
        <div className="r2-detail-card" aria-live="polite">
          <div className="r2-detail-head">
            <strong>{selectedPoint.displayLabel}</strong>
            <span>{selectedPoint.cumulativeMastered} kata aman</span>
          </div>
          <div className="r2-detail-grid">
            <div className="r2-detail-cell">
              <small>Kata baru</small>
              <strong>{selectedPoint.newWords} kata</strong>
            </div>
            <div className="r2-detail-cell">
              <small>Dikuasai (Aman)</small>
              <strong>{selectedPoint.masteredWords} kata</strong>
            </div>
            <div className="r2-detail-cell">
              <small>Langkah latihan</small>
              <strong>{selectedPoint.cards} langkah</strong>
            </div>
            <div className="r2-detail-cell">
              <small>Sesi selesai</small>
              <strong>{selectedPoint.lessons} sesi</strong>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
