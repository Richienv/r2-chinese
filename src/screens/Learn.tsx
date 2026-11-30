import { lazy, useMemo } from 'react'
import { CourseBack, CourseGate } from '../components/CourseChooser'
import { LearningPath } from '../components/LearningPath'
import { HskPracticeEntry } from '../components/HskPracticeEntry'
import { MemberBadge } from '../components/MemberBadge'
import { StudyMusic } from '../components/StudyMusic'
import { BoltIcon, ChevronRight, HeadphonesIcon } from '../components/Icons'
import { SkipLevelControl } from '../components/SkipLevelModal'
import '../styles/songs.css'
import { COURSE_META, useCourse } from '../lib/course'
import { ALL_SCENES } from '../data/scenes/index.ts'
import { buildKnownWordSet, evaluateLessonInput } from '../lib/comprehensibleInput'
import { useCoupleProfile } from '../lib/coupleProfile'
import { frequencyWeightOf, isCoreSpokenWord } from '../lib/frequencyRank'
import { t } from '../lib/i18n'
import type { ExamCourse, ExamMode } from '../lib/jiaochengMidterm'
import { lessons, teachableVocab, textNodeIndex, textSitting } from '../lib/content'
import { graduationStatus } from '../lib/srs'
import {
  NODE_LABEL,
  PATH_NODES,
  isLessonReached,
  isNodePlayable,
  nextPlayable,
  nodeCaption,
} from '../lib/wordsSession'
import { useStore, type PathNode } from '../store/store'
const JiaochengLearn = lazy(() => import('./Jiaocheng').then((m) => ({ default: m.JiaochengLearn })))
const KerjaLearn = lazy(() => import('./Kerja').then((m) => ({ default: m.KerjaLearn })))
const InterviewLearn = lazy(() => import('./Interview').then((m) => ({ default: m.InterviewLearn })))
const MagangLearn = lazy(() => import('./Magang').then((m) => ({ default: m.MagangLearn })))
const BooksLearn = lazy(() => import('./Books').then((m) => ({ default: m.BooksLearn })))
import type { JiayinOpen } from './Jiayin'
import type { Hsk1NodeId } from '../lib/hsk1Srs'
const JiayinPath = lazy(() => import('./Jiayin').then((m) => ({ default: m.JiayinPath })))
const Hsk1HomePath = lazy(() => import('./Hsk1').then((m) => ({ default: m.Hsk1HomePath })))

export function LessonPath({
  lesson,
  current,
  nodeDone,
  onLesson,
  onPlay,
  fill,
  skippedLessons,
  unlockedLesson,
  onUnskip,
}: {
  lesson: (typeof lessons)[number]
  current: { lesson: number; node: PathNode }
  nodeDone: (lesson: number, node: PathNode) => boolean
  onLesson?: (lesson: number) => void
  onPlay?: (lesson: number, node: PathNode) => void
  fill?: boolean
  skippedLessons?: readonly number[]
  unlockedLesson?: number
  onUnskip?: (lesson: number) => void
}) {
  const store = useStore()
  const { activeId } = useCoupleProfile()
  const skipOpts = { skippedLessons, unlockedLesson }
  const lessonSkipped = !!skippedLessons?.includes(lesson.lesson)
  const lessonOpen = isLessonReached(lesson.lesson, nodeDone, skipOpts)
  const lessonWords = useMemo(() => teachableVocab(lesson).map((w) => w.zh), [lesson])
  const knownSet = useMemo(
    () => buildKnownWordSet({ mastery: store.mastery, cards: store.cards }, activeId),
    [store.mastery, store.cards, activeId],
  )
  const lessonEval = useMemo(
    () => evaluateLessonInput(lessonWords, knownSet),
    [lessonWords, knownSet],
  )
  const top1000Count = useMemo(
    () => lessonWords.filter((zh) => isCoreSpokenWord(zh)).length,
    [lessonWords],
  )
  const metaStrip = (
    <span className="atlas-algo-meta">
      <span className={`atlas-algo-pill${lessonEval.zone === 'sweet_spot' ? ' is-sweet' : ''}`}>
        Paham {lessonEval.comprehensionPct}% · {lessonEval.newWordsCount} kata baru
      </span>
      {top1000Count > 0 && (
        <span className="atlas-algo-pill is-core">{top1000Count} kata inti Top 1.000</span>
      )}
    </span>
  )
  return (
    <LearningPath
      fill={fill}
      kicker={`第 ${lesson.lesson} 课 · HSK 4`}
      title={lesson.title.zh}
      subtitle={lesson.title.en}
      metaStrip={metaStrip}
      open={lessonOpen}
      skipped={lessonSkipped}
      onUnskip={lessonSkipped && onUnskip ? () => onUnskip(lesson.lesson) : undefined}
      position={{ index: lessons.indexOf(lesson) + 1, total: lessons.length, label: t('Lesson {n} of {total}', { n: lessons.indexOf(lesson) + 1, total: lessons.length }) }}
      onOpen={onLesson ? () => onLesson(lesson.lesson) : undefined}
      items={PATH_NODES.map((node) => {
        const done = nodeDone(lesson.lesson, node)
        const on = current.lesson === lesson.lesson && current.node === node
        const caption = nodeCaption(lesson.lesson, node)
        const sitting = node !== 'wrap' ? textSitting(lesson, textNodeIndex(node)) : undefined
        const title =
          sitting?.text.heading_zh ||
          sitting?.text.heading_en ||
          (node === 'wrap' ? `${lesson.title.zh} · 整理` : lesson.title.zh)
        const english = sitting?.text.heading_en
        return {
          id: node,
          label: NODE_LABEL[node].zh,
          title,
          subtitle:
            english && english !== title
              ? english
              : node === 'wrap'
                ? t('Recall · connect · use')
                : caption.en,
          state: done ? ('done' as const) : on ? ('current' as const) : lessonSkipped ? ('skipped' as const) : ('locked' as const),
          playable: isNodePlayable(lesson.lesson, node, nodeDone, skipOpts),
          onSelect: () => onPlay?.(lesson.lesson, node),
        }
      })}
    />
  )
}

export function Learn({
  onLesson,
  onPlay,
  onKerjaPlay,
  onJiaochengPlay,
  onJiaochengMidterm,
  onMagangPlay,
  onInterviewPlay,
  onBooksPlay,
  onJiayinPlay,
  onHsk1Unit,
  onHsk1Tones,
  onHsk1Recall,
  onListening,
  onCompose,
  onOpenSceneHub,
  onOpenReflex,
  onOpenSongs,
  onPriorityDrill,
  isNodeDone,
}: {
  onLesson: (lesson: number) => void
  onVocab?: () => void
  onPlay?: (lesson: number, node: PathNode) => void
  onKerjaPlay?: (chapter: number, node: PathNode) => void
  onJiaochengPlay?: (lesson: number, node: PathNode) => void
  onJiaochengMidterm?: (course?: ExamCourse, mode?: ExamMode) => void
  onMagangPlay?: (chapter: number, node: string) => void
  onInterviewPlay?: (chapter: number, node: string) => void
  onBooksPlay?: (part: number, index: number) => void
  onJiayinPlay: JiayinOpen
  onHsk1Unit?: (unit: number, node?: Hsk1NodeId) => void
  onHsk1Tones?: (track?: 'tones' | 'pinyin' | 'strokes') => void
  onHsk1Recall?: () => void
  onListening: () => void
  onCompose: () => void
  onOpenSceneHub?: () => void
  onOpenReflex?: () => void
  onOpenSongs?: () => void
  onPriorityDrill?: (words: string[], title: string) => void
  isNodeDone?: (lesson: number, node: PathNode) => boolean
}) {
  const store = useStore()
  const { activeId } = useCoupleProfile()
  const { course, entered } = useCourse()
  const nodeDone = isNodeDone ?? store.isNodeDone
  const hskSkipOpts = { skippedLessons: store.skippedLessons, unlockedLesson: store.unlockedLesson }
  const current = nextPlayable(nodeDone, hskSkipOpts)
  const currentLessonObj = useMemo(
    () => lessons.find((l) => l.lesson === current.lesson) ?? lessons[0],
    [current.lesson],
  )
  const knownWordSet = useMemo(
    () => buildKnownWordSet({ mastery: store.mastery, cards: store.cards }, activeId),
    [store.mastery, store.cards, activeId],
  )
  const currentLessonWords = useMemo(
    () => teachableVocab(currentLessonObj).map((w) => w.zh),
    [currentLessonObj],
  )
  const currentLessonEval = useMemo(
    () => evaluateLessonInput(currentLessonWords, knownWordSet),
    [currentLessonWords, knownWordSet],
  )
  const currentLessonTop1000 = useMemo(
    () => currentLessonWords.filter((zh) => isCoreSpokenWord(zh)).length,
    [currentLessonWords],
  )
  const hsk4PriorityQueue = useMemo(() => {
    if (course !== 'hsk4a') return [] as string[]
    const pool = lessons
      .filter((l) => l.lesson <= Math.max(current.lesson + 1, store.unlockedLesson ?? 1))
      .flatMap((l) => teachableVocab(l).map((w) => w.zh))
    const unique = [...new Set(pool)]
    const notSafe = unique.filter(
      (zh) => !graduationStatus(store.cards[zh]).isSafe && store.mastery[zh]?.state !== 'mastered',
    )
    const base = notSafe.length >= 4 ? notSafe : unique
    return base.sort((a, b) => frequencyWeightOf(b) - frequencyWeightOf(a)).slice(0, 8)
  }, [course, current.lesson, store.unlockedLesson, store.cards, store.mastery])

  if (!entered) {
    return (
      <div className="path-page path-alive">
        <CourseGate />
        {onOpenSongs && (
          <button type="button" className="learn-song-entry" style={{ marginTop: 14 }} onClick={onOpenSongs}>
            <span className="learn-song-entry-left">
              <span className="learn-song-icon-box" aria-hidden="true">
                <HeadphonesIcon size={18} />
              </span>
              <span className="learn-song-entry-copy">
                <strong>Belajar Lewat Lagu</strong>
                <span>Mini-series · Lagu China viral</span>
              </span>
            </span>
            <ChevronRight size={18} />
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="path-page path-alive">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <CourseBack />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <StudyMusic compact />
          <MemberBadge compact />
        </div>
      </div>
      <header className="page-heading"><p>{COURSE_META[course].title}</p><h1>{t('Materials')}</h1><span>{t('Lessons and practice, in one place.')}</span></header>
      {(onOpenSceneHub || onOpenReflex) && (
        <div className="home-scene-actions" style={{ marginBottom: 14 }}>
          {onOpenSceneHub && (
            <button type="button" className="home-scene-soft-btn" onClick={onOpenSceneHub}>
              Adegan Nyata ({ALL_SCENES.length})
            </button>
          )}
          {onOpenReflex && (
            <button type="button" className="home-scene-outline-btn" onClick={onOpenReflex}>
              <BoltIcon size={14} />
              <span>Refleks 60 dtk</span>
            </button>
          )}
        </div>
      )}
      {onOpenSongs && (
        <button type="button" className="learn-song-entry" onClick={onOpenSongs}>
          <span className="learn-song-entry-left">
            <span className="learn-song-icon-box" aria-hidden="true">
              <HeadphonesIcon size={18} />
            </span>
            <span className="learn-song-entry-copy">
              <strong>Belajar Lewat Lagu</strong>
              <span>Mini-series · Lagu China viral</span>
            </span>
          </span>
          <ChevronRight size={18} />
        </button>
      )}
      {course === 'hsk4a' && <HskPracticeEntry onListen={onListening} onCompose={onCompose} onExam={onJiaochengMidterm} />}
      {course === 'jiayin' ? (
        <JiayinPath onPlay={onJiayinPlay} />
      ) : course === 'hsk1' ? (
        <Hsk1HomePath
          onOpenUnit={(unit, node) => onHsk1Unit?.(unit, node)}
          onOpenToneLab={(track) => onHsk1Tones?.(track)}
          onOpenRecall={onHsk1Recall}
        />
      ) : course === 'kerja' ? (
        <KerjaLearn onPlay={(chapter, node) => onKerjaPlay?.(chapter, node)} />
      ) : course === 'jiaocheng' ? (
        <JiaochengLearn onPlay={(lesson, node) => onJiaochengPlay?.(lesson, node)} onMidterm={onJiaochengMidterm} />
      ) : course === 'magang' ? (
        <MagangLearn onPlay={(chapter, node) => onMagangPlay?.(chapter, node)} />
      ) : course === 'interview' ? (
        <InterviewLearn onPlay={(chapter, node) => onInterviewPlay?.(chapter, node)} />
      ) : course === 'books' ? (
        <BooksLearn onPlay={(part, index) => onBooksPlay?.(part, index)} />
      ) : (
        <>
          <section className="hsk4-smart-strip" style={{ marginTop: 0, marginBottom: 14 }} aria-label="Algoritma Cerdas HSK 4">
            <div className="hsk4-smart-top">
              <div>
                <span className="hsk4-smart-kicker">ALGORITMA CERDAS · PELAJARAN {currentLessonObj.lesson}</span>
                <div className="hsk4-smart-metrics">
                  <span className={`song-comp-label is-zone-${currentLessonEval.zone}`}>
                    Paham {currentLessonEval.comprehensionPct}% · {currentLessonEval.newWordsCount} kata baru
                  </span>
                  <span className="hsk4-smart-dot">·</span>
                  <span className="hsk4-smart-core">{currentLessonTop1000} kata inti Top 1.000</span>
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
          <SkipLevelControl
            courseLabel="HSK 4"
            currentLesson={current.lesson}
            options={lessons.map((l) => {
              const words = teachableVocab(l)
              return {
                lesson: l.lesson,
                label: t('Lesson {n}', { n: l.lesson }),
                title: l.title.zh || l.title.en,
                wordCount: words.length,
                done: nodeDone(l.lesson, 'wrap'),
                skipped: store.skippedLessons.includes(l.lesson),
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
              store.skipToHskLesson(target, specs)
            }}
          />
          {lessons.map((lesson) => (
            <LessonPath
              key={lesson.lesson}
              lesson={lesson}
              current={current}
              nodeDone={nodeDone}
              skippedLessons={store.skippedLessons}
              unlockedLesson={store.unlockedLesson}
              onUnskip={(lessonNum) => store.unskipHskLesson(lessonNum)}
              onLesson={onLesson}
              onPlay={onPlay}
            />
          ))}
        </>
      )}
    </div>
  )
}
