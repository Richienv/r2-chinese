import { InstallCard } from '../components/InstallCard'
import { lazy, Suspense } from 'react'
import { MemoryHorizon } from '../components/MemoryHorizon'
import { TodayHud } from '../components/TodayHud'
import { CourseBack, CourseGate, LanguageChip } from '../components/CourseChooser'
import { COURSE_META, useCourse } from '../lib/course'
import { t } from '../lib/i18n'
import { lessons, teachableVocab } from '../lib/content'
import type { ExamCourse, ExamMode } from '../lib/jiaochengMidterm'
import { SkipLevelControl } from '../components/SkipLevelModal'
import { nextPlayable } from '../lib/wordsSession'
const JiaochengHomePath = lazy(() => import('./Jiaocheng').then((m) => ({ default: m.JiaochengHomePath })))
const KerjaHomePath = lazy(() => import('./Kerja').then((m) => ({ default: m.KerjaHomePath })))
const InterviewHomePath = lazy(() => import('./Interview').then((m) => ({ default: m.InterviewHomePath })))
const MagangHomePath = lazy(() => import('./Magang').then((m) => ({ default: m.MagangHomePath })))
const BooksHomePath = lazy(() => import('./Books').then((m) => ({ default: m.BooksHomePath })))
import type { JiayinOpen } from './Jiayin'
const JiayinPath = lazy(() => import('./Jiayin').then((m) => ({ default: m.JiayinPath })))
import { useEffect, useMemo, useState } from 'react'
import { BeastStageCard } from '../components/BeastStageCard'
import { CoupleHub } from '../components/CoupleHub'
import { StudyMusic } from '../components/StudyMusic'
import { AwardIcon, BoltIcon, HelpCircleIcon, PencilIcon, PlayIcon, RefreshIcon, StarIcon } from '../components/Icons'
import { buildKnownWordSet, evaluateLessonInput, evaluateSceneInput } from '../lib/comprehensibleInput'
import { useCoupleProfile } from '../lib/coupleProfile'
import { resolveCoupleSender, type CoupleRoomSnapshot } from '../lib/coupleSync'
import { frequencyWeightOf, isCoreSpokenWord } from '../lib/frequencyRank'
import { nextPlayableHsk1Unit, readHsk1Progress, subscribeHsk1Progress } from '../lib/hsk1'
import type { Hsk1NodeId } from '../lib/hsk1Srs'
import { pickFeaturedSongForHome, readSongProgress, subscribeSongProgress } from '../lib/songs'
import { graduationStatus } from '../lib/srs'
import { LessonPath } from './Learn'
import { useStore, type PathNode } from '../store/store'
import { ARENA_BY_ID, ALL_SCENES } from '../data/scenes/index.ts'
import { nextRecommendedScene, readSceneProgress, subscribeSceneProgress } from '../lib/scenes'
import '../styles/home-alive.css'
import '../styles/couple-sanctuary.css'
import '../styles/jiaocheng-midterm.css'
import '../styles/scenes.css'
import '../styles/songs.css'

const Hsk1HomePath = lazy(() => import('./Hsk1').then((m) => ({ default: m.Hsk1HomePath })))

export function Home({
  onSession,
  onLesson,
  onReview,
  onPlacement,
  onTrail,
  onBrowse,
  onKerjaSession,
  onJiaochengSession,
  onJiaochengMidterm,
  onMagangSession,
  onInterviewSession,
  onBooksSession,
  onJiayinSession,
  onHsk1Unit,
  onHsk1Tones,
  onHsk1Recall,
  onProgress,
  onOpenOnboarding,
  onOpenSaveProgress,
  onOpenAccountSwitch,
  onOpenCouple,
  onStartRescue,
  onOpenScene,
  onOpenSceneHub,
  onOpenReflex,
  onOpenSongs,
  onOpenSong,
  onPriorityDrill,
  coupleRoom,
}: {
  onSession: (lesson: number, node: PathNode) => void
  onLesson: (lesson: number) => void
  onPlacement: () => void
  onReview: () => void
  onTrail: () => void
  onBrowse: () => void
  onKerjaSession: (chapter: number, node: PathNode) => void
  onJiaochengSession: (lesson: number, node: PathNode) => void
  onJiaochengMidterm: (course?: ExamCourse, mode?: ExamMode) => void
  onMagangSession: (chapter: number, node: string) => void
  onInterviewSession: (chapter: number, node: string) => void
  onBooksSession: (part: number, index: number) => void
  onJiayinSession: JiayinOpen
  onHsk1Unit?: (unit: number, node?: Hsk1NodeId) => void
  onHsk1Tones?: (track?: 'tones' | 'pinyin' | 'strokes') => void
  onHsk1Recall?: () => void
  onProgress?: () => void
  onOpenOnboarding?: () => void
  onOpenSaveProgress?: () => void
  onOpenAccountSwitch?: () => void
  onOpenCouple?: (sub?: 'ping' | 'play' | 'coop', costudy?: boolean) => void
  onStartRescue?: (rescueId?: string | null, senderName?: string) => void
  onOpenScene?: (sceneId: string) => void
  onOpenSceneHub?: () => void
  onOpenReflex?: () => void
  onOpenSongs?: () => void
  onOpenSong?: (songId: string) => void
  onPriorityDrill?: (words: string[], title: string) => void
  coupleRoom?: CoupleRoomSnapshot | null
}) {
  const s = useStore()
  const { course, entered } = useCourse()
  const { activeId, member, partner, names } = useCoupleProfile()
  const [hsk1Progress, setHsk1Progress] = useState(readHsk1Progress)
  const [sceneProgress, setSceneProgress] = useState(readSceneProgress)
  const [songProgress, setSongProgress] = useState(readSongProgress)
  const [coupleSheetOpen, setCoupleSheetOpen] = useState(false)
  useEffect(() => subscribeHsk1Progress(setHsk1Progress), [])
  useEffect(() => subscribeSceneProgress(setSceneProgress), [])
  useEffect(() => subscribeSongProgress(setSongProgress), [])
  const nextScene = nextRecommendedScene(activeId, sceneProgress)
  const nextSceneArena = ARENA_BY_ID[nextScene.arena]

  const knownWordSet = useMemo(
    () =>
      buildKnownWordSet(
        {
          mastery: s.mastery,
          cards: s.cards,
          hsk1: activeId === 'renita' ? hsk1Progress : null,
        },
        activeId,
      ),
    [s.mastery, s.cards, activeId, hsk1Progress],
  )
  const nextSceneEval = useMemo(
    () => evaluateSceneInput(nextScene, knownWordSet, activeId),
    [nextScene, knownWordSet, activeId],
  )
  const featuredSong = useMemo(
    () =>
      pickFeaturedSongForHome(
        {
          mastery: s.mastery,
          cards: s.cards,
          starred: s.starred,
          hsk1: activeId === 'renita' ? hsk1Progress : null,
          songProgress,
        },
        activeId,
      ),
    [s.mastery, s.cards, s.starred, activeId, hsk1Progress, songProgress],
  )

  const pendingRescue = coupleRoom?.rescues.find((r) => r.targetId === activeId && r.status === 'pending') ?? null
  const liveCoStudy = coupleRoom?.costudy && !coupleRoom.costudy.completedAt ? coupleRoom.costudy : null
  const latestUnread =
    coupleRoom?.messages.find((m) => {
      const sender = resolveCoupleSender(m)
      return sender && sender !== activeId && !m.readAt
    }) ?? null
  const latestUnreadSenderName = latestUnread
    ? names[resolveCoupleSender(latestUnread) ?? partner.id]
    : partner.name
  const partnerPeeking = Boolean(coupleRoom?.presence.partnerPeeking)
  const skipOpts = { skippedLessons: s.skippedLessons, unlockedLesson: s.unlockedLesson }
  const next = nextPlayable(s.isNodeDone, skipOpts)
  const lesson = lessons.find((l) => l.lesson === next.lesson) ?? lessons[0]
  const hsk4Surface = course === 'hsk4a' || course === 'kerja' || course === 'jiaocheng'
  const recentWords = s.learningTrail.slice(0, 2)

  // HSK 4 visible smart-algorithm telemetry & 1-tap high-frequency priority queue
  const hsk4LessonWords = useMemo(() => teachableVocab(lesson).map((w) => w.zh), [lesson])
  const hsk4LessonEval = useMemo(
    () => evaluateLessonInput(hsk4LessonWords, knownWordSet),
    [hsk4LessonWords, knownWordSet],
  )
  const hsk4LessonTop1000Count = useMemo(
    () => hsk4LessonWords.filter((zh) => isCoreSpokenWord(zh)).length,
    [hsk4LessonWords],
  )
  const hsk4PriorityQueue = useMemo(() => {
    if (course !== 'hsk4a') return [] as string[]
    // Rank words in current & unlocked HSK 4 lessons by spoken frequency, preferring words not yet 3x Aman
    const pool = lessons
      .filter((l) => l.lesson <= Math.max(lesson.lesson + 1, s.unlockedLesson ?? 1))
      .flatMap((l) => teachableVocab(l).map((w) => w.zh))
    const unique = [...new Set(pool)]
    const notSafe = unique.filter((zh) => !graduationStatus(s.cards[zh]).isSafe && s.mastery[zh]?.state !== 'mastered')
    const base = notSafe.length >= 4 ? notSafe : unique
    return base
      .sort((a, b) => frequencyWeightOf(b) - frequencyWeightOf(a))
      .slice(0, 8)
  }, [course, lesson.lesson, s.unlockedLesson, s.cards, s.mastery])

  const primaryCtaLabel = (() => {
    if (course === 'hsk1') {
      if (hsk1Progress.tonesPassed < 7) return 'Mulai Pondasi 4 Nada (+140 XP)'
      if (hsk1Progress.pinyinPassed < 6) return 'Lanjut Bunyi Pinyin (+140 XP)'
      if (hsk1Progress.strokesPassed < 5) return 'Lanjut Arti 8 Goresan (+140 XP)'
      const target = nextPlayableHsk1Unit(hsk1Progress)
      return `Lanjut Unit ${target.unit} (+140 XP)`
    }
    if (course === 'hsk4a') return `Mulai Sesi: Pelajaran ${lesson.lesson} (+150 XP)`
    return `Buka ${COURSE_META[course].title}`
  })()

  if (!entered) {
    return (
      <div className="home-page home-alive">
        <CourseGate corner={<LanguageChip />} />
      </div>
    )
  }

  return (
    <div className="home-page home-alive">
      <div className="home-topbar">
        <CourseBack />
        <div className="home-topbar-actions">
          {onOpenSaveProgress && (
            <button
              type="button"
              className={`home-sync-pill is-${s.syncStatus}`}
              onClick={onOpenSaveProgress}
              aria-label="Simpan & Sinkron Progress"
              title="Progres otomatis tersimpan · Klik untuk sinkron atau cadangan"
            >
              <span className="home-sync-dot" aria-hidden="true" />
              <span>{s.syncStatus === 'pending' ? 'Sinkron…' : 'Tersimpan'}</span>
            </button>
          )}
          <StudyMusic compact />
          {onOpenOnboarding && (
            <button type="button" className="home-guide-btn" onClick={onOpenOnboarding}>
              <HelpCircleIcon size={15} />
              <span>Panduan</span>
            </button>
          )}
        </div>
      </div>
      <TodayHud onOpen={onProgress} />
      <div className="home-col-primary">
      <CoupleHub
        openSheetExternal={coupleSheetOpen}
        onCloseExternal={() => setCoupleSheetOpen(false)}
        onOpenCouple={onOpenCouple ? () => onOpenCouple('ping') : undefined}
        onOpenAccountSwitch={onOpenAccountSwitch}
        unreadOverride={coupleRoom?.unreadCount}
        partnerOnline={Boolean(coupleRoom?.presence.partnerOnline)}
      />
      {(pendingRescue || liveCoStudy || partnerPeeking || latestUnread) && (
        <div className="home-partner-banner" role="status">
          <strong>
            {pendingRescue
              ? `🛡️ Rescue 3 Kartu · ${partner.name}`
              : liveCoStudy
                ? `🎧 ${partner.name} lagi Belajar Bareng`
                : partnerPeeking
                  ? `👀 ${partner.name} lagi ngintip`
                  : `🔔 ${latestUnreadSenderName}: ${latestUnread?.zh || latestUnread?.text || 'Pesan baru'}`}
          </strong>
          <button
            type="button"
            className="home-partner-banner-cta"
            onClick={() => {
              if (pendingRescue && onStartRescue) {
                onStartRescue(pendingRescue.id, partner.name)
              } else if (liveCoStudy && onOpenCouple) {
                onOpenCouple('play', true)
              } else if (onOpenCouple) {
                onOpenCouple('ping')
              } else {
                setCoupleSheetOpen(true)
              }
            }}
          >
            {pendingRescue ? 'Mulai 60d' : liveCoStudy ? 'Gabung' : 'Buka'}
          </button>
        </div>
      )}
      <BeastStageCard
        track={member.track}
        hsk1Progress={hsk1Progress}
        primaryCtaLabel={primaryCtaLabel}
        onReview={() => {
          if (course === 'hsk1' && onHsk1Recall) onHsk1Recall()
          else onReview()
        }}
        onLearn={() => {
          if (course === 'hsk1') {
            if (hsk1Progress.tonesPassed < 7) {
              onHsk1Tones?.('tones')
            } else if (hsk1Progress.pinyinPassed < 6) {
              onHsk1Tones?.('pinyin')
            } else if (hsk1Progress.strokesPassed < 5) {
              onHsk1Tones?.('strokes')
            } else {
              const target = nextPlayableHsk1Unit(hsk1Progress)
              onHsk1Unit?.(target.unit, target.node)
            }
            return
          }
          if (course === 'hsk4a') onSession(lesson.lesson, next.node)
          else onBrowse()
        }}
        onExam={() => {
          if (course === 'hsk1') onHsk1Tones?.('tones')
          else onJiaochengMidterm(course === 'jiaocheng' ? 'jiaocheng' : 'hsk4a', 'mock')
        }}
      />
      {/* PILAR 2: FEATURED MUSIC-PLAYER CARD — BELAJAR LEWAT LAGU (HIGH VISUAL DISTINCTION) */}
      {(onOpenSongs || onOpenSong) && (
        <section className="home-music-card" aria-label="Tonton & Serap — Immersion Lab">
          <div className="home-music-top">
            <span className="home-music-badge">LAGU CHINA FULL · TONTON &amp; SERAP</span>
            {onOpenSongs && (
              <button type="button" className="home-music-all-link" onClick={onOpenSongs}>
                Buka Immersion Lab ›
              </button>
            )}
          </div>
          <div className="home-music-body">
            <div className="home-music-art" aria-hidden="true">
              <svg viewBox="0 0 48 48" width="46" height="46" fill="none">
                <circle cx="24" cy="24" r="21" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.5" />
                <circle cx="24" cy="24" r="14" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.2" />
                <rect x="14" y="21" width="3" height="10" rx="1.5" fill="currentColor" />
                <rect x="20" y="15" width="3" height="18" rx="1.5" fill="currentColor" />
                <rect x="26" y="18" width="3" height="14" rx="1.5" fill="currentColor" />
                <rect x="32" y="22" width="3" height="8" rx="1.5" fill="currentColor" />
              </svg>
            </div>
            <div className="home-music-info">
              <div className="home-music-title-row">
                <strong className="home-music-title" lang="zh-CN">{featuredSong.song.titleZh}</strong>
                <span className="home-music-pct">Paham {featuredSong.comp.comprehensionPct}%</span>
              </div>
              <span className="home-music-artist">{featuredSong.song.artist} · {featuredSong.song.level}</span>
              <p className="home-music-sub">Dengar lagu full · tap kata buat langsung ngerti</p>
            </div>
          </div>
          <div className="home-music-actions">
            <button
              type="button"
              className="home-music-play-btn"
              onClick={() => {
                if (onOpenSong) onOpenSong(featuredSong.song.id)
                else onOpenSongs?.()
              }}
            >
              <PlayIcon size={14} />
              <span>Putar</span>
            </button>
            {onOpenSongs && (
              <button type="button" className="home-music-list-btn" onClick={onOpenSongs}>
                Pilih lagu lain
              </button>
            )}
          </div>
        </section>
      )}

      {/* PILAR 3: PRAKTIK REAL-LIFE — 2 DISTINCT SIDE-BY-SIDE CARDS */}
      {(onOpenScene || onOpenReflex) && (
        <section className="home-reallife-section" aria-label="Praktik Real-Life">
          <div className="home-pillar-head">
            <span className="home-pillar-label">PRAKTIK REAL-LIFE</span>
            {onOpenSceneHub && (
              <button type="button" className="scene-text-link" onClick={onOpenSceneHub}>
                {sceneProgress.completedScenes.length}/{ALL_SCENES.length} adegan ›
              </button>
            )}
          </div>
          <div className="home-reallife-grid">
            {onOpenScene && (
              <button
                type="button"
                className="home-rl-card is-scene"
                onClick={() => onOpenScene(nextScene.id)}
              >
                <div className="home-rl-top">
                  <span className="home-rl-icon is-scene" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8Z" />
                    </svg>
                  </span>
                  <span className="home-rl-pill is-scene">Paham {nextSceneEval.comprehensionPct}%</span>
                </div>
                <strong className="home-rl-title">Adegan Nyata</strong>
                <span className="home-rl-sub">{nextSceneArena.label}: {nextScene.title}</span>
              </button>
            )}
            {onOpenReflex && (
              <button
                type="button"
                className="home-rl-card is-reflex"
                onClick={onOpenReflex}
              >
                <div className="home-rl-top">
                  <span className="home-rl-icon is-reflex" aria-hidden="true">
                    <BoltIcon size={17} />
                  </span>
                  <span className="home-rl-pill is-reflex">1 menit</span>
                </div>
                <strong className="home-rl-title">Refleks 60 dtk</strong>
                <span className="home-rl-sub">Respon bicara cepat di China</span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* PILAR 4: ALAT BANTU CEPAT */}
      <div className="home-tools-wrap">
        <span className="home-pillar-label">ALAT BANTU CEPAT</span>
        <div className="home-secondary-actions" role="toolbar" aria-label="Alat bantu cepat">
          <button
            type="button"
            className={`home-quiet-pill${course === 'hsk1' ? ' home-quiet-accent' : ''}`}
            onClick={() => {
              if (course === 'hsk1' && onHsk1Recall) onHsk1Recall()
              else onReview()
            }}
          >
            <RefreshIcon size={15} />
            <span>Latihan Ingatan</span>
          </button>
          {(course === 'hsk4a' || course === 'jiaocheng') && (
            <button
              type="button"
              className="home-quiet-pill home-quiet-accent"
              onClick={() => onJiaochengMidterm(course === 'jiaocheng' ? 'jiaocheng' : 'hsk4a', 'mock')}
            >
              <AwardIcon size={15} />
              <span>Simulasi Ujian</span>
            </button>
          )}
          {hsk4Surface && (
            <button type="button" className="home-quiet-pill" onClick={onTrail}>
              <StarIcon size={14} />
              <span>Kata Tersimpan</span>
            </button>
          )}
          {course === 'hsk4a' && (
            <SkipLevelControl
              compact
              courseLabel="HSK 4"
              currentLesson={next.lesson}
              options={lessons.map((l) => {
                const words = teachableVocab(l)
                return {
                  lesson: l.lesson,
                  label: t('Lesson {n}', { n: l.lesson }),
                  title: l.title.zh || l.title.en,
                  wordCount: words.length,
                  done: s.isNodeDone(l.lesson, 'wrap'),
                  skipped: s.skippedLessons.includes(l.lesson),
                }
              })}
              onSkipTo={(target) => {
                const specs = lessons
                  .filter((l) => l.lesson < target)
                  .map((l) => ({
                    lesson: l.lesson,
                    title: l.title.zh || l.title.en,
                    words: teachableVocab(l),
                    grammarPoints: l.grammar.map((g) => g.point),
                  }))
                s.skipToHskLesson(target, specs)
              }}
            />
          )}
          {course === 'hsk1' && (
            <button
              type="button"
              className="home-quiet-pill"
              onClick={() => onHsk1Tones?.('strokes')}
            >
              <PencilIcon size={15} />
              <span>8 Goresan</span>
            </button>
          )}
        </div>
      </div>

      {/* HSK 4 VISIBLE SMART ALGORITHM STRIP */}
      {course === 'hsk4a' && (
        <section className="hsk4-smart-strip" aria-label="Algoritma Cerdas HSK 4">
          <div className="hsk4-smart-top">
            <div>
              <span className="hsk4-smart-kicker">ALGORITMA CERDAS · PELAJARAN {lesson.lesson}</span>
              <div className="hsk4-smart-metrics">
                <span className={`song-comp-label is-zone-${hsk4LessonEval.zone}`}>
                  Paham {hsk4LessonEval.comprehensionPct}% · {hsk4LessonEval.newWordsCount} kata baru
                </span>
                <span className="hsk4-smart-dot">·</span>
                <span className="hsk4-smart-core">{hsk4LessonTop1000Count} kata inti Top 1.000</span>
              </div>
            </div>
          </div>
          {onPriorityDrill && hsk4PriorityQueue.length > 0 && (
            <button
              type="button"
              className="hsk4-priority-btn"
              onClick={() =>
                onPriorityDrill(hsk4PriorityQueue, 'Kata Paling Sering Dipakai · HSK 4')
              }
            >
              <span>Latih Kata Paling Sering Dipakai Dulu ({hsk4PriorityQueue.length})</span>
              <span aria-hidden="true">→</span>
            </button>
          )}
        </section>
      )}
      <Suspense fallback={null}>
        {course === 'jiayin' ? (
          <JiayinPath onPlay={onJiayinSession} />
        ) : course === 'hsk1' ? (
          <Hsk1HomePath
            onOpenUnit={(unit, node) => onHsk1Unit?.(unit, node)}
            onOpenToneLab={(track) => onHsk1Tones?.(track)}
            onOpenRecall={onHsk1Recall}
          />
        ) : course === 'kerja' ? (
          <KerjaHomePath onPlay={onKerjaSession} />
        ) : course === 'jiaocheng' ? (
          <JiaochengHomePath onPlay={onJiaochengSession} onMidterm={onJiaochengMidterm} />
        ) : course === 'magang' ? (
          <MagangHomePath onPlay={onMagangSession} />
        ) : course === 'interview' ? (
          <InterviewHomePath onPlay={onInterviewSession} />
        ) : course === 'books' ? (
          <BooksHomePath onPlay={onBooksSession} />
        ) : (
          <LessonPath
            fill
            lesson={lesson}
            current={next}
            nodeDone={s.isNodeDone}
            skippedLessons={s.skippedLessons}
            unlockedLesson={s.unlockedLesson}
            onUnskip={(lessonNum) => s.unskipHskLesson(lessonNum)}
            onLesson={onLesson}
            onPlay={onSession}
          />
        )}
      </Suspense>
      </div>
      <div className="home-col-side">
      {hsk4Surface && <MemoryHorizon onReview={onReview} onPlacement={onPlacement} />}
      {hsk4Surface && (
        <div className="home-shortcuts">
          <button type="button" className="home-dock-button" data-home-trail onClick={onTrail}>
            <span>{t('My words')}{recentWords.length > 0 && <small lang="zh-CN">{recentWords.join(' · ')}</small>}</span>
            <span aria-hidden>→</span>
          </button>
        </div>
      )}
      <InstallCard variant="home" />
      </div>
    </div>
  )
}
