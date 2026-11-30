/**
 * Deterministic offline Auto-Proximity Detection engine (0 ms, zero external calls)
 * for Yulu Active Recall + Spaced Repetition (FSRS).
 *
 * Scores every answer 0–100%, classifies into 4 proximity zones (far / partial / almost / exact),
 * provides 1 specific Mandarin diagnostic sentence, recommends the FSRS rating & delay,
 * and handles in-session re-queueing for forgotten cards.
 */
import { matchesHanzi } from './mastery.ts'
import { normalizeChinese } from './production.ts'
import { nearSynonymFeedback, type NearSynonymMatch } from './recallContext.ts'
import type { ProximityZone, Rating } from './srs.ts'
import type { Vocab } from './types.ts'

export interface ProximityWord {
  zh: string
  pinyin: string
  en: string
  id?: string
  pos?: string
  when?: string
  usage?: string
}

export type RecallEvalMode = 'reading' | 'recall' | 'listening' | 'writing'

export interface EvaluateRecallInput {
  input: string
  word: ProximityWord
  mode: RecallEvalMode
  hintsUsed?: number
  gaveUp?: boolean
  responseMs?: number
  priorConsecutiveCorrect?: number
  peers?: readonly Vocab[]
  inputMethod?: 'typed' | 'voice' | 'handwriting'
}

export interface ProximityResult {
  score: number
  zone: ProximityZone
  matchedBy: 'hanzi' | 'pinyin' | 'meaning-id' | 'meaning-en' | 'synonym' | 'homophone' | 'none'
  recommendedRating: Rating
  recommendedDelayDays?: number
  shouldRequeue: boolean
  offerEndRequeue: boolean
  canQuickFix: boolean
  reason: string
  badge: string
  nearSynonym?: NearSynonymMatch | null
}

const HAN_RE = /\p{Script=Han}/u

const TONE_MARK_MAP: Record<string, [string, number]> = {
  ā: ['a', 1], á: ['a', 2], ǎ: ['a', 3], à: ['a', 4],
  ē: ['e', 1], é: ['e', 2], ě: ['e', 3], è: ['e', 4],
  ī: ['i', 1], í: ['i', 2], ǐ: ['i', 3], ì: ['i', 4],
  ō: ['o', 1], ó: ['o', 2], ǒ: ['o', 3], ò: ['o', 4],
  ū: ['u', 1], ú: ['u', 2], ǔ: ['u', 3], ù: ['u', 4],
  ǖ: ['v', 1], ǘ: ['v', 2], ǚ: ['v', 3], ǜ: ['v', 4],
  ü: ['v', 0],
  ń: ['n', 2], ň: ['n', 3], ǹ: ['n', 4],
}

export interface ParsedSyllable {
  base: string
  /** 1..4 = tone 1..4, 5 = neutral, 0 = unspecified (toneless input) */
  tone: number
}

function stripOneSyllable(raw: string, treatUnmarkedAsNeutral: boolean): ParsedSyllable | null {
  let clean = raw
    .trim()
    .toLowerCase()
    .replace(/u:/g, 'v')
    .replace(/['’\-.,!?;:()（）\s]/g, '')
  if (!clean) return null

  let tone = 0
  const numMatch = clean.match(/([1-5])$/)
  if (numMatch) {
    tone = Number(numMatch[1])
    clean = clean.slice(0, -1)
  }

  let base = ''
  for (const ch of clean) {
    const mapped = TONE_MARK_MAP[ch]
    if (mapped) {
      base += mapped[0]
      if (mapped[1] > 0 && tone === 0) tone = mapped[1]
    } else if (/[a-z]/.test(ch)) {
      base += ch
    }
  }
  if (!base) return null
  if (tone === 0 && treatUnmarkedAsNeutral) tone = 5
  return { base, tone }
}

/**
 * Valid standalone Mandarin pinyin syllable regex (prevents impossible splits like `bang` + `ong`
 * since `ong`/`ing`/`iang`/`iong`/`uang`/`uai`/`uan`/`ua`/`uo`/`ui`/`ia`/`ie`/`iu`/`ue`/`ve`/`un`/`vn`
 * are never standalone zero-initial syllables).
 */
const STANDALONE_FINAL = /^(?:ang|eng|ai|ei|ao|ou|an|en|er|a|o|e)$/
const INITIAL_FINAL =
  /^(?:zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw])(?:iang|iong|uang|iao|ian|uai|uan|ang|eng|ing|ong|ai|ei|ao|ou|an|en|in|un|vn|ia|ie|iu|ua|uo|ui|ve|ue|a|o|e|i|u|v)$/

function isValidPinyinBase(s: string): boolean {
  return INITIAL_FINAL.test(s) || STANDALONE_FINAL.test(s)
}

/** Backtracking splitter that cleanly segments `shuxi` -> ['shu','xi'], `bangong` -> ['ban','gong'], `shuxi` -> 2 syllables. */
function segmentPlainPinyin(plain: string): string[] | null {
  const memo = new Map<number, string[] | null>()
  function dfs(pos: number): string[] | null {
    if (pos === plain.length) return []
    if (memo.has(pos)) return memo.get(pos)!
    const maxEnd = Math.min(plain.length, pos + 6)
    for (let end = maxEnd; end >= pos + 1; end--) {
      const piece = plain.slice(pos, end)
      if (!isValidPinyinBase(piece)) continue
      const rest = dfs(end)
      if (rest !== null) {
        const res = [piece, ...rest]
        memo.set(pos, res)
        return res
      }
    }
    memo.set(pos, null)
    return null
  }
  return dfs(0)
}

function splitJoinedPinyin(raw: string, treatUnmarkedAsNeutral: boolean): ParsedSyllable[] {
  const lower = raw.toLowerCase().replace(/u:/g, 'v')
  const chunks = lower
    .split(/[\s'’/·,.;:!?()（）\-]+/)
    .map((c) => c.trim())
    .filter(Boolean)

  const out: ParsedSyllable[] = []
  for (const chunk of chunks) {
    // Split on embedded tone numbers first (e.g. `shu2xi1` -> ['shu2', 'xi1'])
    const numParts = chunk.match(/[a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüńňǹ]+[1-5]?/gi) ?? [chunk]
    for (const part of numParts) {
      let plain = ''
      let trailingTone = 0
      const numEnd = part.match(/([1-5])$/)
      const lettersOnly = numEnd ? part.slice(0, -1) : part
      if (numEnd) trailingTone = Number(numEnd[1])

      const markPositions: Array<{ idx: number; tone: number }> = []
      for (const ch of lettersOnly) {
        const mapped = TONE_MARK_MAP[ch]
        if (mapped) {
          if (mapped[1] > 0) markPositions.push({ idx: plain.length, tone: mapped[1] })
          plain += mapped[0]
        } else if (/[a-z]/.test(ch)) {
          plain += ch
        }
      }
      if (!plain) continue

      const segs = segmentPlainPinyin(plain)
      if (segs && segs.length > 0) {
        let cursor = 0
        segs.forEach((seg, idx) => {
          const start = cursor
          const end = cursor + seg.length
          cursor = end
          let tone = 0
          const foundMark = markPositions.find((mp) => mp.idx >= start && mp.idx < end)
          if (foundMark) tone = foundMark.tone
          else if (idx === segs.length - 1 && trailingTone > 0) tone = trailingTone
          if (tone === 0 && treatUnmarkedAsNeutral) tone = 5
          out.push({ base: seg, tone })
        })
      } else {
        const one = stripOneSyllable(part, treatUnmarkedAsNeutral)
        if (one) out.push(one)
      }
    }
  }
  return out
}

export function parsePinyinSyllables(raw: string, treatUnmarkedAsNeutral = false): ParsedSyllable[] {
  return splitJoinedPinyin(raw, treatUnmarkedAsNeutral)
}

/** Segment a space-less input string directly against known target syllable bases (e.g. `shuxi` against `['shu', 'xi']`). */
function segmentInputAgainstTarget(rawInput: string, target: ParsedSyllable[]): ParsedSyllable[] {
  const parsed = parsePinyinSyllables(rawInput, false)
  const joinedTarget = target.map((s) => s.base).join('')
  const joinedParsed = parsed.map((s) => s.base).join('')
  if (parsed.length === target.length) return parsed
  if (joinedParsed === joinedTarget && target.length >= 2) {
    // Re-slice raw input letter-by-letter to align tones precisely with target syllables
    const compact = rawInput.toLowerCase().replace(/u:/g, 'v').replace(/[\s'’\-.,!?;:()（）]/g, '')
    const aligned: ParsedSyllable[] = []
    let cursor = 0
    for (const tSyl of target) {
      let base = ''
      let tone = 0
      while (cursor < compact.length && base.length < tSyl.base.length) {
        const ch = compact[cursor++]
        const mapped = TONE_MARK_MAP[ch]
        if (mapped) {
          base += mapped[0]
          if (mapped[1] > 0) tone = mapped[1]
        } else if (/[a-z]/.test(ch)) {
          base += ch
        }
      }
      if (cursor < compact.length && /[1-5]/.test(compact[cursor])) {
        tone = Number(compact[cursor++])
      }
      aligned.push({ base, tone })
    }
    if (aligned.length === target.length && aligned.every((s, i) => s.base === target[i].base)) {
      return aligned
    }
  }
  return parsed
}

function formatToneLabel(tones: number[]): string {
  return tones.map((t) => (t === 5 || t === 0 ? 'netral' : String(t))).join('–')
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  const curr = new Array<number>(b.length + 1)
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j]
  }
  return prev[b.length]
}

interface SubScore {
  score: number
  matchedBy: ProximityResult['matchedBy']
  reason: string
  nearSynonym?: NearSynonymMatch | null
}

export function scorePinyin(input: string, targetPinyin: string): SubScore {
  const target = parsePinyinSyllables(targetPinyin, true)
  if (!target.length) return { score: 0, matchedBy: 'none', reason: '' }
  if (HAN_RE.test(input)) return { score: 0, matchedBy: 'none', reason: '' }

  const user = segmentInputAgainstTarget(input, target)
  if (!user.length) return { score: 0, matchedBy: 'none', reason: '' }

  const targetJoined = target.map((s) => s.base).join('')
  const userJoined = user.map((s) => s.base).join('')
  const toneStr = formatToneLabel(target.map((s) => s.tone))

  // 1. Exact syllable base match
  if (userJoined === targetJoined && user.length === target.length) {
    const anyToneProvided = user.some((s) => s.tone > 0)
    const targetHasNonNeutral = target.some((s) => s.tone >= 1 && s.tone <= 4)

    if (!anyToneProvided && targetHasNonNeutral) {
      return {
        score: 80,
        matchedBy: 'pinyin',
        reason: `Pinyin tepat, nadanya nada ${toneStr}: ${targetPinyin}`,
      }
    }

    let tonesMatched = 0
    for (let i = 0; i < target.length; i++) {
      const uTone = user[i].tone
      const tTone = target[i].tone
      if (uTone === tTone || (tTone === 5 && (uTone === 0 || uTone === 5))) {
        tonesMatched++
      }
    }

    if (tonesMatched === target.length) {
      return {
        score: 100,
        matchedBy: 'pinyin',
        reason: `Pinyin & nada tepat (${targetPinyin})!`,
      }
    }

    const score = Math.round(74 + (tonesMatched / target.length) * 12)
    return {
      score,
      matchedBy: 'pinyin',
      reason: `Suku kata tepat, nadanya nada ${toneStr}: ${targetPinyin}`,
    }
  }

  // 2. Small typo (Levenshtein distance 1 on joined pinyin len >= 4)
  const dist = levenshtein(userJoined, targetJoined)
  if (targetJoined.length >= 4 && dist === 1) {
    return {
      score: 72,
      matchedBy: 'pinyin',
      reason: `Hampir tepat (beda 1 huruf) — yang benar: ${targetPinyin}`,
    }
  }

  // 3. Partial syllable match (e.g. 1 of 2 syllables matches)
  const minLen = Math.min(user.length, target.length)
  let matchedSyl = 0
  let firstMatchedIdx = -1
  for (let i = 0; i < minLen; i++) {
    if (user[i].base === target[i].base) {
      matchedSyl++
      if (firstMatchedIdx < 0) firstMatchedIdx = i
    }
  }
  if (matchedSyl > 0 && target.length >= 2) {
    const ratio = matchedSyl / target.length
    const score = ratio >= 0.66 ? 68 : 48
    return {
      score,
      matchedBy: 'pinyin',
      reason: `Suku kata ${firstMatchedIdx + 1} (${target[firstMatchedIdx].base}) cocok, lengkapnya ${targetPinyin}`,
    }
  }

  // Single-syllable close fuzzy (len >= 3, dist === 1)
  if (target.length === 1 && targetJoined.length >= 3 && dist === 1) {
    return {
      score: 68,
      matchedBy: 'pinyin',
      reason: `Dikit lagi — pinyin tepatnya ${targetPinyin}`,
    }
  }

  return { score: 0, matchedBy: 'none', reason: '' }
}

/** Curated common Mandarin homophone syllables so homophone detection works even without full corpus. */
const COMMON_CHAR_PINYIN: Record<string, string[]> = {
  熟: ['shu'], 书: ['shu'], 数: ['shu'], 树: ['shu'], 舒: ['shu'], 输: ['shu'], 叔: ['shu'],
  悉: ['xi'], 习: ['xi'], 西: ['xi'], 洗: ['xi'], 系: ['xi'], 息: ['xi'], 戏: ['xi'], 喜: ['xi'], 细: ['xi'],
  法: ['fa'], 发: ['fa'], 罚: ['fa'],
  律: ['lv'], 绿: ['lv'], 旅: ['lv'], 率: ['lv'],
  在: ['zai'], 再: ['zai'],
  做: ['zuo'], 作: ['zuo'], 坐: ['zuo'], 座: ['zuo'],
  的: ['de'], 得: ['de'], 地: ['de', 'di'],
  像: ['xiang'], 象: ['xiang'], 想: ['xiang'], 向: ['xiang'], 响: ['xiang'], 香: ['xiang'],
  需: ['xu'], 须: ['xu'], 许: ['xu'], 续: ['xu'],
  因: ['yin'], 应: ['ying', 'yin'], 音: ['yin'], 银: ['yin'],
  已: ['yi'], 以: ['yi'], 意: ['yi'], 义: ['yi'], 易: ['yi'], 议: ['yi'], 艺: ['yi'],
  那: ['na'], 哪: ['na'], 拿: ['na'],
  他: ['ta'], 她: ['ta'], 它: ['ta'],
  坚: ['jian'], 间: ['jian'], 见: ['jian'], 件: ['jian'], 健: ['jian'], 简: ['jian'],
  持: ['chi'], 吃: ['chi'], 迟: ['chi'], 池: ['chi'],
  对: ['dui'], 队: ['dui'],
  双: ['shuang'], 爽: ['shuang'],
  常: ['chang'], 长: ['chang', 'zhang'], 场: ['chang'], 尝: ['chang'],
  经: ['jing'], 精: ['jing'], 京: ['jing'], 静: ['jing'], 镜: ['jing'],
  验: ['yan'], 严: ['yan'], 眼: ['yan'], 言: ['yan'], 演: ['yan'],
  格: ['ge'], 个: ['ge'], 歌: ['ge'], 哥: ['ge'],
  适: ['shi'], 是: ['shi'], 事: ['shi'], 时: ['shi'], 实: ['shi'], 试: ['shi'], 室: ['shi'], 式: ['shi'],
  影: ['ying'], 赢: ['ying'], 硬: ['ying'],
  紧: ['jin'], 进: ['jin'], 近: ['jin'], 金: ['jin'], 今: ['jin'],
  张: ['zhang'], 章: ['zhang'], 掌: ['zhang'],
  鼓: ['gu'], 故: ['gu'], 顾: ['gu'], 固: ['gu'],
  励: ['li'], 力: ['li'], 例: ['li'], 历: ['li'], 理: ['li'], 礼: ['li'], 里: ['li'], 离: ['li'],
}

const peerPinyinCache = new WeakMap<readonly Vocab[], Map<string, Set<string>>>()

function buildCharPinyinIndex(peers?: readonly Vocab[]): Map<string, Set<string>> {
  if (peers && peerPinyinCache.has(peers)) {
    return peerPinyinCache.get(peers)!
  }
  const map = new Map<string, Set<string>>()
  const add = (ch: string, syl: string) => {
    let set = map.get(ch)
    if (!set) {
      set = new Set()
      map.set(ch, set)
    }
    set.add(syl)
  }
  for (const [ch, syls] of Object.entries(COMMON_CHAR_PINYIN)) {
    for (const s of syls) add(ch, s)
  }
  if (peers) {
    for (const item of peers) {
      const chars = Array.from(normalizeChinese(item.zh)).filter((c) => HAN_RE.test(c))
      const syls = parsePinyinSyllables(item.pinyin, true)
      if (chars.length > 0 && chars.length === syls.length) {
        for (let i = 0; i < chars.length; i++) {
          add(chars[i], syls[i].base)
        }
      }
    }
    peerPinyinCache.set(peers, map)
  }
  return map
}

export function scoreHanzi(input: string, word: ProximityWord, peers?: readonly Vocab[]): SubScore {
  const normTyped = normalizeChinese(input)
  const normTarget = normalizeChinese(word.zh)
  if (!normTyped || !HAN_RE.test(normTyped)) {
    return { score: 0, matchedBy: 'none', reason: '' }
  }

  // 1. Exact match (handles optional variants like 儿/parentheses via matchesHanzi)
  if (matchesHanzi(input, word.zh)) {
    return { score: 100, matchedBy: 'hanzi', reason: 'Hanzi tepat!' }
  }

  // 2. Near-synonym match via recallContext (`了解` for `熟悉`, `或者` for `还是`, etc.)
  if (peers && peers.length > 0) {
    const asVocab: Vocab = {
      zh: word.zh,
      pinyin: word.pinyin,
      en: word.en,
      pos: word.pos ?? '',
      note: '',
      when: word.when,
      usage: word.usage,
    }
    const syn = nearSynonymFeedback(input, asVocab, peers)
    if (syn) {
      return {
        score: 76,
        matchedBy: 'synonym',
        reason: `Sinonim dekat (${syn.typedZh}) — untuk konteks ini pakai 「${word.zh}」`,
        nearSynonym: syn,
      }
    }
  }

  const typedChars = Array.from(normTyped).filter((c) => HAN_RE.test(c))
  const targetChars = Array.from(normTarget).filter((c) => HAN_RE.test(c))
  if (!typedChars.length || !targetChars.length) {
    return { score: 0, matchedBy: 'none', reason: '' }
  }

  // 3. Reversed character order (same multiset, length >= 2, e.g. `悉熟` vs `熟悉`)
  if (
    typedChars.length === targetChars.length &&
    typedChars.length >= 2 &&
    [...typedChars].sort().join('') === [...targetChars].sort().join('')
  ) {
    return {
      score: 80,
      matchedBy: 'hanzi',
      reason: `Semua karakter benar, urutannya terbalik — seharusnya 「${word.zh}」`,
    }
  }

  // 4. Homophone / same-syllable check + positional char overlap
  const targetSyls = parsePinyinSyllables(word.pinyin, true)
  const charPinyin = buildCharPinyinIndex(peers)

  if (typedChars.length === targetChars.length) {
    const exactIndices: number[] = []
    const homophoneIndices: number[] = []
    const wrongIndices: number[] = []

    for (let i = 0; i < targetChars.length; i++) {
      if (typedChars[i] === targetChars[i]) {
        exactIndices.push(i)
      } else {
        const expectedSyl = targetSyls[i]?.base
        const typedSyls = charPinyin.get(typedChars[i])
        if (expectedSyl && typedSyls?.has(expectedSyl)) {
          homophoneIndices.push(i)
        } else {
          wrongIndices.push(i)
        }
      }
    }

    // Exact + homophone (e.g. 熟习 for 熟悉)
    if (homophoneIndices.length > 0 && wrongIndices.length === 0) {
      if (exactIndices.length > 0) {
        const okPos = exactIndices[0]
        const hPos = homophoneIndices[0]
        const syl = targetSyls[hPos]?.base ?? ''
        return {
          score: 78,
          matchedBy: 'homophone',
          reason: `Karakter ${okPos + 1} 「${targetChars[okPos]}」 benar, karakter ${hPos + 1} bunyinya sama (${syl}) tapi seharusnya 「${targetChars[hPos]}」`,
        }
      }
      return {
        score: 68,
        matchedBy: 'homophone',
        reason: `Bunyinya sama (${word.pinyin}), tapi karakternya seharusnya 「${word.zh}」`,
      }
    }

    // Positional partial matches (e.g. 1 of 2 chars correct)
    if (exactIndices.length > 0) {
      const ratio = (exactIndices.length + homophoneIndices.length * 0.5) / targetChars.length
      const score = ratio >= 0.66 ? 70 : Math.max(38, Math.round(ratio * 100))
      const okPos = exactIndices[0]
      const badPos = wrongIndices[0] ?? homophoneIndices[0]
      return {
        score,
        matchedBy: 'hanzi',
        reason:
          badPos !== undefined
            ? `Karakter ${okPos + 1} 「${targetChars[okPos]}」 benar, karakter ${badPos + 1} seharusnya 「${targetChars[badPos]}」`
            : `Sebagian karakter benar — lengkapnya 「${word.zh}」`,
      }
    }
  }

  // 5. General character overlap (different lengths, e.g. user typed 1 of 2 characters `熟` for `熟悉`)
  const targetSet = new Set(targetChars)
  const shared = typedChars.filter((c) => targetSet.has(c))
  if (shared.length > 0) {
    const overlapRatio = shared.length / Math.max(typedChars.length, targetChars.length)
    const score = overlapRatio >= 0.66 ? 68 : Math.max(38, Math.round(overlapRatio * 96))
    const missing = targetChars.filter((c) => !typedChars.includes(c)).join('')
    return {
      score,
      matchedBy: 'hanzi',
      reason: missing
        ? `Karakter 「${shared[0]}」 benar, kurang/salah bagian 「${missing}」 → 「${word.zh}」`
        : `Hampir tepat — lengkapnya 「${word.zh}」`,
    }
  }

  return {
    score: 0,
    matchedBy: 'none',
    reason: `Belum cocok — jawabannya 「${word.zh}」 (${word.pinyin})`,
  }
}

const STOPWORDS = new Set([
  // Indonesian
  'yang', 'dengan', 'untuk', 'dari', 'pada', 'secara', 'sangat', 'banget', 'udah', 'sudah',
  'sekali', 'orang', 'sesuatu', 'hal', 'itu', 'ini', 'di', 'ke', 'dan', 'atau', 'dalam',
  'menjadi', 'membuat', 'rasa', 'bersifat', 'sifat', 'bisa', 'dapat', 'sedang', 'akan', 'nya',
  // English
  'to', 'be', 'a', 'an', 'the', 'of', 'with', 'in', 'on', 'for', 'at', 'by', 'as', 'is', 'are',
  'sb', 'sth', 'someone', 'something', 'oneself', 'very', 'get', 'make', 'have', 'do', 'one',
])

/** Bidirectional Indonesian & English synonym groups for fair offline meaning recall. */
const MEANING_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['familiar', 'akrab', 'kenal', 'mengenal', 'mengenal baik', 'kenal baik', 'kenal dekat', 'hafal', 'familier', 'know well', 'close'],
  ['paham', 'mengerti', 'erti', 'understand', 'comprehend', 'grasp', 'tahu'],
  ['sabar', 'kesabaran', 'patient', 'patience'],
  ['berani', 'keberanian', 'brave', 'courage', 'bold'],
  ['hukum', 'undang', 'law', 'legal', 'statute'],
  ['atur', 'susun', 'jadwal', 'arrange', 'plan', 'organize', 'schedule'],
  ['tegas', 'ketat', 'disiplin', 'strict', 'rigorous'],
  ['gugup', 'tegang', 'cemas', 'nervous', 'tense', 'anxious'],
  ['senang', 'bahagia', 'gembira', 'ceria', 'happy', 'glad', 'joyful', 'delighted'],
  ['penting', 'utama', 'krusial', 'important', 'vital', 'essential'],
  ['konsisten', 'bertahan', 'gigih', 'tekun', 'persist', 'insist', 'persevere'],
  ['semangat', 'dorong', 'dukung', 'motivasi', 'encourage', 'inspire', 'cheer'],
  ['jelas', 'terang', 'terangkan', 'jelaskan', 'explain', 'clear', 'clarify'],
  ['putus', 'keputusan', 'tentukan', 'decide', 'decision', 'determine'],
  ['sukses', 'berhasil', 'jaya', 'succeed', 'success', 'successful'],
  ['pengalaman', 'alami', 'experience'],
  ['kesempatan', 'peluang', 'opportunity', 'chance'],
  ['hubungan', 'relasi', 'kaitan', 'relationship', 'relation', 'connection'],
  ['saran', 'usul', 'anjur', 'suggest', 'suggestion', 'advise', 'advice'],
  ['pengaruh', 'dampak', 'efek', 'influence', 'affect', 'impact'],
  ['tanggung', 'jawab', 'responsible', 'responsibility'],
  ['adaptasi', 'sesuai', 'adapt', 'adjust', 'fit'],
  ['percaya', 'yakin', 'pede', 'confident', 'confidence', 'believe', 'trust'],
  ['kangen', 'rindu', 'miss'],
  ['lancar', 'mulus', 'smooth', 'smoothly'],
  ['khawatir', 'cemas', 'risau', 'worry', 'worried', 'anxious'],
  ['beda', 'berbeda', 'selisih', 'different', 'difference'],
  ['bantu', 'tolong', 'help', 'assist'],
  ['ubah', 'ganti', 'berubah', 'change', 'alter'],
  ['perlu', 'butuh', 'need', 'require', 'necessary'],
  ['coba', 'usaha', 'try', 'attempt'],
  ['hasil', 'efek', 'result', 'effect', 'outcome'],
  ['tujuan', 'target', 'sasaran', 'goal', 'aim', 'purpose', 'objective'],
  ['masalah', 'soal', 'problem', 'issue', 'question'],
  ['biasa', 'umum', 'normal', 'ordinary', 'common', 'usual'],
  ['khusus', 'spesial', 'istimewa', 'special', 'particular'],
  ['nyaman', 'enak', 'comfortable', 'cozy'],
  ['sibuk', 'repot', 'busy'],
  ['sederhana', 'simpel', 'simple'],
  ['rumit', 'kompleks', 'complicated', 'complex'],
  ['ramah', 'hangat', 'friendly', 'warm', 'enthusiastic'],
  ['sopan', 'santun', 'polite', 'courteous'],
  ['jujur', 'tulus', 'honest', 'sincere'],
  ['menarik', 'seru', 'interesting', 'attractive'],
  ['serius', 'sungguh', 'serious', 'earnest'],
  ['hati', 'cermat', 'teliti', 'careful', 'cautious'],
  ['diskusi', 'musyawarah', 'runding', 'discuss', 'consult', 'talk over'],
]

function stemToken(raw: string): string {
  let w = raw.toLowerCase().replace(/[^a-z]/g, '')
  if (w.length <= 3) return w

  // Indonesian suffix cleanup
  if (w.endsWith('nya') && w.length > 5) w = w.slice(0, -3)
  if (w.endsWith('kan') && w.length > 5) w = w.slice(0, -3)
  else if (w.endsWith('an') && w.length > 5 && !w.endsWith('man') && !w.endsWith('ian')) w = w.slice(0, -2)

  // Indonesian prefix cleanup (conservative)
  if (w.startsWith('meng') && w.length > 6) w = w.slice(4)
  else if (w.startsWith('meny') && w.length > 6) w = 's' + w.slice(4)
  else if (w.startsWith('mem') && w.length > 5) w = w.slice(3)
  else if (w.startsWith('men') && w.length > 5) w = w.slice(3)
  else if (w.startsWith('ber') && w.length > 5) w = w.slice(3)
  else if (w.startsWith('ter') && w.length > 5) w = w.slice(3)
  else if (w.startsWith('ke') && w.length > 5) w = w.slice(2)
  else if (w.startsWith('di') && w.length > 5) w = w.slice(2)
  else if (w.startsWith('me') && w.length > 5) w = w.slice(2)

  // Light English suffix cleanup
  if (w.endsWith('ing') && w.length > 5) w = w.slice(0, -3)
  else if (w.endsWith('ed') && w.length > 4) w = w.slice(0, -2)
  else if (w.endsWith('ly') && w.length > 5) w = w.slice(0, -2)
  else if (w.endsWith('s') && w.length > 4 && !w.endsWith('ss')) w = w.slice(0, -1)

  return w
}

const SYNONYM_MAP = new Map<string, number[]>()
const SYNONYM_PHRASE_MAP = new Map<string, number[]>()
MEANING_SYNONYM_GROUPS.forEach((group, gIdx) => {
  for (const term of group) {
    const normTerm = term.trim().toLowerCase()
    if (normTerm.includes(' ')) {
      const arr = SYNONYM_PHRASE_MAP.get(normTerm) ?? []
      if (!arr.includes(gIdx)) arr.push(gIdx)
      SYNONYM_PHRASE_MAP.set(normTerm, arr)
      continue
    }
    const k = stemToken(normTerm)
    if (!k || k.length < 3) continue
    const arr = SYNONYM_MAP.get(k) ?? []
    if (!arr.includes(gIdx)) arr.push(gIdx)
    SYNONYM_MAP.set(k, arr)
  }
})

function splitGlossSegments(raw: string): string[] {
  return raw
    .replace(/\([^)]*\)/g, ' ')
    .replace(/（[^）]*）/g, ' ')
    .split(/[;,/·|]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
}

function contentTokens(raw: string): string[] {
  const words = raw
    .toLowerCase()
    .replace(/[^a-z\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w))
  return [...new Set(words.map(stemToken).filter((w) => w.length >= 2))]
}

function sharesSynonym(a: string, b: string): boolean {
  const ga = SYNONYM_MAP.get(a)
  const gb = SYNONYM_MAP.get(b)
  if (!ga || !gb) return false
  return ga.some((id) => gb.includes(id))
}

function scoreMeaningAgainstGloss(
  input: string,
  gloss: string,
  kind: 'meaning-id' | 'meaning-en',
): SubScore {
  const cleanIn = input.trim().toLowerCase().replace(/[.!?,;]+$/g, '').trim()
  if (!cleanIn || !gloss.trim() || HAN_RE.test(cleanIn)) {
    return { score: 0, matchedBy: 'none', reason: '' }
  }

  const segments = splitGlossSegments(gloss)
  const userTokens = contentTokens(cleanIn)
  if (!userTokens.length) return { score: 0, matchedBy: 'none', reason: '' }

  let bestScore = 0
  let bestReason = ''

  for (const seg of segments) {
    const segClean = seg.replace(/^(to|be|to be)\s+/i, '').trim()
    if (cleanIn === seg || cleanIn === segClean) {
      return { score: 100, matchedBy: kind, reason: 'Arti tepat!' }
    }

    const segTokens = contentTokens(seg)
    if (!segTokens.length) continue

    // Exact multi-word synonym phrase (e.g. "mengenal baik" / "know well" -> familiar)
    const phraseGroups = SYNONYM_PHRASE_MAP.get(cleanIn)
    if (phraseGroups && segTokens.some((st) => (SYNONYM_MAP.get(st) ?? []).some((g) => phraseGroups.includes(g)))) {
      if (95 > bestScore) {
        bestScore = 95
        bestReason = `Arti tepat (sinonim sesuai: ${gloss})`
      }
      continue
    }

    let exactTokenHits = 0
    let synonymHits = 0
    let fuzzyHits = 0

    for (const ut of userTokens) {
      if (segTokens.some((st) => st === ut || (st.length >= 4 && ut.length >= 4 && (st.startsWith(ut) || ut.startsWith(st))))) {
        exactTokenHits++
      } else if (segTokens.some((st) => sharesSynonym(ut, st))) {
        synonymHits++
      } else {
        // Typo tolerance via Levenshtein
        const bestSim = segTokens.reduce((mx, st) => {
          const maxL = Math.max(ut.length, st.length)
          if (maxL < 4) return mx
          const sim = 1 - levenshtein(ut, st) / maxL
          return Math.max(mx, sim)
        }, 0)
        if (bestSim >= 0.78) fuzzyHits++
      }
    }

    const totalHits = exactTokenHits + synonymHits + fuzzyHits
    if (totalHits === 0) continue

    const userPrecision = totalHits / userTokens.length
    const segCoverage = Math.min(1, totalHits / segTokens.length)

    // Full exact or synonym match on a core gloss segment
    if (exactTokenHits === userTokens.length && segCoverage >= 0.5) {
      const score = segCoverage >= 0.99 || exactTokenHits >= 1 ? 96 : 92
      if (score > bestScore) {
        bestScore = score
        bestReason = 'Arti tepat!'
      }
      continue
    }

    if (exactTokenHits + synonymHits === userTokens.length && synonymHits > 0) {
      // Natural synonym match (e.g. "akrab" for "familiar, udah kenal banget")
      const score = 94
      if (score > bestScore) {
        bestScore = score
        bestReason = `Arti tepat (sinonim sesuai: ${gloss})`
      }
      continue
    }

    if (fuzzyHits > 0 && exactTokenHits + synonymHits + fuzzyHits === userTokens.length) {
      const score = 82
      if (score > bestScore) {
        bestScore = score
        bestReason = `Hampir tepat (typo kecil) — arti: ${gloss}`
      }
      continue
    }

    // Partial meaning overlap
    const blended = Math.round((userPrecision * 0.55 + segCoverage * 0.45) * 90)
    if (blended > bestScore) {
      bestScore = Math.min(84, Math.max(42, blended))
      bestReason =
        bestScore >= 65
          ? `Dikit lagi — nuansa tepatnya: ${gloss}`
          : `Baru sebagian cocok — arti lengkapnya: ${gloss}`
    }
  }

  return bestScore > 0
    ? { score: bestScore, matchedBy: kind, reason: bestReason }
    : { score: 0, matchedBy: 'none', reason: '' }
}

export function scoreMeaning(input: string, meaningId: string, meaningEn: string): SubScore {
  const idRes = meaningId ? scoreMeaningAgainstGloss(input, meaningId, 'meaning-id') : { score: 0, matchedBy: 'none' as const, reason: '' }
  const enRes = meaningEn ? scoreMeaningAgainstGloss(input, meaningEn, 'meaning-en') : { score: 0, matchedBy: 'none' as const, reason: '' }
  return idRes.score >= enRes.score ? idRes : enRes
}

export function zoneForScore(score: number): ProximityZone {
  if (score >= 90) return 'exact'
  if (score >= 65) return 'almost'
  if (score >= 35) return 'partial'
  return 'far'
}

export function badgeForZone(zone: ProximityZone): string {
  switch (zone) {
    case 'exact':
      return '🟢 Tepat!'
    case 'almost':
      return '🟡 Dikit lagi'
    case 'partial':
      return '🟠 Setengah'
    default:
      return '🔴 Belum bisa'
  }
}

/**
 * Main deterministic Active Recall proximity evaluator.
 * Combines mode-aware Hanzi / Pinyin / Bilingual Meaning scoring with hint & response-speed calibration.
 */
export function evaluateRecallAttempt(params: EvaluateRecallInput): ProximityResult {
  const raw = params.input.trim()
  const hintsUsed = Math.max(0, Math.floor(params.hintsUsed ?? 0))
  const responseMs = params.responseMs
  const priorStreak = Math.max(0, Math.floor(params.priorConsecutiveCorrect ?? 0))
  const meaningId = params.word.id?.trim() || params.word.en?.trim() || ''
  const meaningEn = params.word.en?.trim() || ''

  if (params.gaveUp || !raw) {
    return {
      score: 0,
      zone: 'far',
      matchedBy: 'none',
      recommendedRating: 'again',
      shouldRequeue: true,
      offerEndRequeue: false,
      canQuickFix: false,
      reason: `Belum ingat — akan muncul lagi 2–3 kartu berikutnya.`,
      badge: badgeForZone('far'),
      nearSynonym: null,
    }
  }

  let best: SubScore = { score: 0, matchedBy: 'none', reason: '' }

  if (params.mode === 'reading') {
    // Reading (Hanzi shown -> user answers Arti ID/EN, Pinyin, OR speaks Hanzi via Mic)
    if (params.inputMethod === 'voice' && HAN_RE.test(raw)) {
      best = scoreHanzi(raw, params.word, params.peers)
      if (best.score >= 90) {
        best = { ...best, reason: `Pelafalan Mandarin cocok (${params.word.pinyin})!` }
      }
    } else if (HAN_RE.test(raw)) {
      // Typed Hanzi when Hanzi is already shown on screen: check if synonym or copied prompt
      if (matchesHanzi(raw, params.word.zh)) {
        best = {
          score: 45,
          matchedBy: 'hanzi',
          reason: `Hanzi-nya sudah di layar — tulis arti (${meaningId}) atau pinyin (${params.word.pinyin}).`,
        }
      } else {
        best = scoreHanzi(raw, params.word, params.peers)
      }
    } else {
      const pRes = scorePinyin(raw, params.word.pinyin)
      const mRes = scoreMeaning(raw, meaningId, meaningEn)
      best = pRes.score >= mRes.score ? pRes : mRes
    }
  } else if (params.mode === 'listening') {
    // Listening (Audio played -> user answers Hanzi, Pinyin, OR Arti ID/EN)
    const candidates = [
      scoreHanzi(raw, params.word, params.peers),
      scorePinyin(raw, params.word.pinyin),
      scoreMeaning(raw, meaningId, meaningEn),
    ]
    candidates.sort((a, b) => b.score - a.score)
    best = candidates[0]
  } else {
    // Recall / Writing (Meaning/Context shown -> user answers Hanzi)
    const hRes = scoreHanzi(raw, params.word, params.peers)
    if (hRes.score > 0 || HAN_RE.test(raw)) {
      best = hRes
    } else {
      // User typed pinyin instead of Hanzi in Recall mode: reward memory of sound as "almost" (68%)
      const pRes = scorePinyin(raw, params.word.pinyin)
      if (pRes.score >= 72) {
        best = {
          score: 68,
          matchedBy: 'pinyin',
          reason: `Bunyinya sudah ingat (${params.word.pinyin}), sekarang ingat Hanzi-nya: 「${params.word.zh}」`,
        }
      } else if (pRes.score >= 45) {
        best = {
          score: 45,
          matchedBy: 'pinyin',
          reason: `Baru ingat sebagian bunyi — Hanzi-nya 「${params.word.zh}」 (${params.word.pinyin})`,
        }
      }
    }
  }

  let score = Math.max(0, Math.min(100, Math.round(best.score)))
  let reason = best.reason

  // Hint penalty caps
  if (hintsUsed >= 2) {
    if (score >= 60) {
      score = 55
      reason = reason ? `${reason} (butuh ${hintsUsed} hint)` : `Berhasil dengan ${hintsUsed} hint — perlu diulang besok.`
    }
  } else if (hintsUsed === 1) {
    if (score >= 85) {
      score = 80
      reason = reason ? `${reason} (pakai 1 hint)` : `Benar dengan 1 hint — interval dibuat lebih rapat.`
    }
  }

  const zone = zoneForScore(score)

  // Determine FSRS recommendation + speed calibration
  let recommendedRating: Rating = 'again'
  let recommendedDelayDays: number | undefined

  if (zone === 'exact') {
    if (typeof responseMs === 'number' && responseMs > 0 && responseMs < 3500 && priorStreak >= 2 && hintsUsed === 0) {
      recommendedRating = 'easy'
      reason = `Lancar banget (${(responseMs / 1000).toFixed(1)}d)!`
    } else if (typeof responseMs === 'number' && responseMs > 12_000) {
      recommendedRating = 'hard'
      reason = `Tepat, tapi sempat mikir ${(responseMs / 1000).toFixed(0)}d — jadwal lebih hati-hati.`
    } else {
      recommendedRating = 'good'
      if (!reason) reason = 'Tepat!'
    }
  } else if (zone === 'almost') {
    recommendedRating = 'hard'
    if (!reason) reason = `Dikit lagi! Jawaban tepat: ${params.word.zh} (${params.word.pinyin})`
  } else if (zone === 'partial') {
    if (hintsUsed >= 2 && best.score >= 90) {
      recommendedRating = 'hard'
      recommendedDelayDays = 1
    } else {
      recommendedRating = 'again'
      recommendedDelayDays = 1
    }
    if (!reason) reason = `Baru setengah jalan — perhatikan 「${params.word.zh}」 (${params.word.pinyin}).`
  } else {
    recommendedRating = 'again'
    if (!reason) {
      reason =
        params.mode === 'reading'
          ? `Belum cocok — ${params.word.zh} (${params.word.pinyin}) artinya "${meaningId}".`
          : `Belum cocok — jawabannya 「${params.word.zh}」 (${params.word.pinyin}).`
    }
  }

  return {
    score,
    zone,
    matchedBy: best.matchedBy,
    recommendedRating,
    recommendedDelayDays,
    shouldRequeue: zone === 'far',
    offerEndRequeue: zone === 'partial',
    canQuickFix: zone === 'almost',
    reason,
    badge: badgeForZone(zone),
    nearSynonym: best.nearSynonym ?? null,
  }
}

/**
 * Re-insert a forgotten (`far`) card 2–3 cards ahead in the active session queue
 * so the learner proves recall before finishing. Bounded to avoid infinite loops.
 */
export function insertRequeueCard(
  queue: readonly string[],
  currentIndex: number,
  zh: string,
  offset = 2,
): string[] {
  const next = [...queue]
  const insertAt = Math.min(next.length, currentIndex + 1 + Math.max(1, offset))
  // Avoid duplicating if the exact same word is already scheduled right around insertAt
  if (next[insertAt] === zh || next[insertAt - 1] === zh) return next
  next.splice(insertAt, 0, zh)
  return next
}

/** Append a `partial` card to the end of the session queue when the learner wants one more pass. */
export function appendEndOfSessionCard(queue: readonly string[], zh: string): string[] {
  if (queue[queue.length - 1] === zh) return [...queue]
  return [...queue, zh]
}
