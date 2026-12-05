/**
 * Yulu App Release Registry ("What's New" / Pembaruan Aplikasi).
 *
 * PERMANENT RULE (see RELEASE_NOTES_RULE.md):
 * Every time a user-facing feature or fix is deployed to `main`,
 * bump `LATEST_RELEASE_ID` and prepend a new release entry to `APP_RELEASES`
 * with human-friendly copy, exact `whereToFind`, and a valid 1-tap `route`.
 *
 * Pure TypeScript so Node's native test runner executes it directly.
 */

export type WhatsNewBadge = 'Baru' | 'Diperbaiki' | 'Lebih Cepat'
export type WhatsNewAccent = 'emerald' | 'teal' | 'amber' | 'rose'
export type WhatsNewIcon = 'music' | 'chart' | 'spark' | 'couple' | 'sound' | 'book'
export type WhatsNewAudience = 'all' | 'richie' | 'renita'
export type WhatsNewRoute =
  | 'songs'
  | 'progress'
  | 'learn'
  | 'couple'
  | 'scenes'
  | 'reflex'
  | 'review'
  | 'home'

export const VALID_WHATS_NEW_ROUTES: readonly WhatsNewRoute[] = [
  'songs',
  'progress',
  'learn',
  'couple',
  'scenes',
  'reflex',
  'review',
  'home',
] as const

export interface WhatsNewItem {
  id: string
  badge: WhatsNewBadge
  badgeEn: string
  title: string
  titleEn: string
  description: string
  descriptionEn: string
  whereToFind: string
  whereToFindEn: string
  actionLabel: string
  actionLabelEn: string
  route: WhatsNewRoute
  icon: WhatsNewIcon
  accent: WhatsNewAccent
  audience: WhatsNewAudience
}

export interface AppRelease {
  id: string
  versionShort: string
  versionLabel: string
  releasedAt: string
  headline: string
  headlineEn: string
  subheadline: string
  subheadlineEn: string
  items: readonly WhatsNewItem[]
}

export const LATEST_RELEASE_ID = '2026.12.05-v2.6'

export const APP_RELEASES: readonly AppRelease[] = [
  {
    id: '2026.12.05-v2.6',
    versionShort: 'v2.6',
    versionLabel: 'v2.6 · 5 Des 2026',
    releasedAt: '2026-12-05',
    headline: 'Belajar Tanpa Hambatan & Bebas Terjebak',
    headlineEn: "What's New in Yulu · Zero-Friction Learning",
    subheadline:
      'Masuk langsung ke materi HSK dalam 1 ketukan tanpa popup penghalang, auto-save diam-diam setiap kartu, dan semua jendela bisa ditutup dengan cepat.',
    subheadlineEn:
      'Jump straight into HSK study in one tap with zero blocking popups, silent auto-save on every card, and reliable exits on every modal.',
    items: [
      {
        id: 'zero-friction-entry',
        badge: 'Diperbaiki',
        badgeEn: 'Fixed',
        title: 'Bebas Popup Penghalang Saat Mulai Belajar',
        titleEn: 'Zero Blocking Popups on Launch',
        description:
          'Tidak ada lagi layar login, panduan, atau peringatan simpan yang tiba-tiba mengunci layar — langsung mulai belajar HSK dalam 1 ketukan.',
        descriptionEn:
          'No more sudden login, onboarding, or save popups locking the screen — jump straight into your HSK session in one tap.',
        whereToFind: 'Beranda -> Langsung Ketuk Mulai Sesi',
        whereToFindEn: 'Home -> Tap Start Session directly',
        actionLabel: 'Mulai Belajar',
        actionLabelEn: 'Start Learning',
        route: 'home',
        icon: 'spark',
        accent: 'emerald',
        audience: 'all',
      },
      {
        id: 'silent-autosave-pill',
        badge: 'Baru',
        badgeEn: 'New',
        title: 'Auto-Save Diam-Diam + Pill Sync di Header',
        titleEn: 'Silent Auto-Save + Header Sync Pill',
        description:
          'Setiap kartu dan latihan tersimpan otomatis di perangkat. Buka panel Simpan & Sinkron hanya ketika kamu ingin ekspor, impor, atau ganti profil.',
        descriptionEn:
          'Every card auto-saves quietly on your device. Open the Save & Sync panel only when you want to sync, export, import, or switch profiles.',
        whereToFind: 'Beranda -> Pill Tersimpan di pojok kanan atas',
        whereToFindEn: 'Home -> Saved pill in the top bar',
        actionLabel: 'Lihat Beranda',
        actionLabelEn: 'Open Home',
        route: 'home',
        icon: 'chart',
        accent: 'teal',
        audience: 'all',
      },
      {
        id: 'universal-escape-hatch',
        badge: 'Diperbaiki',
        badgeEn: 'Fixed',
        title: 'Tombol ×, Esc & Nanti Saja di Semua Modal',
        titleEn: '× Button, Esc & Later on Every Modal',
        description:
          'Setiap jendela dan lembar bawah kini punya tombol × jelas, bisa ditutup lewat latar gelap atau tombol Esc, dan tidak pernah terpotong di layar HP.',
        descriptionEn:
          'Every modal and bottom sheet now includes a clear × button, backdrop dismiss, Escape key support, and mobile-safe scrolling.',
        whereToFind: 'Seluruh modal di Beranda, Materi & Profil',
        whereToFindEn: 'All modals across Home, Materials & Profile',
        actionLabel: 'Buka Materi',
        actionLabelEn: 'Open Materials',
        route: 'learn',
        icon: 'book',
        accent: 'amber',
        audience: 'all',
      },
    ],
  },
  {
    id: '2026.12.02-v2.5',
    versionShort: 'v2.5',
    versionLabel: 'v2.5 · 2 Des 2026',
    releasedAt: '2026-12-02',
    headline: 'Tonton & Serap Hadir di Yulu',
    headlineEn: "What's New in Yulu · Immersion Lab",
    subheadline:
      'Belajar Mandarin langsung dari YouTube, Xiaohongshu, 18 klip harian China tanpa VPN, dan lagu pilihan — ketuk kata mana saja untuk simpan ke FSRS.',
    subheadlineEn:
      'Learn real Mandarin from YouTube, Xiaohongshu, 18 VPN-free daily China clips, and songs — tap any word to save straight to FSRS.',
    items: [
      {
        id: 'immersion-import-video',
        badge: 'Baru',
        badgeEn: 'New',
        title: 'Impor YouTube, Xiaohongshu & Klip MP4',
        titleEn: 'Import YouTube, Xiaohongshu & MP4 Clips',
        description:
          'Tempel link YouTube/Shorts, teks share 小红书, atau unggah klip MP4 pendek — langsung jadi transkrip kata per kata lengkap dengan Pinyin, arti & tag HSK.',
        descriptionEn:
          'Paste a YouTube/Shorts link, messy Xiaohongshu share text, or upload a short MP4 clip for instant word-by-word Pinyin, meanings & HSK tags.',
        whereToFind: 'Beranda -> Tonton & Serap -> + Belajar dari Link / Video',
        whereToFindEn: 'Home -> Immersion Lab -> + Learn from Link / Video',
        actionLabel: 'Coba Sekarang',
        actionLabelEn: 'Try Now',
        route: 'songs',
        icon: 'spark',
        accent: 'emerald',
        audience: 'all',
      },
      {
        id: 'immersion-18-clips-novpn',
        badge: 'Baru',
        badgeEn: 'New',
        title: '18 Klip Harian China HSK 1–6 (Tanpa VPN)',
        titleEn: '18 Daily China Clips HSK 1–6 (VPN-Free)',
        description:
          'Latih percakapan nyata di China — pesan milk tea, Didi, waimai, WeChat kantor, hingga bahasa gaul 小红书 — diputar mulus dengan suara jernih lokal tanpa VPN.',
        descriptionEn:
          'Practice real daily China dialogues — milk tea, Didi, delivery, office WeChat & Xiaohongshu slang — with crisp local clear-speech audio.',
        whereToFind: 'Beranda -> Tonton & Serap -> Tab Untuk Kamu',
        whereToFindEn: 'Home -> Immersion Lab -> For You Tab',
        actionLabel: 'Tonton',
        actionLabelEn: 'Watch',
        route: 'songs',
        icon: 'sound',
        accent: 'teal',
        audience: 'all',
      },
      {
        id: 'immersion-word-popover-fsrs',
        badge: 'Baru',
        badgeEn: 'New',
        title: 'Highlight Kata Real-Time + Kartu Kata & Goresan',
        titleEn: 'Real-Time Word Highlight + Stroke Order Popover',
        description:
          'Transkrip kertas hangat bergerak kata per kata mengikuti video; ketuk kata apa saja untuk cek HSK, catatan konteks, animasi urutan goresan & simpan 1-ketuk ke FSRS.',
        descriptionEn:
          'Warm paper transcript highlights word by word in sync; tap any word for HSK level, context notes, stroke order animation & 1-tap FSRS save.',
        whereToFind: 'Pemutar Video / Klip -> Ketuk kata mana saja',
        whereToFindEn: 'Video / Clip Player -> Tap any word',
        actionLabel: 'Buka',
        actionLabelEn: 'Open',
        route: 'songs',
        icon: 'book',
        accent: 'amber',
        audience: 'all',
      },
      {
        id: 'immersion-couple-adaptive',
        badge: 'Diperbaiki',
        badgeEn: 'Improved',
        title: 'Adaptif untuk Profil Richie & Renita',
        titleEn: 'Tailored for Richie & Renita Profiles',
        description:
          'Pinyin tampil jelas di depan untuk Renita (HSK 1), sorotan khusus kosakata HSK 4–6 & gaul untuk Richie, plus strip target 15 menit harian & latihan cepat 60 detik.',
        descriptionEn:
          'Pinyin-first layout for Renita (HSK 1), HSK 4–6 & slang highlights for Richie, plus a daily 15-minute goal strip & 60-second recall drill.',
        whereToFind: 'Beranda -> Tonton & Serap',
        whereToFindEn: 'Home -> Immersion Lab',
        actionLabel: 'Buka',
        actionLabelEn: 'Open',
        route: 'songs',
        icon: 'couple',
        accent: 'rose',
        audience: 'all',
      },
    ],
  },
  {
    id: '2026.11.30-v2',
    versionShort: 'v2.4',
    versionLabel: 'v2.4 · 30 Nov 2026',
    releasedAt: '2026-11-30',
    headline: 'Apa yang Baru di Yulu',
    headlineEn: "What's New in Yulu",
    subheadline:
      'Lagu China penuh bergaya karaoke, grafik progres harian, jalur HSK lebih pintar, dan Ruang Berdua yang makin rapi.',
    subheadlineEn:
      'Full Chinese karaoke songs, daily progress chart, smarter HSK guidance, and a cleaner Berdua room.',
    items: [
      {
        id: 'songs-full-karaoke',
        badge: 'Baru',
        badgeEn: 'New',
        title: 'Belajar Lewat Lagu Full',
        titleEn: 'Full Chinese Songs + Karaoke',
        description:
          'Putar lagu China viral secara penuh dengan lirik karaoke per kata, tap kata mana saja untuk tahu arti & latihan.',
        descriptionEn:
          'Play viral Chinese songs in full with word-by-word karaoke lyrics; tap any word to learn and practice.',
        whereToFind: 'Beranda -> Kartu Belajar Lewat Lagu',
        whereToFindEn: 'Home -> Learn with Songs Card',
        actionLabel: 'Buka',
        actionLabelEn: 'Open',
        route: 'songs',
        icon: 'music',
        accent: 'emerald',
        audience: 'all',
      },
      {
        id: 'progress-daily-chart',
        badge: 'Baru',
        badgeEn: 'New',
        title: 'Grafik Progres Harian ala R2 Fit',
        titleEn: 'Daily Progress Chart',
        description:
          'Pantau kata baru & kata yang sudah dikuasai (Aman) dari hari ke hari lengkap dengan proyeksi 14–90 hari.',
        descriptionEn:
          'Track new words and mastered (Safe) words day by day with clear 14–90 day projections.',
        whereToFind: 'Tab Progres -> Kartu Hari per hari',
        whereToFindEn: 'Progress Tab -> Day by Day Card',
        actionLabel: 'Buka',
        actionLabelEn: 'Open',
        route: 'progress',
        icon: 'chart',
        accent: 'teal',
        audience: 'all',
      },
      {
        id: 'hsk-smart-reallife',
        badge: 'Diperbaiki',
        badgeEn: 'Improved',
        title: 'Algoritma Pintar HSK 1–4 + Real-Life',
        titleEn: 'Smarter HSK 1–4 + Real-Life Flow',
        description:
          'Prioritas kata paling sering dipakai + % Paham (i+1) + langsung nyambung ke Adegan Nyata & Refleks 60 dtk.',
        descriptionEn:
          'Prioritizes high-frequency words with % Comprehension (i+1) and connects straight to Living Scenes & 60s Reflex.',
        whereToFind: 'Beranda / Materi -> Jalur HSK',
        whereToFindEn: 'Home / Materials -> HSK Path',
        actionLabel: 'Buka',
        actionLabelEn: 'Open',
        route: 'learn',
        icon: 'spark',
        accent: 'amber',
        audience: 'all',
      },
      {
        id: 'tts-berdua-fix',
        badge: 'Diperbaiki',
        badgeEn: 'Fixed',
        title: 'Suara TTS Lebih Stabil & Ruang Berdua Diperbaiki',
        titleEn: 'Clearer Speech Audio & Fixed Berdua',
        description:
          'Audio 96kbps anti-robot dengan retry otomatis + fix nama pengirim Richie vs Renita & bebas spam duplikat di Berdua.',
        descriptionEn:
          'Crisp 96kbps audio with automatic retries, plus fixed Richie vs Renita sender names and duplicate protection.',
        whereToFind: 'Tab Berdua',
        whereToFindEn: 'Berdua Tab',
        actionLabel: 'Buka',
        actionLabelEn: 'Open',
        route: 'couple',
        icon: 'couple',
        accent: 'rose',
        audience: 'all',
      },
    ],
  },
  {
    id: '2026.11.29-v1',
    versionShort: 'v2.3',
    versionLabel: 'v2.3 · 29 Nov 2026',
    releasedAt: '2026-11-29',
    headline: 'Adegan Nyata & Ingatan Aktif',
    headlineEn: 'Living Scenes & Active Recall',
    subheadline:
      'Latih frasa pendek sehari-hari di China dan ukur seberapa dekat jawaban Mandarin kamu secara otomatis.',
    subheadlineEn:
      'Practice real-life Chinese chunks and automatically score how close every recall answer is.',
    items: [
      {
        id: 'living-scenes-reflex',
        badge: 'Baru',
        badgeEn: 'New',
        title: 'Adegan Nyata & Refleks 60 Detik',
        titleEn: 'Living Scenes & 60s Reflex',
        description:
          'Belajar frasa asli orang China untuk kerja, kampus, dan hidup harian lalu uji respon cepat 60 detik.',
        descriptionEn:
          'Learn real spoken phrases for work, campus, and daily life in China, then test 60-second reflexes.',
        whereToFind: 'Beranda -> Praktik Real-Life',
        whereToFindEn: 'Home -> Real-Life Practice',
        actionLabel: 'Buka',
        actionLabelEn: 'Open',
        route: 'scenes',
        icon: 'spark',
        accent: 'amber',
        audience: 'all',
      },
      {
        id: 'active-recall-ladder',
        badge: 'Diperbaiki',
        badgeEn: 'Improved',
        title: 'Active Recall Terukur & Status 🛡️ Aman',
        titleEn: 'Measured Active Recall & 🛡️ Safe Ladder',
        description:
          'Jawab lewat arti, Pinyin, atau suara dengan skor kedekatan otomatis sampai kata lulus 3× Aman.',
        descriptionEn:
          'Answer via meaning, Pinyin, or voice with automatic proximity scoring until words graduate 3× Safe.',
        whereToFind: 'Beranda -> Latihan Ingatan',
        whereToFindEn: 'Home -> Memory Review',
        actionLabel: 'Buka',
        actionLabelEn: 'Open',
        route: 'review',
        icon: 'book',
        accent: 'teal',
        audience: 'all',
      },
    ],
  },
] as const
