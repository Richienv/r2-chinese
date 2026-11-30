import { useEffect, useMemo, useRef, useState } from 'react'
import { DialogueAudio, Glossed, Line, useGloss } from '../components/ChineseText'
import { Fireworks } from '../components/Fireworks'
import { FlipCard } from '../components/FlipCard'
import {
  ChineseHear,
  hasHanzi,
  HearButton,
  rateForChinese,
  useAutoSpeak,
  useAutoSpeakLines,
  useSpeechActive,
} from '../components/Hear'
import { CheckIcon, ChevronLeft, CloseIcon, HeadphonesIcon } from '../components/Icons'
import { AudioNoticeInline } from '../components/AudioStatus'
import { SceneBridgeCard } from '../components/SceneBridgeCard'
import { SaveStar } from '../components/SaveStar'
import { StudyMusic } from '../components/StudyMusic'
import { Writer } from '../components/Writer'
import { findScenesForWords } from '../data/scenes/index.ts'
import { buildKnownWordSet, evaluateLessonInput, recommendRealWorldInputForWords } from '../lib/comprehensibleInput'
import { focusChar, getLesson, sameCharWords } from '../lib/content'
import { isCoreSpokenWord } from '../lib/frequencyRank'
import { t } from '../lib/i18n'
import { clozeQuestion, vocabQuestions, type Question } from '../lib/quiz'
import { playCorrect, playWrong } from '../lib/sfx'
import { speakLines, stopSpeech, unlockSpeech } from '../lib/speech'
import type { GrammarPoint, LessonText, Vocab } from '../lib/types'
import { LINE_RATE, VOICE, WORD_RATE } from '../lib/voices'
import { useStore } from '../store/store'
import '../styles/songs.css'

const XP_PER_LESSON = 40

type Step =
  | { kind: 'text'; text: LessonText }
  | { kind: 'vocab'; words: Vocab[] }
  | { kind: 'grammar'; points: GrammarPoint[] }
  | { kind: 'quiz'; questions: Question[] }
  | { kind: 'write'; char: string }
  | { kind: 'notes' }
  | { kind: 'complete' }

/** How many footer taps a step contains. */
function stepCount(s: Step): number {
  switch (s.kind) {
    case 'vocab':
      return s.words.length
    case 'grammar':
      return s.points.length
    case 'quiz':
      return s.questions.length
    default:
      return 1
  }
}

interface QuizState {
  wrong: string[]
  solved: boolean
}

export function LessonFlow({
  lesson,
  startStep = 0,
  onWords,
  onOpenScene,
  onOpenSong,
  onClose,
}: {
  lesson: number
  startStep?: number
  /** open a scoped review over the words just learned */
  onWords?: (words: string[], title: string) => void
  onOpenScene?: (sceneId: string) => void
  onOpenSong?: (songId: string) => void
  onClose: () => void
}) {
  const l = useMemo(() => getLesson(lesson), [lesson])
  const store = useStore()
  const { onWord, sheet } = useGloss()

  const steps = useMemo<Step[]>(() => {
    const dialogues = l.texts.filter((text) => text.type === 'dialogue')
    const passages = l.texts.filter((text) => text.type === 'passage')
    const cloze = clozeQuestion(l)
    return [
      ...dialogues.map((text) => ({ kind: 'text' as const, text })),
      { kind: 'vocab', words: l.vocab },
      { kind: 'grammar', points: l.grammar },
      ...passages.map((text) => ({ kind: 'text' as const, text })),
      { kind: 'quiz', questions: [...vocabQuestions(l, 3), ...(cloze ? [cloze] : [])] },
      { kind: 'write', char: focusChar(l) },
      { kind: 'notes' },
      { kind: 'complete' },
    ]
  }, [l])

  const [i, setI] = useState(() => Math.min(startStep, steps.length - 1))
  const [cursor, setCursor] = useState(0)
  const cursorMemory = useRef<Record<number, number>>({})
  const [quiz, setQuiz] = useState<Record<string, QuizState>>({})
  const [fireworksToken, setFireworksToken] = useState(0)
  const committed = useRef(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  const step = steps[i]
  const count = stepCount(step)
  const total = steps.length - 1
  const atLastSub = cursor >= count - 1
  const isComplete = step.kind === 'complete'

  // Bank vocab as it is seen; commit the whole lesson once, on the finish screen.
  useEffect(() => {
    if (step.kind === 'vocab') store.addCards(l.lesson, [step.words[cursor]])
    if (isComplete && !committed.current) {
      committed.current = true
      store.finishLesson(l.lesson, l.vocab, XP_PER_LESSON)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, cursor])

  // Remember position for resume-from-Home; clear it once complete.
  useEffect(() => {
    if (isComplete) store.clearLessonProgress()
    else store.setLessonProgress(l.lesson, i)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i])

  // Reset scroll on every sub-step change.
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 })
  }, [i, cursor])

  function goStep(next: number) {
    cursorMemory.current[i] = cursor
    setI(next)
    setCursor(cursorMemory.current[next] ?? 0)
  }

  function advance() {
    if (!atLastSub) {
      setCursor(cursor + 1)
    } else if (isComplete) {
      onClose()
    } else {
      goStep(i + 1)
    }
  }

  function back() {
    if (cursor > 0) {
      setCursor(cursor - 1)
    } else if (i === 0) {
      onClose()
    } else {
      goStep(i - 1)
    }
  }

  const quizKey = `${i}:${cursor}`
  const quizState = quiz[quizKey]
  const gated = step.kind === 'quiz'
  const footerLocked = gated && !quizState?.solved

  function answerQuiz(picked: string, answer: string) {
    const prev = quiz[quizKey] ?? { wrong: [], solved: false }
    if (prev.solved || prev.wrong.includes(picked)) return
    if (picked === answer) {
      playCorrect()
      setFireworksToken((n) => n + 1)
      setQuiz((q) => ({ ...q, [quizKey]: { ...prev, solved: true } }))
      return
    }
    playWrong()
    setQuiz((q) => ({
      ...q,
      [quizKey]: { ...prev, wrong: [...new Set([...prev.wrong, picked])] },
    }))
  }

  const footerLabel = isComplete
    ? t('Continue')
    : footerLocked
      ? t('Choose an answer')
      : step.kind === 'notes'
        ? t('Finish lesson')
        : t('Next')

  const progress = ((i + (count > 1 ? cursor / count : 0)) / total) * 100

  return (
    <div className="overlay">
      <Fireworks token={fireworksToken} />
      <div className="overlay-head">
        <button
          className="icon-round tap44"
          onClick={back}
          aria-label={i === 0 && cursor === 0 ? t('Close lesson') : t('Back')}
        >
          <ChevronLeft />
        </button>
        <StudyMusic compact />
        <div className="step-bar">
          <i style={{ width: `${Math.min(100, progress)}%` }} />
        </div>
        <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--muted)' }}>
          {Math.min(i + 1, total)}/{total}
        </span>
        <button className="icon-round tap44" onClick={onClose} aria-label={t('Close lesson')} style={{ marginLeft: 2 }}>
          <CloseIcon />
        </button>
      </div>
      <AudioNoticeInline />

      <div className="overlay-body" ref={bodyRef}>
        {step.kind === 'text' && <TextView text={step.text} onWord={onWord} />}
        {step.kind === 'vocab' && <VocabView words={step.words} cursor={cursor} lesson={l.lesson} />}
        {step.kind === 'grammar' && (
          <GrammarView points={step.points} cursor={cursor} onWord={onWord} />
        )}
        {step.kind === 'quiz' && (
          <QuizView
            question={step.questions[cursor]}
            index={cursor}
            total={step.questions.length}
            state={quizState}
            onPick={answerQuiz}
            onWord={onWord}
          />
        )}
        {step.kind === 'write' && <WriteView char={step.char} lesson={l.lesson} />}
        {step.kind === 'notes' && <NotesView lesson={l.lesson} onWord={onWord} onOpenScene={onOpenScene} />}
        {step.kind === 'complete' && (
          <CompleteView
            lesson={l.lesson}
            onOpenScene={onOpenScene}
            onOpenSong={onOpenSong}
            onReview={
              onWords ? () => onWords(l.vocab.map((v) => v.zh), t('Review · {title}', { title: l.title.zh })) : undefined
            }
          />
        )}
      </div>

      <div className="overlay-foot">
        <button className="btn" onPointerDown={() => unlockSpeech()} onClick={advance} disabled={footerLocked}>
          {footerLabel}
        </button>
      </div>

      {sheet}
    </div>
  )
}

/* ------------------------------------------------------------------ steps */

function StepHead({ kicker, title }: { kicker: string; title: string }) {
  return (
    <header style={{ margin: '4px 0 16px' }}>
      <div className="kicker-ink">{kicker}</div>
      <h2 className="h2" style={{ fontSize: 22, marginTop: 5 }}>
        {title}
      </h2>
    </header>
  )
}

function TextView({ text, onWord }: { text: LessonText; onWord: (v: Vocab) => void }) {
  const store = useStore()
  const pinyin = store.prefs.showPinyin
  const english = store.prefs.showEnglish
  const [listenFirst, setListenFirst] = useState(false)
  return (
    <>
      <StepHead
        kicker={text.type === 'dialogue' ? t('{label} · Dialogue', { label: text.label }) : t('{label} · Passage', { label: text.label })}
        title={text.heading_zh || text.heading_en || t('Read')}
      />
      {text.heading_en && text.heading_zh && (
        <p className="sub" style={{ marginTop: -10, marginBottom: 14 }}>
          {text.heading_en}
        </p>
      )}

      <div className="row" style={{ marginBottom: 16, gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="pill-ink"
          aria-pressed={listenFirst}
          onClick={() => setListenFirst((v) => !v)}
          style={
            listenFirst
              ? { color: 'var(--accent, #0f766e)', borderColor: 'rgba(15, 118, 110, 0.35)', display: 'inline-flex', alignItems: 'center', gap: 6 }
              : { display: 'inline-flex', alignItems: 'center', gap: 6 }
          }
        >
          <HeadphonesIcon size={14} />
          <span>{listenFirst ? 'Tampilkan teks' : 'Dengar dulu'}</span>
        </button>
        {!listenFirst && (
          <>
            <button
              type="button"
              className="pill-ink"
              onClick={() => store.setPref('showPinyin', !pinyin)}
              style={pinyin ? { color: 'var(--link-hover)', borderColor: '#f3d6c4' } : undefined}
            >
              {pinyin ? t('Pinyin on') : t('Pinyin off')}
            </button>
            <button
              type="button"
              className="pill-ink"
              onClick={() => store.setPref('showEnglish', !english)}
              style={english ? { color: 'var(--link-hover)', borderColor: '#f3d6c4' } : undefined}
            >
              {english ? t('English on') : t('English off')}
            </button>
          </>
        )}
      </div>

      <DialogueAudio text={text} />

      {listenFirst ? (
        <div className="hsk-listen-first-panel" aria-live="polite">
          <p className="hsk-listen-first-note">
            Teks ditutup sementara agar telinga menangkap suara dulu. Ketuk baris untuk mendengar ulang.
          </p>
          <div className="hsk-listen-first-list">
            {text.lines.map((line, i) => (
              <button
                key={i}
                type="button"
                className="hsk-listen-row"
                onClick={() => void speakLines([{ text: line.zh, rate: LINE_RATE }])}
              >
                <span className="hsk-listen-speaker">{line.speaker || `Baris ${i + 1}`}</span>
                <span className="hsk-listen-gist">{line.en || 'Ketuk untuk mendengar'}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <>
          {text.lines.map((line, i) => (
            <Line
              key={i}
              line={line}
              self={text.type === 'dialogue' && i % 2 === 1}
              showPinyin={pinyin}
              showEnglish={english}
              onWord={onWord}
            />
          ))}

          <p style={{ fontSize: 12, color: 'var(--muted-3)', marginTop: 6 }}>
            {t('Tap an underlined word for its meaning.')}
          </p>
        </>
      )}
    </>
  )
}

function VocabView({
  words,
  cursor,
  lesson,
}: {
  words: Vocab[]
  cursor: number
  lesson: number
}) {
  const word = words[cursor]
  return (
    <>
      <StepHead kicker={t('New words · {n} of {of}', { n: cursor + 1, of: words.length })} title="生词" />
      <FlipCard
        word={word}
        teach
        footer={
          <div className="row" style={{ marginTop: 14, gap: 8, justifyContent: 'center' }}>
            <span style={{ fontSize: 12, color: 'var(--on-red-3)', fontWeight: 700 }}>{t('Save to drill')}</span>
            <SaveStar zh={word.zh} lesson={lesson} size={22} onRed />
          </div>
        }
      />
      <p style={{ fontSize: 12, color: 'var(--muted-3)', marginTop: 18, textAlign: 'center' }}>
        {t('{hanzi}, pinyin, English, and a book sentence — Next steps through all {n} words.', { hanzi: '汉字', n: words.length })}
      </p>
    </>
  )
}

function GrammarView({
  points,
  cursor,
  onWord,
}: {
  points: GrammarPoint[]
  cursor: number
  onWord: (v: Vocab) => void
}) {
  const p = points[cursor]
  const headZh = hasHanzi(p.point) ? p.point : (p.examples[0]?.zh ?? '')
  useAutoSpeak(headZh, VOICE.xiaoxiao, LINE_RATE)

  return (
    <>
      <StepHead kicker={t('Grammar · {n} of {of}', { n: cursor + 1, of: points.length })} title="语言点" />

      <section className="metal" style={{ padding: 18 }}>
        <div className="zh on-red" style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.3 }} lang="zh-CN">
          <Glossed text={p.point} onWord={onWord} />
        </div>
        <div style={{ color: 'var(--gold)', fontWeight: 700, fontSize: 13, marginTop: 4 }}>{p.pinyin}</div>
        {hasHanzi(p.point) && (
          <div style={{ marginTop: 12 }}>
            <HearButton text={p.point} voice={VOICE.xiaoxiao} rate={LINE_RATE} label={t('Hear the pattern')} tone="on-red" />
          </div>
        )}
      </section>

      <p style={{ fontSize: 14, lineHeight: 1.6, color: '#3a3a40', marginTop: 16 }}>{p.explanation}</p>

      <h4 className="kicker-ink" style={{ margin: '20px 0 10px' }}>
        {t('Examples')}
      </h4>
      {p.examples.map((ex, i) => (
        <div className="card" key={i} style={{ marginBottom: 10, padding: 15 }}>
          <div className="zh" style={{ fontSize: 16, lineHeight: 1.75 }} lang="zh-CN">
            <Glossed text={ex.zh} onWord={onWord} />
          </div>
          <div style={{ fontSize: 12, color: 'var(--muted-2)', marginTop: 5 }}>{ex.pinyin}</div>
          <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 6 }}>{ex.en}</div>
          <div style={{ marginTop: 10 }}>
            <HearButton text={ex.zh} voice={VOICE.xiaoxiao} rate={LINE_RATE} label={t('Hear the line')} />
          </div>
        </div>
      ))}
    </>
  )
}

function QuizView({
  question,
  index,
  total,
  state,
  onPick,
  onWord,
}: {
  question: Question
  index: number
  total: number
  state: QuizState | undefined
  onPick: (picked: string, answer: string) => void
  onWord: (v: Vocab) => void
}) {
  const wrong = state?.wrong ?? []
  const solved = state?.solved ?? false
  const contextZh = question.context?.zh?.trim() ?? ''
  const chineseChoices = question.options
    .map((o) => o.label)
    .filter((label) => hasHanzi(label) && !/[A-Za-z]{3,}/.test(label))
  const choiceKey = chineseChoices.join('\u0001')
  const choicesPlaying = useSpeechActive(`lines|${choiceKey}`)

  useAutoSpeak(contextZh, VOICE.xiaoxiao, LINE_RATE)
  useAutoSpeakLines(contextZh ? [] : chineseChoices, VOICE.xiaoxiao, WORD_RATE)

  return (
    <>
      <StepHead kicker={total > 1 ? t('Check · {n} of {of}', { n: index + 1, of: total }) : t('Check')} title={question.prompt} />

      {question.context && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="zh" style={{ fontSize: 19, lineHeight: 1.7 }} lang="zh-CN">
            <Glossed text={question.context.zh} onWord={onWord} />
          </div>
          <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 8 }}>{question.context.en}</div>
          <div style={{ marginTop: 12 }}>
            <HearButton text={question.context.zh} voice={VOICE.xiaoxiao} rate={LINE_RATE} label={t('Hear the line')} />
          </div>
        </div>
      )}

      {!question.context && chineseChoices.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          <button
            type="button"
            className="hear hear-ink"
            data-on={choicesPlaying}
            aria-label={choicesPlaying ? t('Stop choices') : t('Hear choices')}
            aria-pressed={choicesPlaying}
            onPointerDown={() => unlockSpeech()}
            onClick={() => {
              if (choicesPlaying) {
                stopSpeech()
                return
              }
              void speakLines(
                chineseChoices.map((text) => ({ text, voice: VOICE.xiaoxiao, rate: WORD_RATE })),
                { group: `lines|${choiceKey}`, key: `lines|${choiceKey}` },
              )
            }}
          >
            <span>{choicesPlaying ? t('Playing') : t('Hear choices')}</span>
          </button>
        </div>
      )}

      <div style={{ display: 'grid', gap: 10 }}>
        {question.options.map((o) => {
          const isWrong = wrong.includes(o.zh)
          const st = solved && o.zh === question.answer ? 'correct' : isWrong ? 'wrong' : undefined
          const locked = solved || isWrong
          return (
            <button
              key={o.zh}
              className="option zh"
              data-state={st}
              disabled={locked}
              onPointerDown={() => unlockSpeech()}
              onClick={() => onPick(o.zh, question.answer)}
              lang="zh-CN"
            >
              {o.label}
            </button>
          )
        })}
      </div>

      {!solved && wrong.length > 0 && (
        <div className="explain pop" style={{ marginTop: 14, background: 'var(--warn-bg)', borderColor: 'var(--warn-line)', color: 'var(--warn)' }}>
          {t('Not quite — try another.')}
        </div>
      )}

      {solved && (
        <div className="explain pop" style={{ marginTop: 14 }}>
          ✅ {question.explanation}
        </div>
      )}
    </>
  )
}

function WriteView({ char, lesson }: { char: string; lesson: number }) {
  const [done, setDone] = useState(false)
  return (
    <>
      <StepHead kicker={t('Handwriting · Lesson {n}', { n: lesson })} title={t('Write {char}', { char })} />
      <div style={{ marginBottom: 14 }}>
        <ChineseHear text={char} voice={VOICE.xiaoxiao} rate={WORD_RATE} label={t('Hear the character')} />
      </div>
      <Writer char={char} onComplete={() => setDone(true)} />
      {done && (
        <div className="explain pop" style={{ marginTop: 18, background: 'var(--ok-bg)', borderColor: 'var(--ok-line)', color: 'var(--ok)' }}>
          ✅ {t('Stroke order correct.')}
        </div>
      )}
      <p style={{ fontSize: 12, color: 'var(--muted-3)', marginTop: 16, textAlign: 'center' }}>
        {t('Animate to watch the stroke order, then Practice to trace it yourself.')}
      </p>
    </>
  )
}

function NotesView({
  lesson,
  onWord,
  onOpenScene,
}: {
  lesson: number
  onWord: (v: Vocab) => void
  onOpenScene?: (sceneId: string) => void
}) {
  const l = getLesson(lesson)
  const linkedSceneMatch = useMemo(
    () => findScenesForWords(l.vocab.map((v) => v.zh), 'richie')[0] ?? null,
    [l.vocab],
  )
  const compare = l.extras.compare[0]
  const sameChar = l.extras.same_char[0]
  const culture = l.extras.culture[0]
  const words = sameCharWords(l)
  const examples = sameChar?.examples ?? []
  const leadZh =
    compare ? `${compare.a} ${compare.b}` : sameChar?.char || culture?.title_zh || ''
  useAutoSpeak(leadZh, VOICE.xiaoxiao, leadZh ? rateForChinese(leadZh) : WORD_RATE)

  return (
    <>
      <StepHead kicker={t('Notes')} title="提示" />

      {linkedSceneMatch && (
        <div style={{ marginBottom: 14 }}>
          <SceneBridgeCard
            scene={linkedSceneMatch.scene}
            matchedWords={linkedSceneMatch.matchedWords}
            onOpenScene={onOpenScene}
          />
        </div>
      )}

      {l.warmup.length > 0 && (
        <section className="card" style={{ marginBottom: 14 }}>
          <div className="kicker-ink">热身 · {t('Warm-up')}</div>
          <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
            {l.warmup.map((item, i) => (
              <p key={i} style={{ fontSize: 13, lineHeight: 1.65, color: '#3a3a40', margin: 0, whiteSpace: 'pre-wrap' }}>
                {item}
              </p>
            ))}
          </div>
        </section>
      )}

      {compare && (
        <section className="card" style={{ marginBottom: 14 }}>
          <div className="kicker-ink">{t('Easily confused')}</div>
          <div className="zh" style={{ fontSize: 24, fontWeight: 700, margin: '8px 0 10px' }} lang="zh-CN">
            {compare.a} — {compare.b}
          </div>
          <p style={{ fontSize: 13, lineHeight: 1.6, color: '#3a3a40', margin: 0, whiteSpace: 'pre-wrap' }}>{compare.note}</p>
          <div style={{ marginTop: 12 }}>
            <HearButton
              text={`${compare.a} ${compare.b}`}
              voice={VOICE.xiaoxiao}
              rate={WORD_RATE}
              label={t('Hear the pair')}
            />
          </div>
        </section>
      )}

      {sameChar && (
        <section className="metal" style={{ padding: 18, marginBottom: 14 }}>
          <div className="kicker">{t('Same character')}</div>
          <div
            className="zh on-red"
            style={{ fontSize: 40, fontWeight: 700, lineHeight: 1.1, margin: '6px 0 12px' }}
            lang="zh-CN"
          >
            {sameChar.char}
          </div>
          <div style={{ marginBottom: 12 }}>
            <HearButton text={sameChar.char} voice={VOICE.xiaoxiao} rate={WORD_RATE} label={t('Hear the character')} tone="on-red" />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {words.map((w) => (
              <button key={w.zh} className="pill zh" style={{ height: 34, fontSize: 14 }} onClick={() => onWord(w)} lang="zh-CN">
                {w.zh}
              </button>
            ))}
          </div>
          {examples.length > 0 && (
            <div style={{ marginTop: 14, display: 'grid', gap: 8 }}>
              {examples.map((ex, i) => (
                <div key={i} className="glass" style={{ borderRadius: 12, padding: 12 }}>
                  <div className="zh on-red" style={{ fontSize: 15, lineHeight: 1.7 }} lang="zh-CN">
                    <Glossed text={ex.zh} onWord={onWord} />
                  </div>
                  {ex.pinyin && (
                    <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.72)', marginTop: 5 }}>{ex.pinyin}</div>
                  )}
                  {ex.en && <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.86)', marginTop: 6 }}>{ex.en}</div>}
                  <div style={{ marginTop: 10 }}>
                    <HearButton text={ex.zh} voice={VOICE.xiaoxiao} rate={LINE_RATE} label={t('Hear the line')} tone="on-red" />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {culture && (
        <section className="card" style={{ marginBottom: 14 }}>
          <div className="kicker-ink">{t('Culture')}</div>
          <div className="zh" style={{ fontSize: 19, fontWeight: 700, margin: '8px 0 2px' }} lang="zh-CN">
            {culture.title_zh}
          </div>
          <div className="sub" style={{ marginBottom: 10 }}>
            {culture.title_en}
          </div>
          <p style={{ fontSize: 13, lineHeight: 1.65, color: '#3a3a40', margin: 0, whiteSpace: 'pre-wrap' }}>{culture.summary}</p>
          {hasHanzi(culture.title_zh) && (
            <div style={{ marginTop: 12 }}>
              <HearButton text={culture.title_zh} voice={VOICE.xiaoxiao} rate={LINE_RATE} label={t('Hear the title')} />
            </div>
          )}
        </section>
      )}

      {l.extras.exercises.length > 0 && (
        <section className="card">
          <div className="kicker-ink">练习 · {t('Exercises')}</div>
          <ol style={{ margin: '10px 0 0', paddingLeft: 18 }}>
            {l.extras.exercises.map((item, i) => (
              <li key={i} style={{ fontSize: 13, lineHeight: 1.65, color: '#3a3a40', marginBottom: 10, whiteSpace: 'pre-wrap' }}>
                {item}
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  )
}

function CompleteView({
  lesson,
  onReview,
  onOpenScene,
  onOpenSong,
}: {
  lesson: number
  onReview?: () => void
  onOpenScene?: (sceneId: string) => void
  onOpenSong?: (songId: string) => void
}) {
  const store = useStore()
  const l = getLesson(lesson)
  const vocabZhs = useMemo(() => l.vocab.map((v) => v.zh), [l.vocab])
  const knownSet = useMemo(
    () => buildKnownWordSet({ mastery: store.mastery, cards: store.cards }, 'richie'),
    [store.mastery, store.cards],
  )
  const lessonEval = useMemo(() => evaluateLessonInput(vocabZhs, knownSet), [vocabZhs, knownSet])
  const top1000Count = useMemo(() => vocabZhs.filter((zh) => isCoreSpokenWord(zh)).length, [vocabZhs])
  const realWorldRec = useMemo(
    () => recommendRealWorldInputForWords(vocabZhs, knownSet, 'richie'),
    [vocabZhs, knownSet],
  )
  const canOpenRec =
    realWorldRec &&
    ((realWorldRec.kind === 'scene' && Boolean(onOpenScene)) ||
      (realWorldRec.kind === 'song' && Boolean(onOpenSong)))
  const linkedSceneMatch = useMemo(
    () => findScenesForWords(vocabZhs, 'richie')[0] ?? null,
    [vocabZhs],
  )
  return (
    <div style={{ textAlign: 'center', paddingTop: 24 }}>
      <div className="medal pop">
        <CheckIcon size={46} />
      </div>
      <h2 className="h1" style={{ marginTop: 20 }}>
        {t('Lesson complete!')}
      </h2>
      <p className="sub" style={{ marginTop: 8 }}>
        {l.title.zh} · {l.title.en}
      </p>
      <div className="row" style={{ justifyContent: 'center', marginTop: 20, flexWrap: 'wrap', gap: 6 }}>
        <span className="pill-ink">+{XP_PER_LESSON} XP</span>
        <span className="pill-ink">{t('+{n} words', { n: l.vocab.length })}</span>
        <span className="pill-ink">Paham {lessonEval.comprehensionPct}%</span>
        {top1000Count > 0 && <span className="pill-ink">{top1000Count} kata inti Top 1.000</span>}
      </div>
      {onReview && (
        <button className="btn" style={{ marginTop: 22 }} onClick={onReview}>
          {t('Review these {n} words now', { n: l.vocab.length })}
        </button>
      )}
      {canOpenRec && realWorldRec ? (
        <div style={{ textAlign: 'left', marginTop: 18 }}>
          <button
            type="button"
            className="input-loop-rec"
            onClick={() => {
              if (realWorldRec.kind === 'scene') onOpenScene?.(realWorldRec.id)
              else onOpenSong?.(realWorldRec.id)
            }}
          >
            <span className="input-loop-rec-kicker">Langsung pakai di kehidupan nyata</span>
            <span className="input-loop-rec-main">
              <strong>{realWorldRec.title}</strong>
              <span className={`song-comp-label is-zone-${realWorldRec.evaluation.zone}`}>
                {realWorldRec.evaluation.zoneLabel} · {realWorldRec.subtitle}
              </span>
            </span>
          </button>
        </div>
      ) : linkedSceneMatch ? (
        <div style={{ textAlign: 'left', marginTop: 18 }}>
          <SceneBridgeCard
            scene={linkedSceneMatch.scene}
            matchedWords={linkedSceneMatch.matchedWords}
            onOpenScene={onOpenScene}
          />
        </div>
      ) : null}
      <p style={{ fontSize: 12, color: 'var(--muted-3)', marginTop: 16, lineHeight: 1.5 }}>
        {t('All {n} new words from this lesson are now in your review deck.', { n: l.vocab.length })}
      </p>
    </div>
  )
}
