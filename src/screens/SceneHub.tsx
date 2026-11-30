import { useEffect, useMemo, useState } from 'react'
import { AudioNoticeInline } from '../components/AudioStatus'
import { BoltIcon, CloseIcon } from '../components/Icons'
import { StudyMusic } from '../components/StudyMusic'
import {
  ALL_SCENES,
  ARENA_BY_ID,
  ARENA_PRIORITY_BY_MEMBER,
  type LivingScene,
  type SceneArenaId,
} from '../data/scenes/index.ts'
import { buildKnownWordSet, evaluateSceneInput } from '../lib/comprehensibleInput'
import { useCoupleProfile } from '../lib/coupleProfile'
import { readHsk1Progress, subscribeHsk1Progress } from '../lib/hsk1'
import {
  orderedScenesForMember,
  readSceneProgress,
  sceneWordBadge,
  subscribeSceneProgress,
} from '../lib/scenes'
import { useStore } from '../store/store'
import '../styles/scenes.css'
import '../styles/songs.css'

export function SceneHub({
  onSelectScene,
  onStartReflex,
  onClose,
}: {
  onSelectScene: (scene: LivingScene) => void
  onStartReflex: () => void
  onClose: () => void
}) {
  const store = useStore()
  const { activeId } = useCoupleProfile()
  const [progress, setProgress] = useState(readSceneProgress)
  const [hsk1Progress, setHsk1Progress] = useState(readHsk1Progress)
  const [arenaFilter, setArenaFilter] = useState<'all' | SceneArenaId>('all')

  useEffect(() => subscribeSceneProgress(setProgress), [])
  useEffect(() => subscribeHsk1Progress(setHsk1Progress), [])

  const knownSet = useMemo(
    () =>
      buildKnownWordSet(
        {
          mastery: store.mastery,
          cards: store.cards,
          hsk1: activeId === 'renita' ? hsk1Progress : null,
        },
        activeId,
      ),
    [store.mastery, store.cards, hsk1Progress, activeId],
  )

  const evalById = useMemo(
    () => Object.fromEntries(ALL_SCENES.map((s) => [s.id, evaluateSceneInput(s, knownSet, activeId)])),
    [knownSet, activeId],
  )

  const arenas = useMemo(
    () => ARENA_PRIORITY_BY_MEMBER[activeId].map((id) => ARENA_BY_ID[id]),
    [activeId],
  )

  const scenes = useMemo(() => {
    const ordered = orderedScenesForMember(activeId, progress, knownSet)
    if (arenaFilter === 'all') return ordered
    return ordered.filter((s) => s.arena === arenaFilter)
  }, [activeId, progress, knownSet, arenaFilter])

  const doneSet = useMemo(() => new Set(progress.completedScenes), [progress.completedScenes])

  return (
    <div className="overlay scene-overlay" role="dialog" aria-modal="true" aria-label="Adegan Nyata">
      <header className="scene-head">
        <div className="scene-head-left">
          <button type="button" className="focus-icon" aria-label="Tutup adegan" onClick={onClose}>
            <CloseIcon size={20} />
          </button>
        </div>
        <span className="scene-head-title">Adegan Nyata</span>
        <div className="scene-head-right">
          <StudyMusic compact />
        </div>
      </header>
      <AudioNoticeInline />

      <main className="scene-body">
        <div className="scene-meta-row">
          <div>
            <strong style={{ fontSize: 16 }}>
              {progress.completedScenes.length}/{ALL_SCENES.length} selesai
            </strong>
            <div className="scene-turn-id">
              {activeId === 'renita'
                ? 'Dengar & ucap dulu, Hanzi menyusul'
                : 'Frasa sehari-hari terhubung ke HSK 4'}
            </div>
          </div>
          <button type="button" className="home-scene-soft-btn" onClick={onStartReflex}>
            <BoltIcon size={15} />
            <span>Refleks 60 dtk</span>
          </button>
        </div>

        <div className="scene-filter-row" role="tablist" aria-label="Filter arena">
          <button
            type="button"
            role="tab"
            aria-selected={arenaFilter === 'all'}
            className={`scene-filter-pill${arenaFilter === 'all' ? ' is-on' : ''}`}
            onClick={() => setArenaFilter('all')}
          >
            Semua ({ALL_SCENES.length})
          </button>
          {arenas.map((a) => (
            <button
              key={a.id}
              type="button"
              role="tab"
              aria-selected={arenaFilter === a.id}
              className={`scene-filter-pill${arenaFilter === a.id ? ' is-on' : ''}`}
              onClick={() => setArenaFilter(a.id)}
            >
              {a.label}
            </button>
          ))}
        </div>

        <div className="scene-hub-list">
          {scenes.map((scene) => {
            const arena = ARENA_BY_ID[scene.arena]
            const isDone = doneSet.has(scene.id)
            const best = progress.bestSceneScores[scene.id]
            const comp = evalById[scene.id]
            return (
              <button
                key={scene.id}
                type="button"
                className="scene-list-row"
                onClick={() => onSelectScene(scene)}
              >
                <div className="scene-list-top">
                  <span className="scene-kicker">{arena.label}</span>
                  {isDone ? (
                    <span className="scene-done-tag">Selesai{best ? ` · ${best}%` : ''}</span>
                  ) : (
                    <span className="scene-meta-muted">{sceneWordBadge(scene, activeId)}</span>
                  )}
                </div>
                <span className="scene-list-title">{scene.title}</span>
                <span className="scene-situation">{scene.situation}</span>
                {comp && (
                  <span className={`song-comp-label is-zone-${comp.zone}`} style={{ marginTop: 2 }}>
                    <span className="song-zone-tag">{comp.zoneLabel}</span>
                    {' · '}
                    {comp.summaryLine}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </main>
    </div>
  )
}
