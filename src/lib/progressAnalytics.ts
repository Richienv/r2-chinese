// Pure analytics helpers for daily comparison, R2 Fit-style daily word tracking & projections
// (newWords, masteredWords, historical backfill, 14/30/60/90d milestones), and lexical category breakdown.
import type { Hsk1ProgressState } from './hsk1.ts'
import type { HistoryEvent } from './history.ts'
import type { MasteryRecord } from './mastery.ts'
import { graduationStatus, type Card } from './srs.ts'
import { computeDailyConversationCoverage, DAILY_CORE_TARGET } from './frequencyRank.ts'

export interface DailySeriesPoint {
  key: string
  label: string
  cards: number
  lessons: number
  isToday: boolean
}

export interface DailyComparisonResult {
  todayCards: number
  yesterdayCards: number
  deltaCards: number
  todayLessons: number
  yesterdayLessons: number
  series7Days: DailySeriesPoint[]
}

export type LexicalCategoryId = 'verb' | 'noun' | 'adj' | 'place' | 'time' | 'particle'

export interface CategoryBreakdownItem {
  category: LexicalCategoryId
  label: string
  mastered: number
  learning: number
  total: number
  pct: number
  accentHex: string
}

function formatLocalDayKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function parseDayKeyDate(todayKey: string, nowMs: number): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayKey)
  if (m) {
    const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0)
    if (!Number.isNaN(dt.getTime())) return dt
  }
  return new Date(nowMs)
}

const WEEKDAY_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'] as const

export function computeDailyComparison(
  log: Record<string, { lessons?: number; cards?: number }>,
  todayKey: string,
  nowMs = Date.now(),
): DailyComparisonResult {
  const anchor = parseDayKeyDate(todayKey, nowMs)
  const series7Days: DailySeriesPoint[] = []

  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(anchor)
    d.setDate(anchor.getDate() - offset)
    const k = formatLocalDayKey(d)
    const entry = log?.[k]
    series7Days.push({
      key: k,
      label: offset === 0 ? 'Hari ini' : WEEKDAY_SHORT[d.getDay()],
      cards: Math.max(0, Number(entry?.cards ?? 0)),
      lessons: Math.max(0, Number(entry?.lessons ?? 0)),
      isToday: offset === 0,
    })
  }

  const todayPoint = series7Days[6]
  const yesterdayPoint = series7Days[5]

  return {
    todayCards: todayPoint.cards,
    yesterdayCards: yesterdayPoint.cards,
    deltaCards: todayPoint.cards - yesterdayPoint.cards,
    todayLessons: todayPoint.lessons,
    yesterdayLessons: yesterdayPoint.lessons,
    series7Days,
  }
}

const PLACE_WORDS = new Set([
  '中国', '北京', '家', '学校', '饭店', '商店', '医院', '火车站', '上', '下',
  '前面', '后面', '里', '哪儿', '在', '办公室', '超市', '图书馆', '公园', '机场',
  '车站', '教室', '房间', '宿舍', '食堂', '银行', '邮局', '宾馆', '地方', '附近',
  '对面', '旁边', '中间', '东', '西', '南', '北',
])

const TIME_NUMBER_WORDS = new Set([
  '零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '百', '千', '万',
  '年', '月', '日', '号', '星期', '今天', '昨天', '明天', '现在', '上午', '中午',
  '下午', '晚上', '点', '分钟', '小时', '时候', '岁', '几', '多少', '刚才', '以前',
  '以后', '早', '晚', '时间', '总是', '经常',
])

const PARTICLE_GRAMMAR_WORDS = new Set([
  '我', '你', '他', '她', '我们', '你们', '他们', '的', '得', '地', '了', '着', '过',
  '吗', '呢', '吧', '啊', '不', '没', '很', '太', '都', '也', '就', '才', '又', '再',
  '和', '跟', '比', '把', '被', '因为', '所以', '虽然', '但是', '如果', '然后',
  '个', '本', '位', '张', '件', '条', '次', '遍', '这', '那', '谁', '什么', '哪', '怎么', '怎么样',
])

const HSK1_VERBS = new Set([
  '好', '谢谢', '不客气', '对不起', '没关系', '再见', '请', '喂', '想', '是', '叫',
  '认识', '吃', '喝', '买', '学习', '工作', '看', '听', '说', '读', '写', '爱',
  '下雨', '住', '睡觉', '去', '来', '回', '坐', '开', '会', '能', '看见', '喜欢',
  '有', '打电话', '做',
])

const HSK1_ADJS = new Set([
  '大', '小', '多', '少', '高兴', '漂亮', '冷', '热', '忙', '慢',
])

export function classifyLexicalCategory(zh: string, rawPos?: string): LexicalCategoryId {
  const cleanZh = zh.trim()
  const pos = (rawPos ?? '').trim().toLowerCase()

  if (PLACE_WORDS.has(cleanZh) || /loc\.|f\.|方位|处所/.test(pos)) return 'place'
  if (TIME_NUMBER_WORDS.has(cleanZh) || /num\.|time/.test(pos)) return 'time'
  if (
    PARTICLE_GRAMMAR_WORDS.has(cleanZh) ||
    /^(adv|conj|prep|pron|part|m\.|mod|int|num\.-m)/.test(pos)
  ) {
    return 'particle'
  }
  if (HSK1_ADJS.has(cleanZh) || /^adj/.test(pos)) return 'adj'
  if (HSK1_VERBS.has(cleanZh) || /^v\.|^v\//.test(pos)) return 'verb'
  return 'noun'
}

const CATEGORY_META: Array<{ id: LexicalCategoryId; label: string; accentHex: string }> = [
  { id: 'verb', label: 'Kata Kerja (Verb)', accentHex: '#0f766e' },
  { id: 'noun', label: 'Kata Benda (Noun)', accentHex: '#2563eb' },
  { id: 'adj', label: 'Kata Sifat (Adj)', accentHex: '#d97706' },
  { id: 'place', label: 'Tempat & Arah', accentHex: '#059669' },
  { id: 'time', label: 'Waktu & Angka', accentHex: '#7c3aed' },
  { id: 'particle', label: 'Partikel & Grammar', accentHex: '#db2777' },
]

export function computeCategoryBreakdown(
  mastery: Record<string, MasteryRecord>,
  hsk1ProvenWords: readonly string[],
  posLookup: (zh: string) => string | undefined,
): CategoryBreakdownItem[] {
  const buckets = new Map<LexicalCategoryId, { mastered: number; learning: number }>()
  for (const meta of CATEGORY_META) {
    buckets.set(meta.id, { mastered: 0, learning: 0 })
  }

  const seenZh = new Set<string>()
  for (const rec of Object.values(mastery ?? {})) {
    if (!rec?.zh) continue
    seenZh.add(rec.zh)
    const cat = classifyLexicalCategory(rec.zh, posLookup(rec.zh))
    const entry = buckets.get(cat)!
    if (rec.state === 'mastered') entry.mastered += 1
    else if (rec.unaidedSuccesses >= 1 || rec.attempts > 0) entry.learning += 1
  }

  for (const zh of hsk1ProvenWords ?? []) {
    if (!zh || seenZh.has(zh)) continue
    seenZh.add(zh)
    const cat = classifyLexicalCategory(zh, posLookup(zh))
    const entry = buckets.get(cat)!
    entry.mastered += 1
  }

  return CATEGORY_META.map((meta) => {
    const counts = buckets.get(meta.id)!
    const total = counts.mastered + counts.learning
    const pct = total > 0 ? Math.round((counts.mastered / total) * 100) : 0
    return {
      category: meta.id,
      label: meta.label,
      mastered: counts.mastered,
      learning: counts.learning,
      total,
      pct,
      accentHex: meta.accentHex,
    }
  })
}

/* ==========================================================================
 * R2 FIT-STYLE DAILY WORD TIMELINE, HISTORICAL BACKFILL & PROJECTION ENGINE
 * ========================================================================== */

export type ProgressRangeId = '7d' | '14d' | '30d' | 'all'

export interface DailyWordPoint {
  key: string
  /** Compact X-axis label e.g. "25 Nov" */
  axisLabel: string
  /** Friendly heading label e.g. "Hari ini", "Kemarin", "25 Nov 2026" */
  displayLabel: string
  /** Full date e.g. "Nov 25, 2026" / "25 Nov 2026" */
  pillDate: string
  newWords: number
  masteredWords: number
  cards: number
  lessons: number
  cumulativeMastered: number
  isToday: boolean
  isYesterday: boolean
}

export interface ProgressHorizonProjection {
  days: 14 | 30 | 60 | 90
  projectedMastered: number
  projectedCoveragePct: number
}

export interface ProgressMilestone {
  targetCoreWords: number
  targetSpeechPct: number
  remainingWords: number
  estimatedDays: number | null
  estimatedDateStr: string | null
  sentence: string
}

export interface DailyProgressModel {
  allPoints: DailyWordPoint[]
  points: DailyWordPoint[]
  recordedDaysCount: number
  fromDateLabel: string
  toDateLabel: string
  dailyTargetWords: number
  /** 14-day rolling pace */
  weeklyWordsPace: number
  avgNewPerDay: number
  avgMasteredPerDay: number
  totalMastered: number
  coveragePct: number
  coreKnownCount: number
  coreTargetCount: number
  projections: ProgressHorizonProjection[]
  milestone: ProgressMilestone
}

const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'] as const

function formatAxisDate(d: Date): string {
  return `${d.getDate()} ${MONTHS_ID[d.getMonth()]}`
}

function formatPillDate(d: Date): string {
  return `${d.getDate()} ${MONTHS_ID[d.getMonth()]} ${d.getFullYear()}`
}

function formatSlashDate(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  return `${dd}/${mm}/${d.getFullYear()}`
}

function coverageForCoreCount(rawCore: number): number {
  if (rawCore <= 0) return 0
  if (rawCore <= 500) return Math.round(68 * Math.pow(rawCore / 500, 0.58))
  if (rawCore <= 1000) return Math.round(68 + 12 * ((rawCore - 500) / 500))
  return Math.min(92, Math.round(80 + 12 * Math.min(1, (rawCore - 1000) / 1000)))
}

const MILESTONE_LADDER: ReadonlyArray<{ target: number; speechPct: number }> = [
  { target: 150, speechPct: 38 },
  { target: 300, speechPct: 50 },
  { target: 500, speechPct: 68 },
  { target: 1000, speechPct: 80 },
]

export function computeDailyProgressModel(input: {
  log: Record<string, { lessons?: number; cards?: number; newWords?: number; masteredWords?: number }>
  mastery: Record<string, MasteryRecord>
  cards: Record<string, Card>
  hsk1Progress?: Hsk1ProgressState | null
  history?: readonly HistoryEvent[]
  knownWords: Iterable<string>
  isHsk1Track?: boolean
  todayKey: string
  range: ProgressRangeId
  nowMs?: number
}): DailyProgressModel {
  const anchor = parseDayKeyDate(input.todayKey, input.nowMs ?? Date.now())
  const todayStr = formatLocalDayKey(anchor)
  const ydayDate = new Date(anchor)
  ydayDate.setDate(anchor.getDate() - 1)
  const ydayStr = formatLocalDayKey(ydayDate)

  type RawBucket = {
    cards: number
    lessons: number
    loggedNew: number
    loggedMastered: number
    backfillNew: number
    backfillMastered: number
  }
  const byDay = new Map<string, RawBucket>()
  const ensureDay = (k: string): RawBucket => {
    let b = byDay.get(k)
    if (!b) {
      b = { cards: 0, lessons: 0, loggedNew: 0, loggedMastered: 0, backfillNew: 0, backfillMastered: 0 }
      byDay.set(k, b)
    }
    return b
  }

  // 1. Direct daily log from main store
  for (const [k, entry] of Object.entries(input.log ?? {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !entry) continue
    const b = ensureDay(k)
    b.cards += Math.max(0, Number(entry.cards ?? 0))
    b.lessons += Math.max(0, Number(entry.lessons ?? 0))
    b.loggedNew += Math.max(0, Number(entry.newWords ?? 0))
    b.loggedMastered += Math.max(0, Number(entry.masteredWords ?? 0))
  }

  // 2. Direct daily log from HSK 1 progress
  if (input.hsk1Progress?.dailyLog) {
    for (const [k, entry] of Object.entries(input.hsk1Progress.dailyLog)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !entry) continue
      const b = ensureDay(k)
      b.cards = Math.max(b.cards, b.cards + Math.max(0, Number(entry.cards ?? 0)))
      b.lessons = Math.max(b.lessons, Math.max(0, Number(entry.lessons ?? 0)))
      b.loggedNew += Math.max(0, Number(entry.newWords ?? 0))
      b.loggedMastered += Math.max(0, Number(entry.masteredWords ?? 0))
    }
  }

  // 3. Backfill historical newWords & masteredWords from mastery records (lastSeen, successDays, state === 'mastered')
  const masteredSet = new Set<string>()
  const seenBackfillWord = new Set<string>()

  for (const [zh, rec] of Object.entries(input.mastery ?? {})) {
    if (!rec?.zh) continue
    seenBackfillWord.add(zh)
    const validSuccessDays = (rec.successDays ?? []).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
    const seenDay = rec.lastSeen && Number.isFinite(rec.lastSeen) && rec.lastSeen > 0
      ? formatLocalDayKey(new Date(rec.lastSeen))
      : null
    const firstDay = validSuccessDays[0] ?? seenDay
    if (firstDay) {
      ensureDay(firstDay).backfillNew += 1
    }
    const card = input.cards?.[zh]
    const isMastered = rec.state === 'mastered' || graduationStatus(card).isSafe
    if (isMastered) {
      masteredSet.add(zh)
      const gradDay =
        validSuccessDays[validSuccessDays.length - 1] ??
        (card?.lastReview ? formatLocalDayKey(new Date(card.lastReview)) : null) ??
        seenDay
      if (gradDay) {
        ensureDay(gradDay).backfillMastered += 1
      }
    }
  }

  // 4. Backfill from HSK 1 SRS cards & provenWords
  if (input.hsk1Progress) {
    for (const [zh, card] of Object.entries(input.hsk1Progress.srsCards ?? {})) {
      if (!card) continue
      const day = card.lastReview && card.lastReview > 0
        ? formatLocalDayKey(new Date(card.lastReview))
        : input.hsk1Progress.updatedAt > 0
          ? formatLocalDayKey(new Date(input.hsk1Progress.updatedAt))
          : todayStr
      if (!seenBackfillWord.has(zh)) {
        seenBackfillWord.add(zh)
        ensureDay(day).backfillNew += 1
      }
      if (card.reps >= 1 && (card.interval >= 3 || (input.hsk1Progress.provenWords ?? []).includes(zh))) {
        if (!masteredSet.has(zh)) {
          masteredSet.add(zh)
          ensureDay(day).backfillMastered += 1
        }
      }
    }
    const fallbackDay =
      input.hsk1Progress.updatedAt > 0
        ? formatLocalDayKey(new Date(input.hsk1Progress.updatedAt))
        : todayStr
    for (const zh of input.hsk1Progress.provenWords ?? []) {
      if (!zh || masteredSet.has(zh)) continue
      masteredSet.add(zh)
      if (!seenBackfillWord.has(zh)) {
        seenBackfillWord.add(zh)
        ensureDay(fallbackDay).backfillNew += 1
      }
      ensureDay(fallbackDay).backfillMastered += 1
    }
  }

  // 5. Backfill session counts from history events if log lacked them
  const historyLessonsByDay = new Map<string, number>()
  for (const ev of input.history ?? []) {
    if (!ev?.t || !Number.isFinite(ev.t)) continue
    const k = formatLocalDayKey(new Date(ev.t))
    const b = ensureDay(k)
    if (ev.kind === 'node' || ev.kind === 'drill') {
      historyLessonsByDay.set(k, (historyLessonsByDay.get(k) ?? 0) + 1)
    } else if (ev.kind === 'quiz' && b.cards === 0) {
      b.cards += 1
    }
  }
  for (const [k, cnt] of historyLessonsByDay.entries()) {
    const b = ensureDay(k)
    b.lessons = Math.max(b.lessons, cnt)
  }

  // Determine earliest active date (at least 7 days span ending at todayStr)
  const activeDayKeys = [...byDay.entries()]
    .filter(([, b]) => b.cards > 0 || b.lessons > 0 || b.loggedNew > 0 || b.loggedMastered > 0 || b.backfillNew > 0 || b.backfillMastered > 0)
    .map(([k]) => k)
    .filter((k) => k <= todayStr)
    .sort()

  const recordedDaysCount = activeDayKeys.length

  const minWindowDays = input.range === '30d' ? 30 : input.range === '14d' ? 14 : 7
  const minSpanStart = new Date(anchor)
  minSpanStart.setDate(anchor.getDate() - (minWindowDays - 1))
  const earliestKey = activeDayKeys[0] && activeDayKeys[0] < formatLocalDayKey(minSpanStart)
    ? activeDayKeys[0]
    : formatLocalDayKey(minSpanStart)
  const startDate = parseDayKeyDate(earliestKey, anchor.getTime())

  // Build contiguous day-by-day series from startDate to anchor (max 180 days window for clean SVG performance)
  const maxStart = new Date(anchor)
  maxStart.setDate(anchor.getDate() - 179)
  const cursor = startDate < maxStart ? new Date(maxStart) : new Date(startDate)

  const allPoints: DailyWordPoint[] = []
  let runningMastered = 0
  while (cursor <= anchor) {
    const k = formatLocalDayKey(cursor)
    const b = byDay.get(k)
    const newWords = b ? Math.max(b.loggedNew, b.backfillNew) : 0
    const masteredWords = b ? Math.max(b.loggedMastered, b.backfillMastered) : 0
    const cards = b?.cards ?? 0
    const lessons = b?.lessons ?? 0
    runningMastered += masteredWords
    const isToday = k === todayStr
    const isYesterday = k === ydayStr
    allPoints.push({
      key: k,
      axisLabel: formatAxisDate(cursor),
      displayLabel: isToday ? 'Hari ini' : isYesterday ? 'Kemarin' : formatPillDate(cursor),
      pillDate: formatPillDate(cursor),
      newWords,
      masteredWords,
      cards,
      lessons,
      cumulativeMastered: runningMastered,
      isToday,
      isYesterday,
    })
    cursor.setDate(cursor.getDate() + 1)
  }

  const totalMastered = Math.max(masteredSet.size, runningMastered)
  // Align final cumulative mastered so historical pre-window words reconcile cleanly
  if (allPoints.length > 0 && totalMastered > runningMastered) {
    const offset = totalMastered - runningMastered
    for (const pt of allPoints) pt.cumulativeMastered += offset
  }

  // Slice points for active range filter
  const rangeDays = input.range === '7d' ? 7 : input.range === '14d' ? 14 : input.range === '30d' ? 30 : allPoints.length
  const points = allPoints.slice(-Math.min(allPoints.length, Math.max(1, rangeDays)))

  // Compute 14-day rolling pace
  const last14 = allPoints.slice(-14)
  const denomDays = Math.max(1, last14.length)
  const sum14New = last14.reduce((s, p) => s + p.newWords, 0)
  const sum14Mastered = last14.reduce((s, p) => s + p.masteredWords, 0)
  const avgNewPerDay = Math.round((sum14New / denomDays) * 10) / 10
  const avgMasteredPerDay = Math.round((sum14Mastered / denomDays) * 10) / 10
  // Effective weekly progress velocity: max of mastered/week or new-words/week (weighted cleanly toward real acquisition)
  const effectiveDailyVelocity = Math.max(avgMasteredPerDay, Math.round(avgNewPerDay * 0.75 * 10) / 10)
  const weeklyWordsPace = Math.round(effectiveDailyVelocity * 7)

  const dailyCov = computeDailyConversationCoverage(input.knownWords)
  const projections: ProgressHorizonProjection[] = ([14, 30, 60, 90] as const).map((days) => {
    const added = Math.round(effectiveDailyVelocity * days)
    const projectedMastered = totalMastered + added
    const projectedCore = dailyCov.coreKnownCount + added
    return {
      days,
      projectedMastered,
      projectedCoveragePct: coverageForCoreCount(projectedCore),
    }
  })

  // Dynamic milestone: 150 -> 300 -> 500 -> 1000 core words
  const nextStep =
    MILESTONE_LADDER.find((m) => dailyCov.coreKnownCount < m.target) ??
    MILESTONE_LADDER[MILESTONE_LADDER.length - 1]
  const remainingWords = Math.max(0, nextStep.target - dailyCov.coreKnownCount)
  let estimatedDays: number | null = null
  let estimatedDateStr: string | null = null
  let sentence: string

  if (remainingWords === 0) {
    sentence = `Target ${nextStep.target.toLocaleString('id-ID')} kata inti (${nextStep.speechPct}% obrolan harian) sudah tercapai!`
  } else if (effectiveDailyVelocity > 0.05) {
    estimatedDays = Math.max(1, Math.ceil(remainingWords / effectiveDailyVelocity))
    const eta = new Date(anchor)
    eta.setDate(anchor.getDate() + estimatedDays)
    estimatedDateStr = formatSlashDate(eta)
    sentence = `Menuju ${nextStep.target.toLocaleString('id-ID')} kata inti (${nextStep.speechPct}% obrolan harian) sekitar ${estimatedDays} hari (${estimatedDateStr}).`
  } else {
    sentence = `Menuju ${nextStep.target.toLocaleString('id-ID')} kata inti (${nextStep.speechPct}% obrolan harian) — mulai 1 sesi hari ini untuk melihat perkiraan hari.`
  }

  return {
    allPoints,
    points,
    recordedDaysCount,
    fromDateLabel: points[0]?.pillDate ?? formatPillDate(anchor),
    toDateLabel: points[points.length - 1]?.pillDate ?? formatPillDate(anchor),
    dailyTargetWords: input.isHsk1Track ? 5 : 8,
    weeklyWordsPace,
    avgNewPerDay,
    avgMasteredPerDay,
    totalMastered,
    coveragePct: dailyCov.coveragePct,
    coreKnownCount: dailyCov.coreKnownCount,
    coreTargetCount: DAILY_CORE_TARGET,
    projections,
    milestone: {
      targetCoreWords: nextStep.target,
      targetSpeechPct: nextStep.speechPct,
      remainingWords,
      estimatedDays,
      estimatedDateStr,
      sentence,
    },
  }
}
