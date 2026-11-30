import { type ReactNode } from 'react'
import { useCoupleProfile } from '../lib/coupleProfile'
import { useCourse, type CourseId, type JiaochengLevelFilter } from '../lib/course'
import { LANGUAGES, getLang, setLang, t } from '../lib/i18n'
import '../styles/course-gate.css'

interface LadderCourseItem {
  key: string
  courseId: CourseId
  levelFilter?: JiaochengLevelFilter
  title: string
  blurb: string
}

const CONNECTED_HSK_LADDER: readonly LadderCourseItem[] = [
  {
    key: 'hsk1',
    courseId: 'hsk1',
    title: 'HSK 1 Dari Nol',
    blurb: '150 kata inti · 4 Nada, Pinyin & obrolan dasar',
  },
  {
    key: 'hsk2',
    courseId: 'jiaocheng',
    levelFilter: 'hsk2',
    title: 'HSK 2 · Jembatan Dasar',
    blurb: '汉语教程 2上 · Pelajaran 1–12 · obrolan harian lancar',
  },
  {
    key: 'hsk3',
    courseId: 'jiaocheng',
    levelFilter: 'hsk3',
    title: 'HSK 3 · Menengah Aktif',
    blurb: '汉语教程 2下 · Pelajaran 13–25 · siap masuk HSK 4',
  },
  {
    key: 'hsk4a',
    courseId: 'hsk4a',
    title: 'HSK 4',
    blurb: '标准教程 HSK 4上 · kuliah, opini & diskusi nyata',
  },
  {
    key: 'kerja',
    courseId: 'kerja',
    title: 'Mandarin Kerja · 1.000 Kata',
    blurb: 'Kantor, rapat, HR & manajemen sehari-hari',
  },
]

export function CourseGate({ corner }: { corner?: ReactNode }) {
  const { setCourse } = useCourse()
  const { member } = useCoupleProfile()
  // Richie starts around HSK 4 while still seeing the full connected HSK 1 → 2 → 3 → 4 → Kerja ladder cleanly
  const orderedItems: readonly LadderCourseItem[] =
    member.track === 'hsk1'
      ? CONNECTED_HSK_LADDER
      : [
          CONNECTED_HSK_LADDER[3], // HSK 4
          CONNECTED_HSK_LADDER[0], // HSK 1
          CONNECTED_HSK_LADDER[1], // HSK 2
          CONNECTED_HSK_LADDER[2], // HSK 3
          CONNECTED_HSK_LADDER[4], // Kerja
        ]

  return (
    <div className="course-gate minimal-library">
      <div className="minimal-library-top">
        <span lang="zh-CN">语路</span>
        {corner}
      </div>
      <header>
        <p>{t('A little Mandarin, every day')}</p>
        <h1>{t('Your Mandarin library')}</h1>
        <p>Jalur berjenjang HSK 1 → HSK 2 → HSK 3 → HSK 4, langsung terhubung ke obrolan nyata.</p>
      </header>
      <div className="minimal-course-list" role="group" aria-label={t('Courses')}>
        {orderedItems.map((item, index) => (
          <button
            key={item.key}
            className="minimal-course"
            onClick={() => setCourse(item.courseId, item.levelFilter)}
            aria-label={t('Open {title}', { title: item.title })}
          >
            <span className="minimal-course-index">0{index + 1}</span>
            <span className="minimal-course-copy">
              <strong>{item.title}</strong>
              <small>{item.blurb}</small>
            </span>
            <span aria-hidden>↗</span>
          </button>
        ))}
      </div>
      <button className="minimal-reading" onClick={() => setCourse('books')}>
        {t('Reading shelf')}
        <span aria-hidden>→</span>
      </button>
    </div>
  )
}

export function CourseBack() {
  const { leaveCourse, course } = useCourse()
  const { activeId } = useCoupleProfile()
  if (activeId === 'renita') {
    return (
      <button type="button" className="course-back library-back tap44" onClick={leaveCourse}>
        <span aria-hidden>←</span> {course === 'hsk1' ? 'HSK 1 Dari Nol · Level lain' : 'Kembali ke Level'}
      </button>
    )
  }
  return (
    <button type="button" className="course-back library-back tap44" onClick={leaveCourse}>
      <span aria-hidden>←</span> {t('Courses')}
    </button>
  )
}

/**
 * Two-letter language switch ("EN" / "ID"), small enough for a corner and one tap from the first screen.
 */
export function LanguageChip() {
  const current = getLang()
  return (
    <div role="group" aria-label={t('Language')} className="language-chip">
      {LANGUAGES.map(({ id, name }) => (
        <button
          key={id}
          type="button"
          lang={id}
          title={name}
          aria-label={`${id.toUpperCase()} · ${name}`}
          aria-pressed={id === current}
          onClick={() => setLang(id)}
          className="language-chip-option"
        >
          {id.toUpperCase()}
        </button>
      ))}
    </div>
  )
}
