/**
 * Server-safe pure ESM Neon Postgres (`yulu.media_lessons`) persistence +
 * local CC-CEDICT shard & HSK 1–6 enricher (zero .ts imports for Vercel ESM safety).
 */

import { createHash } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { neon } from '@neondatabase/serverless'
import { validateAndNormalizeLesson } from './media-url.js'

export function sha256Hex(value) {
  return createHash('sha256').update(String(value)).digest('hex')
}

let schemaReadyPromise = null
let schemaReadyUrl = ''

async function ensureMediaSchema(url, sql) {
  if (schemaReadyPromise && schemaReadyUrl === url) return schemaReadyPromise
  schemaReadyUrl = url
  schemaReadyPromise = (async () => {
    await sql`CREATE SCHEMA IF NOT EXISTS yulu`
    await sql`
      CREATE TABLE IF NOT EXISTS yulu.media_lessons (
        id TEXT PRIMARY KEY,
        source_url_hash TEXT NOT NULL,
        source_platform TEXT NOT NULL DEFAULT 'youtube',
        created_by_profile TEXT,
        payload JSONB NOT NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL
      )
    `
    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_media_lessons_source_hash
      ON yulu.media_lessons (source_url_hash)
    `
    await sql`
      CREATE INDEX IF NOT EXISTS idx_media_lessons_created_at
      ON yulu.media_lessons (created_at DESC)
    `
  })().catch((err) => {
    schemaReadyPromise = null
    throw err
  })
  return schemaReadyPromise
}

function parseLessonPayload(raw) {
  const obj =
    typeof raw === 'string'
      ? (() => {
          try {
            return JSON.parse(raw)
          } catch {
            return null
          }
        })()
      : raw
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  if (typeof obj.id !== 'string' || !Array.isArray(obj.lines)) return null
  return obj
}

export function getMediaLessonStore(dbUrlOverride) {
  const url = String(dbUrlOverride ?? process.env.YULU_DATABASE_URL ?? process.env.DATABASE_URL ?? '').trim()
  if (!url) {
    return {
      enabled: false,
      list: async () => [],
      findBySourceHash: async () => null,
      findById: async () => null,
      upsert: async () => {},
      remove: async () => false,
    }
  }
  const sql = neon(url)
  return {
    enabled: true,
    list: async (limit = 60) => {
      await ensureMediaSchema(url, sql)
      const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)))
      const rows = await sql`
        SELECT payload
        FROM yulu.media_lessons
        ORDER BY updated_at DESC
        LIMIT ${safeLimit}
      `
      return rows.map((r) => parseLessonPayload(r.payload)).filter(Boolean)
    },
    findBySourceHash: async (hash) => {
      await ensureMediaSchema(url, sql)
      const rows = await sql`
        SELECT payload
        FROM yulu.media_lessons
        WHERE source_url_hash = ${hash}
        LIMIT 1
      `
      return rows[0] ? parseLessonPayload(rows[0].payload) : null
    },
    findById: async (id) => {
      await ensureMediaSchema(url, sql)
      const rows = await sql`
        SELECT payload
        FROM yulu.media_lessons
        WHERE id = ${id}
        LIMIT 1
      `
      return rows[0] ? parseLessonPayload(rows[0].payload) : null
    },
    upsert: async (lesson, sourceHash) => {
      await ensureMediaSchema(url, sql)
      const now = Date.now()
      const createdAt = typeof lesson.createdAt === 'number' && lesson.createdAt > 0 ? lesson.createdAt : now
      const platform =
        lesson.sourcePlatform ||
        (lesson.kind === 'xhs_import' ? 'xiaohongshu' : lesson.kind === 'video_upload' ? 'upload' : 'youtube')
      const profile = lesson.createdByProfile ?? null
      const serialized = JSON.stringify({ ...lesson, createdAt })
      await sql`
        INSERT INTO yulu.media_lessons (id, source_url_hash, source_platform, created_by_profile, payload, created_at, updated_at)
        VALUES (${lesson.id}, ${sourceHash}, ${platform}, ${profile}, ${serialized}::jsonb, ${createdAt}, ${now})
        ON CONFLICT (source_url_hash) DO UPDATE SET
          payload = EXCLUDED.payload,
          source_platform = EXCLUDED.source_platform,
          updated_at = EXCLUDED.updated_at
      `
    },
    remove: async (id) => {
      await ensureMediaSchema(url, sql)
      const rows = await sql`
        DELETE FROM yulu.media_lessons
        WHERE id = ${id}
        RETURNING id
      `
      return rows.length > 0
    },
  }
}

// Local CC-CEDICT tone formatter + shard lookup
function tonePinyin(text) {
  const marks = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', ü: 'ǖǘǚǜ' }
  return String(text || '').replace(/([A-Za-züÜvV:]+)([1-5])/g, (_m, raw, digit) => {
    const syllable = raw
      .replace(/u:/gi, (v) => (v[0] === 'U' ? 'Ü' : 'ü'))
      .replace(/v/g, 'ü')
      .replace(/V/g, 'Ü')
    if (digit === '5') return syllable
    const lower = syllable.toLowerCase()
    let index = lower.indexOf('a')
    if (index < 0) index = lower.indexOf('e')
    if (index < 0 && lower.includes('ou')) index = lower.indexOf('o')
    if (index < 0) {
      for (let i = lower.length - 1; i >= 0; i--) {
        if (marks[lower[i]]) {
          index = i
          break
        }
      }
    }
    if (index < 0) return syllable
    let marked = marks[lower[index]][Number(digit) - 1]
    if (syllable[index] === syllable[index].toUpperCase()) marked = marked.toUpperCase()
    return syllable.slice(0, index) + marked + syllable.slice(index + 1)
  })
}

const shardCache = new Map()

function loadCedictShard(word) {
  if (!word) return null
  const cp = word.codePointAt(0)
  if (!cp) return null
  const bucket = cp % 128
  if (shardCache.has(bucket)) return shardCache.get(bucket) ?? null
  const hex = bucket.toString(16).padStart(2, '0')
  const candidates = [
    resolve(process.cwd(), 'public', 'dictionary', `cedict-${hex}.json`),
    resolve(process.cwd(), 'dist', 'dictionary', `cedict-${hex}.json`),
  ]
  for (const filePath of candidates) {
    if (!existsSync(filePath)) continue
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
      shardCache.set(bucket, parsed)
      return parsed
    } catch {
      /* ignore corrupt shard */
    }
  }
  shardCache.set(bucket, null)
  return null
}

export function lookupLocalCedict(word) {
  const clean = String(word || '').trim()
  if (!clean || !/\p{Script=Han}/u.test(clean)) return null
  const shard = loadCedictShard(clean)
  if (!shard || !Array.isArray(shard[clean]) || !shard[clean].length) return null
  const ordered = [...shard[clean]].sort(
    (a, b) => Number(a[1].every((v) => /^surname\b/i.test(v))) - Number(b[1].every((v) => /^surname\b/i.test(v))),
  )
  const first = ordered[0]
  if (!first || !Array.isArray(first[1])) return null
  return { pinyin: tonePinyin(first[0]), en: first[1].slice(0, 2).join('; ') }
}

const HSK1_CORE = new Set([
  '我', '你', '他', '她', '们', '我们', '你们', '他们', '这', '那', '哪', '谁', '什么', '怎么', '多少',
  '的', '了', '吗', '呢', '吧', '啊', '呀', '在', '是', '有', '没有', '不', '没', '很', '太', '都', '也', '和', '跟',
  '去', '来', '看', '听', '说', '读', '写', '吃', '喝', '买', '做', '想', '要', '会', '能', '可以', '喜欢', '爱',
  '好', '大', '小', '多', '少', '冷', '热', '高兴', '漂亮', '人', '朋友', '老师', '学生', '家', '中国', '北京',
  '今天', '明天', '昨天', '现在', '时候', '年', '月', '日', '星期', '点', '分钟', '钱', '块', '水', '茶', '菜', '饭',
  '谢谢', '不客气', '对不起', '没关系', '再见', '请', '问', '叫', '住', '工作', '学习', '睡觉', '打电话', '开车',
])

const HSK2_CORE = new Set([
  '因为', '所以', '但是', '虽然', '如果', '已经', '还', '就', '才', '再', '正在', '一起', '非常', '真', '真的',
  '觉得', '知道', '希望', '准备', '开始', '完', '帮', '帮助', '找', '等', '给', '让', '告诉', '介绍', '意思',
  '时间', '问题', '事情', '公司', '手机', '咖啡', '牛奶', '便宜', '贵', '快', '慢', '累', '忙', '新', '旧',
  '为什么', '怎么样', '可能', '应该', '大家', '每天', '以后', '以前', '旁边', '里面', '外面', '走路', '跑步',
])

const HSK3_CORE = new Set([
  '其实', '特别', '突然', '终于', '一直', '一般', '一边', '几乎', '必须', '需要', '决定', '相信', '习惯', '担心',
  '注意', '选择', '参加', '完成', '解决', '提高', '影响', '关系', '环境', '机会', '文化', '世界', '生活', '健康',
  '安静', '方便', '简单', '清楚', '认真', '聪明', '热情', '舒服', '满意', '容易', '难过', '明白', '了解', '变化',
])

let hsk4SetCache = null

function getHsk4Set() {
  if (hsk4SetCache) return hsk4SetCache
  const set = new Set()
  const p = resolve(process.cwd(), 'src', 'data', 'hsk4a.json')
  if (existsSync(p)) {
    try {
      const parsed = JSON.parse(readFileSync(p, 'utf8'))
      for (const lesson of parsed.lessons ?? []) {
        for (const w of lesson.words ?? []) {
          if (w.zh) set.add(String(w.zh).trim())
        }
      }
    } catch {
      /* ignore */
    }
  }
  hsk4SetCache = set
  return set
}

const VALID_HSK_TAG_RE = /^(HSK\s*[1-6]|Slang|Gaul)$/i

export function inferHskTag(zh, existing) {
  const clean = String(zh || '').trim()
  if (!clean || !/\p{Script=Han}/u.test(clean)) return undefined
  if (HSK1_CORE.has(clean)) return 'HSK 1'
  if (HSK2_CORE.has(clean)) return 'HSK 2'
  if (HSK3_CORE.has(clean)) return 'HSK 3'
  if (getHsk4Set().has(clean)) return 'HSK 4'
  if (existing && VALID_HSK_TAG_RE.test(String(existing).trim())) {
    const norm = String(existing).trim()
    if (/^gaul$/i.test(norm)) return 'Slang'
    return norm.replace(/^hsk\s*(\d)$/i, 'HSK $1')
  }
  return existing ? String(existing).trim() : undefined
}

export function enrichLessonWithLocalDict(lesson) {
  const enrichedLines = (lesson.lines ?? []).map((line) => ({
    ...line,
    tokens: (line.tokens ?? []).map((tok) => {
      const dict = lookupLocalCedict(tok.zh)
      const hskTag = inferHskTag(tok.zh, tok.hskTag)
      return {
        ...tok,
        pinyin: tok.pinyin?.trim() || dict?.pinyin || '',
        meaningEn: tok.meaningEn?.trim() || dict?.en || tok.meaningId,
        ...(hskTag ? { hskTag } : {}),
      }
    }),
  }))
  return validateAndNormalizeLesson({ ...lesson, lines: enrichedLines })
}

function segmentChinese(text) {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    return Array.from(new Intl.Segmenter('zh-CN', { granularity: 'word' }).segment(text), (p) => p.segment).flatMap(
      (s) => (s === '的是' || s === '也是' ? Array.from(s) : [s]),
    )
  }
  return Array.from(text)
}

export function buildDeterministicTranscriptLesson(params) {
  const builtLines = params.lines.map((rawLine, idx) => {
    const segments = segmentChinese(rawLine.zh).filter((s) => s.trim().length > 0)
    const tokens = segments.map((seg) => {
      const isHan = /\p{Script=Han}/u.test(seg)
      const dict = isHan ? lookupLocalCedict(seg) : null
      const hskTag = isHan ? inferHskTag(seg) : undefined
      return {
        zh: seg,
        pinyin: dict?.pinyin ?? '',
        meaningId: dict?.en ?? seg,
        meaningEn: dict?.en ?? seg,
        hskTag,
        contextNote: isHan
          ? `Muncul dalam kalimat "${rawLine.zh}". Ketuk simpan untuk melatihnya di FSRS.`
          : 'Tanda baca / kata non-Hanzi.',
        learnable: isHan,
      }
    })
    return {
      id: `${params.id}-l-${idx + 1}`,
      startSec: rawLine.startSec,
      endSec: rawLine.endSec,
      zh: rawLine.zh,
      pinyin: tokens.map((t) => t.pinyin).filter(Boolean).join(' '),
      translationId: rawLine.zh,
      tokens,
    }
  })

  return enrichLessonWithLocalDict({
    id: params.id,
    kind: params.kind ?? 'youtube_import',
    titleZh: params.titleZh,
    titlePinyin: '',
    titleId: params.titleId,
    artist: params.creatorName,
    tag: 'harian',
    tagLabel:
      params.sourcePlatform === 'xiaohongshu'
        ? 'Xiaohongshu'
        : params.sourcePlatform === 'upload'
          ? 'Klip Upload'
          : 'YouTube',
    level: 'HSK 2–3',
    beginnerFriendly: true,
    youtubeId: params.youtubeId ?? '',
    playback: params.playback,
    sourceUrl: params.sourceUrl,
    sourcePlatform: params.sourcePlatform,
    creatorName: params.creatorName,
    createdByProfile: params.createdByProfile,
    createdAt: Date.now(),
    thumbnailUrl: params.thumbnailUrl,
    transcriptSource: 'manual_transcript',
    chorusStartSec: builtLines[0]?.startSec ?? 0,
    chorusEndSec: builtLines[Math.min(builtLines.length - 1, 5)]?.endSec ?? 30,
    blurbId: 'Pelajaran interaktif dari transkrip Mandarin yang diimpor.',
    lines: builtLines,
  })
}
