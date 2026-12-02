/**
 * Smart URL & messy share-text extractor + strict lesson timestamp validator/normalizer
 * for Yulu Immersion Lab (`Tonton & Serap`).
 *
 * Shared cleanly between frontend UI and Vercel serverless API handlers (zero browser-only APIs).
 */

import type { MediaChapter, MediaLesson, SongLine, SongToken } from '../data/songs/types.ts'

export type ExtractedMediaSource =
  | {
      ok: true
      platform: 'youtube'
      youtubeId: string
      isShort: boolean
      canonicalUrl: string
      rawUrl: string
      titleHint?: string
    }
  | {
      ok: true
      platform: 'xiaohongshu'
      noteId?: string
      canonicalUrl: string
      rawUrl: string
      titleHint?: string
      authorHint?: string
    }
  | {
      ok: false
      code: 'empty' | 'unsupported_url'
      messageId: string
    }

const URL_EXTRACT_RE = /https?:\/\/[^\s"'<>，。！？、；：）】》」』]+/gi
const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/

/**
 * Extract a clean YouTube video ID from standard watch URLs, `youtu.be`, Shorts,
 * embed, live, or mobile URLs.
 */
export function extractYouTubeId(rawUrl: string): { id: string; isShort: boolean } | null {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return null
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '')
  const segments = parsed.pathname.split('/').filter(Boolean)

  if (host === 'youtu.be') {
    const id = segments[0] ?? ''
    return YT_ID_RE.test(id) ? { id, isShort: false } : null
  }
  if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
    const v = parsed.searchParams.get('v') ?? ''
    if (YT_ID_RE.test(v)) return { id: v, isShort: false }
    if (segments[0] === 'shorts' && YT_ID_RE.test(segments[1] ?? '')) {
      return { id: segments[1], isShort: true }
    }
    if ((segments[0] === 'embed' || segments[0] === 'live' || segments[0] === 'v') && YT_ID_RE.test(segments[1] ?? '')) {
      return { id: segments[1], isShort: false }
    }
  }
  return null
}

/** Clean up Xiaohongshu boilerplate share text to extract a friendly title & author hint. */
function parseXiaohongshuShareHints(rawInput: string, extractedUrl: string): { titleHint?: string; authorHint?: string } {
  const withoutUrl = rawInput.replace(extractedUrl, ' ').trim()
  // Example: "68 某某发布了一篇小红书笔记，快来看吧！ 😆 xxxxx 😆 复制本条信息，打开【小红书】App查看精彩内容！"
  const authorMatch = withoutUrl.match(/(?:^\d+\s+)?([^\s，,。！!【】]{1,24}?)\s*发布了一篇小红书/)
  const authorHint = authorMatch?.[1]?.trim()

  const cleaned = withoutUrl
    .replace(/^\d+\s+/, '')
    .replace(/发布了一篇小红书笔记[，,。！!\s]*/g, ' ')
    .replace(/快来看吧[！!\s]*/g, ' ')
    .replace(/复制本条信息.*$/g, '')
    .replace(/打开【小红书】.*$/g, '')
    .replace(/😆[^😆]{4,24}😆/g, ' ')
    .replace(/#[^\s#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const titleHint = cleaned && cleaned !== authorHint ? cleaned.slice(0, 80) : undefined
  return {
    ...(titleHint ? { titleHint } : {}),
    ...(authorHint ? { authorHint } : {}),
  }
}

/**
 * Parse raw pasted input (full URL, messy Xiaohongshu share block, or YouTube text).
 * Returns canonical URL + platform metadata or a friendly Indonesian error message.
 */
export function extractMediaSource(rawInput: string): ExtractedMediaSource {
  const text = (rawInput ?? '').trim()
  if (!text) {
    return {
      ok: false,
      code: 'empty',
      messageId: 'Tempel tautan YouTube, YouTube Shorts, atau teks bagikan Xiaohongshu terlebih dahulu.',
    }
  }

  // Also allow bare 11-char YouTube ID only if explicitly formatted like youtube.com or youtu.be without protocol
  const candidates = text.match(URL_EXTRACT_RE) ?? []
  const normalizedCandidates =
    candidates.length > 0
      ? candidates
      : /(?:youtube\.com|youtu\.be|xhslink\.com|xiaohongshu\.com)/i.test(text)
        ? [`https://${text.replace(/^[^A-Za-z0-9]+/, '').split(/\s+/)[0]}`]
        : []

  for (const candidate of normalizedCandidates) {
    // Strip trailing punctuation often glued by chat apps
    const cleanUrl = candidate.replace(/[.,;!?）)\]}>'"]+$/, '')
    const yt = extractYouTubeId(cleanUrl)
    if (yt) {
      const surrounding = text.replace(candidate, '').trim()
      const titleHint = surrounding.length >= 2 && surrounding.length <= 120 ? surrounding : undefined
      return {
        ok: true,
        platform: 'youtube',
        youtubeId: yt.id,
        isShort: yt.isShort,
        canonicalUrl: `https://www.youtube.com/watch?v=${yt.id}`,
        rawUrl: cleanUrl,
        ...(titleHint ? { titleHint } : {}),
      }
    }

    let parsed: URL | null = null
    try {
      parsed = new URL(cleanUrl)
    } catch {
      parsed = null
    }
    if (!parsed) continue
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    if (host === 'xhslink.com' || host.endsWith('.xhslink.com') || host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com')) {
      const noteMatch = parsed.pathname.match(/\/(?:explore|discovery\/item|notes)\/([A-Za-z0-9]+)/)
      const noteId = noteMatch?.[1]
      const canonicalUrl = noteId
        ? `https://www.xiaohongshu.com/explore/${noteId}`
        : `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '')
      const hints = parseXiaohongshuShareHints(text, cleanUrl)
      return {
        ok: true,
        platform: 'xiaohongshu',
        ...(noteId ? { noteId } : {}),
        canonicalUrl,
        rawUrl: cleanUrl,
        ...hints,
      }
    }
  }

  return {
    ok: false,
    code: 'unsupported_url',
    messageId:
      'Tautan belum dikenali. Gunakan tautan YouTube, YouTube Shorts, atau teks bagikan Xiaohongshu — atau unggah langsung file MP4/MOV di tab sebelah.',
  }
}

/** Build a stable key string for DB caching (server hashes it with SHA-256). */
export function buildCacheKeySource(
  canonicalUrl: string,
  slice?: { startOffsetSec?: number; endOffsetSec?: number },
): string {
  const base = canonicalUrl.trim().toLowerCase()
  const s = typeof slice?.startOffsetSec === 'number' && slice.startOffsetSec > 0 ? Math.floor(slice.startOffsetSec) : 0
  const e = typeof slice?.endOffsetSec === 'number' && slice.endOffsetSec > s ? Math.floor(slice.endOffsetSec) : 0
  return e > 0 ? `${base}#${s}-${e}` : base
}

/** Auto-split videos longer than 90s into comfortable 35–55s study chapters. */
export function buildAutoChapters(lines: readonly SongLine[], durationSec?: number): MediaChapter[] {
  if (!lines.length) return []
  const totalDur = Math.max(durationSec ?? 0, lines[lines.length - 1]?.endSec ?? 0)
  if (totalDur <= 90) return []

  const chapters: MediaChapter[] = []
  const targetChunkSec = 45
  let chunkStartIdx = 0

  for (let i = 0; i < lines.length; i++) {
    const startSec = lines[chunkStartIdx].startSec
    const endSec = lines[i].endSec
    const isLast = i === lines.length - 1
    const span = endSec - startSec
    const nextLine = lines[i + 1]
    const hitSectionBreak = Boolean(nextLine?.section) && span >= 25

    if (isLast || span >= targetChunkSec || hitSectionBreak) {
      const idx = chapters.length + 1
      const labelSection = lines[chunkStartIdx].section
      chapters.push({
        id: `ch-${idx}`,
        titleId: labelSection ? `Bagian ${idx} · ${labelSection}` : `Segmen ${idx}`,
        startSec: Number(startSec.toFixed(2)),
        endSec: Number(endSec.toFixed(2)),
      })
      chunkStartIdx = i + 1
    }
  }
  return chapters.length > 1 ? chapters : []
}

const HAN_CHAR_RE = /\p{Script=Han}/gu

function tokenWeight(tok: SongToken): number {
  const han = (tok.zh.match(HAN_CHAR_RE) ?? []).length
  if (han > 0) return han
  return Math.max(1, tok.zh.trim().length)
}

/**
 * Strictly normalize and validate generated lesson lines & tokens:
 * - Guarantees `startSec < endSec` and non-decreasing sequence across lines.
 * - Guarantees every token has monotonically increasing `atSec` strictly within `[startSec, endSec]`.
 * - Reconstructs line `zh` if tokens drifted, or ensures non-empty token list.
 * - Auto-builds chapters for videos > 90s when none are provided.
 */
export function validateAndNormalizeLesson(raw: MediaLesson): MediaLesson {
  const cleanLines: SongLine[] = []
  let prevEnd = 0

  for (let i = 0; i < (raw.lines ?? []).length; i++) {
    const line = raw.lines[i]
    const rawZh = String(line.zh ?? '').trim()
    if (!rawZh) continue

    let startSec = Number.isFinite(line.startSec) ? Math.max(0, Number(line.startSec)) : prevEnd
    if (startSec < prevEnd - 0.05) startSec = prevEnd
    let endSec = Number.isFinite(line.endSec) ? Number(line.endSec) : startSec + 2.8
    if (endSec <= startSec + 0.35) {
      const hanLen = (rawZh.match(HAN_CHAR_RE) ?? []).length || Math.max(2, rawZh.length / 2)
      endSec = Number((startSec + Math.max(1.2, hanLen * 0.34)).toFixed(2))
    }
    startSec = Number(startSec.toFixed(2))
    endSec = Number(endSec.toFixed(2))
    prevEnd = endSec

    const rawTokens = Array.isArray(line.tokens) && line.tokens.length > 0
      ? line.tokens.filter((t) => t && typeof t.zh === 'string' && t.zh.trim().length > 0)
      : [
          {
            zh: rawZh,
            pinyin: String(line.pinyin ?? '').trim(),
            meaningId: String(line.translationId ?? '').trim() || rawZh,
            meaningEn: String(line.translationEn ?? line.translationId ?? '').trim() || rawZh,
            contextNote: 'Frasa utuh dari klip ini.',
          },
        ]

    // Verify token concatenation vs line.zh (strip punctuation/spaces for comparison)
    const stripPunct = (s: string) => s.replace(/[\s，,。！？?!、；;：:“”"'‘’（）()《》【】—…·\-]/g, '')
    const joinedClean = stripPunct(rawTokens.map((t) => t.zh).join(''))
    const lineClean = stripPunct(rawZh)
    const effectiveZh = joinedClean && lineClean && joinedClean !== lineClean
      ? rawTokens.map((t) => t.zh).join('')
      : rawZh

    // Enforce strictly monotonic `atSec` inside [startSec, endSec)
    const span = Math.max(0.35, endSec - startSec)
    const totalWeight = rawTokens.reduce((sum, t) => sum + tokenWeight(t), 0) || rawTokens.length
    let accWeight = 0
    let lastAt = startSec - 0.01

    const normalizedTokens: SongToken[] = rawTokens.map((tok, ti) => {
      const hasHan = /\p{Script=Han}/u.test(tok.zh)
      const fallbackAt = startSec + (accWeight / totalWeight) * (span * 0.92)
      accWeight += tokenWeight(tok)

      let atSec =
        typeof tok.atSec === 'number' &&
        Number.isFinite(tok.atSec) &&
        tok.atSec >= startSec - 0.05 &&
        tok.atSec < endSec
          ? tok.atSec
          : fallbackAt

      if (ti === 0) {
        atSec = Math.max(startSec, Math.min(atSec, endSec - 0.08))
      } else {
        const minNext = Math.min(lastAt + 0.05, endSec - 0.04)
        atSec = Math.max(minNext, Math.min(atSec, endSec - 0.03))
      }
      atSec = Number(atSec.toFixed(2))
      lastAt = atSec

      const meaningId = String(tok.meaningId ?? '').trim() || String(tok.meaningEn ?? '').trim() || tok.zh
      const meaningEn = String(tok.meaningEn ?? '').trim() || meaningId
      const primaryChunk = meaningId.split(/[/,;]/)[0]?.trim() ?? meaningId
      const chunkGlossId =
        tok.chunkGlossId?.trim() ||
        (primaryChunk.length > 16 ? `${primaryChunk.slice(0, 15).trimEnd()}…` : primaryChunk)

      return {
        zh: tok.zh.trim(),
        pinyin: String(tok.pinyin ?? '').trim(),
        meaningId,
        meaningEn,
        chunkGlossId,
        atSec,
        hskTag: tok.hskTag?.trim() || undefined,
        contextNote:
          String(tok.contextNote ?? '').trim() ||
          `Dipakai dalam kalimat "${effectiveZh}".`,
        learnable: tok.learnable === false ? false : hasHan,
      }
    })

    cleanLines.push({
      id: line.id?.trim() || `${raw.id}-line-${i + 1}`,
      ...(line.section ? { section: line.section } : {}),
      ...(line.speaker ? { speaker: line.speaker } : {}),
      startSec,
      endSec,
      zh: effectiveZh,
      pinyin: String(line.pinyin ?? '').trim() || normalizedTokens.map((t) => t.pinyin).filter(Boolean).join(' '),
      translationId: String(line.translationId ?? '').trim() || effectiveZh,
      ...(line.translationEn ? { translationEn: line.translationEn.trim() } : {}),
      tokens: normalizedTokens,
    })
  }

  const lastEnd = cleanLines[cleanLines.length - 1]?.endSec ?? 0
  const durationSec = Math.max(Math.round(raw.durationSec ?? 0), Math.ceil(lastEnd))
  const chapters =
    Array.isArray(raw.chapters) && raw.chapters.length > 1
      ? raw.chapters
      : buildAutoChapters(cleanLines, durationSec)

  const chorusStartSec =
    Number.isFinite(raw.chorusStartSec) && raw.chorusStartSec >= 0
      ? raw.chorusStartSec
      : cleanLines[0]?.startSec ?? 0
  const chorusEndSec =
    Number.isFinite(raw.chorusEndSec) && raw.chorusEndSec > chorusStartSec
      ? raw.chorusEndSec
      : Math.min(durationSec || 30, chorusStartSec + 30)

  return {
    ...raw,
    durationSec,
    chorusStartSec,
    chorusEndSec,
    ...(chapters.length > 0 ? { chapters } : {}),
    lines: cleanLines,
  }
}

/** Format seconds into crisp `m:ss` (tabular-nums friendly). */
export function formatMediaTime(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${m}:${String(s).padStart(2, '0')}`
}
