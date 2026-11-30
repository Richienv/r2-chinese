export const VOICE_CACHE_NAME = 'yulu-voice-v3'
export const MAX_CLIPS = 500
const DEFAULT_RETRY_BACKOFFS_MS = [200, 200] as const

/**
 * Optional device cache + resilient 2× client retry (backoff 200ms).
 * Never caches failed or empty responses so a single network glitch never
 * drops the user to robotic browser speechSynthesis.
 */
export async function audioResponse(
  url: string,
  opts?: { retryBackoffsMs?: readonly number[] },
): Promise<Response> {
  let bucket: Cache | undefined
  try {
    if (typeof caches !== 'undefined') {
      bucket = await caches.open(VOICE_CACHE_NAME)
      const hit = await bucket.match(url)
      if (hit && hit.ok) return hit
    }
  } catch {
    /* Network remains available when browser caching is disabled. */
  }

  const backoffs = opts?.retryBackoffsMs ?? DEFAULT_RETRY_BACKOFFS_MS
  const totalAttempts = backoffs.length + 1
  let lastError: unknown = null
  let lastResponse: Response | null = null

  for (let attempt = 0; attempt < totalAttempts; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10_000)
    try {
      const response = await fetch(url, { signal: controller.signal })
      const contentLen = response.headers.get('content-length')
      const emptyExplicit = contentLen !== null && Number(contentLen) === 0
      if (response.ok && !emptyExplicit) {
        if (bucket) {
          try {
            await bucket.put(url, response.clone())
            const keys = await bucket.keys()
            await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_CLIPS)).map((k) => bucket!.delete(k)))
          } catch {
            /* An optional cache cannot block the requested clip. */
          }
        }
        return response
      }
      lastResponse = response
      // Retry transient server/rate-limit errors; don't waste retries on 400/413 client errors
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        return response
      }
    } catch (err) {
      lastError = err
    } finally {
      clearTimeout(timer)
    }

    const delay = backoffs[attempt]
    if (typeof delay === 'number' && delay > 0 && attempt < totalAttempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }

  if (lastResponse) return lastResponse
  throw lastError instanceof Error ? lastError : new Error('audio fetch failed')
}

/**
 * Last-resort offline Mandarin voice selector:
 * 1. Mainland Mandarin first (zh-CN > zh-Hans > zh-TW > zh-SG); NEVER silently choose Cantonese (zh-HK).
 * 2. Within the same locale, strongly prefer high-clarity voices (`Enhanced`, `Premium`, `Neural`, `Natural`,
 *    `Tingting`, `Meijia`) over robotic compact voices.
 */
export function mandarinVoice<T extends { lang: string; name: string }>(voices: T[]): T | undefined {
  const localeRank = (lang: string) => {
    const l = lang.replace(/_/g, '-').toLowerCase()
    return l === 'zh-cn' ? 0 : l === 'zh-hans' ? 1 : l === 'zh-tw' ? 2 : l === 'zh-sg' ? 3 : 99
  }
  const qualityRank = (name: string) => {
    const n = name.toLowerCase()
    if (/premium|enhanced|neural|natural/.test(n)) return 0
    if (/tingting|ting-ting|meijia|mei-jia|xiaoxiao|yunxi|yating|hanj/.test(n)) return 1
    if (/compact|espeak|robot/.test(n)) return 3
    return 2
  }
  return voices
    .filter((v) => localeRank(v.lang) < 99)
    .sort((a, b) => localeRank(a.lang) - localeRank(b.lang) || qualityRank(a.name) - qualityRank(b.name))[0]
}

export function speechChunks(text: string, max = 350): Array<{ text: string; offset: number }> {
  const chunks: Array<{ text: string; offset: number }> = []
  let offset = 0
  while (offset < text.length) {
    let end = Math.min(text.length, offset + max)
    if (end < text.length) {
      const segment = text.slice(offset, end),
        boundary = Math.max(
          segment.lastIndexOf('。'),
          segment.lastIndexOf('！'),
          segment.lastIndexOf('？'),
          segment.lastIndexOf('，'),
          segment.lastIndexOf(' '),
        )
      if (boundary > max / 2) end = offset + boundary + 1
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--
    }
    chunks.push({ text: text.slice(offset, end), offset })
    offset = end
  }
  return chunks
}
