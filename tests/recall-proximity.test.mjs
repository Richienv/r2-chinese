import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import {
  appendEndOfSessionCard,
  evaluateRecallAttempt,
  insertRequeueCard,
  parsePinyinSyllables,
} from '../src/lib/recallProximity.ts'
import {
  consecutiveStreakOf,
  DAY,
  graduationStatus,
  newCard,
  schedule,
} from '../src/lib/srs.ts'
import { applyEvent, undoEvent, wordState } from '../src/lib/learningEngine.ts'

const SHUXI = {
  zh: '熟悉',
  pinyin: 'shúxī',
  en: 'to be familiar with; know well',
  id: 'familiar, udah kenal banget',
  pos: 'v.',
}

const SAMPLE_PEERS = [
  { zh: '熟悉', pinyin: 'shúxi', en: 'to be familiar with', pos: 'v.', note: '' },
  { zh: '学习', pinyin: 'xuéxí', en: 'to study; learn', pos: 'v.', note: '' },
  { zh: '了解', pinyin: 'liǎojiě', en: 'to understand; know well', pos: 'v.', note: '' },
  { zh: '认识', pinyin: 'rènshi', en: 'to know; recognize', pos: 'v.', note: '' },
  { zh: '法律', pinyin: 'fǎlǜ', en: 'law', pos: 'n.', note: '' },
  { zh: '或者', pinyin: 'huòzhě', en: 'or', pos: 'conj.', note: '' },
  { zh: '还是', pinyin: 'háishi', en: 'or', pos: 'adv.', note: '' },
]

test('parsePinyinSyllables splits tone marks, numbers, and space-less pinyin without ambiguity', () => {
  assert.deepEqual(parsePinyinSyllables('shúxī', true), [
    { base: 'shu', tone: 2 },
    { base: 'xi', tone: 1 },
  ])
  assert.deepEqual(parsePinyinSyllables('shúxi', true), [
    { base: 'shu', tone: 2 },
    { base: 'xi', tone: 5 },
  ])
  assert.deepEqual(parsePinyinSyllables('shu2xi1', false), [
    { base: 'shu', tone: 2 },
    { base: 'xi', tone: 1 },
  ])
  assert.deepEqual(parsePinyinSyllables('bangong', false), [
    { base: 'ban', tone: 0 },
    { base: 'gong', tone: 0 },
  ])
})

test('far / empty / gaveUp triggers again rating and automatic in-session re-queue', () => {
  const empty = evaluateRecallAttempt({ input: '', word: SHUXI, mode: 'reading' })
  assert.equal(empty.zone, 'far')
  assert.equal(empty.score, 0)
  assert.equal(empty.recommendedRating, 'again')
  assert.equal(empty.shouldRequeue, true)

  const gaveUp = evaluateRecallAttempt({ input: 'familiar', word: SHUXI, mode: 'reading', gaveUp: true })
  assert.equal(gaveUp.zone, 'far')
  assert.equal(gaveUp.shouldRequeue, true)

  const wrong = evaluateRecallAttempt({ input: 'sepeda gunung', word: SHUXI, mode: 'reading' })
  assert.equal(wrong.zone, 'far')
  assert.ok(wrong.score < 35)
  assert.equal(wrong.recommendedRating, 'again')
  assert.equal(wrong.shouldRequeue, true)
})

test('reading mode accepts Indonesian & English synonyms, tonal pinyin, toneless pinyin (80% almost), typos, and voice', () => {
  // Indonesian synonym
  const idSyn = evaluateRecallAttempt({ input: 'akrab', word: SHUXI, mode: 'reading', responseMs: 4200 })
  assert.equal(idSyn.zone, 'exact')
  assert.ok(idSyn.score >= 90)
  assert.equal(idSyn.recommendedRating, 'good')

  // Indonesian stemmed phrase
  const idStem = evaluateRecallAttempt({ input: 'mengenal baik', word: SHUXI, mode: 'reading', responseMs: 5000 })
  assert.equal(idStem.zone, 'exact')

  // English meaning
  const enExact = evaluateRecallAttempt({ input: 'familiar', word: SHUXI, mode: 'reading', responseMs: 5000 })
  assert.equal(enExact.zone, 'exact')

  // Small typo in meaning -> almost
  const typo = evaluateRecallAttempt({ input: 'familar', word: SHUXI, mode: 'reading' })
  assert.equal(typo.zone, 'almost')
  assert.equal(typo.recommendedRating, 'hard')
  assert.equal(typo.canQuickFix, true)

  // Pinyin with exact tone marks & tone numbers -> exact
  const pyMark = evaluateRecallAttempt({ input: 'shúxī', word: SHUXI, mode: 'reading', responseMs: 4000 })
  assert.equal(pyMark.zone, 'exact')
  assert.equal(pyMark.score, 100)

  const pyNum = evaluateRecallAttempt({ input: 'shu2xi1', word: SHUXI, mode: 'reading', responseMs: 4000 })
  assert.equal(pyNum.zone, 'exact')
  assert.equal(pyNum.score, 100)

  // Toneless pinyin -> 80% almost + exact tone hint!
  const pyNoTone = evaluateRecallAttempt({ input: 'shuxi', word: SHUXI, mode: 'reading' })
  assert.equal(pyNoTone.zone, 'almost')
  assert.equal(pyNoTone.score, 80)
  assert.equal(pyNoTone.recommendedRating, 'hard')
  assert.match(pyNoTone.reason, /2–1/)

  // Wrong tones -> almost
  const pyWrongTone = evaluateRecallAttempt({ input: 'shu4xi3', word: SHUXI, mode: 'reading' })
  assert.equal(pyWrongTone.zone, 'almost')
  assert.equal(pyWrongTone.recommendedRating, 'hard')

  // Voice recognition in reading mode
  const voiceOk = evaluateRecallAttempt({
    input: '熟悉',
    word: SHUXI,
    mode: 'reading',
    inputMethod: 'voice',
    responseMs: 4000,
  })
  assert.equal(voiceOk.zone, 'exact')
  assert.equal(voiceOk.score, 100)
})

test('recall mode detects reversed Hanzi, homophones, near-synonyms, partial chars, and hint caps', () => {
  // Reversed character order -> 80% almost
  const swapped = evaluateRecallAttempt({ input: '悉熟', word: SHUXI, mode: 'recall', peers: SAMPLE_PEERS })
  assert.equal(swapped.zone, 'almost')
  assert.equal(swapped.score, 80)
  assert.match(swapped.reason, /terbalik/i)

  // Homophone character substitution (熟习 vs 熟悉) -> almost + homophone diagnostic
  const homo = evaluateRecallAttempt({ input: '熟习', word: SHUXI, mode: 'recall', peers: SAMPLE_PEERS })
  assert.equal(homo.zone, 'almost')
  assert.equal(homo.matchedBy, 'homophone')
  assert.match(homo.reason, /熟/)
  assert.match(homo.reason, /悉/)

  // Near-synonym (或者 vs 还是) -> almost + nearSynonym attached
  const syn = evaluateRecallAttempt({
    input: '或者',
    word: { zh: '还是', pinyin: 'háishi', en: 'or', pos: 'adv.' },
    mode: 'recall',
    peers: SAMPLE_PEERS,
  })
  assert.equal(syn.zone, 'almost')
  assert.equal(syn.matchedBy, 'synonym')
  assert.ok(syn.nearSynonym)

  // 1 of 2 characters right -> partial (35-64%)
  const partial = evaluateRecallAttempt({ input: '熟人', word: SHUXI, mode: 'recall', peers: SAMPLE_PEERS })
  assert.equal(partial.zone, 'partial')
  assert.ok(partial.score >= 35 && partial.score <= 64)
  assert.equal(partial.offerEndRequeue, true)

  // 1 hint caps exact answer to almost / hard
  const oneHint = evaluateRecallAttempt({ input: '熟悉', word: SHUXI, mode: 'recall', hintsUsed: 1 })
  assert.equal(oneHint.zone, 'almost')
  assert.equal(oneHint.recommendedRating, 'hard')

  // 2 hints caps exact answer to partial / hard (1 day)
  const twoHints = evaluateRecallAttempt({ input: '熟悉', word: SHUXI, mode: 'recall', hintsUsed: 2 })
  assert.equal(twoHints.zone, 'partial')
  assert.equal(twoHints.recommendedRating, 'hard')
  assert.equal(twoHints.recommendedDelayDays, 1)
})

test('response latency calibrates easy (<3.5s & streak>=2), good (3.5-12s), and cautious hard (>12s)', () => {
  const fastSafe = evaluateRecallAttempt({
    input: '熟悉',
    word: SHUXI,
    mode: 'recall',
    responseMs: 2100,
    priorConsecutiveCorrect: 2,
  })
  assert.equal(fastSafe.zone, 'exact')
  assert.equal(fastSafe.recommendedRating, 'easy')

  const normal = evaluateRecallAttempt({
    input: '熟悉',
    word: SHUXI,
    mode: 'recall',
    responseMs: 5200,
    priorConsecutiveCorrect: 2,
  })
  assert.equal(normal.zone, 'exact')
  assert.equal(normal.recommendedRating, 'good')

  const slow = evaluateRecallAttempt({
    input: '熟悉',
    word: SHUXI,
    mode: 'recall',
    responseMs: 15_500,
    priorConsecutiveCorrect: 2,
  })
  assert.equal(slow.zone, 'exact')
  assert.equal(slow.recommendedRating, 'hard')
})

test('FSRS Memory Graduation Ladder: 0x -> 1x -> 2x -> 3x Aman (14d -> 30d -> 90d), holds on almost, resets on again', () => {
  let t = Date.UTC(2026, 10, 1, 9)
  let card = newCard('熟悉', 1, t)
  assert.equal(graduationStatus(card).stage, 'new')
  assert.equal(graduationStatus(card).isSafe, false)

  // 1st clean recall -> 1x (Mulai Nempel, 1-3d)
  card = schedule(card, 'good', t, false, undefined, { proximity: 'exact', score: 96, responseMs: 4200 })
  assert.equal(card.consecutiveCorrect, 1)
  assert.equal(graduationStatus(card).stage, 'sticking')
  assert.ok(card.interval >= 1 && card.interval <= 3)

  // Almost / hard does NOT promote streak
  t = card.due + 1000
  const afterAlmost = schedule(card, 'hard', t, false, undefined, { assisted: true, proximity: 'almost', score: 80 })
  assert.equal(afterAlmost.consecutiveCorrect, 1)
  assert.equal(graduationStatus(afterAlmost).isSafe, false)

  // 2nd clean recall -> 2x (Makin Kuat, >=5d)
  t = afterAlmost.due + 1000
  card = schedule(afterAlmost, 'good', t, false, undefined, { proximity: 'exact', score: 100, responseMs: 4000 })
  assert.equal(card.consecutiveCorrect, 2)
  assert.equal(graduationStatus(card).stage, 'strong')
  assert.ok(card.interval >= 5)

  // 3rd clean recall -> 3x 🛡️ AMAN (>=14d stability boost!)
  t = card.due + 1000
  card = schedule(card, 'good', t, false, undefined, { proximity: 'exact', score: 100, responseMs: 3100 })
  assert.equal(card.consecutiveCorrect, 3)
  assert.equal(graduationStatus(card).stage, 'safe')
  assert.equal(graduationStatus(card).isSafe, true)
  assert.equal(graduationStatus(card).badge, '🛡️ Aman')
  assert.ok(card.interval >= 14)

  // 4th clean recall -> >=30d, 5th -> >=90d
  t = card.due + 1000
  card = schedule(card, 'good', t, false, undefined, { proximity: 'exact', score: 100 })
  assert.equal(card.consecutiveCorrect, 4)
  assert.ok(card.interval >= 30)

  t = card.due + 1000
  card = schedule(card, 'good', t, false, undefined, { proximity: 'exact', score: 100 })
  assert.equal(card.consecutiveCorrect, 5)
  assert.ok(card.interval >= 90)

  // Future miss (`again` / `far`) automatically revokes 🛡️ Aman -> consecutiveCorrect = 0!
  t = card.due + 1000
  const lapsed = schedule(card, 'again', t, false, undefined, { proximity: 'far', score: 0 })
  assert.equal(lapsed.consecutiveCorrect, 0)
  assert.equal(graduationStatus(lapsed).isSafe, false)
  assert.equal(graduationStatus(lapsed).stage, 'new')
})

test('legacy Card without consecutiveCorrect stays 100% backward compatible and learningEngine replays & undoes cleanly', () => {
  const now = Date.UTC(2026, 10, 15, 9)
  const legacySafe = { zh: '熟悉', lesson: 1, ease: 2.5, interval: 21, due: now - DAY, reps: 4, lastReview: now - 22 * DAY }
  assert.equal(consecutiveStreakOf(legacySafe), 3)
  assert.equal(graduationStatus(legacySafe).isSafe, true)

  let data = { cards: { 熟悉: newCard('熟悉', 1, now - DAY) }, mastery: {} }
  data = applyEvent(data, {
    id: 'ev-1',
    zh: '熟悉',
    lesson: 1,
    skill: 'reading',
    at: now,
    rating: 'good',
    evidence: 'checked',
    assisted: false,
    source: 'review',
    scheduler: 'fsrs-6/ts-fsrs@5.2.3/yulu-3',
    xp: 4,
    proximity: 'exact',
    score: 96,
    responseMs: 3800,
  })
  const st = wordState(data, '熟悉').skills.reading
  assert.equal(st?.consecutiveCorrect, 1)
  assert.equal(st?.lastProximity, 'exact')
  assert.equal(st?.lastScore, 96)

  const undone = undoEvent(data, 'ev-1', now + 1000)
  assert.equal(wordState(undone, '熟悉').skills.reading, undefined)
})

test('in-session re-queue inserts far card 2-3 cards ahead and appends partial opt-in at end', () => {
  const q = ['熟悉', '法律', '坚持', '鼓励', '耐心']
  const requeued = insertRequeueCard(q, 0, '熟悉', 2)
  assert.deepEqual(requeued, ['熟悉', '法律', '坚持', '熟悉', '鼓励', '耐心'])

  // Near end of queue appends safely without throwing
  const nearEnd = insertRequeueCard(['熟悉', '法律'], 1, '法律', 2)
  assert.deepEqual(nearEnd, ['熟悉', '法律'])

  const endAppended = appendEndOfSessionCard(['熟悉', '法律', '坚持'], '熟悉')
  assert.deepEqual(endAppended, ['熟悉', '法律', '坚持', '熟悉'])
})

test('ReviewFlow reading skill (熟悉) defaults to active recall input instead of passive "Lihat jawaban" and uses crisp Ingatan header', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const directory = mkdtempSync(join(tmpdir(), 'yulu-review-ssr-'))
  try {
    const result = await build({
      stdin: {
        contents: `
          import React from 'react';
          import { renderToStaticMarkup } from 'react-dom/server';
          import { setLang } from './src/lib/i18n';
          import { ReviewFlow } from './src/screens/Review';
          import { StoreProvider } from './src/store/store';
          import { CourseProvider } from './src/lib/course';
          import { AuthProvider } from './src/auth/AuthProvider';
          import { bilingualMeanings } from './src/lib/content';
          import { newCard } from './src/lib/srs';

          const now = Date.now();
          const state = {
            prefs: { soundOn: false, showPinyin: true, showEnglish: true },
            cards: {
              熟悉: { ...newCard('熟悉', 2, now - 86400000), due: now - 3600000, skill: 'reading' },
            },
            events: [
              {
                id: 'seed-reading',
                zh: '熟悉',
                lesson: 2,
                skill: 'reading',
                at: now - 86400000,
                rating: 'hard',
                evidence: 'checked',
                assisted: false,
                source: 'review',
                scheduler: 'fsrs-6/ts-fsrs@5.2.3/yulu-3',
                xp: 2,
              },
            ],
          };

          export function renderReading() {
            setLang('id');
            const prevDoc = globalThis.document;
            globalThis.document = { body: {}, addEventListener() {} };
            try {
              return renderToStaticMarkup(
                <AuthProvider>
                  <CourseProvider>
                    <StoreProvider initial={state}>
                      <ReviewFlow words={['熟悉']} onClose={() => {}} />
                    </StoreProvider>
                  </CourseProvider>
                </AuthProvider>
              );
            } finally {
              setLang('en');
              if (prevDoc) globalThis.document = prevDoc;
              else delete globalThis.document;
            }
          }

          export const shuxiMeanings = bilingualMeanings('熟悉');
        `,
        resolveDir: root,
        loader: 'tsx',
      },
      bundle: true,
      platform: 'node',
      format: 'cjs',
      write: false,
      logLevel: 'silent',
      define: { 'import.meta.env': '{}' },
      plugins: [
        {
          name: 'headless-review-ssr',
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
    const outPath = join(directory, 'review-ssr.cjs')
    writeFileSync(outPath, result.outputFiles[0].contents)
    const mod = createRequire(import.meta.url)(outPath)
    const html = mod.renderReading()

    // Header is crisp "Ingatan", not truncated "Latihan ingatan"
    assert.match(html, />Ingatan</)
    assert.doesNotMatch(html, /Latihan ingatan/)

    // Active recall UI is rendered by default even on reading skill (熟悉)
    assert.match(html, /熟悉/)
    assert.match(html, /id="recall-answer"/)
    assert.match(html, /focus-check-icon-btn/)
    assert.match(html, /Nggak tahu|Belum tahu/)
    assert.doesNotMatch(html, /Lihat jawaban/)

    // Bilingual meanings snapshot preserved both ID & EN
    assert.ok(mod.shuxiMeanings.id.length > 0, 'expected Indonesian meaning for 熟悉')
    assert.ok(mod.shuxiMeanings.en.length > 0, 'expected English meaning for 熟悉')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
