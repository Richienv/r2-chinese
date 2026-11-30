/**
 * Spoken Mandarin High-Frequency Ranking (`Inti 500`, `Top 1.500`, `Lanjutan`)
 * & Real-Context Occurrence Multiplier.
 *
 * Linguistic grounding:
 * - Top ~500 spoken Mandarin words cover ~60–68% of everyday conversation.
 * - Top ~1.000–1.500 spoken Mandarin words cover ~75–80% of everyday conversation.
 *
 * Pure TypeScript (no `.json` imports) so Node's native test runner executes it directly.
 */

import { HSK1_UNITS } from '../data/hsk1.ts'
import { ALL_SCENES } from '../data/scenes/index.ts'
import { ALL_SONGS } from '../data/songs/index.ts'
import type { LearnerGraphState } from './learnerGraph.ts'
import { priorityScore } from './learnerGraph.ts'
import type { MasteryRecord } from './mastery.ts'
import { DAY, type Card } from './srs.ts'

export type FrequencyTier = 'core500' | 'top1500' | 'advanced'

export const FREQUENCY_TIER_LABEL: Record<FrequencyTier, string> = {
  core500: 'Inti 500',
  top1500: 'Top 1.500',
  advanced: 'Lanjutan',
}

export const FREQUENCY_TIER_WEIGHT: Record<FrequencyTier, number> = {
  core500: 3.0,
  top1500: 2.0,
  advanced: 1.15,
}

export const DAILY_CORE_TARGET = 1000

/**
 * Curated high-frequency spoken Mandarin Core 500 seed (HSK 1–2 + top daily spoken glue words).
 * Combined with HSK1_UNITS words automatically below.
 */
const CORE_500_WORDS: readonly string[] = [
  // Pronouns, demonstratives & question words
  '我', '你', '他', '她', '它', '我们', '你们', '他们', '大家', '自己', '别人',
  '这', '那', '这里', '那里', '这边', '那边', '这个', '那个', '这些', '那些',
  '谁', '什么', '哪', '哪儿', '哪里', '怎么', '怎么样', '为什么', '多少', '几',
  // Core grammar particles, conjunctions & adverbs
  '的', '了', '着', '过', '吗', '呢', '吧', '啊', '呀', '得', '地',
  '不', '没', '没有', '别', '很', '太', '真', '真的', '最', '更', '比较', '非常', '特别',
  '也', '都', '就', '才', '还', '还是', '再', '又', '已经', '正在', '一直', '经常', '总是', '马上', '先', '然后', '最后',
  '和', '跟', '或者', '但是', '但', '可是', '因为', '所以', '如果', '虽然', '不过', '而且', '其实', '原来', '当然', '一定', '可能', '应该', '必须',
  '在', '从', '到', '给', '对', '把', '被', '比', '离', '向', '往', '为', '为了', '关于', '除了',
  // Numbers, classifiers & time
  '一', '二', '两', '三', '四', '五', '六', '七', '八', '九', '十', '百', '千', '万', '零', '半',
  '个', '点', '分', '秒', '次', '下', '件', '张', '条', '本', '杯', '块', '元', '毛', '些', '种', '句', '位',
  '年', '月', '日', '号', '星期', '今天', '明天', '昨天', '现在', '以前', '以后', '刚才', '时候', '时间',
  '早上', '上午', '中午', '下午', '晚上', '小时', '分钟', '每天', '最近', '今年', '明年', '去年',
  // Highest-frequency spoken verbs
  '是', '有', '做', '去', '来', '回', '到', '走', '跑', '坐', '站', '住', '开', '关',
  '看', '看见', '听', '听见', '说', '说话', '讲', '问', '回答', '告诉', '叫', '读', '写',
  '吃', '喝', '买', '卖', '花', '付', '用', '找', '拿', '放', '带', '送', '穿', '洗', '睡', '睡觉', '起床',
  '想', '要', '会', '能', '可以', '知道', '认识', '觉得', '认为', '希望', '喜欢', '爱', '怕', '忘', '记得', '懂', '明白',
  '学习', '学', '教', '工作', '上班', '下班', '休息', '玩', '帮', '帮忙', '帮助', '等', '开始', '结束', '完成', '准备', '决定', '打算',
  '进', '出', '上', '下', '起', '过', '试', '试试', '发', '收', '接', '打', '打电话', '发微信', '点菜', '点单', '付款', '扫码',
  '笑', '哭', '唱', '唱歌', '跳', '画', '拍', '拍照', '换', '改', '选', '选择', '检查', '确认', '解决', '处理', '安排', '计划',
  // Highest-frequency adjectives & states
  '好', '坏', '大', '小', '多', '少', '长', '短', '高', '低', '快', '慢', '早', '晚', '新', '旧', '老', '年轻',
  '远', '近', '热', '冷', '暖和', '凉快', '贵', '便宜', '难', '容易', '简单', '复杂', '重要', '方便', '麻烦',
  '忙', '累', '饿', '渴', '饱', '舒服', '开心', '高兴', '快乐', '难过', '生气', '担心', '紧张', '放心', '满意', '清楚',
  '对', '错', '一样', '不同', '特别', '一般', '正常', '安全', '危险', '安静', '热闹', '干净', '漂亮', '帅', '可爱', '甜', '辣', '咸',
  // Everyday people, places & things
  '人', '朋友', '同学', '同事', '老师', '学生', '老板', '经理', '客户', '医生', '家人', '爸爸', '妈妈', '哥哥', '姐姐', '弟弟', '妹妹', '孩子', '男朋友', '女朋友', '老公', '老婆',
  '中国', '家', '学校', '大学', '公司', '办公室', '医院', '商店', '超市', '餐厅', '饭店', '咖啡店', '机场', '车站', '地铁', '公交车', '出租车', '房间', '宿舍', '地方', '城市', '世界',
  '东西', '事', '事情', '问题', '办法', '意思', '名字', '话', '句子', '字', '书', '课', '作业', '考试', '成绩', '手机', '电脑', '网络', '照片', '电影', '音乐', '歌',
  '水', '茶', '咖啡', '饭', '菜', '面条', '水果', '苹果', '钱', '衣服', '天气', '雨', '风', '太阳', '月亮', '身体', '眼睛', '手', '心', '路', '门', '车', '票',
  // Polite & survival chunks
  '谢谢', '不客气', '对不起', '没关系', '请', '请问', '不好意思', '辛苦了', '麻烦你', '拜托', '再见', '加油', '好的', '没问题', '可以吗', '怎么了', '没事',
]

/**
 * High-frequency Top 1.500 everyday spoken Mandarin words (HSK 3–4 + living scenes + work + songs).
 * Together with Core 500, covers ~75–80% of daily spoken Mandarin.
 */
const TOP_1500_WORDS: readonly string[] = [
  // Work, study & campus spoken essentials (HSK 3–4 + Kerja)
  '负责', '进度', '项目', '方案', '报告', '总结', '资料', '材料', '数据', '合同', '会议', '讨论', '沟通', '交流', '合作', '联系', '通知', '提醒',
  '修改', '调整', '补充', '优化', '反馈', '意见', '建议', '要求', '标准', '目标', '结果', '效果', '效率', '质量', '能力', '经验', '机会', '条件',
  '申请', '面试', '实习', '毕业', '专业', '课程', '研究', '调查', '分析', '证明', '说明', '解释', '介绍', '推荐', '提供', '支持', '鼓励',
  '影响', '变化', '发展', '提高', '增加', '减少', '降低', '保持', '坚持', '继续', '放弃', '失败', '成功', '实现', '达成', '完成', '保证', '承诺',
  '熟悉', '适应', '习惯', '了解', '理解', '掌握', '记住', '印象', '感受', '感觉', '态度', '看法', '想法', '观点', '道理', '原因', '理由', '目的',
  '关系', '情况', '状态', '环境', '气氛', '背景', '过程', '阶段', '步骤', '重点', '关键', '细节', '范围', '程度', '方向', '位置', '距离',
  '提前', '按时', '准时', '推迟', '加班', '请假', '出差', '报销', '预算', '价格', '费用', '成本', '折扣', '打折', '免费', '退货', '退款', '快递', '外卖',
  // Conversational connectors, discourse & nuance (HSK 3–4)
  '不过', '然而', '于是', '因此', '既然', '即使', '哪怕', '就算', '只要', '只有', '无论', '不管', '不仅', '并且', '另外', '此外', '总之', '到底', '究竟',
  '竟然', '居然', '果然', '本来', '原本', '终于', '差点', '几乎', '大概', '大约', '左右', '至少', '最多', '稍微', '稍微', '干脆', '顺便', '专门', '故意', '随便',
  '好像', '似乎', '确实', '实在', '完全', '根本', '从来', '一直', '渐渐', '逐渐', '突然', '忽然', '偶尔', '难得', '平时', '当时', '目前', '将来', '未来',
  '一方面', '另一方面', '总的来说', '说实话', '老实说', '怪不得', '难怪', '没办法', '来得及', '来不及', '差不多', '无所谓', '不在意', '没必要',
  // Social, feelings & relationships (HSK 3–4 + C-Pop)
  '感情', '爱情', '心情', '情绪', '性格', '脾气', '耐心', '信心', '勇气', '勇敢', '真诚', '诚实', '温柔', '体贴', '大方', '幽默', '可爱', '浪漫',
  '感动', '感谢', '感激', '道歉', '原谅', '安慰', '照顾', '关心', '在乎', '在意', '珍惜', '信任', '相信', '怀疑', '误会', '吵架', '分手', '结婚', '离婚',
  '答应', '拒绝', '接受', '承认', '否认', '后悔', '遗憾', '可惜', '失望', '委屈', '孤单', '孤独', '寂寞', '思念', '想念', '回忆', '忘记', '放下', '放不下',
  '离开', '留下', '留住', '陪伴', '相遇', '遇见', '错过', '失去', '拥有', '改变', '成长', '成熟', '独立', '自由', '幸福', '幸运', '命运', '缘分',
  '压力', '负担', '困难', '挑战', '烦恼', '焦虑', '害怕', '恐惧', '紧张', '轻松', '放松', '平静', '冷静', '认真', '仔细', '马虎', '积极', '主动',
  '骄傲', '羡慕', '嫉妒', '佩服', '尊重', '礼貌', '客气', '热情', '冷淡', '友好', '亲切', '熟悉', '陌生', '合适', '适合', '勉强', '将就',
  // Daily life, travel, health & lifestyle
  '生活', '日常', '习惯', '规律', '健康', '锻炼', '运动', '减肥', '熬夜', '发烧', '感冒', '头疼', '肚子疼', '过敏', '药', '挂号', '检查',
  '旅游', '旅行', '风景', '景点', '酒店', '预订', '取消', '行李', '护照', '签证', '航班', '延误', '转车', '堵车', '导航', '地图', '方向',
  '味道', '口味', '新鲜', '菜单', '推荐', '打包', '买单', '结账', '排队', '位置', '包间', '忌口', '少冰', '去冰', '微糖', '无糖',
  '租房', '房东', '房租', '押金', '水电', '物业', '邻居', '搬家', '装修', '打扫', '收拾', '修理', '坏了', '充电', '信号', '密码',
  '消息', '回复', '转发', '分享', '点赞', '评论', '关注', '热搜', '视频', '直播', '链接', '下载', '安装', '更新', '登录', '注册',
  '阳光', '天空', '空气', '温度', '湿度', '季节', '春天', '夏天', '秋天', '冬天', '下雪', '刮风', '彩虹', '黑暗', '黎明', '光', '答案', '秘密', '梦想', '希望',
  '落泪', '流泪', '现实', '想象', '发现', '感受', '之间', '天真', '显得', '打破', '一切', '越过', '拥抱', '属于', '所有', '只是', '不再', '无法',
]

export interface WordContextOccurrences {
  scenesCount: number
  songsCount: number
  hsk1Count: number
  totalContexts: number
  sceneIds: string[]
  songIds: string[]
}

const CORE_500_SET = new Set<string>(CORE_500_WORDS)
for (const unit of HSK1_UNITS) {
  for (const w of unit.words) {
    if (w.zh?.trim()) CORE_500_SET.add(w.zh.trim())
  }
}

const TOP_1500_SET = new Set<string>(TOP_1500_WORDS)
const OCCURRENCE_MAP = new Map<string, WordContextOccurrences>()

function ensureOcc(zh: string): WordContextOccurrences {
  let rec = OCCURRENCE_MAP.get(zh)
  if (!rec) {
    rec = { scenesCount: 0, songsCount: 0, hsk1Count: 0, totalContexts: 0, sceneIds: [], songIds: [] }
    OCCURRENCE_MAP.set(zh, rec)
  }
  return rec
}

// Index HSK 1 units
for (const unit of HSK1_UNITS) {
  for (const w of unit.words) {
    const k = w.zh.trim()
    if (!k) continue
    const rec = ensureOcc(k)
    rec.hsk1Count++
    rec.totalContexts++
  }
}

// Index Living Scenes
for (const scene of ALL_SCENES) {
  const wordsInScene = new Set<string>([
    ...scene.hsk4Words,
    ...scene.hsk1Words,
    ...scene.kerjaWords,
    ...scene.chunks.map((c) => c.zh),
  ])
  for (const w of wordsInScene) {
    const k = w.trim()
    if (!k) continue
    const rec = ensureOcc(k)
    if (!rec.sceneIds.includes(scene.id)) {
      rec.sceneIds.push(scene.id)
      rec.scenesCount++
      rec.totalContexts++
    }
    if (!CORE_500_SET.has(k)) TOP_1500_SET.add(k)
  }
}

// Index Songs
for (const song of ALL_SONGS) {
  const wordsInSong = new Set<string>()
  for (const line of song.lines) {
    for (const tok of line.tokens) {
      if (tok.learnable === false) continue
      const k = tok.zh.trim()
      if (k) wordsInSong.add(k)
    }
  }
  for (const k of wordsInSong) {
    const rec = ensureOcc(k)
    if (!rec.songIds.includes(song.id)) {
      rec.songIds.push(song.id)
      rec.songsCount++
      rec.totalContexts++
    }
    if (!CORE_500_SET.has(k) && rec.songsCount >= 2) {
      TOP_1500_SET.add(k)
    }
  }
}

/** Classify any Mandarin word into one of 3 calm spoken-frequency tiers. */
export function frequencyTierOf(zh: string): FrequencyTier {
  const key = zh.trim()
  if (!key) return 'advanced'
  if (CORE_500_SET.has(key)) return 'core500'
  if (TOP_1500_SET.has(key)) return 'top1500'
  // Words appearing in both a Living Scene and a Song are high-utility everyday language
  const occ = OCCURRENCE_MAP.get(key)
  if (occ && occ.totalContexts >= 2) return 'top1500'
  return 'advanced'
}

export function frequencyWeightOf(zh: string): number {
  return FREQUENCY_TIER_WEIGHT[frequencyTierOf(zh)]
}

export function frequencyLabelOf(zh: string): string {
  return FREQUENCY_TIER_LABEL[frequencyTierOf(zh)]
}

export function isCoreSpokenWord(zh: string): boolean {
  const tier = frequencyTierOf(zh)
  return tier === 'core500' || tier === 'top1500'
}

export function contextOccurrencesOf(zh: string): WordContextOccurrences {
  return (
    OCCURRENCE_MAP.get(zh.trim()) ?? {
      scenesCount: 0,
      songsCount: 0,
      hsk1Count: 0,
      totalContexts: 0,
      sceneIds: [],
      songIds: [],
    }
  )
}

export interface PriorityContext {
  cards?: Record<string, Card>
  mastery?: Record<string, MasteryRecord>
  graph?: LearnerGraphState
  now?: number
}

export interface WordPriorityBreakdown {
  zh: string
  tier: FrequencyTier
  dueUrgency: number
  freqWeight: number
  contextMultiplier: number
  graphBonus: number
  totalScore: number
}

/**
 * Core Yulu queue priority formula:
 * `FSRS due urgency × spoken frequency weight × real-context occurrence multiplier + graph/hard bonus`.
 *
 * Ensures everyday high-frequency words that show up in Living Scenes, Songs, and HSK
 * graduate to `3× Aman` first.
 */
export function computeWordPriority(zh: string, ctx: PriorityContext = {}): WordPriorityBreakdown {
  const now = ctx.now ?? Date.now()
  const card = ctx.cards?.[zh]
  const mastery = ctx.mastery?.[zh]
  const tier = frequencyTierOf(zh)
  const freqWeight = FREQUENCY_TIER_WEIGHT[tier]
  const occ = contextOccurrencesOf(zh)

  // Real-context multiplier: words appearing in Scenes + Songs + HSK get up to 2.2x boost
  const contextMultiplier =
    1 + Math.min(1.2, occ.scenesCount * 0.35 + occ.songsCount * 0.3 + (occ.hsk1Count > 0 ? 0.2 : 0))

  // FSRS due urgency
  let dueUrgency = 1.25 // new / unscheduled word
  if (card) {
    if (card.due <= now) {
      const overdueDays = Math.max(0, (now - card.due) / DAY)
      dueUrgency = 2.0 + Math.min(2.0, overdueDays * 0.25)
    } else if (card.interval >= 14) {
      // Already comfortable / resting safely
      dueUrgency = 0.35
    } else {
      // Learning / approaching review
      const daysUntilDue = Math.max(0, (card.due - now) / DAY)
      dueUrgency = Math.max(0.75, 1.5 - daysUntilDue * 0.08)
    }
  }
  if (mastery?.state === 'hard') {
    dueUrgency = Math.max(dueUrgency, 2.4)
  }

  const graphBonus =
    (ctx.graph ? priorityScore(ctx.graph, zh) * 4.5 : 0) +
    (mastery?.state === 'hard' ? 10 : 0)

  const totalScore = Math.round((dueUrgency * freqWeight * contextMultiplier + graphBonus) * 100) / 100

  return {
    zh,
    tier,
    dueUrgency,
    freqWeight,
    contextMultiplier,
    graphBonus,
    totalScore,
  }
}

/** Rank candidate words descending by High-Frequency × FSRS Due × Real-Context priority. */
export function rankWordsByPriority(words: readonly string[], ctx: PriorityContext = {}): string[] {
  const unique = [...new Set(words.filter((w) => typeof w === 'string' && w.trim().length > 0))]
  const scores = new Map<string, number>()
  for (const w of unique) {
    scores.set(w, computeWordPriority(w, ctx).totalScore)
  }
  return unique.sort((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0))
}

export interface DailyConversationCoverage {
  /** Number of unique spoken core words known/learned (capped cleanly at target for the headline ratio). */
  coreKnownCount: number
  /** Total unique known words across all tiers. */
  totalKnownCount: number
  /** Target core spoken vocabulary (1.000 kata inti ≈ 75–80% daily speech). */
  targetCount: number
  /** Estimated percentage of everyday Mandarin speech understood (Zipf spoken-coverage curve, 0–95%). */
  coveragePct: number
  /** Breakdown of known core500 vs top1500 words. */
  core500Known: number
  top1500Known: number
}

/**
 * Compute everyday spoken Mandarin coverage from the learner's real known/mastered word set.
 * Grounded in Zipf's law for spoken Chinese:
 * - First 500 core words ≈ 65–68% of everyday speech
 * - 1.000 core words ≈ 78–80% of everyday speech
 * - 1.500+ words ≈ 84–88% of everyday speech
 */
export function computeDailyConversationCoverage(knownWords: Iterable<string>): DailyConversationCoverage {
  const unique = new Set<string>()
  for (const raw of knownWords) {
    const w = raw.trim()
    if (w) unique.add(w)
  }

  let core500Known = 0
  let top1500Known = 0
  let advancedKnown = 0
  for (const w of unique) {
    const tier = frequencyTierOf(w)
    if (tier === 'core500') core500Known++
    else if (tier === 'top1500') top1500Known++
    else advancedKnown++
  }

  // Weighted effective core count: core500 & top1500 count directly toward the 1.000 everyday core;
  // additional HSK 4 words outside the seed still contribute half-credit so real HSK 4 mastery moves the needle honestly.
  const rawCoreKnown = core500Known + top1500Known + Math.round(advancedKnown * 0.5)
  const coreKnownCount = Math.min(DAILY_CORE_TARGET, rawCoreKnown)

  // Smooth Zipf spoken coverage curve:
  // 0 -> 0%, 100 -> 30%, 250 -> 50%, 500 -> 68%, 750 -> 75%, 1000 -> 80%, 1500+ -> up to 90%
  let coveragePct = 0
  if (rawCoreKnown > 0) {
    if (rawCoreKnown <= 500) {
      coveragePct = Math.round(68 * Math.pow(rawCoreKnown / 500, 0.58))
    } else if (rawCoreKnown <= 1000) {
      coveragePct = Math.round(68 + 12 * ((rawCoreKnown - 500) / 500))
    } else {
      coveragePct = Math.min(92, Math.round(80 + 12 * Math.min(1, (rawCoreKnown - 1000) / 1000)))
    }
  }

  return {
    coreKnownCount,
    totalKnownCount: unique.size,
    targetCount: DAILY_CORE_TARGET,
    coveragePct,
    core500Known,
    top1500Known,
  }
}
