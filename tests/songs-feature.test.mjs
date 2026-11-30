import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'
import { ALL_SONGS, SONG_FILTERS, SONGS_BY_ID } from '../src/data/songs/index.ts'
import { evaluateRecallAttempt } from '../src/lib/recallProximity.ts'
import {
  SONGS_STORAGE_KEY,
  activeLineIndexAt,
  activeTokenIndexAt,
  buildYouTubePlayerVars,
  computeSongComprehension,
  estimateClearLineDurationSec,
  filterSongs,
  hydrateSavedSongWords,
  normalizeSongProgress,
  pickFeaturedSongForHome,
  pickSongRecallWords,
  sortSongsForMember,
} from '../src/lib/songs.ts'

const root = fileURLToPath(new URL('..', import.meta.url))

test('5 mandatory viral songs lead ALL_SONGS with verified 11-char YouTube IDs, synced chorus windows, chunk glosses, and zero MP3s', () => {
  assert.ok(ALL_SONGS.length >= 12, `Expected at least 12 curated songs, got ${ALL_SONGS.length}`)
  assert.equal(Object.keys(SONGS_BY_ID).length, ALL_SONGS.length)
  assert.equal(SONG_FILTERS.length, 4)

  // Verify the 5 must-have reference songs are strictly at #1–#5!
  assert.deepEqual(
    ALL_SONGS.slice(0, 5).map((s) => s.id),
    ['luolei', 'jiana-lihun', 'huitoukan', 'guole-jitian', 'nide-daan'],
  )
  assert.match(SONGS_BY_ID['luolei'].titleZh, /落泪/)
  assert.match(SONGS_BY_ID['luolei'].artist, /Kangxi.*TOYOKI/)
  assert.equal(SONGS_BY_ID['jiana-lihun'].titleZh, '在加纳共和国离婚')
  assert.equal(SONGS_BY_ID['huitoukan'].titleZh, '回头看，走了很远的路')
  assert.equal(SONGS_BY_ID['guole-jitian'].titleZh, '过了几天 (合唱版)')
  assert.equal(SONGS_BY_ID['nide-daan'].titleZh, '你的答案')

  // All 5 top songs carry explicit chunkGlossId for inline active-line alignment
  for (const id of ['luolei', 'jiana-lihun', 'huitoukan', 'guole-jitian', 'nide-daan']) {
    const song = SONGS_BY_ID[id]
    for (const line of song.lines) {
      for (const tok of line.tokens) {
        if (tok.learnable === false) continue
        assert.ok(tok.chunkGlossId && tok.chunkGlossId.trim().length > 0, `${id}:${line.id}:${tok.zh} chunkGlossId`)
      }
    }
  }

  const seenYt = new Set()
  for (const song of ALL_SONGS) {
    assert.match(song.youtubeId, /^[A-Za-z0-9_-]{11}$/, `${song.id} valid YouTube video ID`)
    assert.ok(!seenYt.has(song.youtubeId), `duplicate YouTube ID on ${song.id}`)
    seenYt.add(song.youtubeId)

    assert.ok(song.chorusStartSec >= 0 && song.chorusEndSec > song.chorusStartSec, `${song.id} chorus bounds`)
    const chorusLen = song.chorusEndSec - song.chorusStartSec
    assert.ok(chorusLen >= 12 && chorusLen <= 75, `${song.id} chorus length (${chorusLen}s) should be a valid chorus window`)

    assert.ok(song.lines.length >= 4, `${song.id} should have at least 4 synced lines`)
    let prevStart = -1
    for (const line of song.lines) {
      assert.ok(line.startSec >= prevStart, `${song.id}:${line.id} monotonic startSec`)
      assert.ok(line.endSec > line.startSec, `${song.id}:${line.id} endSec > startSec`)
      prevStart = line.startSec
      assert.ok(line.zh.trim().length > 0 && line.pinyin.trim().length > 0 && line.translationId.trim().length > 0)
      assert.ok(line.tokens.length >= 2, `${song.id}:${line.id} segmented tokens`)
      for (const tok of line.tokens) {
        if (tok.learnable === false) continue
        assert.ok(tok.zh.trim().length > 0 && tok.pinyin.trim().length > 0)
        assert.ok(tok.meaningId.trim().length > 0 && tok.meaningEn.trim().length > 0)
        assert.ok(tok.contextNote.trim().length >= 12, `${song.id}:${line.id}:${tok.zh} contextual note`)
      }
    }
  }

  const songDirFiles = readdirSync(join(root, 'src/data/songs'))
  assert.ok(!songDirFiles.some((f) => /\.(mp3|m4a|wav|ogg|flac)$/i.test(f)), 'No copyrighted audio files in src/data/songs')
})

test('computeSongComprehension calculates live % Paham + zone and updates as words are mastered', () => {
  const luolei = SONGS_BY_ID['luolei']
  const baseRichie = computeSongComprehension(luolei, {}, 'richie')
  assert.ok(baseRichie.totalCount >= 10)
  assert.ok(baseRichie.knownCount >= 2)
  assert.ok(['sweet_spot', 'easy', 'challenge'].includes(baseRichie.zone))

  const boostedRichie = computeSongComprehension(
    luolei,
    {
      mastery: { 落泪: { state: 'mastered' }, 答应: { state: 'learning' }, 流泪: { state: 'mastered' }, 世界: { state: 'mastered' } },
    },
    'richie',
  )
  assert.ok(boostedRichie.knownCount >= baseRichie.knownCount + 4)
  assert.ok(boostedRichie.pct > baseRichie.pct)

  const yueliang = SONGS_BY_ID['yueliang']
  const renitaEmpty = computeSongComprehension(yueliang, { hsk1: { provenWords: [], srsCards: {} } }, 'renita')
  const renitaLearned = computeSongComprehension(
    yueliang,
    { hsk1: { provenWords: ['你', '我', '爱', '多', '深', '月亮', '心'], srsCards: {} } },
    'renita',
  )
  assert.equal(renitaEmpty.knownCount, 0)
  assert.ok(renitaLearned.knownCount >= 5)
  assert.ok(renitaLearned.pct > renitaEmpty.pct)
})

test('filterSongs and sortSongsForMember prioritize 70-90% sweet spot while preserving top-5 viral order at baseline', () => {
  const viral = filterSongs(ALL_SONGS, 'viral')
  assert.ok(viral.length >= 5 && viral.every((s) => s.tag === 'viral'))
  const pemula = filterSongs(ALL_SONGS, 'pemula')
  assert.ok(pemula.length >= 4 && pemula.every((s) => s.beginnerFriendly || s.level === 'HSK 1–2'))

  // Baseline Richie: top-5 mandatory viral hits appear in exact curated top order
  const baseComp = Object.fromEntries(ALL_SONGS.map((s) => [s.id, computeSongComprehension(s, {}, 'richie')]))
  const richieBaseline = sortSongsForMember(ALL_SONGS, 'richie', baseComp)
  assert.deepEqual(
    richieBaseline.slice(0, 5).map((s) => s.id),
    ['luolei', 'jiana-lihun', 'huitoukan', 'guole-jitian', 'nide-daan'],
  )

  // When a song enters the 70-90% i+1 sweet spot, it automatically rises to #1!
  const customComp = {
    ...baseComp,
    nide_override: undefined,
    'nide-daan': { ...baseComp['nide-daan'], pct: 80, comprehensionPct: 80, zone: 'sweet_spot', zoneLabel: 'Pas untukmu' },
  }
  const sweetSorted = sortSongsForMember(ALL_SONGS, 'richie', customComp)
  assert.equal(sweetSorted[0].id, 'nide-daan')

  // Renita: beginner-friendly + highest comprehension first
  const renitaComp = Object.fromEntries(
    ALL_SONGS.map((s) => [
      s.id,
      computeSongComprehension(s, { hsk1: { provenWords: ['你', '我', '爱', '的', '心', '月亮'], srsCards: {} } }, 'renita'),
    ]),
  )
  const renitaSorted = sortSongsForMember(ALL_SONGS, 'renita', renitaComp)
  assert.equal(renitaSorted[0].beginnerFriendly, true)
})

test('pickSongRecallWords prioritizes saved words and hydrateSavedSongWords passes bilingual glosses cleanly', () => {
  const luolei = SONGS_BY_ID['luolei']
  const mockData = {
    playedSongIds: ['luolei'],
    completedRecallSongs: [],
    updatedAt: Date.now(),
    savedWords: {
      落泪: {
        zh: '落泪',
        pinyin: 'luò lèi',
        meaningId: 'meneteskan air mata',
        meaningEn: 'to shed tears',
        songId: 'luolei',
        contextNote: 'Lebih puitis dari 哭.',
        lineZh: '为什么你会落泪',
        lineEn: 'Kenapa kamu sampai meneteskan air mata',
        savedAt: Date.now(),
      },
    },
  }
  const picks = pickSongRecallWords(luolei, mockData.savedWords, 6)
  assert.equal(picks.length, 6)
  assert.equal(picks[0].token.zh, '落泪')

  const registered = []
  const fakeStorage = {
    getItem: (key) => (key === SONGS_STORAGE_KEY ? JSON.stringify(mockData) : null),
  }
  const count = hydrateSavedSongWords((w, ex, bi) => registered.push({ w, ex, bi }), fakeStorage)
  assert.equal(count, 1)
  assert.equal(registered[0].w.zh, '落泪')
  assert.equal(registered[0].bi.id, 'meneteskan air mata')
  assert.equal(registered[0].bi.en, 'to shed tears')

  const prox = evaluateRecallAttempt({
    input: 'meneteskan air mata',
    mode: 'reading',
    word: {
      zh: '落泪',
      pinyin: 'luò lèi',
      id: 'meneteskan air mata',
      en: 'to shed tears',
    },
  })
  assert.ok(prox.score >= 90)
  assert.equal(prox.zone, 'exact')
})

test('activeLineIndexAt, activeTokenIndexAt, and buildYouTubePlayerVars support full songs and iOS Safari playback', () => {
  const luolei = SONGS_BY_ID['luolei']
  assert.ok(luolei.lines.length >= 8, 'luolei expanded to full song lyrics')
  assert.ok(luolei.lines.some((l) => l.section), 'full song lines include section markers')

  // Full-song flagship tracks carry multi-section lyrics across full track duration
  for (const id of ['luolei', 'jiana-lihun', 'huitoukan', 'guole-jitian', 'nide-daan', 'gaobai-qiqiu', 'houlai', 'yueliang', 'qingtian']) {
    const s = SONGS_BY_ID[id]
    assert.ok(s.lines.length >= 7, `${id} should have full-song lyrics (>= 7 lines), got ${s.lines.length}`)
    assert.ok(s.lines.some((l) => l.section), `${id} should carry section labels`)
    assert.ok((s.durationSec ?? 0) >= 180, `${id} should declare full track durationSec >= 180s`)
  }

  // iOS Safari YouTube player vars: enablejsapi + origin + playsinline + controls, ZERO forced start/end cuts!
  const ytVars = buildYouTubePlayerVars('https://yulu.trolive.id')
  assert.equal(ytVars.enablejsapi, 1)
  assert.equal(ytVars.origin, 'https://yulu.trolive.id')
  assert.equal(ytVars.playsinline, 1)
  assert.equal(ytVars.controls, 1)
  assert.equal(ytVars.rel, 0)
  assert.equal('start' in ytVars, false)
  assert.equal('end' in ytVars, false)

  assert.equal(activeLineIndexAt(luolei, luolei.lines[0].startSec), 0)
  assert.equal(activeLineIndexAt(luolei, luolei.lines[2].startSec + 0.5), 2)
  assert.equal(
    activeLineIndexAt(luolei, luolei.lines[luolei.lines.length - 1].endSec + 5),
    luolei.lines.length - 1,
  )
  // Stays anchored on previous line during instrumental gaps (never snaps back to 0)
  const midIdx = activeLineIndexAt(luolei, luolei.chorusEndSec + 5)
  assert.ok(midIdx > 0 && midIdx < luolei.lines.length)

  // Featured home music card picks a valid song with live comprehension score
  const featured = pickFeaturedSongForHome({}, 'richie')
  assert.ok(featured.song && typeof featured.comp.comprehensionPct === 'number')

  const line0 = luolei.lines[0] // 我真的 (3) | 特别 (2) | 爱你 (2) across 1.5..3.1
  assert.equal(activeTokenIndexAt(line0, line0.startSec), 0)
  assert.equal(activeTokenIndexAt(line0, line0.startSec + (line0.endSec - line0.startSec) * 0.52), 1)
  assert.equal(activeTokenIndexAt(line0, line0.endSec - 0.05), line0.tokens.length - 1)

  // Explicit atSec cues override proportional weighting cleanly
  const customLine = {
    ...line0,
    tokens: [
      { ...line0.tokens[0], atSec: 1.5 },
      { ...line0.tokens[1], atSec: 2.3 },
      { ...line0.tokens[2], atSec: 2.8 },
    ],
  }
  assert.equal(activeTokenIndexAt(customLine, 2.0), 0)
  assert.equal(activeTokenIndexAt(customLine, 2.4), 1)
  assert.equal(activeTokenIndexAt(customLine, 2.9), 2)

  // Clear-speech duration scales inversely with playback speed
  assert.ok(estimateClearLineDurationSec(line0, 0.65) > estimateClearLineDurationSec(line0, 1))
})

test('songs persistence is strictly additive and songs.css obeys calm layout + reduced-motion constraints', () => {
  const storageSrc = readFileSync(join(root, 'src/lib/progressStorage.ts'), 'utf8')
  assert.match(storageSrc, /'yulu\.songs\.v1'/)
  assert.deepEqual(normalizeSongProgress(null).playedSongIds, [])

  const css = readFileSync(join(root, 'src/styles/songs.css'), 'utf8')
  assert.doesNotMatch(css, /backdrop-filter/i)
  assert.doesNotMatch(css, /\b\d+vh\b/)
  assert.match(css, /100dvh/)
  assert.match(css, /var\(--accent-soft/)
  assert.match(css, /is-sung-now/)
  assert.match(css, /prefers-reduced-motion:\s*reduce/)
})

test('SSR guard: Home displays Featured Music Card + 4 pillars + HSK 4 Smart Strip, SongPlayer renders full song controls', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yulu-songs-ssr-'))
  try {
    const result = await build({
      stdin: {
        contents: `
          import React from 'react';
          import { renderToStaticMarkup } from 'react-dom/server';
          import { Home } from './src/screens/Home';
          import { Learn } from './src/screens/Learn';
          import { SongHub } from './src/screens/SongHub';
          import { SongPlayer } from './src/screens/SongPlayer';
          import { Progress } from './src/screens/Progress';
          import { SONGS_BY_ID } from './src/data/songs/index';
          import { registerVocab, lookup, bilingualMeanings } from './src/lib/content';
          import { StoreProvider } from './src/store/store';
          import { CourseProvider } from './src/lib/course';
          import { AuthProvider } from './src/auth/AuthProvider';

          function withMember(memberId, fn) {
            const prevDoc = globalThis.document;
            const prevStorage = globalThis.localStorage;
            const map = new Map([
              ['yulu.active-profile.v1', memberId],
              ['yulu.course.v1', memberId === 'renita' ? 'hsk1' : 'hsk4a'],
              ['yulu.course-entered.v1', '1'],
            ]);
            globalThis.localStorage = {
              getItem: (k) => map.get(k) ?? null,
              setItem: (k, v) => map.set(k, String(v)),
              removeItem: (k) => map.delete(k),
            };
            globalThis.document = { body: {}, documentElement: { dataset: {} }, addEventListener() {} };
            try {
              return fn();
            } finally {
              if (prevDoc) globalThis.document = prevDoc;
              else delete globalThis.document;
              if (prevStorage) globalThis.localStorage = prevStorage;
              else delete globalThis.localStorage;
            }
          }

          export function renderAll() {
            registerVocab(
              { zh: '落泪', pinyin: 'luòlèi', pos: '', en: 'meneteskan air mata' },
              { zh: '为什么你会落泪', en: 'Kenapa kamu menangis' },
              { id: 'meneteskan air mata', en: 'shed tears' },
            );
            const vocabCheck = { word: lookup('落泪'), bi: bilingualMeanings('落泪') };

            const richie = withMember('richie', () => {
              const homeHtml = renderToStaticMarkup(
                <AuthProvider><CourseProvider><StoreProvider>
                  <Home
                    onSession={() => {}}
                    onLesson={() => {}}
                    onBrowse={() => {}}
                    onPlacement={() => {}}
                    onReview={() => {}}
                    onTrail={() => {}}
                    onJiayinSession={() => {}}
                    onProgress={() => {}}
                    onOpenSongs={() => {}}
                    onOpenSong={() => {}}
                    onOpenScene={() => {}}
                    onOpenReflex={() => {}}
                    onPriorityDrill={() => {}}
                  />
                </StoreProvider></CourseProvider></AuthProvider>
              );
              const learnHtml = renderToStaticMarkup(
                <AuthProvider><CourseProvider><StoreProvider>
                  <Learn
                    onLesson={() => {}}
                    onJiayinPlay={() => {}}
                    onListening={() => {}}
                    onCompose={() => {}}
                    onOpenSongs={() => {}}
                  />
                </StoreProvider></CourseProvider></AuthProvider>
              );
              const hubHtml = renderToStaticMarkup(
                <AuthProvider><CourseProvider><StoreProvider>
                  <SongHub onSelectSong={() => {}} onClose={() => {}} />
                </StoreProvider></CourseProvider></AuthProvider>
              );
              const playerHtml = renderToStaticMarkup(
                <AuthProvider><CourseProvider><StoreProvider>
                  <SongPlayer song={SONGS_BY_ID['luolei']} onPracticeWords={() => {}} onClose={() => {}} />
                </StoreProvider></CourseProvider></AuthProvider>
              );
              const progressHtml = renderToStaticMarkup(
                <AuthProvider><CourseProvider><StoreProvider>
                  <Progress onReview={() => {}} onLearn={() => {}} />
                </StoreProvider></CourseProvider></AuthProvider>
              );
              return { homeHtml, learnHtml, hubHtml, playerHtml, progressHtml };
            });

            const renitaPlayerHtml = withMember('renita', () =>
              renderToStaticMarkup(
                <AuthProvider><CourseProvider><StoreProvider>
                  <SongPlayer song={SONGS_BY_ID['yueliang']} onPracticeWords={() => {}} onClose={() => {}} />
                </StoreProvider></CourseProvider></AuthProvider>
              )
            );

            return { ...richie, renitaPlayerHtml, vocabCheck };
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
          name: 'headless-songs-ssr',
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
    const out = join(dir, 'songs-ssr.cjs')
    writeFileSync(out, result.outputFiles[0].contents)
    const mod = createRequire(import.meta.url)(out)
    const { homeHtml, learnHtml, hubHtml, playerHtml, progressHtml, renitaPlayerHtml, vocabCheck } = mod.renderAll()

    // Vocab registration + bilingual lookup verified
    assert.equal(vocabCheck.word?.pinyin, 'luòlèi')
    assert.equal(vocabCheck.bi?.id, 'meneteskan air mata')
    assert.equal(vocabCheck.bi?.en, 'shed tears')

    // Home displays Featured Music Card + Real-Life pillars + HSK 4 Smart Strip (and keeps Cakupan obrolan harian in Progress)
    assert.match(homeHtml, /LAGU CHINA FULL/)
    assert.match(homeHtml, /home-music-card/)
    assert.match(homeHtml, /PRAKTIK REAL-LIFE/)
    assert.match(homeHtml, /Adegan Nyata/)
    assert.match(homeHtml, /Refleks 60 dtk/)
    assert.match(homeHtml, /ALAT BANTU CEPAT/)
    assert.match(homeHtml, /kata inti Top 1\.000/)
    assert.match(homeHtml, /Latih Kata Paling Sering Dipakai Dulu/)
    assert.doesNotMatch(homeHtml, /learn-song-entry/)
    assert.doesNotMatch(homeHtml, /Cakupan obrolan harian/)

    // Learn (Materi) shows Belajar Lewat Lagu + HSK 4 i+1 & Top 1.000 pills
    assert.match(learnHtml, /Belajar Lewat Lagu/)
    assert.match(learnHtml, /Mini-series · Lagu China viral/)
    assert.match(learnHtml, /kata inti Top 1\.000/)

    // SongHub renders top 5 hits, filters, % Paham + zone labels, NO profile badge
    assert.match(hubHtml, /落泪 \(Falling Tears\)/)
    assert.match(hubHtml, /在加纳共和国离婚/)
    assert.match(hubHtml, /回头看，走了很远的路/)
    assert.match(hubHtml, /过了几天 \(合唱版\)/)
    assert.match(hubHtml, /你的答案/)
    assert.match(hubHtml, /Paham \d+%/)
    assert.doesNotMatch(hubHtml, /member-badge-pill/)

    // SongPlayer renders clean header, full-song controls (Lompat ke Reff, Buka di YouTube), inline chunk glosses, NO profile badge
    assert.match(playerHtml, /落泪 \(Falling Tears\)/)
    assert.match(playerHtml, /song-token-gloss/)
    assert.match(playerHtml, /aku sungguh/)
    assert.match(playerHtml, /mencintaimu/)
    assert.match(playerHtml, /Lagu asli/)
    assert.match(playerHtml, /Baca jelas/)
    assert.match(playerHtml, /Lompat ke Reff/)
    assert.match(playerHtml, /Buka di YouTube/)
    assert.match(playerHtml, /Latih \d+ Kata Lagu Ini/)
    assert.doesNotMatch(playerHtml, /member-badge-pill/)

    // Progress tab renders R2 Fit-style Hari per hari chart + daily conversation coverage
    assert.match(progressHtml, /Hari per hari/)
    assert.match(progressHtml, /Kalau 14 hari terakhir berulang:/)
    assert.match(progressHtml, /cakupan obrolan harian/i)
    assert.match(progressHtml, /1\.000 kata inti/)

    // Renita gets Pinyin-First lyric rendering!
    assert.match(renitaPlayerHtml, /月亮代表我的心/)
    assert.match(renitaPlayerHtml, /is-pinyin-first/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
