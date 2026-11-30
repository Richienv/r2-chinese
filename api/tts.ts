import { randomUUID } from 'node:crypto'
import WebSocket from 'ws'
import { edgeToken, EDGE_TOKEN_VERSION } from '../server/edge-token.js'

/**
 * Serverless proxy for Microsoft Edge's "Read Aloud" neural TTS. This is the
 * same Azure neural engine behind Edge, reachable without an API key. We speak
 * the Edge WebSocket protocol directly so there's no dependency to go stale.
 *
 * Hardened for zero random robot fallback:
 * - High-clarity `audio-24khz-96kbitrate-mono-mp3` primary output (falls back to 48kbps only if 96k fails)
 * - 3× automatic retry (150ms -> 400ms backoff) with fresh ConnectionId + muid + X-RequestId each attempt
 * - Rejects empty/corrupt (< 64 bytes) audio buffers so HTTP 200 is always real playable MP3
 * - Deterministic per (text, voice, rate) -> cached immutably at the CDN
 */

export interface WordTiming {
  start: number
  duration: number
  charIndex: number
  charLength: number
}

export interface SpokenBoundary {
  text: string
  offset: number
  duration: number
}

export const PRIMARY_OUTPUT_FORMAT = 'audio-24khz-96kbitrate-mono-mp3'
export const FALLBACK_OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3'
export const MIN_VALID_AUDIO_BYTES = 64
export const TTS_RETRY_BACKOFFS_MS = [150, 400] as const

export function parseSpeechMetadata(message: string): SpokenBoundary[] {
  const split = message.indexOf('\r\n\r\n')
  if (split < 0 || !message.slice(0, split).includes('Path:audio.metadata')) return []
  try {
    const body = JSON.parse(message.slice(split + 4))
    if (!Array.isArray(body.Metadata)) return []
    return body.Metadata.flatMap((entry: any) => {
      const data = entry?.Data
      if (
        entry?.Type !== 'WordBoundary' ||
        typeof data?.text?.Text !== 'string' ||
        !Number.isFinite(data.Offset) ||
        !Number.isFinite(data.Duration) ||
        data.Offset < 0 ||
        data.Duration < 0
      )
        return []
      const text = data.text.Text.replace(
        /&(amp|lt|gt|quot|apos);/g,
        (_: string, key: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[key]!,
      )
      return [{ text, offset: data.Offset / 10000000, duration: data.Duration / 10000000 }]
    })
  } catch {
    return []
  }
}

export function alignSpeechBoundaries(text: string, boundaries: SpokenBoundary[]): WordTiming[] {
  let cursor = 0
  const words: WordTiming[] = []
  for (const boundary of boundaries) {
    if (!boundary.text || !Number.isFinite(boundary.offset) || boundary.offset < 0) continue
    const index = text.indexOf(boundary.text, cursor)
    if (index < 0) continue
    words.push({
      start: boundary.offset,
      duration: boundary.duration,
      charIndex: index,
      charLength: boundary.text.length,
    })
    cursor = index + boundary.text.length
  }
  return words.sort((a, b) => a.start - b.start)
}

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4'
const WSS_URL = 'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1'
const ALLOWED_VOICES = new Set([
  'zh-CN-XiaoxiaoNeural',
  'zh-CN-YunxiNeural',
  'zh-CN-XiaoyiNeural',
  'zh-CN-YunjianNeural',
])
const DEFAULT_VOICE = 'zh-CN-XiaoxiaoNeural'

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function synthesizeOnce(
  text: string,
  voice: string,
  rate: string,
  timings: boolean,
  outputFormat: string,
): Promise<{ audio: Buffer; boundaries: SpokenBoundary[]; outputFormat: string }> {
  return new Promise((resolve, reject) => {
    const connectionId = randomUUID().replace(/-/g, '')
    const muid = randomUUID().replace(/-/g, '').toUpperCase()
    const requestId = randomUUID().replace(/-/g, '')
    const url =
      `${WSS_URL}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
      `&ConnectionId=${connectionId}` +
      `&Sec-MS-GEC=${edgeToken()}&Sec-MS-GEC-Version=${EDGE_TOKEN_VERSION}`
    const ws = new WebSocket(url, {
      headers: {
        Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
        Cookie: `muid=${muid};`,
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
      },
    })

    const chunks: Buffer[] = []
    const boundaries: SpokenBoundary[] = []
    let settled = false
    function fail(error: Error) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        ws.terminate()
      } catch {
        /* ignore terminate errors */
      }
      reject(error)
    }
    const timer = setTimeout(() => {
      fail(new Error('tts timeout'))
    }, 10_000)

    ws.on('open', () => {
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

    ws.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
      if (isBinary) {
        const buf = data as Buffer
        if (buf.length < 2) return
        const headerLen = buf.readUInt16BE(0)
        if (
          2 + headerLen > buf.length ||
          !buf
            .subarray(2, 2 + headerLen)
            .toString()
            .includes('Path:audio')
        )
          return
        chunks.push(buf.subarray(2 + headerLen))
      } else {
        const message = data.toString()
        if (timings) boundaries.push(...parseSpeechMetadata(message))
        if (message.includes('Path:turn.end')) {
          const audio = Buffer.concat(chunks)
          if (audio.length < MIN_VALID_AUDIO_BYTES) {
            fail(new Error('empty or truncated audio buffer'))
            return
          }
          settled = true
          clearTimeout(timer)
          ws.close()
          resolve({ audio, boundaries, outputFormat })
        }
      }
    })

    ws.on('error', fail)
    ws.on('close', () => {
      if (!settled) fail(new Error('tts connection closed before completion'))
    })
  })
}

export async function synthesizeWithRetry(
  text: string,
  voice: string,
  rate: string,
  timings: boolean,
  runner: typeof synthesizeOnce = synthesizeOnce,
  backoffsMs: readonly number[] = TTS_RETRY_BACKOFFS_MS,
): Promise<{ audio: Buffer; boundaries: SpokenBoundary[]; outputFormat: string }> {
  // Attempt 1 & 2 request 96kbps; final attempt falls back cleanly to 48kbps if 96k fails.
  const formats = [PRIMARY_OUTPUT_FORMAT, PRIMARY_OUTPUT_FORMAT, FALLBACK_OUTPUT_FORMAT]
  let lastError: Error = new Error('tts synthesis failed')
  for (let attempt = 0; attempt < formats.length; attempt++) {
    try {
      const result = await runner(text, voice, rate, timings, formats[attempt])
      if (result.audio.length >= MIN_VALID_AUDIO_BYTES) {
        return result
      }
      lastError = new Error('empty or truncated audio buffer')
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err))
    }
    const waitMs = backoffsMs[attempt]
    if (typeof waitMs === 'number' && waitMs > 0 && attempt < formats.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, waitMs))
    }
  }
  throw lastError
}

export default async function handler(req: any, res: any) {
  try {
    const params = new URL(req.url, 'http://localhost').searchParams
    const text = (params.get('text') ?? '').trim()
    const voiceParam = params.get('voice') ?? DEFAULT_VOICE
    const voice = ALLOWED_VOICES.has(voiceParam) ? voiceParam : DEFAULT_VOICE
    const rawRate = Number(params.get('rate') ?? -8)
    const rateNum = Math.max(-55, Math.min(20, Number.isFinite(rawRate) ? rawRate : -8))
    const rate = `${rateNum >= 0 ? '+' : ''}${rateNum}%`
    const timings = params.get('timings') === '1'

    if (text.length > 400) {
      res.statusCode = 413
      return res.end('text exceeds 400 characters')
    }
    if (!text) {
      res.statusCode = 400
      return res.end('missing text')
    }

    const { audio, boundaries, outputFormat } = await synthesizeWithRetry(text, voice, rate, timings)
    if (audio.length < MIN_VALID_AUDIO_BYTES) {
      res.statusCode = 502
      return res.end('empty audio')
    }

    res.setHeader('Content-Type', timings ? 'application/json; charset=utf-8' : 'audio/mpeg')
    res.setHeader('X-Yulu-TTS-Format', outputFormat)
    // Deterministic output → cache aggressively at the edge and in the browser.
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    res.statusCode = 200
    res.end(
      timings
        ? JSON.stringify({ audio: audio.toString('base64'), words: alignSpeechBoundaries(text, boundaries) })
        : audio,
    )
  } catch (err) {
    res.statusCode = 502
    res.end(`tts failed: ${(err as Error).message}`)
  }
}
