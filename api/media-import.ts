/**
 * Immersion Lab Media Import Pipeline (`/api/media-import`) — Zero-Friction Hybrid Architecture.
 *
 * Supports:
 * 1. Track A — YouTube & YouTube Shorts (0 binary `yt-dlp`!):
 *    - Instant DB cache lookup by `source_url_hash` (<100ms, $0)
 *    - oEmbed metadata + YouTube timedtext captions (`zh-Hans` / `zh-CN` / `zh-Hant` / `zh`)
 *    - Structured breakdown via Gemini (`gemini-4-hydrogen` if `GEMINI_API_KEY` set) OR OpenAI (`OPENAI_API_KEY`)
 *    - No-caption fallback via Gemini native YouTube URL understanding (or clean Indonesian guidance if `GEMINI_API_KEY` not yet set)
 * 2. Track B — Xiaohongshu (`小红书`) & Direct Clip Upload (MP4/MOV <= 50 MB, <= 3 min):
 *    - Optional external extractor worker via `MEDIA_EXTRACTOR_URL`
 *    - Zero-fail direct upload via `uploadedBlobUrl` (Vercel Blob) or inline small clip (`videoBase64 <= 3.8 MB`)
 *    - Multimodal transcription via Gemini (`gemini-4-hydrogen`, reading BOTH spoken audio + on-screen subtitles)
 *      OR automatic OpenAI Whisper (`whisper-1`) + Structured JSON breakdown fallback using existing `OPENAI_API_KEY`!
 * 3. Track C — Quick pasted transcript / lyrics mode (`mode: 'transcript'`) for instant breakdown even without captions.
 *
 * Security: API keys are 100% server-side (`process.env`). Never use `VITE_*` for secrets.
 */

import {
  buildCacheKeySource,
  extractMediaSource,
  validateAndNormalizeLesson,
} from '../server/media-url.js'
import {
  buildDeterministicTranscriptLesson,
  enrichLessonWithLocalDict,
  getMediaLessonStore,
  sha256Hex,
} from '../server/media-db.js'

type SongLevel = 'HSK 1–2' | 'HSK 2–3' | 'HSK 3–4' | 'HSK 4–5' | 'HSK 5–6'
type MediaLesson = Record<string, any>
type MediaLessonStoreAdapter = ReturnType<typeof getMediaLessonStore>

const MAX_BODY_BYTES = 5_600_000 // Allows up to ~3.8 MB base64 inline clip safely under Vercel limits
const MAX_VIDEO_DURATION_SEC = 12 * 60 // 12 min hard limit
const MAX_UPLOAD_DURATION_SEC = 3 * 60 + 15 // ~3 min upload limit
const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen'
const DEFAULT_OPENAI_MODEL = 'gpt-4.1-mini'

const rateWindows = new Map<string, { count: number; reset: number }>()

export interface MediaImportConfig {
  geminiApiKey?: string
  geminiModel?: string
  openaiApiKey?: string
  openaiModel?: string
  mediaExtractorUrl?: string
  blobToken?: string
  store?: MediaLessonStoreAdapter
}

interface TimedCaptionCue {
  startSec: number
  endSec: number
  text: string
}

interface LlmStructuredLesson {
  titleZh: string
  titlePinyin: string
  titleId: string
  level: SongLevel
  beginnerFriendly: boolean
  blurbId: string
  lines: Array<{
    section?: string
    speaker?: string
    startSec: number
    endSec: number
    zh: string
    pinyin: string
    translationId: string
    translationEn: string
    tokens: Array<{
      zh: string
      pinyin: string
      meaningId: string
      meaningEn: string
      chunkGlossId: string
      atSec: number
      hskTag: string
      contextNote: string
      learnable: boolean
    }>
  }>
}

function send(res: any, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
  res.end(JSON.stringify(body))
}

function allowImportRequest(req: any): boolean {
  const now = Date.now()
  for (const [k, v] of rateWindows) if (v.reset <= now) rateWindows.delete(k)
  const ip = String(req.headers?.['x-real-ip'] ?? req.headers?.['x-forwarded-for'] ?? req.socket?.remoteAddress ?? 'local').split(',')[0].trim()
  const key = `ip:${ip}`
  const cur = rateWindows.get(key) ?? { count: 0, reset: now + 60_000 }
  const total = rateWindows.get('global') ?? { count: 0, reset: now + 3_600_000 }
  if (cur.count >= 8 || total.count >= 120) return false
  rateWindows.set(key, { count: cur.count + 1, reset: cur.reset })
  rateWindows.set('global', { count: total.count + 1, reset: total.reset })
  return true
}

async function readJsonBody(req: any): Promise<Record<string, unknown>> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) throw new Error('payload_too_large')
      return JSON.parse(req.body) as Record<string, unknown>
    }
    if (Buffer.isBuffer(req.body)) {
      if (req.body.byteLength > MAX_BODY_BYTES) throw new Error('payload_too_large')
      return JSON.parse(req.body.toString('utf8')) as Record<string, unknown>
    }
    return req.body as Record<string, unknown>
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buf.byteLength
    if (size > MAX_BODY_BYTES) throw new Error('payload_too_large')
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) throw new Error('empty_body')
  return JSON.parse(raw) as Record<string, unknown>
}

// ---------------------------------------------------------------------------
// YouTube oEmbed + Caption Extractor (0 binary dependencies!)
// ---------------------------------------------------------------------------

async function fetchYouTubeOEmbed(canonicalUrl: string): Promise<{
  title: string
  creatorName: string
  thumbnailUrl?: string
} | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 7000)
  try {
    const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`
    const resp = await fetch(url, { signal: controller.signal })
    if (!resp.ok) return null
    const data = (await resp.json()) as { title?: string; author_name?: string; thumbnail_url?: string }
    return {
      title: String(data.title ?? '').trim() || 'Video YouTube Mandarin',
      creatorName: String(data.author_name ?? '').trim() || 'YouTube',
      ...(data.thumbnail_url ? { thumbnailUrl: data.thumbnail_url } : {}),
    }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim()
}

function parseTimedTextXml(xml: string): TimedCaptionCue[] {
  const cues: TimedCaptionCue[] = []
  const re = /<text\s+[^>]*start="([^"]+)"(?:[^>]*dur="([^"]+)")?[^>]*>([\s\S]*?)<\/text>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) {
    const startSec = Number(m[1])
    const dur = Number(m[2] ?? 2.4)
    const text = decodeHtmlEntities(m[3].replace(/<[^>]+>/g, ''))
    if (!text || !Number.isFinite(startSec)) continue
    cues.push({
      startSec: Number(startSec.toFixed(2)),
      endSec: Number((startSec + (Number.isFinite(dur) && dur > 0.2 ? dur : 2.2)).toFixed(2)),
      text,
    })
  }
  return cues
}

function parseTimedTextJson3(raw: unknown): TimedCaptionCue[] {
  if (!raw || typeof raw !== 'object') return []
  const events = (raw as { events?: Array<{ tStartMs?: number; dDurationMs?: number; segs?: Array<{ utf8?: string }> }> }).events
  if (!Array.isArray(events)) return []
  const cues: TimedCaptionCue[] = []
  for (const ev of events) {
    if (typeof ev.tStartMs !== 'number' || !Array.isArray(ev.segs)) continue
    const text = ev.segs.map((s) => s.utf8 ?? '').join('').replace(/\s+/g, ' ').trim()
    if (!text || text === '\n') continue
    const startSec = Number((ev.tStartMs / 1000).toFixed(2))
    const durSec = typeof ev.dDurationMs === 'number' && ev.dDurationMs > 200 ? ev.dDurationMs / 1000 : 2.2
    cues.push({ startSec, endSec: Number((startSec + durSec).toFixed(2)), text })
  }
  return cues
}

export async function fetchYouTubeChineseCaptions(youtubeId: string): Promise<{
  cues: TimedCaptionCue[]
  langCode?: string
  durationSec?: number
}> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10000)
  try {
    const watchResp = await fetch(`https://www.youtube.com/watch?v=${youtubeId}&hl=zh-CN`, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.7',
      },
    })
    if (!watchResp.ok) return { cues: [] }
    const html = await watchResp.text()

    const durMatch = html.match(/"lengthSeconds":"(\d+)"/)
    const durationSec = durMatch ? Number(durMatch[1]) : undefined

    const tracksMatch = html.match(/"captionTracks":(\[[\s\S]*?\])(?:,"audioTracks"|,"translationLanguages"|\})/)
    if (!tracksMatch) return { cues: [], durationSec }

    let tracks: Array<{ baseUrl?: string; languageCode?: string; kind?: string }> = []
    try {
      tracks = JSON.parse(tracksMatch[1])
    } catch {
      return { cues: [], durationSec }
    }

    const priority = ['zh-Hans', 'zh-CN', 'zh', 'zh-SG', 'zh-Hant', 'zh-TW', 'zh-HK']
    const scored = tracks
      .filter((t) => t.baseUrl && typeof t.languageCode === 'string' && t.languageCode.toLowerCase().startsWith('zh'))
      .sort((a, b) => {
        const pa = priority.findIndex((p) => p.toLowerCase() === (a.languageCode ?? '').toLowerCase())
        const pb = priority.findIndex((p) => p.toLowerCase() === (b.languageCode ?? '').toLowerCase())
        const sa = (pa >= 0 ? pa : 10) + (a.kind === 'asr' ? 20 : 0)
        const sb = (pb >= 0 ? pb : 10) + (b.kind === 'asr' ? 20 : 0)
        return sa - sb
      })

    const chosen = scored[0]
    if (!chosen?.baseUrl) return { cues: [], durationSec }

    // Try JSON3 first, then XML fallback
    const base = chosen.baseUrl.replace(/\\u0026/g, '&')
    const jsonUrl = base.includes('fmt=') ? base : `${base}&fmt=json3`
    const capResp = await fetch(jsonUrl, { signal: controller.signal })
    if (capResp.ok) {
      const bodyText = await capResp.text()
      if (bodyText.trim().startsWith('{')) {
        const cues = parseTimedTextJson3(JSON.parse(bodyText))
        if (cues.length > 0) return { cues, langCode: chosen.languageCode, durationSec }
      } else if (bodyText.includes('<text')) {
        const cues = parseTimedTextXml(bodyText)
        if (cues.length > 0) return { cues, langCode: chosen.languageCode, durationSec }
      }
    }
    return { cues: [], durationSec }
  } catch {
    return { cues: [] }
  } finally {
    clearTimeout(timer)
  }
}

/** Merge tiny caption fragments into comfortable natural sentences (6–24 Hanzi). */
export function groupCaptionCuesIntoLines(
  cues: TimedCaptionCue[],
  slice?: { startOffsetSec?: number; endOffsetSec?: number },
  maxLines = 42,
): TimedCaptionCue[] {
  const startMin = typeof slice?.startOffsetSec === 'number' && slice.startOffsetSec > 0 ? slice.startOffsetSec : 0
  const endMax =
    typeof slice?.endOffsetSec === 'number' && slice.endOffsetSec > startMin
      ? slice.endOffsetSec
      : startMin > 0
        ? startMin + 180
        : 240 // Keep single-pass LLM breakdown crisp & fast

  const filtered = cues.filter((c) => c.endSec > startMin && c.startSec < endMax)
  const merged: TimedCaptionCue[] = []
  for (const cue of filtered) {
    const clean = cue.text.replace(/^\[.*?\]$/, '').trim()
    if (!clean) continue
    const prev = merged[merged.length - 1]
    const shouldMerge =
      prev &&
      prev.text.length < 16 &&
      cue.startSec - prev.endSec <= 0.7 &&
      !/[。！？?!]$/.test(prev.text)
    if (shouldMerge) {
      prev.text = `${prev.text} ${clean}`.replace(/\s+/g, ' ').trim()
      prev.endSec = Math.max(prev.endSec, cue.endSec)
    } else {
      merged.push({ ...cue, text: clean })
    }
    if (merged.length >= maxLines) break
  }
  return merged
}

// ---------------------------------------------------------------------------
// Shared JSON Schema + Prompt for Structured Mandarin Lesson Generation
// ---------------------------------------------------------------------------

const LESSON_JSON_SCHEMA = {
  type: 'object',
  properties: {
    titleZh: { type: 'string' },
    titlePinyin: { type: 'string' },
    titleId: { type: 'string' },
    level: { type: 'string', enum: ['HSK 1–2', 'HSK 2–3', 'HSK 3–4', 'HSK 4–5', 'HSK 5–6'] },
    beginnerFriendly: { type: 'boolean' },
    blurbId: { type: 'string' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          section: { type: 'string' },
          speaker: { type: 'string' },
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          zh: { type: 'string' },
          pinyin: { type: 'string' },
          translationId: { type: 'string' },
          translationEn: { type: 'string' },
          tokens: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                zh: { type: 'string' },
                pinyin: { type: 'string' },
                meaningId: { type: 'string' },
                meaningEn: { type: 'string' },
                chunkGlossId: { type: 'string' },
                atSec: { type: 'number' },
                hskTag: { type: 'string' },
                contextNote: { type: 'string' },
                learnable: { type: 'boolean' },
              },
              required: [
                'zh',
                'pinyin',
                'meaningId',
                'meaningEn',
                'chunkGlossId',
                'atSec',
                'hskTag',
                'contextNote',
                'learnable',
              ],
              additionalProperties: false,
            },
          },
        },
        required: [
          'section',
          'speaker',
          'startSec',
          'endSec',
          'zh',
          'pinyin',
          'translationId',
          'translationEn',
          'tokens',
        ],
        additionalProperties: false,
      },
    },
  },
  required: ['titleZh', 'titlePinyin', 'titleId', 'level', 'beginnerFriendly', 'blurbId', 'lines'],
  additionalProperties: false,
}

const SYSTEM_INSTRUCTIONS = `You are a master Mandarin Chinese language educator building an interactive immersion lesson for Indonesian learners (Yulu Immersion Lab).
Rules:
1. Convert any Traditional Chinese cleanly to natural Simplified Chinese (简体中文).
2. Segment every line into natural Mandarin words/chunks in \`tokens\`. Joining all \`tokens[i].zh\` MUST match the line's \`zh\` (ignoring spaces/punctuation).
3. Provide accurate context-aware Pinyin with tone marks (pay special attention to polyphones like 长 cháng/zhǎng, 行 xíng/háng, 得 de/děi/dé, 觉 jué/jiào, 还 hái/huán, 乐 lè/yuè, 给 gěi, 呢 ne, 了 le).
4. Provide crisp, natural Indonesian meanings (\`translationId\`, \`meaningId\`, 1–2 word \`chunkGlossId\`), plus concise English meanings (\`translationEn\`, \`meaningEn\`).
5. Tag every Chinese word with \`hskTag\`: one of "HSK 1", "HSK 2", "HSK 3", "HSK 4", "HSK 5", "HSK 6", or "Slang". Empty string for punctuation/non-Chinese.
6. Write 1 concise Indonesian sentence in \`contextNote\` explaining how this word/expression is used naturally in this specific video line.
7. Timestamps: strictly preserve \`startSec < endSec\` and assign monotonically increasing \`atSec\` per token inside \`[startSec, endSec)\`.
8. Set \`section\` to "" if not needed and \`speaker\` to "" if single speaker.
9. Return strictly valid JSON matching the schema.`

function extractJsonText(rawText: string): LlmStructuredLesson {
  const trimmed = rawText.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = fenced ? fenced[1].trim() : trimmed
  return JSON.parse(body) as LlmStructuredLesson
}

// ---------------------------------------------------------------------------
// LLM Provider 1: OpenAI Structured JSON + Whisper Transcription Fallback
// ---------------------------------------------------------------------------

async function callOpenAiStructuredBreakdown(
  apiKey: string,
  model: string,
  userPayload: string,
): Promise<LlmStructuredLesson> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 45000)
  try {
    const resp = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        store: false,
        instructions: SYSTEM_INSTRUCTIONS,
        input: userPayload,
        text: {
          format: {
            type: 'json_schema',
            name: 'yulu_media_lesson',
            strict: true,
            schema: LESSON_JSON_SCHEMA,
          },
        },
        max_output_tokens: 7500,
      }),
    })
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '')
      throw new Error(`OpenAI HTTP ${resp.status}: ${errText.slice(0, 180)}`)
    }
    const data = (await resp.json()) as {
      output_text?: string
      output?: Array<{ content?: Array<{ text?: string }> }>
    }
    const text =
      data.output_text ||
      data.output?.flatMap((o) => o.content ?? []).map((c) => c.text ?? '').join('') ||
      ''
    if (!text) throw new Error('OpenAI returned empty structured output')
    return extractJsonText(text)
  } finally {
    clearTimeout(timer)
  }
}

async function callOpenAiWhisperTranscribe(
  apiKey: string,
  videoBuffer: Buffer,
  fileName: string,
  mimeType: string,
): Promise<TimedCaptionCue[]> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 45000)
  try {
    const form = new FormData()
    const blob = new Blob([new Uint8Array(videoBuffer)], { type: mimeType || 'video/mp4' })
    form.append('file', blob, fileName || 'clip.mp4')
    form.append('model', 'whisper-1')
    form.append('language', 'zh')
    form.append('response_format', 'verbose_json')
    form.append('prompt', '简体中文对话，请准确转写每一句中文并保留自然断句。')

    const resp = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      signal: controller.signal,
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    })
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '')
      throw new Error(`OpenAI Whisper HTTP ${resp.status}: ${errText.slice(0, 180)}`)
    }
    const data = (await resp.json()) as {
      text?: string
      segments?: Array<{ start?: number; end?: number; text?: string }>
    }
    if (Array.isArray(data.segments) && data.segments.length > 0) {
      return data.segments
        .map((s) => ({
          startSec: Number((s.start ?? 0).toFixed(2)),
          endSec: Number((s.end ?? (s.start ?? 0) + 2.5).toFixed(2)),
          text: String(s.text ?? '').trim(),
        }))
        .filter((c) => c.text.length > 0)
    }
    const fallbackText = String(data.text ?? '').trim()
    if (!fallbackText) return []
    return splitPlainTranscriptToCues(fallbackText)
  } finally {
    clearTimeout(timer)
  }
}

// ---------------------------------------------------------------------------
// LLM Provider 2: Gemini (`gemini-4-hydrogen`) — Native YouTube & Multimodal Video
// ---------------------------------------------------------------------------

async function callGeminiStructuredLesson(params: {
  apiKey: string
  model: string
  promptText: string
  youtubeUrl?: string
  inlineVideoBase64?: string
  inlineVideoMimeType?: string
}): Promise<LlmStructuredLesson> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 55000)
  try {
    const parts: Array<Record<string, unknown>> = []
    if (params.youtubeUrl) {
      parts.push({
        file_data: {
          file_uri: params.youtubeUrl,
          mime_type: 'video/mp4',
        },
      })
    } else if (params.inlineVideoBase64) {
      parts.push({
        inline_data: {
          mime_type: params.inlineVideoMimeType || 'video/mp4',
          data: params.inlineVideoBase64,
        },
      })
    }
    parts.push({ text: params.promptText })

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(params.model)}:generateContent`
    const resp = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': params.apiKey,
      },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM_INSTRUCTIONS }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseJsonSchema: LESSON_JSON_SCHEMA,
          temperature: 0.2,
        },
      }),
    })
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '')
      throw new Error(`Gemini HTTP ${resp.status}: ${errText.slice(0, 200)}`)
    }
    const data = (await resp.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
    }
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
    if (!text) throw new Error('Gemini returned empty structured output')
    return extractJsonText(text)
  } finally {
    clearTimeout(timer)
  }
}

function splitPlainTranscriptToCues(rawText: string, totalDurationSec?: number): TimedCaptionCue[] {
  const rawLines = rawText
    .split(/\r?\n|(?<=[。！？!?])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && /[\p{Script=Han}A-Za-z0-9]/u.test(s))
    .slice(0, 45)

  const cues: TimedCaptionCue[] = []
  let cursor = 0
  const avg = totalDurationSec && rawLines.length > 0 ? Math.max(1.8, totalDurationSec / rawLines.length) : 0
  for (const text of rawLines) {
    // Support optional leading timestamp like "0:12 你好" or "[00:12] 你好"
    const tsMatch = text.match(/^\[?(\d{1,2}):(\d{2})(?:\.\d+)?\]?\s*(.+)$/)
    if (tsMatch) {
      const s = Number(tsMatch[1]) * 60 + Number(tsMatch[2])
      const clean = tsMatch[3].trim()
      if (cues.length > 0 && cues[cues.length - 1].endSec > s) {
        cues[cues.length - 1].endSec = Math.max(cues[cues.length - 1].startSec + 0.6, s)
      }
      const dur = Math.max(1.6, clean.length * 0.28)
      cues.push({ startSec: s, endSec: Number((s + dur).toFixed(2)), text: clean })
      cursor = s + dur
      continue
    }
    const dur = avg > 0 ? avg : Math.max(1.8, Math.min(6.5, text.length * 0.3))
    cues.push({ startSec: Number(cursor.toFixed(2)), endSec: Number((cursor + dur).toFixed(2)), text })
    cursor += dur
  }
  return cues
}

function assembleMediaLesson(params: {
  id: string
  llm: LlmStructuredLesson
  kind: MediaLesson['kind']
  sourcePlatform: MediaLesson['sourcePlatform']
  sourceUrl?: string
  youtubeId?: string
  playback: MediaLesson['playback']
  creatorName: string
  createdByProfile?: 'richie' | 'renita'
  thumbnailUrl?: string
  durationSec?: number
  transcriptSource: MediaLesson['transcriptSource']
}): MediaLesson {
  const base: MediaLesson = {
    id: params.id,
    kind: params.kind,
    titleZh: params.llm.titleZh || '中文视频课程',
    titlePinyin: params.llm.titlePinyin || '',
    titleId: params.llm.titleId || params.llm.titleZh || 'Pelajaran Video Mandarin',
    artist: params.creatorName,
    tag: 'harian',
    tagLabel:
      params.sourcePlatform === 'xiaohongshu'
        ? 'Xiaohongshu'
        : params.sourcePlatform === 'upload'
          ? 'Klip Upload'
          : 'YouTube',
    level: params.llm.level || 'HSK 2–3',
    beginnerFriendly: Boolean(params.llm.beginnerFriendly),
    youtubeId: params.youtubeId ?? '',
    playback: params.playback,
    sourceUrl: params.sourceUrl,
    sourcePlatform: params.sourcePlatform,
    creatorName: params.creatorName,
    createdByProfile: params.createdByProfile,
    createdAt: Date.now(),
    thumbnailUrl: params.thumbnailUrl,
    transcriptSource: params.transcriptSource,
    durationSec: params.durationSec,
    chorusStartSec: params.llm.lines[0]?.startSec ?? 0,
    chorusEndSec: params.llm.lines[Math.min(params.llm.lines.length - 1, 5)]?.endSec ?? 30,
    blurbId: params.llm.blurbId || 'Video Mandarin interaktif siap pelajari kata demi kata.',
    lines: params.llm.lines.map((l, idx) => ({
      id: `${params.id}-l-${idx + 1}`,
      ...(l.section ? { section: l.section } : {}),
      ...(l.speaker ? { speaker: l.speaker } : {}),
      startSec: l.startSec,
      endSec: l.endSec,
      zh: l.zh,
      pinyin: l.pinyin,
      translationId: l.translationId,
      translationEn: l.translationEn,
      tokens: l.tokens.map((t) => ({
        zh: t.zh,
        pinyin: t.pinyin,
        meaningId: t.meaningId,
        meaningEn: t.meaningEn,
        chunkGlossId: t.chunkGlossId,
        atSec: t.atSec,
        hskTag: t.hskTag || undefined,
        contextNote: t.contextNote,
        learnable: t.learnable,
      })),
    })),
  }
  return enrichLessonWithLocalDict(validateAndNormalizeLesson(base))
}

async function breakdownCuesWithAvailableLlm(params: {
  cues: TimedCaptionCue[]
  titleHint: string
  creatorName: string
  geminiKey?: string
  geminiModel: string
  openaiKey?: string
  openaiModel: string
}): Promise<{ llm: LlmStructuredLesson; provider: 'gemini_native' | 'openai_fallback' } | null> {
  const prompt = JSON.stringify({
    task: 'Create a structured Yulu Mandarin Immersion Lesson from these timed Mandarin captions.',
    titleHint: params.titleHint,
    creatorName: params.creatorName,
    captions: params.cues,
  })
  if (params.geminiKey) {
    const llm = await callGeminiStructuredLesson({
      apiKey: params.geminiKey,
      model: params.geminiModel,
      promptText: prompt,
    })
    return { llm, provider: 'gemini_native' }
  }
  if (params.openaiKey) {
    const llm = await callOpenAiStructuredBreakdown(params.openaiKey, params.openaiModel, prompt)
    return { llm, provider: 'openai_fallback' }
  }
  return null
}

// ---------------------------------------------------------------------------
// Main Request Handler
// ---------------------------------------------------------------------------

export function createMediaImportHandler(configFactory?: () => MediaImportConfig) {
  return async function handler(req: any, res: any): Promise<void> {
    const cfg: MediaImportConfig = configFactory
      ? configFactory()
      : {
          geminiApiKey: process.env.GEMINI_API_KEY?.trim(),
          geminiModel: process.env.GEMINI_MEDIA_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
          openaiApiKey: process.env.OPENAI_API_KEY?.trim(),
          openaiModel: process.env.OPENAI_ASSESS_MODEL?.trim() || DEFAULT_OPENAI_MODEL,
          mediaExtractorUrl: process.env.MEDIA_EXTRACTOR_URL?.trim(),
          blobToken: process.env.BLOB_READ_WRITE_TOKEN?.trim(),
        }

    const geminiKey = cfg.geminiApiKey?.trim() || ''
    const geminiModel = cfg.geminiModel?.trim() || DEFAULT_GEMINI_MODEL
    const openaiKey = cfg.openaiApiKey?.trim() || ''
    const openaiModel = cfg.openaiModel?.trim() || DEFAULT_OPENAI_MODEL
    const extractorUrl = cfg.mediaExtractorUrl?.trim() || ''
    const blobToken = cfg.blobToken?.trim() || ''
    const store = cfg.store ?? getMediaLessonStore()

    if (req.method === 'GET') {
      return send(res, 200, {
        ok: true,
        capabilities: {
          geminiConfigured: Boolean(geminiKey),
          geminiModel,
          openaiConfigured: Boolean(openaiKey),
          blobConfigured: Boolean(blobToken),
          extractorConfigured: Boolean(extractorUrl),
          dbConfigured: store.enabled,
          maxUploadMb: blobToken ? 50 : 4,
          maxYoutubeMinutes: 12,
        },
      })
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST')
      return send(res, 405, { ok: false, error: 'method_not_allowed' })
    }

    if (!allowImportRequest(req)) {
      return send(res, 429, {
        ok: false,
        code: 'rate_limited',
        messageId: 'Terlalu banyak impor dalam 1 menit. Tunggu sebentar lalu coba lagi ya.',
      })
    }

    let body: Record<string, unknown>
    try {
      body = await readJsonBody(req)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'invalid_body'
      const status = msg === 'payload_too_large' ? 413 : 400
      return send(res, status, {
        ok: false,
        code: msg,
        messageId:
          status === 413
            ? 'Ukuran klip melebihi batas pengiriman langsung. Pilih klip yang lebih pendek (<= 60 detik) atau aktifkan Vercel Blob untuk klip hingga 50 MB.'
            : 'Permintaan tidak valid. Periksa kembali tautan atau berkas kamu.',
      })
    }

    const mode = String(body.mode ?? 'url') as 'url' | 'upload' | 'transcript'
    const rawInput = String(body.rawInput ?? '').trim()
    const createdByProfile = body.createdByProfile === 'renita' ? 'renita' : 'richie'
    const startOffsetSec = typeof body.startOffsetSec === 'number' && Number.isFinite(body.startOffsetSec) ? Math.max(0, Math.floor(body.startOffsetSec)) : 0
    const endOffsetSec = typeof body.endOffsetSec === 'number' && Number.isFinite(body.endOffsetSec) ? Math.max(0, Math.floor(body.endOffsetSec)) : 0
    const manualTranscript = String(body.manualTranscript ?? '').trim()
    const titleHintBody = String(body.titleHint ?? '').trim()

    try {
      // =====================================================================
      // MODE 1: URL IMPORT (YouTube / YouTube Shorts / Xiaohongshu)
      // =====================================================================
      if (mode === 'url') {
        const parsed = extractMediaSource(rawInput)
        if (!parsed.ok) {
          return send(res, 400, { ok: false, code: parsed.code, messageId: parsed.messageId })
        }

        const cacheKey = buildCacheKeySource(parsed.canonicalUrl, { startOffsetSec, endOffsetSec })
        const sourceHash = sha256Hex(cacheKey)

        // Step 1: Instant DB Cache Hit (<100ms, $0)
        if (store.enabled) {
          const cached = await store.findBySourceHash(sourceHash)
          if (cached) {
            return send(res, 200, { ok: true, cached: true, lesson: cached })
          }
        }

        // --- TRACK A: YOUTUBE & YOUTUBE SHORTS ---
        if (parsed.platform === 'youtube') {
          const [oembed, captionRes] = await Promise.all([
            fetchYouTubeOEmbed(parsed.canonicalUrl),
            fetchYouTubeChineseCaptions(parsed.youtubeId),
          ])
          const titleHint = titleHintBody || oembed?.title || parsed.titleHint || 'Video YouTube Mandarin'
          const creatorName = oembed?.creatorName || 'YouTube'
          const durationSec = captionRes.durationSec

          if (durationSec && durationSec > MAX_VIDEO_DURATION_SEC && !(endOffsetSec > startOffsetSec)) {
            return send(res, 400, {
              ok: false,
              code: 'video_too_long',
              messageId: `Durasi video ini ${Math.round(durationSec / 60)} menit (batas utuh 12 menit). Pilih potongan 2–3 menit agar cepat & hemat!`,
              meta: { youtubeId: parsed.youtubeId, title: titleHint, creatorName, durationSec, thumbnailUrl: oembed?.thumbnailUrl },
            })
          }

          const groupedCues = groupCaptionCuesIntoLines(captionRes.cues, { startOffsetSec, endOffsetSec })

          // Layer 1: Fast YouTube Captions -> Gemini or OpenAI Structured JSON
          if (groupedCues.length > 0) {
            const breakdown = await breakdownCuesWithAvailableLlm({
              cues: groupedCues,
              titleHint,
              creatorName,
              geminiKey,
              geminiModel,
              openaiKey,
              openaiModel,
            })

            const lessonId = `yt-${parsed.youtubeId}-${sourceHash.slice(0, 6)}`
            const lesson = breakdown
              ? assembleMediaLesson({
                  id: lessonId,
                  llm: breakdown.llm,
                  kind: 'youtube_import',
                  sourcePlatform: 'youtube',
                  sourceUrl: parsed.canonicalUrl,
                  youtubeId: parsed.youtubeId,
                  playback: { type: 'youtube', youtubeId: parsed.youtubeId },
                  creatorName,
                  createdByProfile,
                  thumbnailUrl: oembed?.thumbnailUrl,
                  durationSec,
                  transcriptSource: 'youtube_captions',
                })
              : buildDeterministicTranscriptLesson({
                  id: lessonId,
                  titleZh: titleHint,
                  titleId: titleHint,
                  creatorName,
                  lines: groupedCues.map((c) => ({ startSec: c.startSec, endSec: c.endSec, zh: c.text })),
                  kind: 'youtube_import',
                  sourcePlatform: 'youtube',
                  sourceUrl: parsed.canonicalUrl,
                  youtubeId: parsed.youtubeId,
                  playback: { type: 'youtube', youtubeId: parsed.youtubeId },
                  createdByProfile,
                  thumbnailUrl: oembed?.thumbnailUrl,
                })

            if (store.enabled) await store.upsert(lesson, sourceHash)
            return send(res, 200, { ok: true, cached: false, track: 'youtube_captions', lesson })
          }

          // Layer 2: No Captions -> Gemini Native YouTube Understanding!
          if (geminiKey) {
            const sliceNote =
              endOffsetSec > startOffsetSec
                ? `Focus strictly on timestamps between ${startOffsetSec}s and ${endOffsetSec}s.`
                : 'Transcribe the main Mandarin spoken portion (up to the first 3 minutes cleanly, max 40 lines).'
            const llm = await callGeminiStructuredLesson({
              apiKey: geminiKey,
              model: geminiModel,
              youtubeUrl: parsed.canonicalUrl,
              promptText: `Watch & listen carefully to this Mandarin YouTube video ("${titleHint}" by ${creatorName}). ${sliceNote} Transcribe spoken Mandarin + any on-screen Chinese subtitles accurately with real timestamps, then segment every line into word tokens with polyphone-aware Pinyin, Indonesian & English meanings, HSK 1–6 / Slang tags, and contextNote.`,
            })
            const lessonId = `yt-${parsed.youtubeId}-${sourceHash.slice(0, 6)}`
            const lesson = assembleMediaLesson({
              id: lessonId,
              llm,
              kind: 'youtube_import',
              sourcePlatform: 'youtube',
              sourceUrl: parsed.canonicalUrl,
              youtubeId: parsed.youtubeId,
              playback: { type: 'youtube', youtubeId: parsed.youtubeId },
              creatorName,
              createdByProfile,
              thumbnailUrl: oembed?.thumbnailUrl,
              durationSec,
              transcriptSource: 'gemini_native',
            })
            if (store.enabled) await store.upsert(lesson, sourceHash)
            return send(res, 200, { ok: true, cached: false, track: 'gemini_native_youtube', lesson })
          }

          // Graceful Zero-Friction Guidance when video has no captions & GEMINI_API_KEY isn't installed yet
          return send(res, 200, {
            ok: false,
            code: 'needs_gemini_or_transcript',
            messageId:
              'Video YouTube ini belum memiliki teks Mandarin (CC) bawaan. Pasang GEMINI_API_KEY (gratis AI Studio) di Vercel agar Yulu bisa mendengar audio YouTube langsung — atau tempel lirik/transkrip singkat di bawah agar langsung jadi pelajaran sekarang juga!',
            meta: {
              youtubeId: parsed.youtubeId,
              title: titleHint,
              creatorName,
              thumbnailUrl: oembed?.thumbnailUrl,
              canonicalUrl: parsed.canonicalUrl,
            },
          })
        }

        // --- TRACK B: XIAOHONGSHU (小红书) ---
        if (parsed.platform === 'xiaohongshu') {
          if (extractorUrl) {
            const extResp = await fetch(`${extractorUrl.replace(/\/+$/, '')}/extract`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: parsed.rawUrl, canonicalUrl: parsed.canonicalUrl }),
            })
            if (extResp.ok) {
              const extracted = (await extResp.json()) as {
                videoUrl?: string
                posterUrl?: string
                title?: string
                creatorName?: string
                durationSec?: number
                aspectRatio?: '16:9' | '9:16' | '1:1'
              }
              if (extracted.videoUrl) {
                const videoResp = await fetch(extracted.videoUrl)
                if (videoResp.ok) {
                  const buf = Buffer.from(await videoResp.arrayBuffer())
                  const xhsTitle = titleHintBody || extracted.title || parsed.titleHint || 'Klip Xiaohongshu'
                  const xhsCreator = extracted.creatorName || parsed.authorHint || 'Xiaohongshu'
                  const lesson = await transcribeVideoBuffer({
                    buf,
                    mimeType: 'video/mp4',
                    fileName: 'xhs-clip.mp4',
                    titleHint: xhsTitle,
                    creatorName: xhsCreator,
                    kind: 'xhs_import',
                    sourcePlatform: 'xiaohongshu',
                    sourceUrl: parsed.canonicalUrl,
                    videoUrl: extracted.videoUrl,
                    posterUrl: extracted.posterUrl,
                    aspectRatio: extracted.aspectRatio || '9:16',
                    durationSec: extracted.durationSec,
                    createdByProfile,
                    geminiKey,
                    geminiModel,
                    openaiKey,
                    openaiModel,
                  })
                  if (lesson) {
                    if (store.enabled) await store.upsert(lesson, sourceHash)
                    return send(res, 200, { ok: true, cached: false, track: 'xhs_worker', lesson })
                  }
                }
              }
            }
          }

          return send(res, 200, {
            ok: false,
            code: 'xhs_use_upload',
            messageId:
              'Tautan Xiaohongshu berhasil dikenali! Untuk hasil 100% anti-blokir, ketuk "Simpan Video" di aplikasi Xiaohongshu lalu unggah di tab "Unggah Klip" — Yulu akan membaca suara & subtitle layarnya otomatis.',
            parsed: {
              canonicalUrl: parsed.canonicalUrl,
              noteId: parsed.noteId,
              titleHint: parsed.titleHint,
              authorHint: parsed.authorHint,
            },
          })
        }
      }

      // =====================================================================
      // MODE 2: DIRECT VIDEO UPLOAD (MP4/MOV — Zero-Fail Track B2)
      // =====================================================================
      if (mode === 'upload') {
        const uploadedBlobUrl = String(body.uploadedBlobUrl ?? '').trim()
        const videoBase64 = String(body.videoBase64 ?? '').trim()
        const videoMimeType = String(body.videoMimeType ?? 'video/mp4').trim()
        const uploadedFileName = String(body.uploadedFileName ?? 'clip.mp4').trim()
        const durationSec = typeof body.durationSec === 'number' && Number.isFinite(body.durationSec) ? Math.round(body.durationSec) : undefined
        const aspectRatio = (body.aspectRatio === '9:16' || body.aspectRatio === '1:1' ? body.aspectRatio : '16:9') as '16:9' | '9:16' | '1:1'
        const localBlobId = String(body.localBlobId ?? '').trim() || undefined
        const sourcePlatform = body.sourcePlatform === 'xiaohongshu' ? 'xiaohongshu' : 'upload'

        if (durationSec && durationSec > MAX_UPLOAD_DURATION_SEC) {
          return send(res, 400, {
            ok: false,
            code: 'clip_too_long',
            messageId: 'Klip unggahan maksimal 3 menit agar proses transkrip cepat & hemat.',
          })
        }

        let buf: Buffer | null = null
        if (uploadedBlobUrl && /^https?:\/\//i.test(uploadedBlobUrl)) {
          const r = await fetch(uploadedBlobUrl)
          if (!r.ok) {
            return send(res, 400, {
              ok: false,
              code: 'blob_fetch_failed',
              messageId: 'Gagal membaca berkas video yang diunggah. Coba unggah ulang ya.',
            })
          }
          buf = Buffer.from(await r.arrayBuffer())
        } else if (videoBase64) {
          const cleaned = videoBase64.replace(/^data:[^;]+;base64,/, '')
          buf = Buffer.from(cleaned, 'base64')
        }

        const titleHint = titleHintBody || uploadedFileName.replace(/\.[a-z0-9]+$/i, '') || 'Klip Video Mandarin'
        const creatorName = String(body.creatorName ?? '').trim() || (sourcePlatform === 'xiaohongshu' ? 'Xiaohongshu' : createdByProfile === 'renita' ? 'Klip Renita' : 'Klip Richie')

        if (!buf || buf.byteLength < 512) {
          // If manualTranscript was supplied alongside a large local clip, still convert cleanly!
          if (manualTranscript) {
            const cues = splitPlainTranscriptToCues(manualTranscript, durationSec)
            const breakdown = await breakdownCuesWithAvailableLlm({
              cues,
              titleHint,
              creatorName,
              geminiKey,
              geminiModel,
              openaiKey,
              openaiModel,
            })
            const lessonId = `up-${Date.now().toString(36)}`
            const playback: MediaLesson['playback'] = {
              type: 'video',
              videoUrl: uploadedBlobUrl,
              aspectRatio,
              ...(localBlobId ? { localBlobId } : {}),
            }
            const lesson = breakdown
              ? assembleMediaLesson({
                  id: lessonId,
                  llm: breakdown.llm,
                  kind: sourcePlatform === 'xiaohongshu' ? 'xhs_import' : 'video_upload',
                  sourcePlatform,
                  playback,
                  creatorName,
                  createdByProfile,
                  durationSec,
                  transcriptSource: breakdown.provider,
                })
              : buildDeterministicTranscriptLesson({
                  id: lessonId,
                  titleZh: titleHint,
                  titleId: titleHint,
                  creatorName,
                  lines: cues.map((c) => ({ startSec: c.startSec, endSec: c.endSec, zh: c.text })),
                  kind: sourcePlatform === 'xiaohongshu' ? 'xhs_import' : 'video_upload',
                  sourcePlatform,
                  playback,
                  createdByProfile,
                })
            if (store.enabled && uploadedBlobUrl) {
              await store.upsert(lesson, sha256Hex(uploadedBlobUrl))
            }
            return send(res, 200, { ok: true, cached: false, track: 'upload_with_transcript', lesson })
          }

          return send(res, 400, {
            ok: false,
            code: 'missing_video_payload',
            messageId: 'Pilih berkas MP4/MOV terlebih dahulu untuk dianalisis.',
          })
        }

        if (!geminiKey && !openaiKey) {
          return send(res, 200, {
            ok: false,
            code: 'ai_not_configured',
            messageId:
              'Belum ada GEMINI_API_KEY atau OPENAI_API_KEY di server untuk transkrip audio otomatis. Tambahkan GEMINI_API_KEY di Vercel atau tempel teks Mandarin singkat di bawah.',
          })
        }

        const lesson = await transcribeVideoBuffer({
          buf,
          mimeType: videoMimeType,
          fileName: uploadedFileName,
          titleHint,
          creatorName,
          kind: sourcePlatform === 'xiaohongshu' ? 'xhs_import' : 'video_upload',
          sourcePlatform,
          sourceUrl: uploadedBlobUrl || undefined,
          videoUrl: uploadedBlobUrl,
          localBlobId,
          aspectRatio,
          durationSec,
          createdByProfile,
          geminiKey,
          geminiModel,
          openaiKey,
          openaiModel,
        })

        if (!lesson) {
          return send(res, 200, {
            ok: false,
            code: 'no_speech_detected',
            messageId:
              'Belum terdeteksi percakapan Mandarin yang jelas pada klip ini. Coba klip lain atau tempel transkrip singkatnya di bawah.',
          })
        }

        if (store.enabled && uploadedBlobUrl) {
          await store.upsert(lesson, sha256Hex(uploadedBlobUrl))
        }
        return send(res, 200, { ok: true, cached: false, track: geminiKey ? 'gemini_multimodal_upload' : 'openai_whisper_upload', lesson })
      }

      // =====================================================================
      // MODE 3: QUICK TRANSCRIPT / LYRICS BREAKDOWN (Optional YouTube or Local Video)
      // =====================================================================
      if (mode === 'transcript') {
        if (!manualTranscript) {
          return send(res, 400, {
            ok: false,
            code: 'empty_transcript',
            messageId: 'Tempel minimal 1 kalimat Mandarin untuk diubah menjadi pelajaran interaktif.',
          })
        }
        const parsedUrl = rawInput ? extractMediaSource(rawInput) : null
        const ytId = parsedUrl && parsedUrl.ok && parsedUrl.platform === 'youtube' ? parsedUrl.youtubeId : ''
        const oembed = ytId ? await fetchYouTubeOEmbed(`https://www.youtube.com/watch?v=${ytId}`) : null
        const titleHint = titleHintBody || oembed?.title || manualTranscript.split(/\r?\n/)[0]?.slice(0, 28) || 'Klip Mandarin'
        const creatorName = oembed?.creatorName || (createdByProfile === 'renita' ? 'Catatan Renita' : 'Catatan Richie')
        const cues = splitPlainTranscriptToCues(manualTranscript)
        const breakdown = await breakdownCuesWithAvailableLlm({
          cues,
          titleHint,
          creatorName,
          geminiKey,
          geminiModel,
          openaiKey,
          openaiModel,
        })
        const lessonId = `tr-${Date.now().toString(36)}`
        const playback: MediaLesson['playback'] = ytId
          ? { type: 'youtube', youtubeId: ytId }
          : { type: 'tts_story', sceneBadge: 'Transkrip Pilihan', locationLabel: 'Mode Suara Jelas' }
        const lesson = breakdown
          ? assembleMediaLesson({
              id: lessonId,
              llm: breakdown.llm,
              kind: ytId ? 'youtube_import' : 'short_clip',
              sourcePlatform: ytId ? 'youtube' : 'upload',
              sourceUrl: ytId ? `https://www.youtube.com/watch?v=${ytId}` : undefined,
              youtubeId: ytId,
              playback,
              creatorName,
              createdByProfile,
              thumbnailUrl: oembed?.thumbnailUrl,
              transcriptSource: breakdown.provider,
            })
          : buildDeterministicTranscriptLesson({
              id: lessonId,
              titleZh: titleHint,
              titleId: titleHint,
              creatorName,
              lines: cues.map((c) => ({ startSec: c.startSec, endSec: c.endSec, zh: c.text })),
              kind: ytId ? 'youtube_import' : 'short_clip',
              sourcePlatform: ytId ? 'youtube' : 'upload',
              sourceUrl: ytId ? `https://www.youtube.com/watch?v=${ytId}` : undefined,
              youtubeId: ytId,
              playback,
              createdByProfile,
              thumbnailUrl: oembed?.thumbnailUrl,
            })

        if (store.enabled) {
          await store.upsert(lesson, sha256Hex(ytId ? `yt-tr:${ytId}:${manualTranscript.slice(0, 60)}` : `tr:${lessonId}`))
        }
        return send(res, 200, { ok: true, cached: false, track: 'transcript_breakdown', lesson })
      }

      return send(res, 400, { ok: false, code: 'invalid_mode', messageId: 'Mode impor tidak dikenal.' })
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      return send(res, 502, {
        ok: false,
        code: 'import_failed',
        messageId: 'Koneksi ke layanan transkrip sempat terputus. Coba ulangi beberapa detik lagi.',
        detail: detail.slice(0, 220),
      })
    }
  }
}

async function transcribeVideoBuffer(params: {
  buf: Buffer
  mimeType: string
  fileName: string
  titleHint: string
  creatorName: string
  kind: MediaLesson['kind']
  sourcePlatform: MediaLesson['sourcePlatform']
  sourceUrl?: string
  videoUrl: string
  posterUrl?: string
  localBlobId?: string
  aspectRatio: '16:9' | '9:16' | '1:1'
  durationSec?: number
  createdByProfile: 'richie' | 'renita'
  geminiKey: string
  geminiModel: string
  openaiKey: string
  openaiModel: string
}): Promise<MediaLesson | null> {
  const playback: MediaLesson['playback'] = {
    type: 'video',
    videoUrl: params.videoUrl,
    ...(params.posterUrl ? { posterUrl: params.posterUrl } : {}),
    aspectRatio: params.aspectRatio,
    ...(params.localBlobId ? { localBlobId: params.localBlobId } : {}),
  }
  const lessonId = `vid-${Date.now().toString(36)}-${sha256Hex(params.fileName + params.buf.byteLength).slice(0, 6)}`

  // Path 1: Gemini Multimodal (Audio + On-Screen Subtitle OCR simultaneously!)
  if (params.geminiKey) {
    const llm = await callGeminiStructuredLesson({
      apiKey: params.geminiKey,
      model: params.geminiModel,
      inlineVideoBase64: params.buf.toString('base64'),
      inlineVideoMimeType: params.mimeType || 'video/mp4',
      promptText: `Transcribe this Mandarin video clip ("${params.titleHint}") using BOTH the spoken audio AND any burned-in Chinese subtitles on screen (even over loud BGM). Produce accurate Simplified Chinese sentences with real timestamps, segmented word tokens, polyphone-aware Pinyin, Indonesian + English meanings, HSK 1–6 / Slang tags, and contextNote.`,
    })
    if (!llm.lines?.length) return null
    return assembleMediaLesson({
      id: lessonId,
      llm,
      kind: params.kind,
      sourcePlatform: params.sourcePlatform,
      sourceUrl: params.sourceUrl,
      playback,
      creatorName: params.creatorName,
      createdByProfile: params.createdByProfile,
      durationSec: params.durationSec,
      transcriptSource: 'gemini_native',
    })
  }

  // Path 2: OpenAI Whisper + Structured JSON Breakdown (works immediately with existing OPENAI_API_KEY!)
  if (params.openaiKey) {
    const cues = await callOpenAiWhisperTranscribe(params.openaiKey, params.buf, params.fileName, params.mimeType)
    if (cues.length === 0) return null
    const breakdown = await breakdownCuesWithAvailableLlm({
      cues,
      titleHint: params.titleHint,
      creatorName: params.creatorName,
      geminiModel: params.geminiModel,
      openaiKey: params.openaiKey,
      openaiModel: params.openaiModel,
    })
    if (!breakdown) return null
    return assembleMediaLesson({
      id: lessonId,
      llm: breakdown.llm,
      kind: params.kind,
      sourcePlatform: params.sourcePlatform,
      sourceUrl: params.sourceUrl,
      playback,
      creatorName: params.creatorName,
      createdByProfile: params.createdByProfile,
      durationSec: params.durationSec,
      transcriptSource: 'openai_fallback',
    })
  }

  return null
}

export default createMediaImportHandler()
