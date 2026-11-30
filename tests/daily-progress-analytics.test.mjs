import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
import { createServer } from 'vite'
import { createServer as createHttpServer } from 'node:http'

import { computeDailyProgressModel } from '../src/lib/progressAnalytics.ts'
import { frequencyWeightOf } from '../src/lib/frequencyRank.ts'
import { selectHsk1RecallQueue } from '../src/lib/hsk1Srs.ts'
import { ALL_SCENES } from '../src/data/scenes/index.ts'

test('computeDailyProgressModel builds daily timeline, historical backfill, ranges, projections, and dynamic milestones', () => {
  const nowMs = new Date('2026-11-30T10:00:00+08:00').getTime()
  const model14 = computeDailyProgressModel({
    log: {
      '2026-11-28': { lessons: 1, cards: 6, newWords: 5, masteredWords: 2 },
      '2026-11-29': { lessons: 2, cards: 10, newWords: 7, masteredWords: 3 },
      '2026-11-30': { lessons: 1, cards: 8, newWords: 4, masteredWords: 2 },
    },
    mastery: {
      // Historical mastered word on 2026-11-20 (before direct newWords/masteredWords logging existed)
      '需要': {
        zh: '需要',
        state: 'mastered',
        attempts: 4,
        unaidedSuccesses: 3,
        assistedSuccesses: 0,
        lapses: 0,
        lastSeen: '2026-11-20',
        successDays: ['2026-11-18', '2026-11-19', '2026-11-20'],
      },
      '打算': {
        zh: '打算',
        state: 'learning',
        attempts: 1,
        unaidedSuccesses: 1,
        assistedSuccesses: 0,
        lapses: 0,
        lastSeen: '2026-11-25',
        successDays: ['2026-11-25'],
      },
    },
    cards: {},
    hsk1Progress: {
      version: 1,
      completedUnits: [1],
      unitBestScores: { 1: 95 },
      provenWords: ['你好', '谢谢'],
      toneDrillBest: 100,
      pinyinDrillBest: 100,
      strokeDrillBest: 100,
      completedNodes: { 1: ['kenali', 'dengar', 'ingat', 'kalimat', 'lulus'] },
      srsCards: {
        '你好': {
          zh: '你好',
          stability: 4,
          difficulty: 4,
          reps: 3,
          lapses: 0,
          due: nowMs + 86400_000,
          lastReview: new Date('2026-11-24T10:00:00+08:00').getTime(),
          lastScore: 100,
          recentRatings: [3, 3, 3],
        },
      },
      dailyLog: {
        '2026-11-27': { newWords: 3, masteredWords: 1, cards: 4, lessons: 1 },
      },
      lastUpdatedAt: nowMs,
    },
    history: [
      { t: new Date('2026-11-22T09:00:00+08:00').getTime(), course: 'hsk4a', kind: 'node', lesson: 1, title: 'Pelajaran 1' },
    ],
    knownWords: ['你好', '谢谢', '需要', '打算', '时候', '觉得', '可以', '工作', '问题', '今天'],
    isHsk1Track: false,
    todayKey: '2026-11-30',
    range: '14d',
    nowMs,
  })

  // 14-day window has 14 consecutive days ending today
  assert.equal(model14.points.length, 14)
  assert.equal(model14.points.at(-1)?.key, '2026-11-30')
  assert.equal(model14.points.at(-1)?.isToday, true)
  assert.equal(model14.points.at(-2)?.isYesterday, true)

  // Direct log values preserved on Nov 29 and Nov 30
  const nov29 = model14.points.find((p) => p.key === '2026-11-29')
  const nov30 = model14.points.find((p) => p.key === '2026-11-30')
  assert.equal(nov29?.newWords, 7)
  assert.equal(nov29?.masteredWords, 3)
  assert.equal(nov30?.newWords, 4)
  assert.equal(nov30?.masteredWords, 2)

  // HSK 1 dailyLog merged into Nov 27
  const nov27 = model14.points.find((p) => p.key === '2026-11-27')
  assert.ok(nov27 && nov27.newWords >= 3 && nov27.masteredWords >= 1)

  // Historical backfill captures Nov 20 mastery & Nov 22 history activity
  const nov20 = model14.points.find((p) => p.key === '2026-11-20')
  assert.ok(nov20 && nov20.masteredWords >= 1, 'mastered word backfilled on lastSeen date')
  assert.ok(model14.recordedDaysCount >= 7, 'records all active direct + backfilled days')

  // Cumulative mastered is monotonically non-decreasing
  for (let i = 1; i < model14.points.length; i++) {
    assert.ok(
      model14.points[i].cumulativeMastered >= model14.points[i - 1].cumulativeMastered,
      'cumulativeMastered must never decrease',
    )
  }

  // Projections for 14 / 30 / 60 / 90 days are non-decreasing
  assert.deepEqual(
    model14.projections.map((p) => p.days),
    [14, 30, 60, 90],
  )
  assert.ok(model14.weeklyWordsPace > 0)
  for (let i = 1; i < model14.projections.length; i++) {
    assert.ok(model14.projections[i].projectedMastered >= model14.projections[i - 1].projectedMastered)
  }

  // Dynamic milestone starts at 150 kata inti for early learners
  assert.equal(model14.milestone.targetCoreWords, 150)
  assert.match(model14.milestone.sentence, /150 kata inti/)

  // Range filters return expected lengths
  const model7 = computeDailyProgressModel({
    log: { '2026-11-30': { newWords: 3, masteredWords: 1, cards: 4, lessons: 1 } },
    mastery: {},
    cards: {},
    knownWords: ['你好'],
    todayKey: '2026-11-30',
    range: '7d',
    nowMs,
  })
  assert.equal(model7.points.length, 7)

  const model30 = computeDailyProgressModel({
    log: { '2026-11-30': { newWords: 3, masteredWords: 1, cards: 4, lessons: 1 } },
    mastery: {},
    cards: {},
    knownWords: ['你好'],
    todayKey: '2026-11-30',
    range: '30d',
    nowMs,
  })
  assert.equal(model30.points.length, 30)
})

test('HSK 1 SRS recall queue boosts high-frequency everyday words ahead of lower-frequency ties', () => {
  const nowMs = Date.now()
  const sampleWords = [
    { zh: '罕见词', pinyin: 'hǎnjiàncí', meaningId: 'kata jarang', exampleZh: '', examplePinyin: '', exampleId: '' },
    { zh: '可以', pinyin: 'kěyǐ', meaningId: 'boleh / bisa', exampleZh: '', examplePinyin: '', exampleId: '' },
    { zh: '你好', pinyin: 'nǐhǎo', meaningId: 'halo', exampleZh: '', examplePinyin: '', exampleId: '' },
  ]
  const cards = {
    '罕见词': { zh: '罕见词', stability: 1, difficulty: 5, reps: 1, lapses: 0, due: nowMs - 1000, lastReview: nowMs - 86400_000, lastScore: 80, recentRatings: [3] },
    '可以': { zh: '可以', stability: 1, difficulty: 5, reps: 1, lapses: 0, due: nowMs - 1000, lastReview: nowMs - 86400_000, lastScore: 80, recentRatings: [3] },
    '你好': { zh: '你好', stability: 1, difficulty: 5, reps: 1, lapses: 0, due: nowMs - 1000, lastReview: nowMs - 86400_000, lastScore: 80, recentRatings: [3] },
  }
  const queue = selectHsk1RecallQueue(cards, [], sampleWords, nowMs, 3)
  assert.equal(queue.length, 3)
  assert.ok(frequencyWeightOf(queue[0].zh) > frequencyWeightOf('罕见词'))
  assert.equal(queue.at(-1)?.zh, '罕见词')
})

test('HSK 2/3/4 and Kerja step builders order words by spoken frequency while preserving all words', async () => {
  const transport = createHttpServer()
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: { server: transport } }, appType: 'custom' })
  try {
    const ws = await server.ssrLoadModule('/src/lib/wordsSession.ts')
    const jc = await server.ssrLoadModule('/src/lib/jiaocheng.ts')
    const kj = await server.ssrLoadModule('/src/lib/kerja.ts')

    // HSK 4 teachVocab is sorted non-increasing by frequencyWeightOf
    const hsk4Words = ws.teachVocab(1)
    assert.ok(hsk4Words.length > 0)
    for (let i = 1; i < hsk4Words.length; i++) {
      assert.ok(
        frequencyWeightOf(hsk4Words[i - 1].zh) >= frequencyWeightOf(hsk4Words[i].zh),
        `HSK 4 teachVocab should be sorted by frequency (${hsk4Words[i - 1].zh} vs ${hsk4Words[i].zh})`,
      )
    }

    // HSK 2 & HSK 3 Jiaocheng wrap recalls are sorted non-increasing by frequencyWeightOf
    const jcWrap = jc.buildJiaochengSteps(1, 'wrap').filter((s) => s.kind === 'recall')
    assert.ok(jcWrap.length > 0)
    for (let i = 1; i < jcWrap.length; i++) {
      assert.ok(
        frequencyWeightOf(jcWrap[i - 1].word.zh) >= frequencyWeightOf(jcWrap[i].word.zh),
        'Jiaocheng wrap should order high-frequency words first',
      )
    }

    // Kerja wrap recalls are sorted non-increasing by frequencyWeightOf
    const kjWrap = kj.buildKerjaSteps(1, 'wrap').filter((s) => s.kind === 'recall')
    assert.ok(kjWrap.length > 0)
    for (let i = 1; i < kjWrap.length; i++) {
      assert.ok(
        frequencyWeightOf(kjWrap[i - 1].word.zh) >= frequencyWeightOf(kjWrap[i].word.zh),
        'Kerja wrap should order high-frequency words first',
      )
    }
  } finally {
    await server.close()
  }
})

test('Living Scenes now include HSK 1-3 real-life beginner scenes (bayar, arah, kenalan)', () => {
  const ids = new Set(ALL_SCENES.map((s) => s.id))
  assert.ok(ALL_SCENES.length >= 18)
  assert.ok(ids.has('harian-bayar'))
  assert.ok(ids.has('harian-arah'))
  assert.ok(ids.has('ngobrol-kenalan'))
})

test('SSR verifies HSK 1-4 connected ladder in CourseGate, DailyProgressChart, and real-world bridge in SessionSummary', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yulu-ladder-ssr-'))
  try {
    const entry = join(dir, 'entry.tsx')
    writeFileSync(
      entry,
      `
      import React from 'react'
      import { renderToStaticMarkup } from 'react-dom/server'
      import { StoreProvider } from '${join(process.cwd(), 'src/store/store.tsx')}'
      import { CourseProvider } from '${join(process.cwd(), 'src/lib/course.ts')}'
      import { CourseGate } from '${join(process.cwd(), 'src/components/CourseChooser.tsx')}'
      import { SessionSummary } from '${join(process.cwd(), 'src/components/SessionFlow.tsx')}'
      import { DailyProgressChart } from '${join(process.cwd(), 'src/components/DailyProgressChart.tsx')}'
      import { computeDailyProgressModel } from '${join(process.cwd(), 'src/lib/progressAnalytics.ts')}'

      export function renderAll() {
        const courseGateHtml = renderToStaticMarkup(
          React.createElement(CourseProvider, null,
            React.createElement(StoreProvider, null,
              React.createElement(CourseGate, { onPick: () => {} })
            )
          )
        )
        const summaryHtml = renderToStaticMarkup(
          React.createElement(StoreProvider, null,
            React.createElement(SessionSummary, {
              title: 'Pelajaran 1',
              words: ['微信', '付款', '朋友', '附近'],
              onOpenScene: () => {},
              onOpenSong: () => {},
              onOpenReflex: () => {},
            })
          )
        )
        const model = computeDailyProgressModel({
          log: {
            '2026-11-29': { newWords: 6, masteredWords: 2, cards: 8, lessons: 1 },
            '2026-11-30': { newWords: 5, masteredWords: 3, cards: 9, lessons: 1 },
          },
          mastery: {},
          cards: {},
          knownWords: ['你好', '谢谢', '可以', '时候', '问题'],
          todayKey: '2026-11-30',
          range: '14d',
        })
        const chartHtml = renderToStaticMarkup(
          React.createElement(DailyProgressChart, {
            model,
            range: '14d',
            onRangeChange: () => {},
            memberId: 'richie',
          })
        )
        return { courseGateHtml, summaryHtml, chartHtml }
      }
      `,
    )
    const result = await build({
      entryPoints: [entry],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      write: false,
      logLevel: 'silent',
      nodePaths: [join(process.cwd(), 'node_modules')],
      define: { 'import.meta.env': '{}' },
      plugins: [
        {
          name: 'headless-ladder-ssr',
          setup(b) {
            b.onResolve({ filter: /^react-dom$/ }, () => ({ path: 'react-dom', namespace: 'portal' }))
            b.onLoad({ filter: /.*/, namespace: 'portal' }, () => ({
              contents: 'export const createPortal = (c) => c;',
              loader: 'js',
            }))
            b.onResolve({ filter: /\.(css|bin|TXT)(\?url)?$/ }, (args) => ({ path: args.path, namespace: 'asset' }))
            b.onLoad({ filter: /.*/, namespace: 'asset' }, () => ({
              contents: 'export default "local-asset"',
              loader: 'js',
            }))
            b.onLoad({ filter: /[\/]src[\/]lib[\/].*\.ts$/ }, (args) => ({
              contents: readFileSync(args.path, 'utf8').replaceAll('import.meta.glob', '(() => ({}))'),
              loader: 'ts',
            }))
          },
        },
      ],
    })
    const out = join(dir, 'ladder-ssr.cjs')
    writeFileSync(out, result.outputFiles[0].contents)
    const mod = createRequire(import.meta.url)(out)
    const { courseGateHtml, summaryHtml, chartHtml } = mod.renderAll()

    // CourseGate displays the full connected HSK 1 -> HSK 2 -> HSK 3 -> HSK 4 -> Kerja ladder
    assert.match(courseGateHtml, /HSK 1/)
    assert.match(courseGateHtml, /HSK 2/)
    assert.match(courseGateHtml, /HSK 3/)
    assert.match(courseGateHtml, /HSK 4/)
    assert.match(courseGateHtml, /Mandarin Kerja/)

    // SessionSummary shows real-life practice bridge card
    assert.match(summaryHtml, /Langsung pakai di kehidupan nyata/)
    assert.match(summaryHtml, /Atau uji refleks spontan 60 detik/)

    // DailyProgressChart renders R2 Fit elements cleanly
    assert.match(chartHtml, /Hari per hari/)
    assert.match(chartHtml, /Kalau 14 hari terakhir berulang:/)
    assert.match(chartHtml, /7 hari/)
    assert.match(chartHtml, /14 hari/)
    assert.match(chartHtml, /30 hari/)
    assert.match(chartHtml, /Semua/)
    assert.match(chartHtml, /Kata baru/)
    assert.match(chartHtml, /Dikuasai \(Aman\)/)
    assert.match(chartHtml, /Target harian/)
    assert.match(chartHtml, /<svg/)
    assert.match(chartHtml, /<circle/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('daily-progress.css obeys PWA mobile rules (no backdrop-filter, no raw vh units)', () => {
  const css = readFileSync(join(process.cwd(), 'src/styles/daily-progress.css'), 'utf8')
  assert.doesNotMatch(css, /backdrop-filter/i)
  assert.doesNotMatch(css, /\d+vh\b/i)
})
