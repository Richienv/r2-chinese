import raw from '../data/hsk4a.json'
import idOverlay from '../data/i18n/id/hsk4a.json'
import { getLang, t } from './i18n'
import { applyOverlay, type Overlay } from './localize'
import { overlayKeys, overlayWord } from './overlays'
import { cachedDictionaryEntry } from './dictionary'
import { formatDictionaryDefinition, naturalChineseSegments } from './dictionary-format'
import type { BookData, GrammarPoint, IndexedVocab, Lesson, LessonText, Vocab } from './types'

const data = raw as unknown as BookData
const englishByZh = new Map<string, string>()
const indonesianByZh = new Map<string, string>()

// Snapshot original English & Indonesian glosses before overlay mutates `data` in place,
// so Active Recall can accept and display BOTH Bahasa Indonesia and English regardless of UI language.
for (let i = 0; i < data.vocabIndex.length; i++) {
  const v = data.vocabIndex[i]
  if (v.zh && v.en) englishByZh.set(v.zh, v.en)
  const ov = (idOverlay as unknown as Overlay)[`vocabIndex.${i}.en`]
  if (v.zh && ov?.[1]) indonesianByZh.set(v.zh, ov[1])
}
for (let li = 0; li < data.lessons.length; li++) {
  const l = data.lessons[li]
  for (let vi = 0; vi < l.vocab.length; vi++) {
    const v = l.vocab[vi]
    if (v.zh && v.en) englishByZh.set(v.zh, v.en)
    const ov = (idOverlay as unknown as Overlay)[`lessons.${li}.vocab.${vi}.en`]
    if (v.zh && ov?.[1]) indonesianByZh.set(v.zh, ov[1])
  }
}

// Meanings, translations and explanations come from the overlay in the learner's language.
if (getLang() === 'id') applyOverlay(data, idOverlay as unknown as Overlay)

export function bilingualMeanings(zh: string): { id: string; en: string } {
  const current = byZh.get(zh)?.en ?? cachedDictionaryEntry(zh)?.en ?? ''
  const en = englishByZh.get(zh) ?? (getLang() === 'en' ? current : cachedDictionaryEntry(zh)?.en ?? '')
  const id = indonesianByZh.get(zh) ?? (getLang() === 'id' ? current : '')
  return {
    id: id || current,
    en: en || current,
  }
}

export const book = data.book
export const lessons: Lesson[] = data.lessons
export const vocabIndex: IndexedVocab[] = data.vocabIndex

export function getLesson(n: number): Lesson {
  const l = lessons.find((x) => x.lesson === n)
  if (!l) throw new Error(`no lesson ${n}`)
  return l
}

/** zh → entry, for tap-to-gloss. Lesson vocab wins over the book index. */
const byZh = new Map<string, Vocab>()
for (const v of vocabIndex) {
  const ov = overlayWord(v.zh, v.lesson)
  byZh.set(v.zh, {
    zh: v.zh,
    pinyin: v.pinyin,
    pos: v.pos || ov?.pos || '',
    en: v.en,
    note: '',
    when: ov?.when || '',
    usage: ov?.usage || '',
  })
}
for (const l of lessons) {
  for (const v of l.vocab) {
    const ov = overlayWord(v.zh, l.lesson)
    byZh.set(v.zh, {
      ...v,
      pos: v.pos || ov?.pos || '',
      when: v.when || ov?.when || '',
      usage: v.usage || ov?.usage || '',
    })
  }
}

export interface Example {
  zh: string
  pinyin: string
  en: string
}

/** Course-extra examples (Kerja / 汉语教程) keyed by zh — never invent glosses. */
const extraExamples = new Map<string, Example[]>()
const extraLines: Example[] = []
const PROSE_EXAMPLE = /^(Most Chinese|Remember|Inget|Kebanyakan|Listed under|Book 专名)\b/i

/** True when `ex.zh` is genuine Mandarin text rather than stray English/Indonesian metadata prose. */
export function isValidChineseExample(ex: Example | null | undefined): ex is Example {
  const zh = ex?.zh?.trim()
  return Boolean(zh && /\p{Script=Han}/u.test(zh) && !PROSE_EXAMPLE.test(zh))
}

export function lookup(word: string): Vocab | undefined {
  const source = byZh.get(word)
  if (source?.en && source.pinyin) return source
  const dictionary = cachedDictionaryEntry(word)
  if (!dictionary) return source
  return { zh: word, pinyin: source?.pinyin || dictionary.pinyin, en: source?.en || formatDictionaryDefinition(dictionary.en, t('measure word')), pos: source?.pos || '', note: source?.note || '' }
}

/** Exact source-course entry, independent of dictionary cache/provenance. */
export function courseVocab(word: string): Vocab | undefined { return byZh.get(word) }

export function lessonOf(word: string): number | undefined {
  return vocabIndex.find((v) => v.zh === word)?.lesson
}

const MAX_WORD = 4
/** Grows when longer Kerja / 汉语教程 entries register. */
let maxWordLen = MAX_WORD

export interface Token {
  text: string
  vocab?: Vocab
}

/**
 * Greedy longest-match segmentation against the book vocabulary (incl. 1-char).
 * Anything that isn't a known word is emitted as a run of plain characters, so
 * a line always reassembles to its original text.
 */
export function segment(line: string): Token[] {
  const out: Token[] = []
  let plain = ''
  let i = 0
  while (i < line.length) {
    let hit: Vocab | undefined
    let len = 0
    for (let n = Math.min(maxWordLen, line.length - i); n >= 1; n--) {
      const candidate = byZh.get(line.slice(i, i + n))
      if (candidate) {
        hit = candidate
        len = n
        break
      }
    }
    if (hit) {
      if (plain) {
        out.push({ text: plain })
        plain = ''
      }
      out.push({ text: line.slice(i, i + len), vocab: hit })
      i += len
    } else {
      plain += line[i]
      i++
    }
  }
  if (plain) out.push({ text: plain })
  return out
}

/**
 * Use natural Chinese word boundaries, then merge exact course compounds.
 * Unknown words remain words: 是新闻 becomes 是 / 新闻, never an arbitrary chunk.
 */
export function segmentForGloss(line: string): Token[] {
  const parts = naturalChineseSegments(line)
  const out: Token[] = []
  for (let i = 0; i < parts.length;) {
    let text = parts[i]
    let end = i + 1
    // A course phrase can span ICU boundaries; a known single character must
    // never steal half of a natural dictionary word like 新闻.
    if (/^\p{Script=Han}+$/u.test(text)) {
      let candidate = text
      for (let j = i + 1; j < parts.length && candidate.length < maxWordLen; j++) {
        if (!/^\p{Script=Han}+$/u.test(parts[j])) break
        candidate += parts[j]
        if (candidate.length > maxWordLen) break
        if (byZh.has(candidate)) { text = candidate; end = j + 1 }
      }
    }
    out.push({ text, vocab: lookup(text) })
    i = end
  }
  return out
}

/** Stub gloss for an unknown span — never invents English. */
export function unknownVocab(zh: string): Vocab {
  return { zh, pinyin: '', pos: '', en: '', note: '' }
}

const exampleCache = new Map<string, Example | null>()

/**
 * Compounds that are not always in HSK 4A 生词 but would steal a 1-character
 * target via substring (亮⊂月亮, 高⊂高兴, 马⊂马上, 处⊂好处).
 */
const TOKEN_COMPOUNDS = [
  '月亮',
  '高兴',
  '马上',
  '好处',
  '不高兴',
  '高高兴兴',
  '当然',
  '而且',
  '而是',
  '而已',
]

const tokenLexicon = new Set<string>([...byZh.keys(), ...overlayKeys(), ...TOKEN_COMPOUNDS])
let maxToken = [...tokenLexicon].reduce((n, w) => Math.max(n, w.length), 4)

/**
 * Merge Kerja / 汉语教程 (or other) entries into the shared gloss lexicon so
 * one starred-drill list works across courses. Never overwrites a richer HSK
 * gloss with an emptier one; never invents English.
 */
export function registerVocab(
  word: Vocab,
  example?: Example | null,
  bilingual?: { id?: string; en?: string },
) {
  if (!word.zh) return
  if (bilingual?.id && !indonesianByZh.has(word.zh)) indonesianByZh.set(word.zh, bilingual.id)
  if (bilingual?.en && !englishByZh.has(word.zh)) englishByZh.set(word.zh, bilingual.en)
  const prev = byZh.get(word.zh)
  if (!prev) {
    byZh.set(word.zh, word)
  } else {
    byZh.set(word.zh, {
      ...prev,
      pinyin: prev.pinyin || word.pinyin,
      pos: prev.pos || word.pos,
      en: prev.en || word.en,
      note: prev.note || word.note,
      when: prev.when || word.when || '',
      usage: prev.usage || word.usage || '',
    })
  }
  if (isValidChineseExample(example)) {
    const list = extraExamples.get(word.zh) ?? []
    if (!list.some((item) => item.zh === example.zh)) {
      list.push(example)
      extraExamples.set(word.zh, list)
    }
    exampleCache.delete(word.zh)
  }
  tokenLexicon.add(word.zh)
  if (word.zh.length > maxToken) maxToken = word.zh.length
  if (word.zh.length > maxWordLen) maxWordLen = word.zh.length
  if (word.zh.trim() && !isProperPos(word.pos)) coreVocab.add(word.zh.trim())
}

/** Register dialogue / note lines from additional courses as fallback context sentences. */
export function registerExamples(lines: readonly (Example | null | undefined)[]) {
  for (const line of lines) {
    if (!isValidChineseExample(line)) continue
    if (!extraLines.some((item) => item.zh === line.zh)) extraLines.push(line)
  }
  exampleCache.clear()
}

function insideLongerToken(haystack: string, index: number, word: string): boolean {
  const wordEnd = index + word.length
  const from = Math.max(0, wordEnd - maxToken)
  const to = Math.min(haystack.length, index + maxToken)
  for (let start = from; start <= index; start++) {
    for (let end = wordEnd; end <= to && end - start <= maxToken; end++) {
      if (end - start <= word.length) continue
      if (tokenLexicon.has(haystack.slice(start, end))) return true
    }
  }
  return false
}

/** True when `word` appears as its own token, not inside 月亮 / 高兴 / 马上 / 好处. */
export function hasWordToken(haystack: string, word: string): boolean {
  if (!word || !haystack.includes(word)) return false
  let from = 0
  while (from < haystack.length) {
    const i = haystack.indexOf(word, from)
    if (i < 0) return false
    if (!insideLongerToken(haystack, i, word)) return true
    from = i + 1
  }
  return false
}

function wordForms(word: string): string[] {
  const out: string[] = [word]
  if (/[()（）]/.test(word)) {
    const joined = word.replace(/[()（）]/g, '')
    const strippedOptional = word.replace(/[（(][儿一][）)]/g, '')
    for (const variant of [joined, strippedOptional]) {
      if (variant && Array.from(variant).length >= 2 && !out.includes(variant)) out.push(variant)
    }
  }
  return out
}

function blankSingleForm(text: string, form: string): string | null {
  if (!form || !text.includes(form)) return null
  const gap = '＿'.repeat(Array.from(form).length)
  // Blank every place the word stands on its own, so a sentence that uses it twice
  // (毕业 … 毕业后) never shows the answer.
  let blank = ''
  let at = 0
  let from = 0
  while (from < text.length) {
    const i = text.indexOf(form, from)
    if (i < 0) break
    from = i + form.length
    if (insideLongerToken(text, i, form)) continue
    blank += text.slice(at, i) + gap
    at = from
  }
  blank += text.slice(at)
  // A copy left inside a longer word (窗 in 窗户, 堵 in 堵车) would still give it away.
  const out = blank.split(form).join(gap)
  return out.includes('＿') && !out.includes(form) ? out : null
}

function blankExampleWith(example: Example, word: string): (Example & { blank: string }) | null {
  if (!isValidChineseExample(example)) return null
  for (const form of wordForms(word)) {
    const blank = blankSingleForm(example.zh, form)
    if (blank) return { ...example, blank }
  }
  if (word.includes('……')) {
    const parts = word
      .split(/……+/)
      .map((part) => part.replace(/[()（）\s，。！？,.!?]/g, '').trim())
      .filter((part) => /\p{Script=Han}/u.test(part))
    if (parts.length >= 2 && parts.every((part) => hasWordToken(example.zh, part))) {
      let blank = example.zh
      for (const part of parts) {
        blank = blankSingleForm(blank, part) ?? blank.split(part).join('＿'.repeat(Array.from(part).length))
      }
      if (blank.includes('＿') && parts.every((part) => !blank.includes(part))) return { ...example, blank }
    }
  }
  return null
}

/** The book sentence with the word blanked out, when the book has one that contains it. */
export function blankedExample(word: string, lesson?: number): (Example & { blank: string }) | null {
  const candidates: Example[] = []
  const overlay = overlayWord(word, lesson)
  if (isValidChineseExample(overlay?.example)) candidates.push(overlay.example)
  const extras = extraExamples.get(word)
  if (extras?.length) {
    candidates.push(...[...extras].sort((a, b) => a.zh.length - b.zh.length))
  }
  for (const candidate of candidates) {
    const hit = blankExampleWith(candidate, word)
    if (hit) return hit
  }
  let best: (Example & { blank: string }) | null = null
  const consider = (e: Example) => {
    const hit = blankExampleWith(e, word)
    if (!hit) return
    if (!best || hit.zh.length < best.zh.length) best = hit
  }
  for (const l of lessons) {
    for (const t of l.texts) for (const line of t.lines) consider(line)
    for (const g of l.grammar) for (const ex of g.examples) consider(ex)
    for (const sc of l.extras.same_char) for (const ex of sc.examples) consider(ex)
  }
  if (best) return best
  for (const line of extraLines) consider(line)
  return best
}

/** Overlay / course example first; else the book's shortest sentence that contains the word as a token. */
export function exampleFor(word: string, lesson?: number): Example | null {
  const overlay = overlayWord(word, lesson)
  if (isValidChineseExample(overlay?.example)) return overlay.example
  const extras = extraExamples.get(word)
  if (extras?.length) {
    const matching = extras.find((ex) => !!blankExampleWith(ex, word))
    if (matching) return matching
    return extras[0]
  }
  const cached = exampleCache.get(word)
  if (cached !== undefined) return cached
  let best: Example | null = null
  const consider = (e: Example) => {
    if (!isValidChineseExample(e)) return
    if (!hasWordToken(e.zh, word)) return
    if (!best || e.zh.length < best.zh.length) best = e
  }
  for (const l of lessons) {
    for (const t of l.texts) for (const line of t.lines) consider(line)
    for (const g of l.grammar) for (const ex of g.examples) consider(ex)
    for (const sc of l.extras.same_char) for (const ex of sc.examples) consider(ex)
  }
  if (!best) for (const line of extraLines) consider(line)
  exampleCache.set(word, best)
  return best
}

/** All registered non-proper words across HSK 4A, Jiaocheng, and Kerja for disambiguation and synonym feedback. */
export function corpusPeers(): Vocab[] {
  return [...byZh.values()].filter((v) => v.en && !/proper|pr\.? ?n|专名/i.test(v.pos))
}

/** Fill missing POS / when / usage from the shared course lexicon and overlays without leaking into display. */
export function enrichVocab(word: Vocab, lesson?: number): Vocab {
  const reg = byZh.get(word.zh)
  const ov = overlayWord(word.zh, lesson)
  return {
    ...word,
    pinyin: word.pinyin || reg?.pinyin || ov?.pinyin || '',
    pos: word.pos || reg?.pos || ov?.pos || '',
    en: word.en || reg?.en || ov?.en || '',
    note: word.note || reg?.note || '',
    when: word.when || ov?.when || reg?.when || '',
    usage: word.usage || ov?.usage || reg?.usage || '',
  }
}

/** The character a lesson's handwriting step and character-of-the-day use. */
export function focusChar(l: Lesson): string {
  return l.extras.same_char[0]?.char ?? l.vocab[0].zh[0]
}

/**
 * Some same-character entries in the source are polluted with inline pinyin,
 * em-dash glosses, or literal JSON. Recover a clean {zh, pinyin, en} from each.
 */
function cleanSameCharWord(raw: string): Vocab {
  const s = raw.trim()
  if (s.startsWith('{')) {
    try {
      const o = JSON.parse(s) as { zh?: string; pinyin?: string; en?: string }
      if (o.zh) return { zh: o.zh, pinyin: o.pinyin ?? '', pos: '', en: o.en ?? '', note: '' }
    } catch {
      /* fall through to text parsing */
    }
  }
  const han = s.match(/^[㐀-鿿豈-﫿]+/)
  const zh = han ? han[0] : s
  const found = lookup(zh)
  if (found) return found
  const rest = s.slice(zh.length).trim()
  const paren = rest.match(/^(.+?)\s*[（(](.+)[)）]\s*$/)
  const dash = rest.match(/^(.+?)\s*[–—-]\s*(.+)$/)
  const [pinyin, en] = paren
    ? [paren[1].trim(), paren[2].trim()]
    : dash
      ? [dash[1].trim(), dash[2].trim()]
      : [rest, '']
  return { zh, pinyin, pos: '', en, note: '' }
}

/** Words sharing the lesson's focus character, glossed where the book has them. */
export function sameCharWords(l: Lesson): Vocab[] {
  const note = l.extras.same_char[0]
  if (!note) return []
  return note.words.map(cleanSameCharWord)
}

export const totalVocab = lessons.reduce((n, l) => n + l.vocab.length, 0)

/** One 课文-unit sitting stays at Duolingo length: 8–10 new words, usually ~6. */
export const TEXT_WORD_CAP = 10

export const TEXT_NODES = ['t1', 't2', 't3', 't4', 't5'] as const
export type TextNode = (typeof TEXT_NODES)[number]

const properPos = (v: Vocab) => /proper|pr\.? ?n|专名/i.test(v.pos)
const isProperPos = (pos?: string) => /proper|pr\.? ?n|专名/i.test(pos ?? '')

type CoreWordRecord = { zh?: string; pos?: string }
type CoreLessonGlob = { default?: { words?: CoreWordRecord[] }; words?: CoreWordRecord[] }

function safeCoreGlob(read: () => Record<string, CoreLessonGlob>): Record<string, CoreLessonGlob> {
  try {
    return read()
  } catch {
    return {}
  }
}

const jiaochengPart1Modules = safeCoreGlob(
  () =>
    import.meta.glob('../data/jiaocheng/part1/lesson-*.json', {
      eager: true,
    }) as Record<string, CoreLessonGlob>,
)
const jiaochengPart2Modules = safeCoreGlob(
  () =>
    import.meta.glob('../data/jiaocheng/part2/lesson-*.json', {
      eager: true,
    }) as Record<string, CoreLessonGlob>,
)
const kerjaUnitModules = safeCoreGlob(
  () =>
    import.meta.glob('../data/kerja/units/chapter-*.json', {
      eager: true,
    }) as Record<string, CoreLessonGlob>,
)

const coreVocab = new Set<string>()

function asTeachable(v: Vocab): Vocab | null {
  if (!v.zh || !v.en || properPos(v)) return null
  return v
}

/**
 * 生词 for a sitting: the lesson list plus that lesson’s known-char 补充生词.
 * Proper names still stay out.
 */
export function teachableVocab(l: Lesson): Vocab[] {
  const seen = new Set<string>()
  const out: Vocab[] = []
  const add = (v: Vocab) => {
    const keep = asTeachable(v)
    if (!keep || seen.has(keep.zh)) return
    seen.add(keep.zh)
    out.push(keep)
  }
  for (const v of l.vocab) add(enrichVocab(v, l.lesson))
  for (const v of vocabIndex) {
    if (v.lesson !== l.lesson || v.tag !== 'known-char') continue
    add(enrichVocab({
      zh: v.zh,
      pinyin: v.pinyin,
      pos: v.pos,
      en: v.en,
      note: v.related ? `补充生词 · ${v.related}` : '补充生词',
    }, l.lesson))
  }
  return out
}

function textHasWord(text: LessonText, word: string): boolean {
  return text.lines.some((line) => hasWordToken(line.zh, word))
}

/**
 * Attach each teachable 生词 to the first 课文 whose lines contain it.
 * Words that never appear go to 课文5. HSK 4A stays at 5–8 words per 课文;
 * if a 课文 ever exceeds the cap, overflow is a second chunk still labeled
 * for that 课文 (the 6-node path still plays chunk 0; extras join 课文5).
 */
export function attachVocab(l: Lesson): Vocab[][] {
  const texts = l.texts
  const last = Math.max(0, texts.length - 1)
  const buckets: Vocab[][] = texts.map(() => [])

  for (const word of teachableVocab(l)) {
    const idx = texts.findIndex((t) => textHasWord(t, word.zh))
    buckets[idx >= 0 ? idx : last].push(word)
  }

  for (let i = 0; i < last; i++) {
    if (buckets[i].length <= TEXT_WORD_CAP) continue
    const extra = buckets[i].splice(TEXT_WORD_CAP)
    buckets[last].push(...extra)
  }
  return buckets
}

export interface TextSitting {
  textIndex: number
  text: LessonText
  words: Vocab[]
  grammar: GrammarPoint | undefined
}

/** Sitting for 课文 n (0-based): its attached 生词 plus that 语言点. */
export function textSitting(l: Lesson, textIndex: number): TextSitting | undefined {
  const text = l.texts[textIndex]
  if (!text) return undefined
  const words = attachVocab(l)[textIndex] ?? []
  return {
    textIndex,
    text,
    words,
    grammar: l.grammar[textIndex],
  }
}

export function textNodeIndex(node: TextNode): number {
  return TEXT_NODES.indexOf(node)
}

export function sittingHint(l: Lesson, textIndex: number): string {
  const sitting = textSitting(l, textIndex)
  if (!sitting) return ''
  const first = sitting.words[0]?.zh
  if (first) return first
  return sitting.text.heading_zh || sitting.text.heading_en || sitting.text.label
}

function seedCoreVocabFromGlob(modules: Record<string, CoreLessonGlob>) {
  for (const mod of Object.values(modules)) {
    const lesson = mod && typeof mod === 'object' && 'default' in mod ? mod.default : mod
    if (!lesson || !Array.isArray(lesson.words)) continue
    for (const w of lesson.words) {
      const zh = w.zh?.trim()
      if (zh && !isProperPos(w.pos)) coreVocab.add(zh)
    }
  }
}

for (const l of lessons) {
  for (const v of teachableVocab(l)) {
    if (v.zh.trim()) coreVocab.add(v.zh.trim())
  }
}
seedCoreVocabFromGlob(jiaochengPart1Modules)
seedCoreVocabFromGlob(jiaochengPart2Modules)
seedCoreVocabFromGlob(kerjaUnitModules)

/** Canonical set of actual curriculum lesson vocabulary across HSK 4A, Jiaocheng, and Kerja. */
export function coreBookVocabSet(): Set<string> {
  return new Set(coreVocab)
}

/** True only when `zh` belongs to core lesson vocabulary across HSK 4A, Jiaocheng, or Kerja. */
export function isCoreBookVocab(zh: string): boolean {
  const clean = zh.trim()
  return !!clean && coreVocab.has(clean)
}
