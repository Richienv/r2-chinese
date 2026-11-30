import test from 'node:test'
import assert from 'node:assert/strict'
import { mandarinVoice, speechChunks, audioResponse, MAX_CLIPS } from '../src/lib/audioCache.ts'
import { createClipResolver } from '../src/lib/bookAudioIndex.ts'
import {
  FALLBACK_OUTPUT_FORMAT,
  PRIMARY_OUTPUT_FORMAT,
  synthesizeWithRetry,
} from '../api/tts.ts'

test('a transient recording failure is retried after a short cooldown', () => {
  let now = 1000
  const resolve = createClipResolver(
    { version: 1, lines: {}, words: { 好: { f: 'one', s: 0, e: 1 } } },
    '/audio',
    () => true,
    () => now,
  )
  resolve('好').fail()
  assert.equal(resolve('好'), null)
  now += 30001
  assert.ok(resolve('好'))
})

test('device fallback prefers Mandarin CN Enhanced/Tingting voices and never chooses Cantonese', () => {
  const cantonese = { lang: 'zh-HK', name: 'Sinji (Enhanced)' },
    taiwan = { lang: 'zh-TW', name: 'Meijia (Enhanced)' },
    compactCn = { lang: 'zh-CN', name: 'Compact CN' },
    tingting = { lang: 'zh-CN', name: 'Tingting' },
    enhancedCn = { lang: 'zh-CN', name: 'Tingting (Enhanced)' }
  assert.equal(mandarinVoice([cantonese, taiwan, compactCn, tingting, enhancedCn]), enhancedCn)
  assert.equal(mandarinVoice([cantonese, compactCn, tingting]), tingting)
  assert.equal(mandarinVoice([cantonese]), undefined)
})

test('long narration is split without dropping text or breaking surrogate pairs', () => {
  const original = '我们学习汉语。你好，欢迎来到杭州！'.repeat(80) + '𠮷'
  const chunks = speechChunks(original)
  assert.equal(chunks.map((c) => c.text).join(''), original)
  for (const chunk of chunks) {
    assert.ok(chunk.text.length <= 350)
    assert.equal(original.slice(chunk.offset, chunk.offset + chunk.text.length), chunk.text)
  }
})

test('audioResponse retries transient 502/network failures twice before giving up and raises MAX_CLIPS to 500', async () => {
  assert.equal(MAX_CLIPS, 500)
  const origFetch = globalThis.fetch
  const origCaches = globalThis.caches
  let attempts = 0
  globalThis.fetch = async () => {
    attempts++
    if (attempts < 3) return new Response('', { status: 502 })
    return new Response('recovered-neural-mp3', { status: 200 })
  }
  globalThis.caches = undefined
  try {
    const res = await audioResponse('/api/tts?text=retry', { retryBackoffsMs: [1, 1] })
    assert.equal(attempts, 3)
    assert.equal(res.status, 200)
    assert.equal(await res.text(), 'recovered-neural-mp3')
  } finally {
    globalThis.fetch = origFetch
    if (origCaches === undefined) delete globalThis.caches
    else globalThis.caches = origCaches
  }
})

test('optional persistent caching survives cache failures and preserves network response', async () => {
  const fetch = globalThis.fetch,
    caches = globalThis.caches
  globalThis.fetch = async () => new Response('valid-audio', { status: 200 })
  globalThis.caches = {
    open: async () => {
      throw Error('quota')
    },
  }
  try {
    assert.equal(await (await audioResponse('/api/tts?text=test', { retryBackoffsMs: [1, 1] })).text(), 'valid-audio')
  } finally {
    globalThis.fetch = fetch
    if (caches === undefined) delete globalThis.caches
    else globalThis.caches = caches
  }
})

test('server synthesizeWithRetry tries 96kbps twice then falls back cleanly to 48kbps and rejects tiny/empty buffers', async () => {
  const seenFormats = []
  const validBuf = Buffer.alloc(128, 1)
  const result = await synthesizeWithRetry(
    '你好',
    'zh-CN-XiaoxiaoNeural',
    '-8%',
    false,
    async (_t, _v, _r, _tm, format) => {
      seenFormats.push(format)
      if (seenFormats.length === 1) throw new Error('ws closed early')
      if (seenFormats.length === 2) return { audio: Buffer.alloc(0), boundaries: [], outputFormat: format }
      return { audio: validBuf, boundaries: [], outputFormat: format }
    },
    [1, 1],
  )
  assert.deepEqual(seenFormats, [PRIMARY_OUTPUT_FORMAT, PRIMARY_OUTPUT_FORMAT, FALLBACK_OUTPUT_FORMAT])
  assert.equal(result.outputFormat, FALLBACK_OUTPUT_FORMAT)
  assert.equal(result.audio.length, 128)
})
