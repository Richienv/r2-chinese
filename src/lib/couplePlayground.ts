// Shared pure definitions for Yulu's Couple Sanctuary (Fase 1 + Fase 2):
// Bilingual Mandarin cheer/reminder presets, Co-Op Couple Stages, Twin Flame Streak,
// Smart Context Reminders, Daily Envelope presets, and Voice Note feedback badges.
import type { CoupleMemberId } from './coupleProfile.ts'

export type PingMode = 'say' | 'remind' | 'cheer'

export interface BilingualPreset {
  id: string
  mode: PingMode
  zh: string
  pinyin: string
  meaning: string
  text: string
}

export const PING_MODES: readonly {
  mode: PingMode
  label: string
  emoji: string
  placeholder: string
}[] = [
  { mode: 'say', label: 'Ngomong', emoji: '💬', placeholder: 'Tulis pesan manis buat pasangan…' },
  { mode: 'remind', label: 'Ngingetin', emoji: '⏰', placeholder: 'Ingatkan latihan atau target hari ini…' },
  { mode: 'cheer', label: 'Semangat', emoji: '💛', placeholder: 'Kirim semangat belajar buat dia…' },
]

export const BILINGUAL_PRESETS: readonly BilingualPreset[] = [
  // 💬 Ngomong
  {
    id: 'say-together',
    mode: 'say',
    zh: '我们一起学习吧！',
    pinyin: 'Wǒmen yīqǐ xuéxí ba!',
    meaning: 'Yuk kita belajar bareng!',
    text: 'Yuk kita belajar Mandarin bareng sebentar!',
  },
  {
    id: 'say-miss',
    mode: 'say',
    zh: '今天也很想你',
    pinyin: 'Jīntiān yě hěn xiǎng nǐ',
    meaning: 'Hari ini juga kangen kamu',
    text: 'Lagi belajar sambil mikirin kamu nih ✨',
  },
  {
    id: 'say-tea',
    mode: 'say',
    zh: '休息一下，喝杯水吧',
    pinyin: 'Xiūxi yīxià, hē bēi shuǐ ba',
    meaning: 'Istirahat sebentar, minum air ya',
    text: 'Habis 1 sesi jangan lupa minum air & istirahat sebentar 💧',
  },
  // ⏰ Ngingetin
  {
    id: 'remind-streak',
    mode: 'remind',
    zh: '别断连胜哦！',
    pinyin: 'Bié duàn liánshèng o!',
    meaning: 'Jangan putusin streak kita ya!',
    text: 'Jangan sampai Api Kembar kita padam malam ini ya 🔥',
  },
  {
    id: 'remind-5min',
    mode: 'remind',
    zh: '五分钟就够了！',
    pinyin: 'Wǔ fēnzhōng jiù gòu le!',
    meaning: 'Lima menit aja cukup!',
    text: '5 menit aja yuk, buka 1 sesi singkat biar tetap konsisten ⏰',
  },
  {
    id: 'remind-review',
    mode: 'remind',
    zh: '复习几个词吧',
    pinyin: 'Fùxí jǐ gè cí ba',
    meaning: 'Review beberapa kata yuk',
    text: 'Ada kosakata yang kangen di-review nih, yuk segarkan ingatan!',
  },
  // 💛 Semangat
  {
    id: 'cheer-jiayou',
    mode: 'cheer',
    zh: '加油宝贝！',
    pinyin: 'Jiāyóu bǎobèi!',
    meaning: 'Semangat sayang!',
    text: 'Semangat sayang! Sedikit lagi naik level evolusi baru 💛',
  },
  {
    id: 'cheer-proud',
    mode: 'cheer',
    zh: '你今天好棒！',
    pinyin: 'Nǐ jīntiān hǎo bàng!',
    meaning: 'Kamu keren banget hari ini!',
    text: 'Bangga banget sama progres belajarmu hari ini! 🌟',
  },
  {
    id: 'cheer-levelup',
    mode: 'cheer',
    zh: '一起升级吧！',
    pinyin: 'Yīqǐ shēngjí ba!',
    meaning: 'Naik level bareng yuk!',
    text: 'Gas terus, kita buka evolusi Beast bareng minggu ini! 🐉',
  },
]

export const COUPLE_REACTIONS = ['❤️', '🔥', '👏', '太棒了!'] as const
export type CoupleReactionEmoji = (typeof COUPLE_REACTIONS)[number]

export const VOICE_FEEDBACK_BADGES = [
  '🌟 Nada sempurna!',
  '🎯 Nada 3-nya sedikit lagi!',
  '💪 Latih pelan sekali lagi ya!',
  '❤️ Suaramu bikin semangat!',
] as const

export const VOICE_PROMPTS: Record<CoupleMemberId, readonly { zh: string; pinyin: string; meaning: string }[]> = {
  renita: [
    { zh: '你好，谢谢你！', pinyin: 'Nǐ hǎo, xièxie nǐ!', meaning: 'Halo, terima kasih!' },
    { zh: '我想喝茶。', pinyin: 'Wǒ xiǎng hē chá.', meaning: 'Aku mau minum teh.' },
    { zh: '今天天气很好。', pinyin: 'Jīntiān tiānqì hěn hǎo.', meaning: 'Cuaca hari ini sangat bagus.' },
    { zh: '妈妈，我爱你！', pinyin: 'Māma, wǒ ài nǐ!', meaning: 'Mama, aku sayang kamu!' },
  ],
  richie: [
    { zh: '不管多忙，我们都要一起进步。', pinyin: 'Bùguǎn duō máng, wǒmen dōu yào yīqǐ jìnbù.', meaning: 'Sesibuk apa pun, kita tetap maju bareng.' },
    { zh: '坚持下去，肯定会有收获。', pinyin: 'Jiānchí xiàqù, kěndìng huì yǒu shōuhuò.', meaning: 'Terus konsisten, pasti ada hasilnya.' },
    { zh: '今天学完就去吃好吃的！', pinyin: 'Jīntiān xuéwán jiù qù chī hǎochī de!', meaning: 'Selesai belajar hari ini kita makan enak!' },
  ],
}

export interface CoupleStageDef {
  id: 'default-sanctuary' | 'hangzhou-lantern' | 'sakura-garden' | 'jade-teahouse'
  shortName: string
  name: string
  zhName: string
  tagline: string
  requiredSteps: number
  requiredTwinDays: number
  themeClass: string
  accentHex: string
}

export const COUPLE_STAGES: readonly CoupleStageDef[] = [
  {
    id: 'default-sanctuary',
    shortName: 'Emerald',
    name: 'Emerald',
    zhName: '翠樱',
    tagline: 'Tema utama',
    requiredSteps: 0,
    requiredTwinDays: 0,
    themeClass: 'stage-default',
    accentHex: '#0f766e',
  },
  {
    id: 'hangzhou-lantern',
    shortName: 'Hangzhou',
    name: 'Hangzhou',
    zhName: '西湖',
    tagline: '30 langkah',
    requiredSteps: 30,
    requiredTwinDays: 1,
    themeClass: 'stage-hangzhou',
    accentHex: '#d97706',
  },
  {
    id: 'sakura-garden',
    shortName: 'Sakura',
    name: 'Sakura',
    zhName: '樱园',
    tagline: '80 langkah',
    requiredSteps: 80,
    requiredTwinDays: 3,
    themeClass: 'stage-sakura',
    accentHex: '#db2777',
  },
  {
    id: 'jade-teahouse',
    shortName: 'Jade',
    name: 'Jade',
    zhName: '碧玉',
    tagline: '150 langkah',
    requiredSteps: 150,
    requiredTwinDays: 5,
    themeClass: 'stage-jade',
    accentHex: '#047857',
  },
]

export interface EnvelopePreset {
  mode: 'gift' | 'challenge'
  zh: string
  pinyin: string
  meaning: string
  options: string[]
  answerIndex: number
  secretNote: string
}

/** Curated HSK 1 gift envelopes (Richie -> Renita) */
export const GIFT_ENVELOPE_PRESETS: readonly EnvelopePreset[] = [
  {
    mode: 'gift',
    zh: '想你',
    pinyin: 'xiǎng nǐ',
    meaning: 'Kangen kamu',
    options: ['Kangen kamu', 'Terima kasih', 'Sampai jumpa', 'Selamat pagi'],
    answerIndex: 0,
    secretNote: 'Setiap kali kamu buka Yulu, aku selalu dukung kamu dari jauh 🌸💛',
  },
  {
    mode: 'gift',
    zh: '加油',
    pinyin: 'jiāyóu',
    meaning: 'Semangat!',
    options: ['Hati-hati', 'Semangat!', 'Sama-sama', 'Tidak apa-apa'],
    answerIndex: 1,
    secretNote: 'Pelan-pelan yang penting tiap hari maju, kamu pasti cepat bisa Mandarin! 🔥',
  },
  {
    mode: 'gift',
    zh: '好吃',
    pinyin: 'hǎochī',
    meaning: 'Enak (makanan)',
    options: ['Cantik', 'Enak (makanan)', 'Dingin', 'Mahal'],
    answerIndex: 1,
    secretNote: 'Habis lulus unit ini, nanti kita jajan makanan paling enak bareng 🍜✨',
  },
  {
    mode: 'gift',
    zh: '开心',
    pinyin: 'kāixīn',
    meaning: 'Senang / bahagia',
    options: ['Capek', 'Sibuk', 'Senang / bahagia', 'Lapar'],
    answerIndex: 2,
    secretNote: 'Semoga hari ini kamu selalu senang ya, 开心每一天! 🌷',
  },
  {
    mode: 'gift',
    zh: '一起',
    pinyin: 'yīqǐ',
    meaning: 'Bersama-sama',
    options: ['Sendirian', 'Besok', 'Bersama-sama', 'Sebentar'],
    answerIndex: 2,
    secretNote: 'Belajar Mandarin lebih seru kalau dijalani bareng-bareng 🐉🐰',
  },
]

/** Curated HSK 4 surprise no-hint challenges (Renita -> Richie) */
export const CHALLENGE_ENVELOPE_PRESETS: readonly EnvelopePreset[] = [
  {
    mode: 'challenge',
    zh: '坚持',
    pinyin: 'jiānchí',
    meaning: 'Bertahan / konsisten terus',
    options: [],
    answerIndex: 0,
    secretNote: 'Coba Richie tulis Hanzi-nya tanpa lihat hint! Jangan salah ya 😂',
  },
  {
    mode: 'challenge',
    zh: '勇敢',
    pinyin: 'yǒnggǎn',
    meaning: 'Berani',
    options: [],
    answerIndex: 0,
    secretNote: 'Tes dadakan dari Renita! Beneran hafal HSK 4 nggak nih? 🤭',
  },
  {
    mode: 'challenge',
    zh: '商量',
    pinyin: 'shāngliang',
    meaning: 'Berdiskusi / bermusyawarah',
    options: [],
    answerIndex: 0,
    secretNote: 'Tulis Hanzi-nya yang benar, kalau salah traktir matcha ya 🍵😂',
  },
  {
    mode: 'challenge',
    zh: '鼓励',
    pinyin: 'gǔlì',
    meaning: 'Menyemangati / mendorong',
    options: [],
    answerIndex: 0,
    secretNote: 'Kata penting buat kita berdua — coba ketik Hanzi-nya tanpa nyontek! 💛',
  },
  {
    mode: 'challenge',
    zh: '耐心',
    pinyin: 'nàixīn',
    meaning: 'Sabar / kesabaran',
    options: [],
    answerIndex: 0,
    secretNote: 'Ayo buktikan hafalan HSK 4-mu sekarang! 🌸',
  },
]

export interface TwinFlameStatus {
  twinStreakDays: number
  richieActiveToday: boolean
  renitaActiveToday: boolean
  waitingMember: CoupleMemberId | null
  state: 'lit' | 'half' | 'cold'
  headline: string
  subline: string
}

export function computeTwinFlame(opts: {
  richieLog: Record<string, { cards?: number; lessons?: number }>
  renitaLog: Record<string, { cards?: number; lessons?: number }>
  todayKey: string
  nowMs?: number
}): TwinFlameStatus {
  const activeOn = (log: Record<string, { cards?: number; lessons?: number }>, k: string) => {
    const e = log[k]
    return Boolean(e && ((e.cards ?? 0) > 0 || (e.lessons ?? 0) > 0))
  }

  const richieActiveToday = activeOn(opts.richieLog, opts.todayKey)
  const renitaActiveToday = activeOn(opts.renitaLog, opts.todayKey)

  let twinStreakDays = 0
  const baseDate = new Date((opts.nowMs ?? Date.now()))
  for (let i = 0; i < 90; i++) {
    const d = new Date(baseDate.getTime() - i * 86_400_000)
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const both = activeOn(opts.richieLog, k) && activeOn(opts.renitaLog, k)
    if (both) {
      twinStreakDays++
    } else if (i === 0) {
      continue
    } else {
      break
    }
  }

  if (richieActiveToday && renitaActiveToday) {
    return {
      twinStreakDays: Math.max(1, twinStreakDays),
      richieActiveToday,
      renitaActiveToday,
      waitingMember: null,
      state: 'lit',
      headline: `Api Kembar · ${Math.max(1, twinStreakDays)} hari`,
      subline: 'Keduanya aktif hari ini',
    }
  }
  if (richieActiveToday || renitaActiveToday) {
    const waitingMember: CoupleMemberId = richieActiveToday ? 'renita' : 'richie'
    const waitingName = waitingMember === 'renita' ? 'Renita' : 'Richie'
    return {
      twinStreakDays,
      richieActiveToday,
      renitaActiveToday,
      waitingMember,
      state: 'half',
      headline: `Menunggu ${waitingName}`,
      subline: `${waitingName} belum mulai hari ini`,
    }
  }
  return {
    twinStreakDays,
    richieActiveToday,
    renitaActiveToday,
    waitingMember: null,
    state: 'cold',
    headline: 'Api Kembar · 0/2',
    subline: 'Belum mulai hari ini',
  }
}

export function computeCoopProgress(opts: {
  richieWeeklySteps: number
  renitaWeeklySteps: number
  bonusSteps: number
  twinStreakDays: number
  savedUnlocked?: readonly string[]
}) {
  const totalSteps = Math.max(0, opts.richieWeeklySteps) + Math.max(0, opts.renitaWeeklySteps) + Math.max(0, opts.bonusSteps)
  const weeklyGoal = 150
  const unlocked = new Set<string>(['default-sanctuary', ...(opts.savedUnlocked ?? [])])
  for (const st of COUPLE_STAGES) {
    if (totalSteps >= st.requiredSteps || opts.twinStreakDays >= st.requiredTwinDays) {
      unlocked.add(st.id)
    }
  }
  const nextLocked = COUPLE_STAGES.find((st) => !unlocked.has(st.id)) ?? null
  return {
    totalSteps,
    weeklyGoal,
    pct: Math.min(100, Math.round((totalSteps / weeklyGoal) * 100)),
    unlockedStages: [...unlocked],
    nextLocked,
  }
}

export function buildSmartReminderSuggestion(opts: {
  partnerName: string
  partnerTrack: 'hsk1' | 'hsk4'
  partnerTodayCards: number
  partnerDueCount: number
  twinStreakDays: number
}): { label: string; zh: string; pinyin: string; meaning: string; text: string } {
  if (opts.partnerTodayCards === 0 && opts.twinStreakDays > 0) {
    return {
      label: `Jaga Api Kembar · Hari ${opts.twinStreakDays + 1}`,
      zh: '别断连胜哦！',
      pinyin: 'Bié duàn liánshèng o!',
      meaning: 'Jangan putusin streak ya!',
      text: `${opts.partnerName}, yuk 5 menit biar Api Kembar lanjut 🔥`,
    }
  }
  if (opts.partnerDueCount > 0) {
    return {
      label: `Ingatkan ${opts.partnerDueCount} kata due`,
      zh: '复习几个词吧',
      pinyin: 'Fùxí jǐ gè cí ba',
      meaning: 'Review beberapa kata yuk',
      text: `${opts.partnerName}, ada ${opts.partnerDueCount} kata ${opts.partnerTrack === 'hsk1' ? 'HSK 1' : 'HSK 4'} siap review`,
    }
  }
  if (opts.partnerTodayCards === 0) {
    return {
      label: `Ajak ${opts.partnerName} mulai`,
      zh: '我们一起学习吧！',
      pinyin: 'Wǒmen yīqǐ xuéxí ba!',
      meaning: 'Yuk belajar bareng!',
      text: `${opts.partnerName}, yuk mulai 1 sesi singkat bareng!`,
    }
  }
  return {
    label: `Puji ${opts.partnerName} (${opts.partnerTodayCards}/12)`,
    zh: '你今天好棒！',
    pinyin: 'Nǐ jīntiān hǎo bàng!',
    meaning: 'Kamu keren hari ini!',
    text: `${opts.partnerName} sudah ${opts.partnerTodayCards} langkah hari ini, keren! 💛`,
  }
}

/** 3-card express streak rescue prompts tailored to HSK 1 (Renita) or HSK 4 (Richie). */
export interface RescueMiniCard {
  id: string
  zh: string
  pinyin: string
  meaning: string
  options: string[]
  answerIndex: number
}

export const STREAK_RESCUE_DECK: Record<CoupleMemberId, readonly RescueMiniCard[]> = {
  renita: [
    { id: 'r1', zh: '谢谢', pinyin: 'xièxie', meaning: 'Terima kasih', options: ['Terima kasih', 'Maaf', 'Halo', 'Permisi'], answerIndex: 0 },
    { id: 'r2', zh: '喝茶', pinyin: 'hē chá', meaning: 'Minum teh', options: ['Makan nasi', 'Minum teh', 'Tidur', 'Belajar'], answerIndex: 1 },
    { id: 'r3', zh: '明天', pinyin: 'míngtiān', meaning: 'Besok', options: ['Kemarin', 'Hari ini', 'Besok', 'Malam'], answerIndex: 2 },
    { id: 'r4', zh: '朋友', pinyin: 'péngyou', meaning: 'Teman', options: ['Guru', 'Teman', 'Dokter', 'Keluarga'], answerIndex: 1 },
    { id: 'r5', zh: '开心', pinyin: 'kāixīn', meaning: 'Senang / bahagia', options: ['Senang / bahagia', 'Dingin', 'Besar', 'Sibuk'], answerIndex: 0 },
  ],
  richie: [
    { id: 'h1', zh: '坚持', pinyin: 'jiānchí', meaning: 'Konsisten / bertahan', options: ['Menyerah', 'Konsisten / bertahan', 'Khawatir', 'Berbeda'], answerIndex: 1 },
    { id: 'h2', zh: '鼓励', pinyin: 'gǔlì', meaning: 'Menyemangati', options: ['Menyemangati', 'Menolak', 'Mengkritik', 'Menjelaskan'], answerIndex: 0 },
    { id: 'h3', zh: '顺利', pinyin: 'shùnlì', meaning: 'Lancar / mulus', options: ['Rumit', 'Terlambat', 'Lancar / mulus', 'Terburu-buru'], answerIndex: 2 },
    { id: 'h4', zh: '负责', pinyin: 'fùzé', meaning: 'Bertanggung jawab', options: ['Bertanggung jawab', 'Beristirahat', 'Berdiskusi', 'Bercanda'], answerIndex: 0 },
    { id: 'h5', zh: '耐心', pinyin: 'nàixīn', meaning: 'Sabar / kesabaran', options: ['Cemas', 'Sabar / kesabaran', 'Bangga', 'Tegas'], answerIndex: 1 },
  ],
}
