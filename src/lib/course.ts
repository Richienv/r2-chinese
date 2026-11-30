import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { COUPLE_CHANGED_EVENT, COUPLE_MEMBERS, getActiveCoupleId } from './coupleProfile.ts'
import { t } from './i18n.ts'

/** Separate from HSK / Kerja / Jiaocheng / Magang / Interview / Books progress keys so old saves stay untouched. */
const COURSE_KEY = 'yulu.course.v1'

export type CourseId = 'hsk4a' | 'hsk1' | 'kerja' | 'jiaocheng' | 'magang' | 'interview' | 'books' | 'jiayin'

export const COURSE_ORDER: CourseId[] = ['hsk4a', 'hsk1', 'jiaocheng', 'kerja']

export const COURSE_META: Record<CourseId, { id: CourseId; title: string; titleZh: string; blurb: string }> =
  {
    hsk4a: {
      id: 'hsk4a',
      title: 'HSK 4',
      titleZh: '标准教程 HSK 4上',
      blurb: t('Textbook path · {term} units', { term: '课文' }),
    },
    hsk1: {
      id: 'hsk1',
      title: 'HSK 1 Dari Nol',
      titleZh: '零基础 HSK 1 · 150 词',
      blurb: '4 Nada, Pinyin, 150 kata inti & grammar pemula',
    },
    kerja: {
      id: 'kerja',
      title: t('1000 words'),
      titleZh: '把话说清楚，把事情做好。',
      blurb: t('Workplace Mandarin for HR and management'),
    },
    jiaocheng: {
      id: 'jiaocheng',
      title: 'HSK 2–3 · Jiaocheng',
      titleZh: '汉语教程 · 第二册 (HSK 2–3)',
      blurb: t('Book 2, part 1 and part 2'),
    },
    magang: {
      id: 'magang',
      title: 'Magang AI',
      titleZh: 'Magang AI',
      blurb: t('Internship book · study it slowly'),
    },
    interview: {
      id: 'interview',
      title: '总办',
      titleZh: '总办',
      blurb: t('Tonight · 18:00'),
    },
    books: {
      id: 'books',
      title: t('Books'),
      titleZh: 'Books',
      blurb: t('Five books, one idea at a time'),
    },
    jiayin: {
      id: 'jiayin',
      title: 'Wawancara Jiayin',
      titleZh: '嘉银面试',
      blurb: 'Global MT · English + Indonesia · Mandarin opsional',
    },
  }

export function readCourse(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage,
): CourseId {
  const activeId = getActiveCoupleId(storage as Storage | null)
  if (activeId === 'renita') return 'hsk1'
  try {
    const raw = storage?.getItem(COURSE_KEY)
    if (raw === 'kerja' || raw === 'hsk4a' || raw === 'hsk1' || raw === 'jiaocheng' || raw === 'books') {
      return raw
    }
  } catch {
    /* ignore */
  }
  return COUPLE_MEMBERS[activeId].defaultCourse
}

const ENTERED_KEY = 'yulu.course-entered.v1'
const JIAOCHENG_LEVEL_KEY = 'yulu.jiaocheng-level.v1'

export type JiaochengLevelFilter = 'all' | 'hsk2' | 'hsk3'

export function readJiaochengLevel(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage,
): JiaochengLevelFilter {
  try {
    const raw = storage?.getItem(JIAOCHENG_LEVEL_KEY)
    if (raw === 'hsk2' || raw === 'hsk3' || raw === 'all') return raw
  } catch {
    /* ignore */
  }
  return 'all'
}

/** True once the learner has picked a course themselves (the default course is saved on first load). */
function hasSavedCourse(): boolean {
  if (getActiveCoupleId() === 'renita') return true
  try {
    return localStorage.getItem(ENTERED_KEY) === '1'
  } catch {
    return false
  }
}

interface CourseStore {
  course: CourseId
  /** False until the learner picks a course on the opening page. */
  entered: boolean
  /** Active HSK 2 / HSK 3 slice inside Jiaocheng 2. */
  jiaochengLevel: JiaochengLevelFilter
  setCourse: (id: CourseId, level?: JiaochengLevelFilter) => void
  setJiaochengLevel: (level: JiaochengLevelFilter) => void
  leaveCourse: () => void
}

const Ctx = createContext<CourseStore | null>(null)

export function CourseProvider({ children }: { children: ReactNode }) {
  const [course, setCourseState] = useState<CourseId>(() => readCourse())
  // A returning learner opens straight on their last course: one tap less every morning.
  const [entered, setEntered] = useState(() => hasSavedCourse())
  const [jiaochengLevel, setJiaochengLevelState] = useState<JiaochengLevelFilter>(() => readJiaochengLevel())

  useEffect(() => {
    const persistedCourse: CourseId = getActiveCoupleId() === 'renita' ? 'hsk1' : course
    try {
      localStorage.setItem(COURSE_KEY, persistedCourse)
    } catch {
      /* ignore */
    }
  }, [course])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const syncCourse = () => {
      setCourseState(readCourse())
      setEntered(hasSavedCourse())
      setJiaochengLevelState(readJiaochengLevel())
    }
    window.addEventListener('yulu:cloud-hydrated', syncCourse)
    window.addEventListener(COUPLE_CHANGED_EVENT, syncCourse)
    return () => {
      window.removeEventListener('yulu:cloud-hydrated', syncCourse)
      window.removeEventListener(COUPLE_CHANGED_EVENT, syncCourse)
    }
  }, [])

  const setJiaochengLevel = useCallback((level: JiaochengLevelFilter) => {
    setJiaochengLevelState(level)
    try {
      localStorage.setItem(JIAOCHENG_LEVEL_KEY, level)
    } catch {
      /* ignore */
    }
  }, [])

  const setCourse = useCallback((id: CourseId, level?: JiaochengLevelFilter) => {
    setCourseState(id)
    setEntered(true)
    if (level) {
      setJiaochengLevelState(level)
      try {
        localStorage.setItem(JIAOCHENG_LEVEL_KEY, level)
      } catch {
        /* ignore */
      }
    }
    try {
      // Keep Renita's persisted default course pinned to hsk1 while letting her explore HSK 2/3 cleanly in-session
      if (getActiveCoupleId() !== 'renita') {
        localStorage.setItem(COURSE_KEY, id)
        localStorage.setItem(ENTERED_KEY, '1')
      }
    } catch {
      /* ignore */
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('yulu:local-progress'))
    }
  }, [])

  const leaveCourse = useCallback(() => {
    setEntered(false)
  }, [])

  const value = useMemo(
    () => ({ course, entered, jiaochengLevel, setCourse, setJiaochengLevel, leaveCourse }),
    [course, entered, jiaochengLevel, setCourse, setJiaochengLevel, leaveCourse],
  )
  return createElement(Ctx.Provider, { value }, children)
}

export function useCourse(): CourseStore {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useCourse outside CourseProvider')
  return ctx
}
