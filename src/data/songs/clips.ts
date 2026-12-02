/**
 * 18 authentic Lilu-style short Mandarin immersion clips across HSK 1–6 & China daily slang.
 * Every clip plays 100% smoothly in Mainland China WITHOUT VPN via Yulu's stabilized 96kbps
 * Edge Neural clear-speech engine with word-by-word karaoke highlight and 1-tap FSRS saving.
 */

import type { MediaLesson, SongLine, SongToken } from './types.ts'

type CompactToken = [
  zh: string,
  pinyin: string,
  meaningId: string,
  meaningEn: string,
  hskTag: string,
  contextNote: string,
  chunkGlossId?: string,
]

interface CompactLine {
  speaker?: string
  zh: string
  pinyin: string
  id: string
  en: string
  tokens: CompactToken[]
}

function buildClipLines(clipId: string, rawLines: CompactLine[]): { lines: SongLine[]; durationSec: number } {
  let cursor = 0
  const lines: SongLine[] = rawLines.map((l, idx) => {
    const hanCount = (l.zh.match(/\p{Script=Han}/gu) ?? []).length || Math.max(4, l.zh.length)
    const dur = Number(Math.max(2.6, Math.min(7.2, hanCount * 0.34 + 0.65)).toFixed(2))
    const startSec = Number(cursor.toFixed(2))
    const endSec = Number((cursor + dur).toFixed(2))
    cursor = endSec + 0.35

    const totalWeight = l.tokens.reduce((acc, t) => acc + Math.max(1, (t[0].match(/\p{Script=Han}/gu) ?? []).length), 0) || l.tokens.length
    let wAcc = 0
    const tokens: SongToken[] = l.tokens.map((t) => {
      const weight = Math.max(1, (t[0].match(/\p{Script=Han}/gu) ?? []).length)
      const atSec = Number((startSec + (wAcc / totalWeight) * (dur * 0.9)).toFixed(2))
      wAcc += weight
      const primaryGloss = t[6] ?? t[2].split(/[/,;]/)[0]?.trim() ?? t[2]
      return {
        zh: t[0],
        pinyin: t[1],
        meaningId: t[2],
        meaningEn: t[3],
        chunkGlossId: primaryGloss.length > 16 ? `${primaryGloss.slice(0, 15).trimEnd()}…` : primaryGloss,
        atSec,
        hskTag: t[4],
        contextNote: t[5],
        learnable: /\p{Script=Han}/u.test(t[0]),
      }
    })

    return {
      id: `${clipId}-l-${idx + 1}`,
      ...(l.speaker ? { speaker: l.speaker } : {}),
      startSec,
      endSec,
      zh: l.zh,
      pinyin: l.pinyin,
      translationId: l.id,
      translationEn: l.en,
      tokens,
    }
  })

  return { lines, durationSec: Math.ceil(cursor) }
}

function makeClip(cfg: {
  id: string
  titleZh: string
  titlePinyin: string
  titleId: string
  artist: string
  tag: MediaLesson['tag']
  tagLabel: string
  level: MediaLesson['level']
  beginnerFriendly: boolean
  sceneBadge: string
  locationLabel: string
  blurbId: string
  lines: CompactLine[]
}): MediaLesson {
  const { lines, durationSec } = buildClipLines(cfg.id, cfg.lines)
  return {
    id: cfg.id,
    kind: 'short_clip',
    titleZh: cfg.titleZh,
    titlePinyin: cfg.titlePinyin,
    titleId: cfg.titleId,
    artist: cfg.artist,
    tag: cfg.tag,
    tagLabel: cfg.tagLabel,
    level: cfg.level,
    beginnerFriendly: cfg.beginnerFriendly,
    youtubeId: '',
    playback: {
      type: 'tts_story',
      sceneBadge: cfg.sceneBadge,
      locationLabel: cfg.locationLabel,
    },
    sourcePlatform: 'curated',
    creatorName: cfg.artist,
    transcriptSource: 'curated',
    durationSec,
    chorusStartSec: 0,
    chorusEndSec: durationSec,
    blurbId: cfg.blurbId,
    lines,
  }
}

export const CURATED_CLIPS: readonly MediaLesson[] = [
  // 1. HSK 1–2: Pesan Milk Tea di China
  makeClip({
    id: 'clip-naicha-order',
    titleZh: '少冰三分糖，谢谢！',
    titlePinyin: 'Shǎo bīng sān fēn táng, xièxie!',
    titleId: 'Pesan Milk Tea di Kedai China',
    artist: 'Harian China · Kuliner',
    tag: 'kuliner',
    tagLabel: 'Kuliner',
    level: 'HSK 1–2',
    beginnerFriendly: true,
    sceneBadge: 'Kedai Teh · HSK 1–2',
    locationLabel: 'Kedai Milk Tea',
    blurbId: 'Kalimat wajib setiap pesan Chagee / Heytea: es sedikit, gula 30%, dan bawa pulang.',
    lines: [
      {
        speaker: 'Pembeli',
        zh: '你好，我要一杯茉莉奶茶。',
        pinyin: 'Nǐ hǎo, wǒ yào yì bēi mòlì nǎichá.',
        id: 'Halo, saya mau satu gelas milk tea melati.',
        en: 'Hi, I would like one cup of jasmine milk tea.',
        tokens: [
          ['你好', 'nǐ hǎo', 'halo', 'hello', 'HSK 1', 'Sapaan ramah standar saat mulai memesan di kasir.'],
          ['我要', 'wǒ yào', 'saya mau / pesan', 'I want / I will have', 'HSK 1', 'Cara paling natural memesan makanan dan minuman di China.'],
          ['一杯', 'yì bēi', 'satu gelas', 'one cup', 'HSK 1', 'Nada 一 berubah jadi nada 4 (yì) sebelum 杯 (nada 1).'],
          ['茉莉', 'mòlì', 'melati', 'jasmine', 'HSK 4', 'Rasa teh paling populer di kedai teh kekinian China.'],
          ['奶茶', 'nǎichá', 'milk tea / teh susu', 'milk tea', 'HSK 2', '奶 (susu) + 茶 (teh).'],
        ],
      },
      {
        speaker: 'Kasir',
        zh: '好的，请问要什么温度和甜度？',
        pinyin: 'Hǎo de, qǐngwèn yào shénme wēndù hé tiándù?',
        id: 'Baik, mau suhu dan tingkat kemanisan berapa?',
        en: 'Sure, what temperature and sweetness level would you like?',
        tokens: [
          ['好的', 'hǎo de', 'baik / oke', 'okay / sure', 'HSK 1', 'Respon sopan kasir menandakan pesanan dicatat.'],
          ['请问', 'qǐngwèn', 'permisi tanya', 'may I ask', 'HSK 1', 'Membuat pertanyaan terdengar sopan.'],
          ['温度', 'wēndù', 'suhu (dingin/panas)', 'temperature', 'HSK 3', 'Pilihan umum: 正常冰, 少冰, 去冰, 热.'],
          ['甜度', 'tiándù', 'tingkat kemanisan', 'sweetness level', 'HSK 3', 'Biasanya dipilih 30% (三分糖) atau 50% (半糖).'],
        ],
      },
      {
        speaker: 'Pembeli',
        zh: '少冰，三分糖，打包带走。',
        pinyin: 'Shǎo bīng, sān fēn táng, dǎbāo dàizǒu.',
        id: 'Es sedikit, gula 30%, bungkus bawa pulang.',
        en: 'Less ice, 30% sugar, to go please.',
        tokens: [
          ['少冰', 'shǎo bīng', 'es sedikit', 'less ice', 'HSK 2', 'Kalau tidak mau es sama sekali, sebut 去冰 (qù bīng).'],
          ['三分糖', 'sān fēn táng', 'gula 30% (tidak terlalu manis)', '30% sugar', 'HSK 2', 'Level manis favorit orang China & Indonesia.'],
          ['打包', 'dǎbāo', 'bungkus / takeaway', 'pack to go', 'HSK 3', 'Dipakai juga saat membungkus sisa makanan di restoran.'],
          ['带走', 'dàizǒu', 'bawa pulang', 'take away', 'HSK 2', 'Lawan katanya 堂食 (tángshí, makan di tempat).'],
        ],
      },
      {
        speaker: 'Kasir',
        zh: '一共十八块，微信扫码就行。',
        pinyin: 'Yígòng shíbā kuài, Wēixìn sǎomǎ jiù xíng.',
        id: 'Total 18 yuan, scan WeChat saja beres.',
        en: 'That is 18 yuan in total, just scan with WeChat.',
        tokens: [
          ['一共', 'yígòng', 'total semuanya', 'altogether / total', 'HSK 2', 'Selalu muncul sebelum kasir menyebut total harga.'],
          ['十八块', 'shíbā kuài', '18 yuan', '18 RMB', 'HSK 1', '块 adalah sebutan lisan harian untuk mata uang yuan.'],
          ['扫码', 'sǎomǎ', 'scan kode QR', 'scan QR code', 'HSK 3', 'Kosakata hidup sehari-hari paling wajib di China.'],
          ['就行', 'jiù xíng', 'sudah cukup / beres', 'will do / is fine', 'HSK 3', 'Ekspresi lisan santai: "tinggal scan aja beres".'],
        ],
      },
    ],
  }),

  // 2. HSK 1–2: Naik Didi & Cek 4 Digit HP
  makeClip({
    id: 'clip-didi-pickup',
    titleZh: '手机尾号是多少？',
    titlePinyin: 'Shǒujī wěihào shì duōshao?',
    titleId: 'Naik Didi & Cek 4 Digit Belakang HP',
    artist: 'Harian China · Transport',
    tag: 'harian',
    tagLabel: 'Harian',
    level: 'HSK 1–2',
    beginnerFriendly: true,
    sceneBadge: 'Taksi Didi · HSK 1–2',
    locationLabel: 'Pinggir Jalan',
    blurbId: 'Dialog 20 detik yang pasti kamu dengar setiap kali naik Didi di China.',
    lines: [
      {
        speaker: 'Supir',
        zh: '你好，请问手机尾号是多少？',
        pinyin: 'Nǐ hǎo, qǐngwèn shǒujī wěihào shì duōshao?',
        id: 'Halo, 4 digit terakhir nomor HP-nya berapa?',
        en: 'Hi, what are the last digits of your phone number?',
        tokens: [
          ['手机', 'shǒujī', 'ponsel / HP', 'mobile phone', 'HSK 1', 'Gabungan 手 (tangan) + 机 (mesin).'],
          ['尾号', 'wěihào', 'digit terakhir nomor', 'last digits', 'HSK 3', 'Supir Didi selalu tanya 尾号 (biasanya 4 digit terakhir) sebelum jalan.'],
          ['多少', 'duōshao', 'berapa', 'how much / what number', 'HSK 1', 'Dipakai untuk menanyakan angka atau nomor.'],
        ],
      },
      {
        speaker: 'Penumpang',
        zh: '尾号是八六二五，师傅辛苦了。',
        pinyin: 'Wěihào shì bā liù èr wǔ, shīfu xīnkǔ le.',
        id: 'Digit akhirnya 8-6-2-5, terima kasih Pak atas kerja kerasnya.',
        en: 'The last digits are 8625, thanks for your hard work driver.',
        tokens: [
          ['八六二五', 'bā liù èr wǔ', 'delapan enam dua lima', 'eight six two five', 'HSK 1', 'Nomor HP selalu dibaca per angka satu per satu.'],
          ['师傅', 'shīfu', 'Pak / panggilan sopan untuk supir', 'master / driver', 'HSK 3', 'Panggilan paling ramah dan sopan untuk supir & tukang di China.'],
          ['辛苦了', 'xīnkǔ le', 'terima kasih kerja kerasnya', 'thanks for your hard work', 'HSK 3', 'Kalimat emas yang bikin orang China langsung tersenyum.'],
        ],
      },
      {
        speaker: 'Supir',
        zh: '请系好安全带，我们出发啦。',
        pinyin: 'Qǐng jì hǎo ānquándài, wǒmen chūfā la.',
        id: 'Silakan pasang sabuk pengaman, kita berangkat ya.',
        en: 'Please fasten your seatbelt, here we go.',
        tokens: [
          ['系好', 'jì hǎo', 'pasang / ikat dengan benar', 'fasten properly', 'HSK 3', 'Polyphone penting! 系 dibaca jì (bukan xì) saat berarti mengikat sabuk/tali.'],
          ['安全带', 'ānquándài', 'sabuk pengaman', 'seatbelt', 'HSK 3', '安全 (aman) + 带 (sabuk).'],
          ['出发', 'chūfā', 'berangkat', 'set off / depart', 'HSK 3', 'Dipakai untuk mulai perjalanan mobil, kereta, atau trip.'],
        ],
      },
      {
        speaker: 'Penumpang',
        zh: '前面路口靠边停就可以了。',
        pinyin: 'Qiánmiàn lùkǒu kàobiān tíng jiù kěyǐ le.',
        id: 'Di persimpangan depan menepi berhenti saja sudah cukup.',
        en: 'Pulling over at the intersection ahead is fine.',
        tokens: [
          ['前面', 'qiánmiàn', 'di depan', 'ahead / in front', 'HSK 1', 'Penunjuk arah paling praktis di dalam taksi.'],
          ['路口', 'lùkǒu', 'persimpangan / ujung jalan', 'intersection', 'HSK 2', 'Titik turun paling gampang dilihat supir.'],
          ['靠边停', 'kàobiān tíng', 'menepi lalu berhenti', 'pull over and stop', 'HSK 3', 'Frasa 3 karakter super berguna saat mau turun dari Didi.'],
        ],
      },
    ],
  }),

  // 3. HSK 1–2: Minimarket & Alipay
  makeClip({
    id: 'clip-convenience-scan',
    titleZh: '需要袋子和加热吗？',
    titlePinyin: 'Xūyào dàizi hé jiārè ma?',
    titleId: 'Bayar di Minimarket (FamilyMart / Lawson)',
    artist: 'Harian China · Belanja',
    tag: 'harian',
    tagLabel: 'Harian',
    level: 'HSK 1–2',
    beginnerFriendly: true,
    sceneBadge: 'Minimarket · HSK 1–2',
    locationLabel: 'FamilyMart 24 Jam',
    blurbId: 'Dua pertanyaan kilat kasir minimarket China: mau kantong plastik dan dipanaskan?',
    lines: [
      {
        speaker: 'Kasir',
        zh: '您好，这个便当需要加热吗？',
        pinyin: 'Nínhǎo, zhège biàndāng xūyào jiārè ma?',
        id: 'Halo, bento ini perlu dipanaskan?',
        en: 'Hello, do you need this bento heated up?',
        tokens: [
          ['您好', 'nínhǎo', 'halo (sangat sopan)', 'hello (polite)', 'HSK 2', 'Bentuk halus dari 你好 yang sering dipakai staf toko.'],
          ['便当', 'biàndāng', 'bento / nasi kotak', 'bento box', 'HSK 3', 'Kata umum untuk makanan siap saji di Lawson/FamilyMart.'],
          ['需要', 'xūyào', 'perlu / membutuhkan', 'need', 'HSK 3', 'Sangat sering dipakai kasir untuk menawarkan layanan tambahan.'],
          ['加热', 'jiārè', 'dipanaskan (microwave)', 'heat up', 'HSK 3', '加 (tambah) + 热 (panas).'],
        ],
      },
      {
        speaker: 'Pembeli',
        zh: '麻烦帮我加热一下，不用袋子。',
        pinyin: 'Máfan bāng wǒ jiārè yíxià, búyòng dàizi.',
        id: 'Tolong bantu panaskan sebentar, tidak usah kantong plastik.',
        en: 'Please heat it up for me, no bag needed.',
        tokens: [
          ['麻烦', 'máfan', 'tolong / merepotkan', 'excuse me / please trouble you', 'HSK 3', 'Kata pembuka paling sopan di China saat meminta bantuan kecil.'],
          ['一下', 'yíxià', 'sebentar', 'a bit / briefly', 'HSK 2', 'Melembutkan permintaan agar tidak terdengar memerintah.'],
          ['不用', 'búyòng', 'tidak usah / tidak perlu', 'no need', 'HSK 2', 'Cara menolak halus yang paling sering dipakai.'],
          ['袋子', 'dàizi', 'kantong belanja', 'bag', 'HSK 2', 'Kantong plastik di minimarket China biasanya berbayar 0.3–1 yuan.'],
        ],
      },
      {
        speaker: 'Kasir',
        zh: '好的，支付宝刷这里就行。',
        pinyin: 'Hǎo de, Zhīfùbǎo shuā zhèlǐ jiù xíng.',
        id: 'Baik, tap/scan Alipay di sini saja.',
        en: 'Sure, just scan Alipay right here.',
        tokens: [
          ['支付宝', 'Zhīfùbǎo', 'Alipay', 'Alipay', 'HSK 2', 'Aplikasi pembayaran utama selain WeChat Pay.'],
          ['刷', 'shuā', 'tap / gesek / scan', 'swipe / scan', 'HSK 3', 'Dipakai untuk 刷卡 (gesek kartu), 刷码 (scan QR), dan 刷手机 (scroll HP).'],
          ['这里', 'zhèlǐ', 'di sini', 'here', 'HSK 1', 'Menunjuk ke mesin scanner meja kasir.'],
        ],
      },
    ],
  }),

  // 4. HSK 1–2: Pesan Kopi Pagi & Wi-Fi
  makeClip({
    id: 'clip-morning-cafe',
    titleZh: '一杯冰美式，有Wi-Fi吗？',
    titlePinyin: 'Yì bēi bīng Měishì, yǒu Wi-Fi ma?',
    titleId: 'Pesan Kopi Pagi & Tanya Password Wi-Fi',
    artist: 'Vlog Kafe · Shanghai',
    tag: 'santai',
    tagLabel: 'Santai',
    level: 'HSK 1–2',
    beginnerFriendly: true,
    sceneBadge: 'Kafe Pagi · HSK 1–2',
    locationLabel: 'Kafe Anfu Road',
    blurbId: 'Frasa singkat buat kerja dari kafe di China: pesan Iced Americano, cari colokan & Wi-Fi.',
    lines: [
      {
        speaker: 'Tamu',
        zh: '早上好！我要一杯冰美式。',
        pinyin: 'Zǎoshang hǎo! Wǒ yào yì bēi bīng Měishì.',
        id: 'Selamat pagi! Saya pesan satu Iced Americano.',
        en: 'Good morning! I would like an iced Americano.',
        tokens: [
          ['早上好', 'zǎoshang hǎo', 'selamat pagi', 'good morning', 'HSK 1', 'Sapaan pagi yang ceria saat masuk kafe.'],
          ['冰', 'bīng', 'es / dingin', 'iced', 'HSK 2', 'Tambahkan di depan nama kopi untuk versi dingin.'],
          ['美式', 'Měishì', 'Americano', 'Americano coffee', 'HSK 3', 'Kopi favorit pekerja China; kalau latte sebut 拿铁 (nátiě).'],
        ],
      },
      {
        speaker: 'Tamu',
        zh: '请问店里的Wi-Fi密码是什么？',
        pinyin: 'Qǐngwèn diàn lǐ de Wi-Fi mìmǎ shì shénme?',
        id: 'Permisi, password Wi-Fi di toko ini apa ya?',
        en: 'Excuse me, what is the Wi-Fi password here?',
        tokens: [
          ['店里', 'diàn lǐ', 'di dalam toko/kafe', 'inside the shop', 'HSK 2', '店 (toko) + 里 (dalam).'],
          ['密码', 'mìmǎ', 'kata sandi / password', 'password', 'HSK 3', 'Berguna untuk Wi-Fi, PIN kunci pintu, maupun akun.'],
          ['是什么', 'shì shénme', 'apa itu', 'what is', 'HSK 1', 'Pola pertanyaan dasar paling sering dipakai.'],
        ],
      },
      {
        speaker: 'Barista',
        zh: '密码贴在墙上，靠窗有插座。',
        pinyin: 'Mìmǎ tiē zài qiáng shàng, kào chuāng yǒu chāzuò.',
        id: 'Password-nya ditempel di dinding, dekat jendela ada colokan listrik.',
        en: 'The password is on the wall, and there are outlets by the window.',
        tokens: [
          ['贴在', 'tiē zài', 'ditempel di', 'stuck/posted on', 'HSK 3', 'Verba 贴 = menempel stiker/kertas.'],
          ['靠窗', 'kào chuāng', 'dekat / menghadap jendela', 'by the window', 'HSK 3', 'Juga sering dipakai saat pilih kursi pesawat atau restoran.'],
          ['插座', 'chāzuò', 'colokan listrik / stopkontak', 'power outlet', 'HSK 4', 'Kata penyelamat kalau baterai laptop atau HP tipis!'],
        ],
      },
    ],
  }),

  // 5. HSK 2–3: Naik MRT Hangzhou
  makeClip({
    id: 'clip-metro-hangzhou',
    titleZh: '请问二号线怎么换乘？',
    titlePinyin: 'Qǐngwèn èr hào xiàn zěnme huànchéng?',
    titleId: 'Tanya Arah & Transfer Jalur MRT Hangzhou',
    artist: 'Harian China · MRT',
    tag: 'harian',
    tagLabel: 'Harian',
    level: 'HSK 2–3',
    beginnerFriendly: true,
    sceneBadge: 'Stasiun MRT · HSK 2–3',
    locationLabel: 'Hangzhou Metro',
    blurbId: 'Cara cepat menanyakan jalur transfer dan pintu keluar MRT tanpa bingung.',
    lines: [
      {
        speaker: 'Penumpang',
        zh: '不好意思，去西湖要坐几号线？',
        pinyin: 'Bù hǎoyìsi, qù Xīhú yào zuò jǐ hào xiàn?',
        id: 'Maaf permisi, ke Danau Barat naik jalur nomor berapa?',
        en: 'Excuse me, which metro line goes to West Lake?',
        tokens: [
          ['不好意思', 'bù hǎoyìsi', 'maaf / permisi', 'excuse me / sorry', 'HSK 2', 'Cara paling natural menyapa orang asing sebelum bertanya.'],
          ['西湖', 'Xīhú', 'Danau Barat (Hangzhou)', 'West Lake', 'HSK 3', 'Ikon wisata paling terkenal di Hangzhou.'],
          ['坐', 'zuò', 'naik (kendaraan)', 'take / ride', 'HSK 1', 'Untuk MRT, bus, kereta, selalu pakai 坐.'],
          ['几号线', 'jǐ hào xiàn', 'jalur nomor berapa', 'which line number', 'HSK 2', 'Misalnya 一号线 (Line 1), 二号线 (Line 2).'],
        ],
      },
      {
        speaker: 'Petugas',
        zh: '坐一号线，到龙翔桥站下车。',
        pinyin: 'Zuò yī hào xiàn, dào Lóngxiángqiáo zhàn xiàchē.',
        id: 'Naik Jalur 1, turun di Stasiun Longxiangqiao.',
        en: 'Take Line 1 and get off at Longxiangqiao Station.',
        tokens: [
          ['一号线', 'yī hào xiàn', 'Jalur 1', 'Line 1', 'HSK 2', 'Di nomor jalur/telepon, 一 sering terdengar seperti yāo di lisan cepat.'],
          ['站', 'zhàn', 'stasiun / halte', 'station / stop', 'HSK 2', 'Diletakkan setelah nama stasiun.'],
          ['下车', 'xiàchē', 'turun dari kendaraan', 'get off', 'HSK 2', 'Lawan katanya 上车 (shàngchē, naik).'],
        ],
      },
      {
        speaker: 'Penumpang',
        zh: '好的，从哪个出口出去最近？',
        pinyin: 'Hǎo de, cóng nǎge chūkǒu chūqù zuì jìn?',
        id: 'Baik, keluar dari pintu keluar yang mana yang paling dekat?',
        en: 'Got it, which exit is the closest?',
        tokens: [
          ['从', 'cóng', 'dari / lewat', 'from / via', 'HSK 2', 'Menunjukkan titik jalur keluar.'],
          ['出口', 'chūkǒu', 'pintu keluar (Exit)', 'exit', 'HSK 3', 'Stasiun MRT China besar sekali; pilih Exit A/B/C/D menghemat 10 menit jalan!'],
          ['最近', 'zuì jìn', 'paling dekat', 'closest / nearest', 'HSK 2', '最 (paling) + 近 (dekat).'],
        ],
      },
    ],
  }),

  // 6. HSK 2–3: Angkat Telepon Kurir Meituan Waimai
  makeClip({
    id: 'clip-waimai-courier',
    titleZh: '外卖到了，放门口吧！',
    titlePinyin: 'Wàimài dào le, fàng ménkǒu ba!',
    titleId: 'Angkat Telepon Kurir Meituan Waimai',
    artist: 'Harian China · Waimai',
    tag: 'harian',
    tagLabel: 'Harian',
    level: 'HSK 2–3',
    beginnerFriendly: true,
    sceneBadge: 'Kurir Waimai · HSK 2–3',
    locationLabel: 'Apartemen China',
    blurbId: 'Jangan panik saat kurir Meituan menelepon super cepat — cukup 3 kalimat inti ini!',
    lines: [
      {
        speaker: 'Kurir',
        zh: '喂您好，美团外卖，您的餐到了。',
        pinyin: 'Wéi nínhǎo, Měituán wàimài, nín de cān dào le.',
        id: 'Halo, Meituan Waimai, pesanan makanan Anda sudah sampai.',
        en: 'Hello, Meituan delivery, your food has arrived.',
        tokens: [
          ['喂', 'wéi', 'halo (di telepon)', 'hello (on phone)', 'HSK 1', 'Kata pembuka standar saat mengangkat telepon.'],
          ['外卖', 'wàimài', 'pesan antar makanan', 'food delivery', 'HSK 2', 'Bagian tak terpisahkan dari hidup di China.'],
          ['餐', 'cān', 'makanan / pesanan', 'meal / order', 'HSK 3', 'Kurir hampir selalu menyebut 您的餐 (pesanan Anda).'],
          ['到了', 'dào le', 'sudah sampai', 'has arrived', 'HSK 1', 'Tanda paket/makanan sudah tiba di lokasi.'],
        ],
      },
      {
        speaker: 'Kamu',
        zh: '麻烦直接放在门口外卖柜里。',
        pinyin: 'Máfan zhíjiē fàng zài ménkǒu wàimài guì lǐ.',
        id: 'Tolong langsung taruh di loker waimai depan pintu ya.',
        en: 'Please just put it in the delivery locker by the entrance.',
        tokens: [
          ['直接', 'zhíjiē', 'langsung saja', 'directly / straight away', 'HSK 4', 'Menegaskan tidak perlu menunggu tatap muka.'],
          ['放在', 'fàng zài', 'taruh di', 'place at / put in', 'HSK 2', 'Pola super berguna: 放在 + tempat.'],
          ['门口', 'ménkǒu', 'depan pintu / gerbang', 'doorway / entrance', 'HSK 2', 'Titik drop paling aman dan cepat.'],
          ['外卖柜', 'wàimài guì', 'loker pesan antar', 'delivery locker', 'HSK 3', 'Loker otomatis yang biasa ada di lobi gedung kantor/apartemen China.'],
        ],
      },
      {
        speaker: 'Kurir',
        zh: '好的，放好后我给您拍个照。',
        pinyin: 'Hǎo de, fàng hǎo hòu wǒ gěi nín pāi ge zhào.',
        id: 'Baik, setelah ditaruh saya fotokan untuk Anda.',
        en: 'Okay, I will take a photo for you once I drop it off.',
        tokens: [
          ['放好', 'fàng hǎo', 'selesai menaruh rapi', 'placed properly', 'HSK 2', '好 setelah verba = selesai dengan baik.'],
          ['给您', 'gěi nín', 'untuk Anda', 'for you (polite)', 'HSK 2', 'Menunjukkan aksi dilakukan demi pelanggan.'],
          ['拍个照', 'pāi ge zhào', 'mengambil foto', 'take a photo', 'HSK 2', 'Bentuk lisan santai dari 拍照.'],
        ],
      },
    ],
  }),

  // 7. HSK 2–3: Obrolan Pasangan — Malam Ini Makan Apa?
  makeClip({
    id: 'clip-couple-dinner',
    titleZh: '今晚想吃什么呀？',
    titlePinyin: 'Jīnwǎn xiǎng chī shénme ya?',
    titleId: 'Obrolan Pasangan: Malam Ini Makan Apa?',
    artist: 'Obrolan Berdua · Harian',
    tag: 'santai',
    tagLabel: 'Santai',
    level: 'HSK 2–3',
    beginnerFriendly: true,
    sceneBadge: 'Obrolan Berdua · HSK 2–3',
    locationLabel: 'Sore Pulang Kerja',
    blurbId: 'Dialog hangat buat dipraktikkan langsung bareng pasangan saat bingung pilih makan malam.',
    lines: [
      {
        speaker: 'A',
        zh: '你下班了吗？今晚想吃什么呀？',
        pinyin: 'Nǐ xiàbān le ma? Jīnwǎn xiǎng chī shénme ya?',
        id: 'Kamu sudah pulang kerja? Malam ini mau makan apa nih?',
        en: 'Are you off work? What do you feel like eating tonight?',
        tokens: [
          ['下班', 'xiàbān', 'pulang / selesai kerja', 'get off work', 'HSK 2', 'Lawan katanya 上班 (shàngbān, berangkat kerja).'],
          ['今晚', 'jīnwǎn', 'malam ini', 'tonight', 'HSK 2', 'Singkatan natural dari 今天晚上.'],
          ['想吃', 'xiǎng chī', 'ingin makan', 'want to eat', 'HSK 1', '想 + kata kerja = ingin melakukan sesuatu.'],
          ['呀', 'ya', 'partikel lembut (nih/ya)', 'softening particle', 'HSK 3', 'Membuat pertanyaan ke pasangan terasa manis, tidak kaku.'],
        ],
      },
      {
        speaker: 'B',
        zh: '都可以，只要跟你一起吃就行。',
        pinyin: 'Dōu kěyǐ, zhǐyào gēn nǐ yìqǐ chī jiù xíng.',
        id: 'Apa aja boleh, asal makan bareng kamu sudah senang.',
        en: 'Anything is fine, as long as I eat with you.',
        tokens: [
          ['都可以', 'dōu kěyǐ', 'apa saja boleh', 'anything is fine', 'HSK 2', 'Jawaban paling populer di seluruh dunia saat ditanya mau makan apa.'],
          ['只要', 'zhǐyào', 'asalkan / cukup dengan', 'as long as', 'HSK 4', 'Sering berpasangan dengan 就: 只要…就…'],
          ['跟你一起', 'gēn nǐ yìqǐ', 'bareng kamu', 'together with you', 'HSK 2', 'Pola hangat: 跟 + orang + 一起 + aksi.'],
        ],
      },
      {
        speaker: 'A',
        zh: '那我们去吃那家新开的拉面吧！',
        pinyin: 'Nà wǒmen qù chī nà jiā xīn kāi de lāmiàn ba!',
        id: 'Kalau begitu yuk kita makan ramen yang baru buka itu!',
        en: 'Then let us go try that newly opened ramen place!',
        tokens: [
          ['那', 'nà', 'kalau begitu', 'then / in that case', 'HSK 1', 'Kata transisi super natural saat memutuskan rencana.'],
          ['那家', 'nà jiā', 'toko / restoran itu', 'that shop/restaurant', 'HSK 2', '家 dipakai sebagai kata satuan untuk restoran dan toko.'],
          ['新开的', 'xīn kāi de', 'yang baru buka', 'newly opened', 'HSK 2', 'Frasa wajib saat rekomendasikan tempat baru.'],
          ['拉面', 'lāmiàn', 'ramen / mi tarik', 'ramen / pulled noodles', 'HSK 3', '拉 (tarik) + 面 (mi).'],
        ],
      },
    ],
  }),

  // 8. HSK 2–3: Vlog Xiaohongshu — Review Kafe Estetik
  makeClip({
    id: 'clip-xhs-ootd',
    titleZh: '这家店拍照真的太出片了',
    titlePinyin: 'Zhè jiā diàn pāizhào zhēn de tài chūpiàn le',
    titleId: 'Vlog Xiaohongshu: Review Kafe Estetik',
    artist: 'Gaya Xiaohongshu · Vlog',
    tag: 'gaul',
    tagLabel: 'Xiaohongshu',
    level: 'HSK 2–3',
    beginnerFriendly: true,
    sceneBadge: 'Vlog XHS · HSK 2–3',
    locationLabel: 'Kafe Estetik',
    blurbId: 'Kosakata vlog Xiaohongshu nomor 1: 探店 (eksplor tempat), 氛围感 (vibe), dan 出片 (fotogenik).',
    lines: [
      {
        speaker: 'Vlogger',
        zh: '姐妹们，今天带你们来探一家宝藏咖啡店！',
        pinyin: 'Jiěmèimen, jīntiān dài nǐmen lái tàn yì jiā bǎozàng kāfēidiàn!',
        id: 'Guys, hari ini aku ajak kalian eksplor satu kafe hidden gem!',
        en: 'Hey everyone, today I am taking you to explore a hidden-gem cafe!',
        tokens: [
          ['姐妹们', 'jiěmèimen', 'bestie / teman-teman (sapaan khas XHS)', 'girls / besties', 'Slang', 'Sapaan pembuka ikonik hampir di setiap vlog gaya hidup Xiaohongshu.'],
          ['探', 'tàn', 'eksplor / review tempat', 'explore / scout', 'Slang', 'Berasal dari kata 探店 (tàn diàn) = mengunjungi & mengulas toko/kafe.'],
          ['宝藏', 'bǎozàng', 'hidden gem / harta karun', 'hidden gem / treasure', 'Slang', 'Dipakai untuk menyebut kafe, lagu, atau app keren yang belum banyak orang tahu.'],
          ['咖啡店', 'kāfēidiàn', 'kedai kopi / kafe', 'coffee shop', 'HSK 2', '咖啡 (kopi) + 店 (toko).'],
        ],
      },
      {
        speaker: 'Vlogger',
        zh: '下午四点的阳光照进来，氛围感拉满。',
        pinyin: 'Xiàwǔ sì diǎn de yángguāng zhào jìnlái, fēnwéigǎn lāmǎn.',
        id: 'Sinar matahari jam 4 sore masuk ke dalam, vibe-nya maksimal banget.',
        en: 'The 4 PM sunlight pours in and the atmosphere is off the charts.',
        tokens: [
          ['阳光', 'yángguāng', 'sinar matahari', 'sunlight', 'HSK 3', 'Kata favorit fotografer & kreator untuk golden hour.'],
          ['照进来', 'zhào jìnlái', 'menyorot masuk ke dalam', 'shine in', 'HSK 3', '照 (menyinari) + 进来 (arah masuk ke dalam ruangan).'],
          ['氛围感', 'fēnwéigǎn', 'vibe / nuansa estetik', 'aesthetic vibe / ambiance', 'Slang', 'Salah satu kata paling populer di Xiaohongshu.'],
          ['拉满', 'lāmǎn', 'maksimal / mentok penuh', 'maxed out', 'Slang', 'Secara harfiah "ditarik sampai penuh" — setara dengan "100/10".'],
        ],
      },
      {
        speaker: 'Vlogger',
        zh: '随便一拍都超级出片，强烈推荐！',
        pinyin: 'Suíbiàn yì pāi dōu chāojí chūpiàn, qiángliè tuījiàn!',
        id: 'Foto asal jepret pun hasilnya super estetik, sangat direkomendasikan!',
        en: 'Even a casual snap turns out super photogenic, highly recommended!',
        tokens: [
          ['随便一拍', 'suíbiàn yì pāi', 'jepret asal-asalan saja', 'just a casual snap', 'HSK 3', 'Pola 随便一 + aksi = melakukan dengan santai tanpa ribet.'],
          ['超级', 'chāojí', 'super / banget', 'super / ultra', 'HSK 3', 'Penguat sifat lisan yang jauh lebih ekspresif dari 很.'],
          ['出片', 'chūpiàn', 'hasil fotonya bagus / fotogenik', 'photogenic / great shots', 'Slang', 'Kata wajib di Xiaohongshu untuk lokasi atau outfit yang bagus difoto.'],
          ['强烈推荐', 'qiángliè tuījiàn', 'sangat merekomendasikan', 'strongly recommend', 'HSK 4', 'Kalimat penutup klasik di akhir review produk atau kafe.'],
        ],
      },
    ],
  }),

  // 9. HSK 2–3: Minta Diskon Halus di Pasar Malam
  makeClip({
    id: 'clip-bargain-market',
    titleZh: '老板，能便宜一点吗？',
    titlePinyin: 'Lǎobǎn, néng piányi yìdiǎn ma?',
    titleId: 'Belanja & Minta Diskon di Pasar Malam',
    artist: 'Harian China · Belanja',
    tag: 'harian',
    tagLabel: 'Harian',
    level: 'HSK 2–3',
    beginnerFriendly: true,
    sceneBadge: 'Pasar Malam · HSK 2–3',
    locationLabel: 'Pasar Malam',
    blurbId: 'Cara sopan menawar harga dengan senyum agar langsung dikasih potongan oleh penjual.',
    lines: [
      {
        speaker: 'Pembeli',
        zh: '老板，这件外套怎么卖？',
        pinyin: 'Lǎobǎn, zhè jiàn wàitào zěnme mài?',
        id: 'Bos, jaket yang ini dijual berapa?',
        en: 'Boss, how much is this jacket?',
        tokens: [
          ['老板', 'lǎobǎn', 'bos / pemilik toko', 'boss / shop owner', 'HSK 3', 'Panggilan akrab untuk penjual di pasar, warung, dan kafe kecil.'],
          ['这件', 'zhè jiàn', 'potong/helai ini', 'this piece (clothing)', 'HSK 2', '件 adalah kata satuan untuk baju dan jaket.'],
          ['外套', 'wàitào', 'jaket / luaran', 'jacket / coat', 'HSK 3', '外 (luar) + 套 (lapisan).'],
          ['怎么卖', 'zěnme mài', 'dijual berapa / gimana harganya', 'how much is it sold for', 'HSK 2', 'Jauh lebih natural dibanding 多少钱 saat di pasar lokal.'],
        ],
      },
      {
        speaker: 'Penjual',
        zh: '质量很好的，给你算一百八吧。',
        pinyin: 'Zhìliàng hěn hǎo de, gěi nǐ suàn yìbǎi bā ba.',
        id: 'Kualitasnya bagus banget, buat kamu kuhitung 180 aja deh.',
        en: 'The quality is great, I will charge you 180.',
        tokens: [
          ['质量', 'zhìliàng', 'kualitas', 'quality', 'HSK 4', 'Kata andalan penjual dan pembeli saat menilai barang.'],
          ['算', 'suàn', 'menghitung (harga)', 'count / charge', 'HSK 3', '给你算… = "aku kasih harga segini khusus buat kamu".'],
          ['一百八', 'yìbǎi bā', '180 (singkatan dari 一百八十)', '180', 'HSK 2', 'Di lisan China, angka puluhan di belakang ratusan sering disingkat.'],
        ],
      },
      {
        speaker: 'Pembeli',
        zh: '太贵了，诚心想买，一百五可以吗？',
        pinyin: 'Tài guì le, chéngxīn xiǎng mǎi, yìbǎi wǔ kěyǐ ma?',
        id: 'Mahal banget, aku beneran serius mau beli, 150 boleh ya?',
        en: 'Too expensive, I genuinely want to buy it — is 150 okay?',
        tokens: [
          ['太贵了', 'tài guì le', 'terlalu mahal', 'too expensive', 'HSK 2', 'Pola 太 + sifat + 了 untuk ekspresi kaget/menawar.'],
          ['诚心', 'chéngxīn', 'sungguh-sungguh / serius', 'sincerely / genuinely', 'HSK 5', 'Trik tawar-menawar jitu: bilang 诚心想买 bikin penjual cepat luluh.'],
          ['可以吗', 'kěyǐ ma', 'bolehkah / bisa?', 'is it okay?', 'HSK 1', 'Penutup sopan setelah menyebut angka tawaranmu.'],
        ],
      },
    ],
  }),

  // 10. HSK 3–4: Beli Obat Flu di Apotek China
  makeClip({
    id: 'clip-hospital-pharmacy',
    titleZh: '有点发烧，推荐什么药？',
    titlePinyin: 'Yǒudiǎn fāshāo, tuījiàn shénme yào?',
    titleId: 'Beli Obat & Jelaskan Gejala di Apotek China',
    artist: 'Harian China · Kesehatan',
    tag: 'harian',
    tagLabel: 'Kesehatan',
    level: 'HSK 3–4',
    beginnerFriendly: false,
    sceneBadge: 'Apotek · HSK 3–4',
    locationLabel: 'Apotek Lokal',
    blurbId: 'Kosakata darurat yang sangat berguna saat tinggal di China: demam, sakit tenggorokan, dosis obat.',
    lines: [
      {
        speaker: 'Pembeli',
        zh: '你好，我昨天着凉了，喉咙有点痛。',
        pinyin: 'Nǐ hǎo, wǒ zuótiān zháoliáng le, hóulóng yǒudiǎn tòng.',
        id: 'Halo, kemarin saya masuk angin, tenggorokan agak sakit.',
        en: 'Hi, I caught a chill yesterday and my throat is a bit sore.',
        tokens: [
          ['着凉', 'zháoliáng', 'masuk angin / kedinginan', 'catch a cold/chill', 'HSK 4', 'Polyphone! 着 di sini dibaca zháo (terkena), bukan zhe.'],
          ['喉咙', 'hóulóng', 'tenggorokan', 'throat', 'HSK 4', 'Sama seringnya dengan 嗓子 (sǎngzi) dalam percakapan harian.'],
          ['有点', 'yǒudiǎn', 'agak / sedikit (keluhan)', 'a little bit', 'HSK 2', 'Selalu dipakai sebelum kata sifat bernuansa kurang enak.'],
          ['痛', 'tòng', 'sakit / nyeri', 'hurt / sore', 'HSK 3', 'Misalnya 头痛 (sakit kepala), 肚子痛 (sakit perut).'],
        ],
      },
      {
        speaker: 'Apoteker',
        zh: '有没有发烧或者咳嗽？',
        pinyin: 'Yǒu méiyǒu fāshāo huòzhě késou?',
        id: 'Ada demam atau batuk nggak?',
        en: 'Do you have a fever or a cough?',
        tokens: [
          ['发烧', 'fāshāo', 'demam', 'have a fever', 'HSK 3', 'Gejala pertama yang selalu ditanya apoteker.'],
          ['或者', 'huòzhě', 'atau (dalam pernyataan/tanya terbuka)', 'or', 'HSK 3', 'Menghubungkan dua kemungkinan gejala.'],
          ['咳嗽', 'késou', 'batuk', 'cough', 'HSK 4', 'Perhatikan nada ringan pada suku kata kedua: késou.'],
        ],
      },
      {
        speaker: 'Apoteker',
        zh: '这款感冒药饭后吃，一天三次，多喝温水。',
        pinyin: 'Zhè kuǎn gǎnmàoyào fànhòu chī, yì tiān sān cì, duō hē wēnshuǐ.',
        id: 'Obat flu ini diminum sesudah makan, sehari 3 kali, perbanyak minum air hangat.',
        en: 'Take this cold medicine after meals, three times a day, and drink plenty of warm water.',
        tokens: [
          ['感冒药', 'gǎnmàoyào', 'obat flu', 'cold medicine', 'HSK 3', '感冒 (flu) + 药 (obat).'],
          ['饭后', 'fànhòu', 'sesudah makan', 'after meals', 'HSK 3', 'Lawan katanya 饭前 (fànqián, sebelum makan).'],
          ['温水', 'wēnshuǐ', 'air hangat', 'warm water', 'HSK 3', '多喝热水/温水 adalah resep cinta klasik khas China.'],
        ],
      },
    ],
  }),

  // 11. HSK 3–4: Balas WeChat Kerja Singkat & Sopan
  makeClip({
    id: 'clip-wechat-followup',
    titleZh: '收到，我马上确认一下！',
    titlePinyin: 'Shōudào, wǒ mǎshàng quèrèn yíxià!',
    titleId: 'Etika & Frasa Emas WeChat Kerja di China',
    artist: 'Kantor China · WeChat',
    tag: 'kerja',
    tagLabel: 'Kerja',
    level: 'HSK 3–4',
    beginnerFriendly: false,
    sceneBadge: 'WeChat Kerja · HSK 3–4',
    locationLabel: 'Grup Proyek',
    blurbId: 'Frasa profesional yang membuat balasan WeChat kerjamu terdengar gesit, sopan, dan native.',
    lines: [
      {
        speaker: 'Rekan',
        zh: '麻烦帮忙看一下最新的报价单，下午三点前要发客户。',
        pinyin: 'Máfan bāngmáng kàn yíxià zuìxīn de bàojiàdān, xiàwǔ sān diǎn qián yào fā kèhù.',
        id: 'Tolong bantu cek penawaran harga terbaru, sebelum jam 3 sore harus dikirim ke klien.',
        en: 'Please help review the latest quotation; we need to send it to the client before 3 PM.',
        tokens: [
          ['最新', 'zuìxīn', 'terbaru', 'latest / newest', 'HSK 3', 'Sangat sering muncul untuk versi dokumen/file.'],
          ['报价单', 'bàojiàdān', 'daftar penawaran harga (quotation)', 'quotation sheet', 'HSK 4', '报 (lapor) + 价 (harga) + 单 (lembar).'],
          ['客户', 'kèhù', 'klien / pelanggan', 'client / customer', 'HSK 4', 'Kata paling sering muncul di dunia sales & bisnis China.'],
        ],
      },
      {
        speaker: 'Kamu',
        zh: '收到！我马上核对细节，两点半前发你。',
        pinyin: 'Shōudào! Wǒ mǎshàng héduì xìjié, liǎng diǎn bàn qián fā nǐ.',
        id: 'Diterima! Aku langsung cek detailnya, sebelum jam 2:30 kukirim ke kamu.',
        en: 'Received! I will verify the details right away and send it to you before 2:30.',
        tokens: [
          ['收到', 'shōudào', 'diterima / noted (balasan wajib WeChat kerja)', 'received / noted', 'HSK 3', 'Aturan emas kantor China: selalu balas 收到 secepatnya!'],
          ['马上', 'mǎshàng', 'segera / langsung sekarang', 'immediately / right away', 'HSK 3', 'Memberi rasa tenang bahwa tugas langsung dikerjakan.'],
          ['核对', 'héduì', 'memverifikasi / mengecek ulang', 'verify / cross-check', 'HSK 5', 'Lebih profesional dari sekadar 看一下 saat mengecek angka/kontrak.'],
          ['细节', 'xìjié', 'detail / rincian', 'details', 'HSK 4', 'Menunjukkan ketelitian kerja.'],
        ],
      },
      {
        speaker: 'Rekan',
        zh: '太靠谱了，有不清楚的地方随时叫我。',
        pinyin: 'Tài kàopǔ le, yǒu bù qīngchu de dìfang suíshí jiào wǒ.',
        id: 'Keren / bisa diandalkan banget, kalau ada yang kurang jelas panggil aku kapan saja.',
        en: 'So reliable! Ping me anytime if anything is unclear.',
        tokens: [
          ['靠谱', 'kàopǔ', 'bisa diandalkan / kredibel', 'reliable / solid', 'Slang', 'Pujian tertinggi di tempat kerja China!'],
          ['不清楚', 'bù qīngchu', 'tidak / kurang jelas', 'unclear', 'HSK 3', 'Cara halus menanyakan bagian yang membingungkan.'],
          ['随时', 'suíshí', 'kapan saja', 'anytime', 'HSK 4', 'Frasa standar profesional: 随时联系我 / 随时叫我.'],
        ],
      },
    ],
  }),

  // 12. HSK 3–4: Makan Hotpot Bareng Teman China
  makeClip({
    id: 'clip-hotpot-friends',
    titleZh: '鸳鸯锅，微辣就好！',
    titlePinyin: 'Yuānyangguō, wēilà jiù hǎo!',
    titleId: 'Makan Hotpot Bareng Teman China',
    artist: 'Kuliner China · Sosial',
    tag: 'kuliner',
    tagLabel: 'Kuliner',
    level: 'HSK 3–4',
    beginnerFriendly: false,
    sceneBadge: 'Hotpot · HSK 3–4',
    locationLabel: 'Restoran Hotpot',
    blurbId: 'Semua istilah wajib saat nongkrong hotpot: panci dua kuah, pedas ringan, dan celup daging.',
    lines: [
      {
        speaker: 'Teman',
        zh: '你能吃辣吗？要不点个鸳鸯锅吧！',
        pinyin: 'Nǐ néng chī là ma? Yàobù diǎn ge yuānyangguō ba!',
        id: 'Kamu bisa makan pedas? Gimana kalau pesan panci dua kuah aja!',
        en: 'Can you handle spicy food? How about ordering a split pot!',
        tokens: [
          ['吃辣', 'chī là', 'makan pedas', 'eat spicy food', 'HSK 3', 'Pertanyaan pembuka wajib saat makan bareng teman China.'],
          ['要不', 'yàobù', 'gimana kalau / sebaiknya', 'how about / why not', 'HSK 3', 'Mengajukan saran kompromi secara santai.'],
          ['鸳鸯锅', 'yuānyangguō', 'panci hotpot dua kuah (pedas & bening)', 'half-and-half hotpot', 'HSK 4', 'Penyelamat kalau di meja ada yang suka pedas dan ada yang tidak!'],
        ],
      },
      {
        speaker: 'Kamu',
        zh: '微辣没问题，肥牛和虾滑一定要点！',
        pinyin: 'Wēilà méi wèntí, féiniú hé xiāhuá yídìng yào diǎn!',
        id: 'Pedas ringan nggak masalah, irisan daging sapi & pasta udang wajib pesan!',
        en: 'Mild spicy is fine, and we definitely have to order sliced beef and shrimp paste!',
        tokens: [
          ['微辣', 'wēilà', 'pedas ringan', 'mildly spicy', 'HSK 3', 'Urutan pedas di China: 不辣 → 微辣 → 中辣 → 特辣.'],
          ['肥牛', 'féiniú', 'irisan daging sapi berlemak tipis', 'sliced marbled beef', 'HSK 4', 'Menu paling populer di semua restoran hotpot.'],
          ['虾滑', 'xiāhuá', 'pasta / bakso udang lembut', 'shrimp paste', 'HSK 4', 'Wajib dicoba kalau makan Haidilao!'],
          ['一定要', 'yídìng yào', 'pasti / wajib harus', 'definitely must', 'HSK 3', 'Menunjukkan antusiasme kuat.'],
        ],
      },
      {
        speaker: 'Teman',
        zh: '水开了，毛肚涮十秒就可以吃了。',
        pinyin: 'Shuǐ kāi le, máodǔ shuàn shí miǎo jiù kěyǐ chī le.',
        id: 'Kuahnya sudah mendidih, babat dicelup 10 detik saja sudah bisa dimakan.',
        en: 'The broth is boiling; swish the tripe for 10 seconds and it is ready.',
        tokens: [
          ['水开了', 'shuǐ kāi le', 'air / kuahnya sudah mendidih', 'water is boiling', 'HSK 3', 'Di konteks memasak, 开 berarti mendidih!'],
          ['涮', 'shuàn', 'mencelup cepat di kuah hotpot', 'swish-cook in hotpot', 'HSK 5', 'Kata kerja khusus untuk memasak di hotpot (涮火锅).'],
          ['十秒', 'shí miǎo', 'sepuluh detik', 'ten seconds', 'HSK 3', 'Aturan klasik hotpot biar tekstur tetap renyah.'],
        ],
      },
    ],
  }),

  // 13. HSK 3–4: Vlog Gym Xiaohongshu
  makeClip({
    id: 'clip-xhs-fitness',
    titleZh: '坚持早起锻炼一个月的变化',
    titlePinyin: 'Jiānchí zǎoqǐ duànliàn yí ge yuè de biànhuà',
    titleId: 'Vlog Gym XHS: Perubahan Sebulan Rutin Olahraga Pagi',
    artist: 'Vlog Fitness · Xiaohongshu',
    tag: 'gaul',
    tagLabel: 'Fitness',
    level: 'HSK 3–4',
    beginnerFriendly: false,
    sceneBadge: 'Vlog Fitness · HSK 3–4',
    locationLabel: 'Gym Pagi',
    blurbId: 'Cocok banget untuk konten gym & disiplin harian: konsisten, energi, dan kebiasaan baik.',
    lines: [
      {
        speaker: 'Kreator',
        zh: '很多人问我怎么能一直坚持去健身房。',
        pinyin: 'Hěn duō rén wèn wǒ zěnme néng yìzhí jiānchí qù jiànshēnfáng.',
        id: 'Banyak orang tanya bagaimana aku bisa terus konsisten pergi ke gym.',
        en: 'Many people ask how I keep consistently going to the gym.',
        tokens: [
          ['一直', 'yìzhí', 'terus-menerus / selalu', 'continuously / all along', 'HSK 3', 'Menekankan konsistensi tanpa putus.'],
          ['坚持', 'jiānchí', 'bertahan / konsisten', 'persist / stick to', 'HSK 4', 'Kata inti untuk disiplin belajar, olahraga, dan kerja.'],
          ['健身房', 'jiànshēnfáng', 'gym / pusat kebugaran', 'gym', 'HSK 3', '健身 (fitness) + 房 (ruangan).'],
        ],
      },
      {
        speaker: 'Kreator',
        zh: '秘诀很简单：别等有动力，先换上运动鞋出门。',
        pinyin: 'Mìjué hěn jiǎndān: bié děng yǒu dònglì, xiān huàn shàng yùndòngxié chūmén.',
        id: 'Rahasianya sederhana: jangan tunggu termotivasi, pakai sepatu olahraga dulu lalu keluar rumah.',
        en: 'The secret is simple: do not wait for motivation, just put on sneakers and head out.',
        tokens: [
          ['秘诀', 'mìjué', 'rahasia / kunci sukses', 'secret / trick', 'HSK 5', 'Sering dipakai di judul video tips Xiaohongshu & YouTube.'],
          ['动力', 'dònglì', 'motivasi / dorongan', 'motivation / drive', 'HSK 4', '动 (gerak) + 力 (tenaga).'],
          ['换上', 'huàn shàng', 'berganti memakai', 'change into / put on', 'HSK 3', '换 (ganti) + 上 (terpasang di badan).'],
          ['出门', 'chūmén', 'keluar rumah', 'head out / leave home', 'HSK 2', 'Langkah paling berat sebelum mulai latihan!'],
        ],
      },
      {
        speaker: 'Kreator',
        zh: '哪怕每天只练三十分钟，整个人的状态都会完全不一样。',
        pinyin: 'Nǎpà měitiān zhǐ liàn sānshí fēnzhōng, zhěnggè rén de zhuàngtài dōu huì wánquán bù yíyàng.',
        id: 'Walaupun tiap hari cuma latihan 30 menit, kondisi tubuh dan pikiran bakal beda banget.',
        en: 'Even if you only work out 30 minutes a day, your whole state feels completely different.',
        tokens: [
          ['哪怕', 'nǎpà', 'meskipun / walaupun hanya', 'even if', 'HSK 5', 'Sering diikuti 都 untuk menekankan hasil besar dari usaha kecil.'],
          ['状态', 'zhuàngtài', 'kondisi / mood & energi', 'state / condition', 'HSK 4', 'Kata favorit anak muda China untuk menggambarkan energi & fokus.'],
          ['完全', 'wánquán', 'sepenuhnya / sama sekali', 'completely', 'HSK 4', 'Memperkuat kontras perubahan positif.'],
        ],
      },
    ],
  }),

  // 14. HSK 4–5: Standup & Sync Tim Magang China
  makeClip({
    id: 'clip-office-standup',
    titleZh: '我先同步一下今天的进度',
    titlePinyin: 'Wǒ xiān tóngbù yíxià jīntiān de jìndù',
    titleId: 'Update Progres & Sync Tim di Kantor China',
    artist: 'Kantor China · Magang',
    tag: 'kerja',
    tagLabel: 'Kerja',
    level: 'HSK 4–5',
    beginnerFriendly: false,
    sceneBadge: 'Rapat Tim · HSK 4–5',
    locationLabel: 'Kantor Hangzhou',
    blurbId: 'Kosakata meeting modern perusahaan teknologi China: 同步 (sync), 进度 (progres), 落地 (eksekusi).',
    lines: [
      {
        speaker: 'Kamu',
        zh: '大家好，我先快速同步一下今天的项目进度。',
        pinyin: 'Dàjiā hǎo, wǒ xiān kuàisù tóngbù yíxià jīntiān de xiàngmù jìndù.',
        id: 'Halo semua, aku mau cepat sync dulu progres proyek hari ini.',
        en: 'Hi everyone, let me quickly sync today’s project progress first.',
        tokens: [
          ['同步', 'tóngbù', 'menyelaraskan / update (sync)', 'sync / align', 'HSK 5', 'Kata paling sering muncul di rapat perusahaan teknologi China.'],
          ['项目', 'xiàngmù', 'proyek', 'project', 'HSK 4', 'Dipakai untuk proyek klien, produk, maupun riset.'],
          ['进度', 'jìndù', 'progres / perkembangan', 'progress', 'HSK 4', '进 (maju) + 度 (tingkat).'],
        ],
      },
      {
        speaker: 'Kamu',
        zh: '客户资料已经整理完毕，下午准备安排线上演示。',
        pinyin: 'Kèhù zīliào yǐjīng zhěnglǐ wánbì, xiàwǔ zhǔnbèi ānpái xiànshàng yǎnshì.',
        id: 'Materi klien sudah selesai dirapikan, sore ini siap menjadwalkan demo online.',
        en: 'The client materials are all organized, and we plan to schedule an online demo this afternoon.',
        tokens: [
          ['资料', 'zīliào', 'materi / dokumen / data', 'materials / documents', 'HSK 4', 'Mencakup deck PPT, brosur, dan spesifikasi teknis.'],
          ['整理', 'zhěnglǐ', 'merapikan / menyusun', 'organize / sort out', 'HSK 4', 'Sangat sering dipakai di kantor maupun kehidupan sehari-hari.'],
          ['安排', 'ānpái', 'mengatur / menjadwalkan', 'arrange / schedule', 'HSK 4', 'Kata serbaguna untuk meeting, perjalanan dinas, dan tugas.'],
          ['演示', 'yǎnshì', 'demo / demonstrasi produk', 'demo / demonstrate', 'HSK 5', 'Versi Mandarin native untuk "product demo".'],
        ],
      },
      {
        speaker: 'Lead',
        zh: '效率很高！重点盯一下交付周期，有问题随时拉群沟通。',
        pinyin: 'Xiàolǜ hěn gāo! Zhòngdiǎn dīng yíxià jiāofù zhōuqī, yǒu wèntí suíshí lāqún gōutōng.',
        id: 'Efisien banget! Fokus pantau timeline pengiriman, kalau ada kendala langsung bikin grup buat koordinasi.',
        en: 'Very efficient! Keep a close eye on the delivery cycle, and spin up a group chat anytime if issues come up.',
        tokens: [
          ['效率', 'xiàolǜ', 'efisiensi / kecepatan kerja', 'efficiency', 'HSK 4', 'Pujian penting di budaya kerja cepat China.'],
          ['交付周期', 'jiāofù zhōuqī', 'siklus / lead time pengiriman', 'delivery cycle / lead time', 'HSK 5', 'Istilah kunci di proyek B2B & otomasi industri.'],
          ['拉群', 'lāqún', 'membuat grup WeChat kerja', 'create a WeChat group', 'Slang', 'Kebiasaan khas bisnis China: begitu proyek jalan langsung 拉群!'],
          ['沟通', 'gōutōng', 'berkomunikasi / koordinasi', 'communicate', 'HSK 4', 'Lebih profesional daripada 聊天 (ngobrol santai).'],
        ],
      },
    ],
  }),

  // 15. HSK 4–5: Ngobrol dengan Klien & Jadwalkan Demo
  makeClip({
    id: 'clip-client-pitch',
    titleZh: '我们可以先看现场需求',
    titlePinyin: 'Wǒmen kěyǐ xiān kàn xiànchǎng xūqiú',
    titleId: 'Diskusi Solusi & Survei Lapangan dengan Klien',
    artist: 'Bisnis & Sales · B2B',
    tag: 'kerja',
    tagLabel: 'Bisnis',
    level: 'HSK 4–5',
    beginnerFriendly: false,
    sceneBadge: 'Diskusi Klien · HSK 4–5',
    locationLabel: 'Ruang Meeting',
    blurbId: 'Pola konsultatif yang elegan: dengarkan kebutuhan lapangan klien dulu sebelum bicara harga.',
    lines: [
      {
        speaker: 'BD',
        zh: '王总您好，方便先了解一下你们仓库目前的痛点吗？',
        pinyin: 'Wáng zǒng nínhǎo, fāngbiàn xiān liǎojiě yíxià nǐmen cāngkù mùqián de tòngdiǎn ma?',
        id: 'Halo Pak Wang, boleh kami pahami dulu kendala utama gudang Anda saat ini?',
        en: 'Hello Mr. Wang, may we first understand your warehouse’s current pain points?',
        tokens: [
          ['王总', 'Wáng zǒng', 'Pak Wang (Direktur/GM)', 'Director Wang', 'HSK 4', 'Marga + 总 adalah sapaan hormat standar untuk pimpinan klien di China.'],
          ['仓库', 'cāngkù', 'gudang', 'warehouse', 'HSK 4', 'Istilah inti logistik dan manufaktur.'],
          ['目前', 'mùqián', 'saat ini / sekarang ini', 'currently / at present', 'HSK 4', 'Lebih formal dan tajam dibanding 现在.'],
          ['痛点', 'tòngdiǎn', 'pain point / masalah utama', 'pain point', 'HSK 5', 'Istilah bisnis wajib untuk menggali kebutuhan nyata klien.'],
        ],
      },
      {
        speaker: 'Klien',
        zh: '主要是人工成本高，而且高峰期出货容易出错。',
        pinyin: 'Zhǔyào shì réngōng chéngběn gāo, érqiě gāofēngqī chūhuò róngyì chūcuò.',
        id: 'Utamanya biaya tenaga kerja tinggi, dan saat jam sibuk pengiriman sering salah.',
        en: 'Mainly high labor costs, and shipping errors happen easily during peak season.',
        tokens: [
          ['人工成本', 'réngōng chéngběn', 'biaya tenaga kerja', 'labor cost', 'HSK 5', 'Alasan nomor satu pabrik beralih ke otomasi.'],
          ['高峰期', 'gāofēngqī', 'masa puncak / peak season', 'peak period', 'HSK 5', '高 (tinggi) + 峰 (puncak) + 期 (periode).'],
          ['出货', 'chūhuò', 'pengiriman barang keluar', 'outbound shipping', 'HSK 4', 'Proses mengirim pesanan dari gudang.'],
          ['出错', 'chūcuò', 'terjadi kesalahan / error', 'make mistakes', 'HSK 4', '出 (muncul) + 错 (salah).'],
        ],
      },
      {
        speaker: 'BD',
        zh: '明白，我们安排工程师做一次免费评估，再给您定制方案。',
        pinyin: 'Míngbai, wǒmen ānpái gōngchéngshī zuò yí cì miǎnfèi pínggū, zài gěi nín dìngzhì fāng’àn.',
        id: 'Paham, kami atur engineer untuk asesmen gratis dulu, baru susun solusi khusus untuk Anda.',
        en: 'Understood, we will arrange an engineer for a free assessment, then tailor a proposal for you.',
        tokens: [
          ['工程师', 'gōngchéngshī', 'insinyur / engineer', 'engineer', 'HSK 4', 'Membangun kepercayaan teknis saat pitching solusi.'],
          ['评估', 'pínggū', 'asesmen / evaluasi', 'assessment / evaluation', 'HSK 5', 'Menunjukkan pendekatan berbasis data, bukan asal jualan.'],
          ['定制方案', 'dìngzhì fāng’àn', 'solusi / proposal yang disesuaikan', 'tailored solution', 'HSK 5', '定制 (kustomisasi) + 方案 (skema solusi).'],
        ],
      },
    ],
  }),

  // 16. HSK 4–5 / Slang: Bahasa Gaul Xiaohongshu 2026
  makeClip({
    id: 'clip-china-slang-2026',
    titleZh: '情绪价值、搭子、松弛感',
    titlePinyin: 'Qíngxù jiàzhí, dāzi, sōngchígǎn',
    titleId: '3 Bahasa Gaul Xiaohongshu Paling Sering Dipakai',
    artist: 'Budaya Pop · Xiaohongshu',
    tag: 'gaul',
    tagLabel: 'Gaul XHS',
    level: 'HSK 4–5',
    beginnerFriendly: false,
    sceneBadge: 'Gaul China · HSK 4–5',
    locationLabel: 'Tren Xiaohongshu',
    blurbId: 'Tiga ekspresi wajib biar langsung nyambung baca komentar Xiaohongshu & ngobrol sama anak muda China.',
    lines: [
      {
        speaker: 'Host',
        zh: '现在在小红书上，有三个词你每天肯定会刷到。',
        pinyin: 'Xiànzài zài Xiǎohóngshū shàng, yǒu sān ge cí nǐ měitiān kěndìng huì shuādào.',
        id: 'Sekarang di Xiaohongshu, ada 3 kata yang pasti kamu temui tiap hari saat scrolling.',
        en: 'Right now on Xiaohongshu, there are three words you will definitely scroll past daily.',
        tokens: [
          ['小红书', 'Xiǎohóngshū', 'Xiaohongshu (RedNote)', 'Xiaohongshu', 'Slang', 'Platform gaya hidup, review, dan tren terbesar di China.'],
          ['肯定', 'kěndìng', 'pasti / tentu saja', 'definitely / certainly', 'HSK 4', 'Menegaskan keyakinan tinggi.'],
          ['刷到', 'shuādào', 'ketemu saat scroll feed', 'scroll across / see on feed', 'Slang', '刷 (scroll) + 到 (ketemu).'],
        ],
      },
      {
        speaker: 'Host',
        zh: '第一个是搭子，比如饭搭子、健身搭子，主打轻松陪伴。',
        pinyin: 'Dì yī ge shì dāzi, bǐrú fàndāzi, jiànshēn dāzi, zhǔdǎ qīngsōng péibàn.',
        id: 'Yang pertama adalah "dazi" (partner aktivitas), misal partner makan atau gym, fokusnya ditemani tanpa ribet.',
        en: 'First is "dazi" (activity buddy), like a meal buddy or gym buddy — all about low-pressure company.',
        tokens: [
          ['搭子', 'dāzi', 'partner khusus satu aktivitas', 'activity buddy', 'Slang', 'Tren sosial Gen-Z China: teman khusus makan/olahraga/travel tanpa beban sosial.'],
          ['主打', 'zhǔdǎ', 'fokus utama / mengusung konsep', 'focus on / all about', 'Slang', 'Dipakai sangat sering di review dan obrolan kasual.'],
          ['轻松', 'qīngsōng', 'santai / ringan', 'relaxed / effortless', 'HSK 4', 'Nuansa tanpa tekanan.'],
          ['陪伴', 'péibàn', 'menemani / kebersamaan', 'companionship', 'HSK 5', 'Lebih hangat dan mendalam daripada 陪.'],
        ],
      },
      {
        speaker: 'Host',
        zh: '另外两个是情绪价值和松弛感，代表让人舒服、不内耗的相处方式。',
        pinyin: 'Lìngwài liǎng ge shì qíngxù jiàzhí hé sōngchígǎn, dàibiǎo ràng rén shūfu, bù nèihào de xiāngchǔ fāngshì.',
        id: 'Dua lainnya adalah "nilai emosional" dan "vibe santai elegan", menggambarkan cara bergaul yang bikin nyaman dan bebas overthinking.',
        en: 'The other two are emotional value and effortless ease — representing comfortable, burnout-free connection.',
        tokens: [
          ['情绪价值', 'qíngxù jiàzhí', 'nilai emosional (bikin nyaman & dihargai)', 'emotional value', 'Slang', 'Sering dipakai saat membahas hubungan pasangan, persahabatan, dan layanan pelanggan.'],
          ['松弛感', 'sōngchígǎn', 'ketenangan / santai percaya diri (effortless ease)', 'effortless relaxed vibe', 'Slang', 'Pujian tertinggi untuk sikap yang tenang dan tidak panikan.'],
          ['内耗', 'nèihào', 'overthinking / menguras energi batin sendiri', 'internal mental drain / overthinking', 'Slang', '不内耗 = tidak menyiksa diri dengan pikiran berlebih.'],
          ['相处', 'xiāngchǔ', 'bergaul / berinteraksi bersama', 'get along with', 'HSK 5', 'Sangat sering muncul di topik hubungan & kerja tim.'],
        ],
      },
    ],
  }),

  // 17. HSK 5–6: Cuplikan Podcast — Seni Mengatur Energi
  makeClip({
    id: 'clip-podcast-mindset',
    titleZh: '管理精力，比管理时间更重要',
    titlePinyin: 'Guǎnlǐ jīnglì, bǐ guǎnlǐ shíjiān gèng zhòngyào',
    titleId: 'Podcast China: Mengelola Energi Lebih Penting dari Waktu',
    artist: 'Podcast · Pengembangan Diri',
    tag: 'santai',
    tagLabel: 'Podcast',
    level: 'HSK 5–6',
    beginnerFriendly: false,
    sceneBadge: 'Podcast · HSK 5–6',
    locationLabel: 'Cuplikan Audio',
    blurbId: 'Latih telinga HSK 5–6 dengan tempo tenang khas podcast China tentang fokus dan energi harian.',
    lines: [
      {
        speaker: 'Host',
        zh: '很多人觉得自己不够自律，其实只是把精力分散在了琐事上。',
        pinyin: 'Hěn duō rén juéde zìjǐ bú gòu zìlǜ, qíshí zhǐshì bǎ jīnglì fēnsàn zài le suǒshì shàng.',
        id: 'Banyak orang merasa dirinya kurang disiplin, padahal cuma energinya terpecah ke hal-hal sepele.',
        en: 'Many people think they lack self-discipline, when actually their energy is scattered on trivial things.',
        tokens: [
          ['自律', 'zìlǜ', 'disiplin diri', 'self-discipline', 'HSK 5', '自 (diri) + 律 (aturan).'],
          ['精力', 'jīnglì', 'energi mental & fisik', 'energy / vigor', 'HSK 5', 'Beda dengan 体力 (tenaga fisik saja); 精力 mencakup daya fokus otak.'],
          ['分散', 'fēnsàn', 'terpecah / tersebar', 'scatter / disperse', 'HSK 5', 'Sering dipakai bersama 注意力 (perhatian) atau 精力.'],
          ['琐事', 'suǒshì', 'urusan kecil / remeh-temeh', 'trivial matters', 'HSK 6', 'Membuat kalimat terdengar ringkas dan tajam.'],
        ],
      },
      {
        speaker: 'Host',
        zh: '把每天最清醒的两个小时，留给真正能带来长期复利的事情。',
        pinyin: 'Bǎ měitiān zuì qīngxǐng de liǎng ge xiǎoshí, liú gěi zhēnzhèng néng dàilái chángqī fùlì de shìqing.',
        id: 'Sisakan 2 jam paling jernih setiap hari untuk hal yang benar-benar memberi efek majemuk jangka panjang.',
        en: 'Reserve your sharpest two hours each day for things that truly create long-term compounding.',
        tokens: [
          ['清醒', 'qīngxǐng', 'jernih / segar penuh kesadaran', 'clear-headed / sharp', 'HSK 5', 'Menggambarkan jam puncak fokus di pagi hari.'],
          ['留给', 'liú gěi', 'menyisakan untuk', 'reserve for / leave for', 'HSK 4', 'Pola elegan: 把 A 留给 B.'],
          ['长期', 'chángqī', 'jangka panjang', 'long-term', 'HSK 5', 'Lawan katanya 短期 (duǎnqī, jangka pendek).'],
          ['复利', 'fùlì', 'bunga majemuk / compounding', 'compounding effect', 'HSK 6', 'Konsep populer di podcast bisnis & pembelajaran China.'],
        ],
      },
      {
        speaker: 'Host',
        zh: '节奏慢一点没关系，只要方向对，每天进步百分之一就足够了。',
        pinyin: 'Jiézòu màn yìdiǎn méi guānxi, zhǐyào fāngxiàng duì, měitiān jìnbù bǎifēnzhī yī jiù zúgòu le.',
        id: 'Ritme agak pelan tidak apa-apa, asal arahnya benar, maju 1% tiap hari sudah cukup.',
        en: 'A slower pace is fine; as long as the direction is right, improving 1% daily is enough.',
        tokens: [
          ['节奏', 'jiézòu', 'ritme / tempo hidup', 'rhythm / pace', 'HSK 5', 'Dipakai untuk musik, video, maupun tempo kerja.'],
          ['方向', 'fāngxiàng', 'arah / tujuan', 'direction', 'HSK 4', '选择大于努力, 方向比速度重要.'],
          ['进步', 'jìnbù', 'berkembang / mengalami kemajuan', 'improve / progress', 'HSK 4', 'Kata penyemangat utama saat belajar bahasa.'],
          ['足够', 'zúgòu', 'cukup / memadai', 'sufficient / enough', 'HSK 5', 'Versi lebih berbobot daripada 够.'],
        ],
      },
    ],
  }),

  // 18. HSK 5–6: Wawancara Pendek — Tim Kecil & AI di China
  makeClip({
    id: 'clip-ai-founder-talk',
    titleZh: '小团队怎么用AI放大十倍产出？',
    titlePinyin: 'Xiǎo tuánduì zěnme yòng AI fàngdà shí bèi chǎnchū?',
    titleId: 'Wawancara Tech: Cara Tim Kecil Memakai AI di China',
    artist: 'Wawancara Tech · Hangzhou',
    tag: 'kerja',
    tagLabel: 'Tech & AI',
    level: 'HSK 5–6',
    beginnerFriendly: false,
    sceneBadge: 'Tech Talk · HSK 5–6',
    locationLabel: 'Studio Tech Hangzhou',
    blurbId: 'Kosakata ekosistem startup & AI China: 工作流 (workflow), 迭代 (iterasi), dan 闭环 (closed-loop).',
    lines: [
      {
        speaker: 'Founder',
        zh: '在AI时代，真正拉开差距的不是工具本身，而是你设计的工作流。',
        pinyin: 'Zài AI shídài, zhēnzhèng lākāi chājù de búshì gōngjù běnshēn, érshì nǐ shèjì de gōngzuòliú.',
        id: 'Di era AI, yang benar-benar menciptakan jarak keunggulan bukan alatnya sendiri, melainkan workflow yang kamu rancang.',
        en: 'In the AI era, what truly widens the gap is not the tool itself, but the workflow you design.',
        tokens: [
          ['时代', 'shídài', 'era / zaman', 'era / age', 'HSK 5', 'Frasa pembuka klasik wawancara teknologi.'],
          ['拉开差距', 'lākāi chājù', 'menciptakan jarak keunggulan / pembeda', 'widen the gap', 'HSK 5', 'Kolokasi bisnis yang sangat native dan kuat.'],
          ['工具', 'gōngjù', 'alat / perkakas', 'tool', 'HSK 4', 'Merujuk pada software atau model AI.'],
          ['工作流', 'gōngzuòliú', 'alur kerja (workflow)', 'workflow', 'HSK 5', 'Terjemahan persis yang dipakai semua tim produk China.'],
        ],
      },
      {
        speaker: 'Founder',
        zh: '把重复的环节交给系统自动化，人只需要聚焦在判断力和审美上。',
        pinyin: 'Bǎ chóngfù de huánjié jiāo gěi xìtǒng zìdònghuà, rén zhǐ xūyào jùjiāo zài pànduànlì hé shěnměi shàng.',
        id: 'Serahkan bagian yang berulang ke otomasi sistem, manusia cukup fokus pada daya nilai dan selera.',
        en: 'Hand repetitive steps to system automation; humans only need to focus on judgment and taste.',
        tokens: [
          ['环节', 'huánjié', 'tahapan / mata rantai proses', 'step / link in a process', 'HSK 5', 'Sangat sering dipakai di manufaktur & operasional.'],
          ['自动化', 'zìdònghuà', 'otomasi', 'automation', 'HSK 5', 'Kosakata inti robotika & AI.'],
          ['聚焦', 'jùjiāo', 'memfokuskan perhatian', 'focus tightly on', 'HSK 6', 'Secara harfiah berarti memfokuskan lensa.'],
          ['审美', 'shěnměi', 'selera estetika / taste', 'aesthetic taste', 'HSK 6', 'Kualitas paling mahal di era konten AI.'],
        ],
      },
      {
        speaker: 'Founder',
        zh: '小步快跑、快速迭代，把产品体验真正跑通闭环。',
        pinyin: 'Xiǎobù kuàipǎo, kuàisù diédài, bǎ chǎnpǐn tǐyàn zhēnzhèng pǎotōng bìhuán.',
        id: 'Langkah kecil tapi cepat, iterasi kilat, sampai pengalaman produk benar-benar jalan utuh dari hulu ke hilir.',
        en: 'Move in quick small steps, iterate rapidly, and close the loop on real product experience.',
        tokens: [
          ['迭代', 'diédài', 'iterasi / pembaruan cepat', 'iterate / iteration', 'HSK 6', 'Istilah paling ikonik di dunia startup China.'],
          ['体验', 'tǐyàn', 'pengalaman pengguna (UX)', 'experience', 'HSK 5', '用户体验 = user experience.'],
          ['闭环', 'bìhuán', 'siklus tertutup tuntas (closed-loop)', 'closed loop', 'HSK 6', '跑通闭环 = alur dari awal sampai akhir benar-benar terbukti bekerja.'],
        ],
      },
    ],
  }),
]
