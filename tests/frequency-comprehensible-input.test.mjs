import assert from 'node:assert/strict'
import test from 'node:test'
import { ALL_SCENES } from '../src/data/scenes/index.ts'
import { ALL_SONGS, SONGS_BY_ID } from '../src/data/songs/index.ts'
import {
  buildKnownWordSet,
  classifyInputZone,
  evaluateLessonInput,
  evaluateSceneInput,
  evaluateSongInput,
  recommendRealWorldInputForWords,
} from '../src/lib/comprehensibleInput.ts'
import {
  computeDailyConversationCoverage,
  computeWordPriority,
  contextOccurrencesOf,
  frequencyTierOf,
  frequencyWeightOf,
  rankWordsByPriority,
} from '../src/lib/frequencyRank.ts'
import { recommendedWords } from '../src/lib/learningEngine.ts'
import { prioritizeRecallQueue } from '../src/lib/recallPlan.ts'
import { normalizeSceneProgress, orderedScenesForMember } from '../src/lib/scenes.ts'
import { DAY, newCard } from '../src/lib/srs.ts'

test('frequencyRank classifies spoken words into Inti 500, Top 1.500, and Lanjutan with real-context counts', () => {
  assert.equal(frequencyTierOf('我'), 'core500')
  assert.equal(frequencyTierOf('真的'), 'core500')
  assert.equal(frequencyTierOf('负责'), 'top1500')
  assert.equal(frequencyTierOf('答应'), 'top1500')
  assert.equal(frequencyTierOf('量子力学'), 'advanced')

  assert.ok(frequencyWeightOf('我') > frequencyWeightOf('负责'))
  assert.ok(frequencyWeightOf('负责') > frequencyWeightOf('量子力学'))

  // Words appearing in Living Scenes or Songs carry real-context counts
  const occDaping = contextOccurrencesOf('答应')
  assert.ok(occDaping.songsCount >= 1)
  const occFuze = contextOccurrencesOf('负责')
  assert.ok(occFuze.scenesCount >= 1)
})

test('priority formula (FSRS due × spoken frequency × real-context) elevates everyday high-frequency words first', () => {
  const now = Date.now()
  const dueRare = { ...newCard('量子力学', 10, now - 5 * DAY), due: now - DAY }
  const dueCore = { ...newCard('自己', 1, now - 5 * DAY), due: now - DAY }
  const dueMid = { ...newCard('负责', 4, now - 5 * DAY), due: now - DAY }
  const cards = { 量子力学: dueRare, 自己: dueCore, 负责: dueMid }

  const pCore = computeWordPriority('自己', { cards, now })
  const pMid = computeWordPriority('负责', { cards, now })
  const pRare = computeWordPriority('量子力学', { cards, now })
  assert.ok(pCore.totalScore > pMid.totalScore, `expected core (${pCore.totalScore}) > mid (${pMid.totalScore})`)
  assert.ok(pMid.totalScore > pRare.totalScore, `expected mid (${pMid.totalScore}) > rare (${pRare.totalScore})`)

  const ranked = rankWordsByPriority(['量子力学', '负责', '自己'], { cards, now })
  assert.deepEqual(ranked, ['自己', '负责', '量子力学'])

  const recallQueued = prioritizeRecallQueue(['量子力学', '负责', '自己'], { cards, now })
  assert.deepEqual(recallQueued, ['自己', '负责', '量子力学'])

  const engineRanked = recommendedWords({ cards, mastery: {} }, ['量子力学', '负责', '自己'], now)
  assert.deepEqual(engineRanked, ['自己', '负责', '量子力学'])
})

test('computeDailyConversationCoverage tracks progress cleanly toward 1.000 core everyday words (~80% speech)', () => {
  const empty = computeDailyConversationCoverage([])
  assert.equal(empty.coveragePct, 0)
  assert.equal(empty.coreKnownCount, 0)
  assert.equal(empty.targetCount, 1000)

  const small = computeDailyConversationCoverage(['我', '你', '好', '谢谢', '知道', '负责', '熟悉', '答应', '时间', '世界'])
  assert.equal(small.coreKnownCount, 10)
  assert.ok(small.coveragePct > 0 && small.coveragePct < 25)

  // Simulate 600 known core words -> ~70% daily conversation coverage
  const knownRich = new Set([
    ...ALL_SONGS.flatMap((s) => s.lines.flatMap((l) => l.tokens.filter((t) => t.learnable !== false).map((t) => t.zh))),
    ...ALL_SCENES.flatMap((s) => [...s.hsk4Words, ...s.hsk1Words, ...s.kerjaWords]),
  ])
  const richCov = computeDailyConversationCoverage(knownRich)
  assert.ok(richCov.coreKnownCount > small.coreKnownCount)
  assert.ok(richCov.coveragePct > small.coveragePct && richCov.coveragePct <= 92)
})

test('comprehensibleInput classifies 70-90% as Pas untukmu (sweet_spot), >90% as Santai, <70% as Tantangan', () => {
  assert.equal(classifyInputZone(70), 'sweet_spot')
  assert.equal(classifyInputZone(82), 'sweet_spot')
  assert.equal(classifyInputZone(90), 'sweet_spot')
  assert.equal(classifyInputZone(91), 'easy')
  assert.equal(classifyInputZone(100), 'easy')
  assert.equal(classifyInputZone(69), 'challenge')
  assert.equal(classifyInputZone(40), 'challenge')

  const lessonEval = evaluateLessonInput(
    ['我', '你', '他', '好', '吃', '喝', '去', '来', '负责', '熟悉'],
    new Set(['我', '你', '他', '好', '吃', '喝', '去', '来']),
  )
  assert.equal(lessonEval.comprehensionPct, 80)
  assert.equal(lessonEval.newWordsCount, 2)
  assert.equal(lessonEval.zone, 'sweet_spot')
  assert.equal(lessonEval.zoneLabel, 'Pas untukmu')
  assert.equal(lessonEval.summaryLine, 'Paham 80% · 2 kata baru')
})

test('orderedScenesForMember lifts 70-90% Pas untukmu scenes to the top automatically', () => {
  // Pick the last scene in ALL_SCENES and make the learner know 80% of its words
  const targetScene = ALL_SCENES[ALL_SCENES.length - 1]
  assert.ok(targetScene)
  const words = [...new Set([...targetScene.hsk4Words, ...targetScene.kerjaWords, ...targetScene.hsk1Words])]
  const knowCount = Math.round(words.length * 0.8)
  const knownSet = new Set(words.slice(0, knowCount))

  const ev = evaluateSceneInput(targetScene, knownSet, 'richie')
  assert.equal(ev.zone, 'sweet_spot', `expected sweet_spot for ${ev.comprehensionPct}%`)

  const ordered = orderedScenesForMember('richie', normalizeSceneProgress(null), knownSet)
  assert.equal(ordered[0].id, targetScene.id, '70-90% sweet-spot scene should float straight to the top!')
})

test('recommendRealWorldInputForWords closes the loop by recommending a matching Scene or Song (preferring 70-90% sweet spot)', () => {
  // Make `落泪` sit squarely in the 70-90% sweet spot for a learner who just practiced `落泪` & `答应`
  const luolei = SONGS_BY_ID['luolei']
  const luoleiTokens = [...new Set(luolei.lines.flatMap((l) => l.tokens.filter((t) => t.learnable !== false).map((t) => t.zh)))]
  const knownCount = Math.round(luoleiTokens.length * 0.8)
  const knownSet = buildKnownWordSet({ extraKnown: luoleiTokens.slice(0, knownCount) }, 'renita')
  const songEval = evaluateSongInput(luolei, knownSet)
  assert.equal(songEval.zone, 'sweet_spot', `got ${songEval.comprehensionPct}%`)

  const rec = recommendRealWorldInputForWords(['落泪', '答应'], knownSet, 'renita')
  assert.ok(rec)
  assert.equal(rec.kind, 'song')
  assert.equal(rec.id, 'luolei')
  assert.equal(rec.evaluation.zone, 'sweet_spot')
  assert.ok(rec.matchedWords.includes('落泪'))
})
