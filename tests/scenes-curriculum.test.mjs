import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'
import {
  ALL_SCENES,
  SCENE_ARENAS,
  SCENES_BY_ARENA,
  findSceneForWord,
  findScenesForWords,
} from '../src/data/scenes/index.ts'
import {
  evaluateSceneResponse,
  nextRecommendedScene,
  normalizeSceneProgress,
  orderedScenesForMember,
  pickReflexRounds,
  sceneWordBadge,
} from '../src/lib/scenes.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const hsk4Json = JSON.parse(readFileSync(join(root, 'src/data/hsk4a.json'), 'utf8'))
const HSK4_SET = new Set(hsk4Json.vocabIndex.map((v) => v.zh))

test('18 living scenes span all 5 arenas (including HSK 1-3 daily/chat scenes), include natural-vs-textbook & 3 substitutions, and map strictly to real HSK 4 words', () => {
  assert.equal(SCENE_ARENAS.length, 5)
  assert.ok(ALL_SCENES.length >= 18, `expected at least 18 scenes, got ${ALL_SCENES.length}`)

  for (const arena of SCENE_ARENAS) {
    assert.ok(SCENES_BY_ARENA[arena.id].length >= 3, `Arena ${arena.id} should have at least 3 scenes`)
  }

  for (const scene of ALL_SCENES) {
    assert.ok(scene.dialogue.length >= 2 && scene.dialogue.length <= 4, `${scene.id} dialogue length`)
    assert.ok(scene.chunks.length >= 2, `${scene.id} chunks`)
    assert.ok(scene.comparison.textbookZh && scene.comparison.nativeZh, `${scene.id} comparison`)
    assert.equal(scene.substitution.slots.length, 3, `${scene.id} 3 substitution slots`)
    assert.ok(scene.roleplay.length >= 1, `${scene.id} roleplay cue`)
    assert.ok(scene.hsk4Words.length >= 3, `${scene.id} HSK4 mapping`)
    for (const w of scene.hsk4Words) {
      assert.ok(HSK4_SET.has(w), `Word "${w}" in scene "${scene.id}" must exist in hsk4a.json`)
    }
  }
})

test('profile adaptation prioritizes Kerja/Bisnis/Kampus + HSK 4 badges for Richie and Audio-First Harian/Ngobrol for Renita', () => {
  const empty = normalizeSceneProgress(null)
  const richieOrder = orderedScenesForMember('richie', empty)
  const renitaOrder = orderedScenesForMember('renita', empty)

  assert.equal(richieOrder[0].arena, 'kantor')
  assert.equal(renitaOrder[0].arena, 'harian')
  assert.equal(renitaOrder[0].renitaFriendly, true)

  const richieNext = nextRecommendedScene('richie', empty)
  const renitaNext = nextRecommendedScene('renita', empty)
  assert.match(sceneWordBadge(richieNext, 'richie'), /kata HSK 4/)
  assert.match(sceneWordBadge(renitaNext, 'renita'), /Audio-First/)
})

test('evaluateSceneResponse grades exact native replies, variants, key chunks, pinyin, partial, and empty replies', () => {
  const revisiCue = ALL_SCENES.find((s) => s.id === 'kantor-revisi').roleplay[0]

  const exact = evaluateSceneResponse('麻烦帮我看一下，这里要不要改？', revisiCue)
  assert.equal(exact.score, 100)
  assert.equal(exact.zone, 'exact')
  assert.equal(exact.passed, true)

  const variant = evaluateSceneResponse('麻烦帮我看一下呗', revisiCue)
  assert.equal(variant.score, 100)
  assert.equal(variant.zone, 'exact')

  const chunks = evaluateSceneResponse('麻烦帮我看一下可以吗', revisiCue)
  assert.ok(chunks.score >= 90)
  assert.equal(chunks.zone, 'exact')

  const pinyin = evaluateSceneResponse('mafan bang wo kan yixia zheli yao bu yao gai', revisiCue)
  assert.ok(pinyin.score >= 80, `expected >= 80, got ${pinyin.score}`)
  assert.equal(pinyin.passed, true)

  const partial = evaluateSceneResponse('麻烦你', revisiCue)
  assert.ok(partial.score >= 35 && partial.score < 85)

  const empty = evaluateSceneResponse('', revisiCue)
  assert.equal(empty.score, 0)
  assert.equal(empty.zone, 'far')
  assert.equal(empty.passed, false)
})

test('pickReflexRounds picks 5 diverse arena rounds and findSceneForWord bridges HSK words to Refleks mode', () => {
  const progress = normalizeSceneProgress({ weakSceneIds: ['bisnis-harga'] })
  const rounds = pickReflexRounds('richie', progress, 5)
  assert.equal(rounds.length, 5)
  const arenas = new Set(rounds.map((r) => r.scene.arena))
  assert.equal(arenas.size, 5, '5 reflex rounds should cover all 5 arenas')
  assert.ok(rounds.some((r) => r.scene.id === 'bisnis-harga'), 'weak scene should be prioritized')

  assert.equal(findSceneForWord('熟悉')?.id, 'kampus-kelompok')
  assert.equal(findSceneForWord('麻烦')?.id, 'kantor-revisi')
  assert.equal(findSceneForWord('价格')?.id, 'bisnis-harga')
  assert.equal(findSceneForWord('师傅')?.id, 'harian-didi')
})

test('scenes.css respects iOS PWA constraints (zero backdrop-filter, zero raw vh)', () => {
  const css = readFileSync(join(root, 'src/styles/scenes.css'), 'utf8')
  assert.doesNotMatch(css, /backdrop-filter/i)
  assert.doesNotMatch(css, /\b\d+vh\b/i)
  assert.match(css, /100dvh/)
})

test('SceneSession Step 1 starts Audio-First with Hanzi & Pinyin hidden by default', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yulu-scene-ssr-'))
  try {
    const result = await build({
      stdin: {
        contents: `
          import React from 'react';
          import { renderToStaticMarkup } from 'react-dom/server';
          import { SceneSession } from './src/screens/SceneSession';
          import { SCENES_BY_ID } from './src/data/scenes/index';
          import { StoreProvider } from './src/store/store';
          import { CourseProvider } from './src/lib/course';
          import { AuthProvider } from './src/auth/AuthProvider';

          export function renderStep1() {
            const prevDoc = globalThis.document;
            globalThis.document = { body: {}, addEventListener() {} };
            try {
              return renderToStaticMarkup(
                <AuthProvider>
                  <CourseProvider>
                    <StoreProvider>
                      <SceneSession scene={SCENES_BY_ID['kantor-revisi']} onClose={() => {}} />
                    </StoreProvider>
                  </CourseProvider>
                </AuthProvider>
              );
            } finally {
              if (prevDoc) globalThis.document = prevDoc;
              else delete globalThis.document;
            }
          }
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
          name: 'headless-scene-ssr',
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
    const out = join(dir, 'scene-ssr.cjs')
    writeFileSync(out, result.outputFiles[0].contents)
    const mod = createRequire(import.meta.url)(out)
    const html = mod.renderStep1()

    assert.match(html, /Putar Dialog/)
    assert.match(html, /Teks tertutup/)
    assert.match(html, /Intip teks/)
    // Header shows full scene title with NO MemberBadge pill crowding it
    assert.match(html, /Minta cek &amp; revisi sopan|Minta cek & revisi sopan/)
    assert.doesNotMatch(html, /member-badge-pill/)
    // Step 1 must NOT reveal raw Hanzi line before user taps "Intip teks" or moves to Step 3!
    assert.doesNotMatch(html, /麻烦帮我看一下呗/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('findScenesForWords bridges HSK 4 lessons and HSK 1 Renita units to matching living scenes', () => {
  const hsk4Matches = findScenesForWords(['熟悉', '负责', '总结'], 'richie')
  assert.ok(hsk4Matches.length >= 1)
  assert.equal(hsk4Matches[0].scene.id, 'kampus-kelompok')
  assert.ok(hsk4Matches[0].matchedWords.includes('熟悉'))

  const hsk1Matches = findScenesForWords(['喝', '茶', '杯子', '少'], 'renita')
  assert.ok(hsk1Matches.length >= 1)
  assert.equal(hsk1Matches[0].scene.id, 'harian-kopi')
  assert.equal(hsk1Matches[0].scene.arena, 'harian')
})

test('HSK 4 LessonFlow TextView includes calm "Dengar dulu" Audio-First toggle and ReviewFlow header has no profile badge', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yulu-hsk4-bridge-'))
  try {
    const result = await build({
      stdin: {
        contents: `
          import React from 'react';
          import { renderToStaticMarkup } from 'react-dom/server';
          import { LessonFlow } from './src/screens/Lesson';
          import { ReviewFlow } from './src/screens/Review';
          import { StoreProvider } from './src/store/store';
          import { CourseProvider } from './src/lib/course';
          import { AuthProvider } from './src/auth/AuthProvider';

          export function renderAll() {
            const prevDoc = globalThis.document;
            globalThis.document = { body: {}, addEventListener() {} };
            try {
              const lessonHtml = renderToStaticMarkup(
                <AuthProvider><CourseProvider><StoreProvider>
                  <LessonFlow lesson={1} onClose={() => {}} />
                </StoreProvider></CourseProvider></AuthProvider>
              );
              const reviewHtml = renderToStaticMarkup(
                <AuthProvider><CourseProvider><StoreProvider>
                  <ReviewFlow words={['熟悉']} onClose={() => {}} />
                </StoreProvider></CourseProvider></AuthProvider>
              );
              return { lessonHtml, reviewHtml };
            } finally {
              if (prevDoc) globalThis.document = prevDoc;
              else delete globalThis.document;
            }
          }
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
          name: 'headless-hsk4-bridge',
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
    const out = join(dir, 'bridge-ssr.cjs')
    writeFileSync(out, result.outputFiles[0].contents)
    const mod = createRequire(import.meta.url)(out)
    const { lessonHtml, reviewHtml } = mod.renderAll()

    assert.match(lessonHtml, /Dengar dulu/)
    assert.doesNotMatch(reviewHtml, /member-badge-pill/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
