import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import assessHandler from '../api/assess.ts'
import cloudSyncHandler from '../api/cloud-sync.ts'
import coupleHandler from '../api/couple.ts'
import dictionaryHandler from '../api/dictionary.ts'
import mediaImportHandler from '../api/media-import.ts'
import mediaLessonsHandler from '../api/media-lessons.ts'
import pushHandler from '../api/push.ts'
import {
  alignSpeechBoundaries,
  FALLBACK_OUTPUT_FORMAT,
  MIN_VALID_AUDIO_BYTES,
  parseSpeechMetadata,
  PRIMARY_OUTPUT_FORMAT,
  type SpokenBoundary,
} from '../api/tts.ts'
import { EDGE_TOKEN_VERSION, edgeToken } from '../server/edge-token.js'

interface AssetsFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

interface WorkerEnv extends Record<string, unknown> {
  ASSETS: AssetsFetcher
}

interface CfWebSocketResponse extends Response {
  webSocket?: WebSocket & { accept(): void }
}

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4'
const EDGE_WS_HTTPS = 'https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1'
const EDGE_ORIGIN = 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold'
const EDGE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0'
const DEFAULT_VOICE = 'zh-CN-XiaoxiaoNeural'
const ALLOWED_VOICES = new Set([
  'zh-CN-XiaoxiaoNeural',
  'zh-CN-XiaoyiNeural',
  'zh-CN-YunxiNeural',
  'zh-CN-YunjianNeural',
])

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

async function synthesizeEdgeTtsOnce(
  text: string,
  voice: string,
  rate: string,
  timings: boolean,
  outputFormat: string,
): Promise<{ audio: Uint8Array; boundaries: SpokenBoundary[]; outputFormat: string }> {
  const connectionId = randomUUID().replace(/-/g, '')
  const muid = randomUUID().replace(/-/g, '').toUpperCase()
  const requestId = randomUUID().replace(/-/g, '')
  const wsUrl =
    `${EDGE_WS_HTTPS}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
    `&ConnectionId=${connectionId}` +
    `&Sec-MS-GEC=${edgeToken()}&Sec-MS-GEC-Version=${EDGE_TOKEN_VERSION}`

  const upgradeRes = (await fetch(wsUrl, {
    headers: {
      Upgrade: 'websocket',
      Origin: EDGE_ORIGIN,
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
      Cookie: `muid=${muid};`,
      'User-Agent': EDGE_UA,
    },
  })) as CfWebSocketResponse

  const ws = upgradeRes.webSocket
  if (!ws) throw new Error(`Edge TTS upgrade failed (HTTP ${upgradeRes.status})`)
  ws.accept()
  try {
    ws.binaryType = 'arraybuffer'
  } catch {
    /* fallback to Blob decoding below */
  }

  return new Promise((resolve, reject) => {
    const rawBinaryFrames: unknown[] = []
    const boundaries: SpokenBoundary[] = []
    let settled = false

    const finish = (err: Error | null, audio?: Uint8Array) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        ws.close()
      } catch {
        /* ignore */
      }
      if (err) reject(err)
      else resolve({ audio: audio || new Uint8Array(), boundaries, outputFormat })
    }

    const assembleAudio = async (): Promise<Uint8Array> => {
      const chunks: Uint8Array[] = []
      const decoder = new TextDecoder()
      for (const raw of rawBinaryFrames) {
        let bytes: Uint8Array | null = null
        if (raw instanceof ArrayBuffer) {
          bytes = new Uint8Array(raw)
        } else if (ArrayBuffer.isView(raw)) {
          bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
        } else if (typeof Blob !== 'undefined' && raw instanceof Blob) {
          bytes = new Uint8Array(await raw.arrayBuffer())
        }
        if (!bytes || bytes.length < 2) continue
        const headerLen = (bytes[0] << 8) | bytes[1]
        const start = 2 + headerLen
        if (start >= bytes.length) continue
        const headerStr = decoder.decode(bytes.subarray(2, start))
        if (!headerStr.includes('Path:audio')) continue
        chunks.push(bytes.subarray(start))
      }
      const total = chunks.reduce((sum, c) => sum + c.length, 0)
      const out = new Uint8Array(total)
      let offset = 0
      for (const c of chunks) {
        out.set(c, offset)
        offset += c.length
      }
      return out
    }

    const timer = setTimeout(() => finish(new Error('tts timeout')), 7000)

    ws.addEventListener('message', (event: MessageEvent) => {
      if (typeof event.data !== 'string') {
        rawBinaryFrames.push(event.data)
        return
      }
      const message = event.data
      if (timings) boundaries.push(...parseSpeechMetadata(message))
      if (message.includes('Path:turn.end')) {
        void assembleAudio()
          .then((out) => {
            if (out.byteLength < MIN_VALID_AUDIO_BYTES) {
              finish(new Error('empty audio'))
              return
            }
            finish(null, out)
          })
          .catch((err) => finish(err instanceof Error ? err : new Error(String(err))))
      }
    })

    ws.addEventListener('error', () => finish(new Error('tts ws error')))
    ws.addEventListener('close', () => {
      if (settled) return
      void assembleAudio()
        .then((out) => {
          if (out.byteLength >= MIN_VALID_AUDIO_BYTES) finish(null, out)
          else finish(new Error('tts connection closed before completion'))
        })
        .catch(() => finish(new Error('tts connection closed before completion')))
    })

    const now = new Date().toISOString()
    ws.send(
      `X-Timestamp:${now}\r\nContent-Type:application/json; charset=utf-8\r\n` +
        `Path:speech.config\r\n\r\n` +
        `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"${timings ? 'true' : 'false'}"},"outputFormat":"${outputFormat}"}}}}`,
    )
    const ssml =
      `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='zh-CN'>` +
      `<voice name='${voice}'><prosody pitch='+0Hz' rate='${rate}' volume='+0%'>` +
      `${escapeXml(text)}</prosody></voice></speak>`
    ws.send(
      `X-RequestId:${requestId}\r\nContent-Type:application/ssml+xml\r\n` +
        `X-Timestamp:${now}\r\nPath:ssml\r\n\r\n${ssml}`,
    )
  })
}

async function handleTts(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const text = (url.searchParams.get('text') ?? '').trim()
  const voiceParam = url.searchParams.get('voice') ?? DEFAULT_VOICE
  const voice = ALLOWED_VOICES.has(voiceParam) ? voiceParam : DEFAULT_VOICE
  const rawRate = Number(url.searchParams.get('rate') ?? -8)
  const rateNum = Math.max(-55, Math.min(20, Number.isFinite(rawRate) ? rawRate : -8))
  const rate = `${rateNum >= 0 ? '+' : ''}${rateNum}%`
  const timings = url.searchParams.get('timings') === '1'

  if (!text) return new Response('missing text', { status: 400 })
  if (text.length > 400) return new Response('text exceeds 400 characters', { status: 413 })

  const cache = (caches as unknown as { default?: Cache }).default
  const cacheKey = new Request(url.toString(), { method: 'GET' })
  if (cache) {
    const cached = await cache.match(cacheKey)
    if (cached) return cached
  }

  let lastErr: Error = new Error('tts synthesis failed')
  for (const format of [PRIMARY_OUTPUT_FORMAT, FALLBACK_OUTPUT_FORMAT]) {
    try {
      const { audio, boundaries, outputFormat } = await synthesizeEdgeTtsOnce(
        text,
        voice,
        rate,
        timings,
        format,
      )
      const body = timings
        ? JSON.stringify({
            audio: Buffer.from(audio).toString('base64'),
            words: alignSpeechBoundaries(text, boundaries),
          })
        : audio
      const res = new Response(body, {
        status: 200,
        headers: {
          'Content-Type': timings ? 'application/json; charset=utf-8' : 'audio/mpeg',
          'X-Yulu-TTS-Format': outputFormat,
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      })
      if (cache) await cache.put(cacheKey, res.clone())
      return res
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err))
    }
  }
  return new Response(`tts failed: ${lastErr.message}`, { status: 502 })
}

function hydrateProcessEnv(env: WorkerEnv): void {
  if (typeof process === 'undefined' || !process.env) return
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === 'string') {
      process.env[k] = v
    }
  }
}

async function dispatchNodeHandler(
  handler: (req: any, res: any) => Promise<unknown> | unknown,
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  hydrateProcessEnv(env)
  const url = new URL(request.url)
  const headers: Record<string, string> = {}
  request.headers.forEach((v, k) => {
    headers[k.toLowerCase()] = v
  })

  const rawBody =
    request.method === 'GET' || request.method === 'HEAD'
      ? Buffer.alloc(0)
      : Buffer.from(await request.arrayBuffer())

  const reqLike: Record<string, unknown> = {
    method: request.method,
    url: `${url.pathname}${url.search}`,
    headers,
    socket: { remoteAddress: request.headers.get('cf-connecting-ip') || '127.0.0.1' },
    async *[Symbol.asyncIterator]() {
      if (rawBody.length > 0) yield rawBody
    },
    on(event: string, cb: (...args: unknown[]) => void) {
      if (event === 'data' && rawBody.length > 0) {
        queueMicrotask(() => cb(rawBody))
      } else if (event === 'end') {
        queueMicrotask(() => cb())
      }
      return reqLike
    },
  }

  let statusCode = 200
  const outHeaders = new Headers()
  const outChunks: Uint8Array[] = []
  let ended = false
  let resolveEnd: (() => void) | null = null
  const endPromise = new Promise<void>((r) => {
    resolveEnd = r
  })

  const resLike = {
    get statusCode() {
      return statusCode
    },
    set statusCode(code: number) {
      statusCode = code
    },
    headersSent: false,
    setHeader(name: string, value: string | string[]) {
      if (Array.isArray(value)) {
        outHeaders.delete(name)
        for (const v of value) outHeaders.append(name, v)
      } else {
        outHeaders.set(name, String(value))
      }
    },
    getHeader(name: string) {
      return outHeaders.get(name) ?? undefined
    },
    writeHead(code: number, hdrs?: Record<string, string | string[]>) {
      statusCode = code
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) {
          resLike.setHeader(k, v)
        }
      }
      return resLike
    },
    status(code: number) {
      statusCode = code
      return resLike
    },
    json(data: unknown) {
      outHeaders.set('Content-Type', 'application/json; charset=utf-8')
      resLike.end(JSON.stringify(data))
      return resLike
    },
    send(data: unknown) {
      if (typeof data === 'object' && data !== null && !Buffer.isBuffer(data) && !(data instanceof Uint8Array)) {
        return resLike.json(data)
      }
      resLike.end(data as string | Uint8Array | undefined)
      return resLike
    },
    write(chunk: string | Uint8Array) {
      if (typeof chunk === 'string') outChunks.push(new TextEncoder().encode(chunk))
      else if (chunk) outChunks.push(new Uint8Array(chunk))
      return true
    },
    end(chunk?: string | Uint8Array) {
      if (ended) return resLike
      if (chunk !== undefined && chunk !== null) {
        if (typeof chunk === 'string') outChunks.push(new TextEncoder().encode(chunk))
        else outChunks.push(new Uint8Array(chunk))
      }
      ended = true
      resLike.headersSent = true
      resolveEnd?.()
      return resLike
    },
  }

  await Promise.resolve(handler(reqLike, resLike))
  if (!ended) {
    await Promise.race([endPromise, new Promise((r) => setTimeout(r, 50))])
  }

  const total = outChunks.reduce((sum, c) => sum + c.length, 0)
  const merged = new Uint8Array(total)
  let offset = 0
  for (const c of outChunks) {
    merged.set(c, offset)
    offset += c.length
  }
  return new Response(total > 0 ? merged : null, {
    status: statusCode,
    headers: outHeaders,
  })
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url)
    switch (url.pathname) {
      case '/api/tts':
        return handleTts(request)
      case '/api/cloud-sync':
        return dispatchNodeHandler(cloudSyncHandler, request, env)
      case '/api/couple':
        return dispatchNodeHandler(coupleHandler, request, env)
      case '/api/dictionary':
        return dispatchNodeHandler(dictionaryHandler, request, env)
      case '/api/media-lessons':
        return dispatchNodeHandler(mediaLessonsHandler, request, env)
      case '/api/assess':
        return dispatchNodeHandler(assessHandler, request, env)
      case '/api/media-import':
        return dispatchNodeHandler(mediaImportHandler, request, env)
      case '/api/push':
        return dispatchNodeHandler(pushHandler, request, env)
      default:
        return env.ASSETS.fetch(request)
    }
  },
}
