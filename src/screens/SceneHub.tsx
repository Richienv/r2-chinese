import { useEffect, useMemo, useState } from 'react'
import { CloseIcon } from '../components/Icons'
import { MemberBadge } from '../components/MemberBadge'
import { StudyMusic } from '../components/StudyMusic'
import {
  ALL_SCENES,
  ARENA_BY_ID,
  ARENA_PRIORITY_BY_MEMBER,
  type LivingScene,
  type SceneArenaId,
} from '../data/scenes/index.ts'
import { useCoupleProfile } from '../lib/coupleProfile'
import {
  orderedScenesForMember,
  readSceneProgress,
  sceneWordBadge,
  subscribeSceneProgress,
} from '../lib/scenes'
import '../styles/scenes.css'

export function SceneHub({
  onSelectScene,
  onStartReflex,
  onClose,
}: {
  onSelectScene: (scene: LivingScene) => void
  onStartReflex: () => void
  onClose: () => void
}) {
  const { activeId } = useCoupleProfile()
  const [progress, setProgress] = useState(readSceneProgress)
  const [arenaFilter, setArenaFilter] = useState<'all' | SceneArenaId>('all')

  useEffect(() => subscribeSceneProgress(setProgress), [])

  const arenas = useMemo(
    () => ARENA_PRIORITY_BY_MEMBER[activeId].map((id) => ARENA_BY_ID[id]),
    [activeId],
  )

  const scenes = useMemo(() => {
    const ordered = orderedScenesForMember(activeId, progress)
    if (arenaFilter === 'all') return ordered
    return ordered.filter((s) => s.arena === arenaFilter)
  }, [activeId, progress, arenaFilter])

  const doneSet = useMemo(() => new Set(progress.completedScenes), [progress.completedScenes])

  return (
    <div className="overlay scene-overlay" role="dialog" aria-modal="true" aria-label="Adegan Nyata">
      <header className="scene-head">
        <div className="scene-head-left">
          <button type="button" className="focus-icon" aria-label="Tutup adegan" onClick={onClose}>
            <CloseIcon size={20} />
          </button>
          <StudyMusic compact />
        </div>
        <span className="scene-head-title">Adegan Nyata</span>
        <div className="scene-head-right">
          <MemberBadge compact />
        </div>
      </header>

      <main className="scene-body">
        <div className="scene-card" style={{ padding: 14 }}>
          <div className="scene-meta-row">
            <div>
              <strong style={{ fontSize: 16 }}>
                {progress.completedScenes.length}/{ALL_SCENES.length} Adegan
              </strong>
              <div className="scene-turn-id">
                {activeId === 'renita'
                  ? 'Mode Audio & Ucap Dulu'
                  : 'Frasa hidup + kunci kata HSK 4'}
              </div>
            </div>
            <button type="button" className="home-scene-cta" onClick={onStartReflex}>
              ⚡ Refleks 60d
            </button>
          </div>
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
              {a.icon} {a.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {scenes.map((scene) => {
            const arena = ARENA_BY_ID[scene.arena]
            const isDone = doneSet.has(scene.id)
            const best = progress.bestSceneScores[scene.id]
            return (
              <button
                key={scene.id}
                type="button"
                className="scene-list-card"
                onClick={() => onSelectScene(scene)}
              >
                <div className="scene-list-top">
                  <span className="scene-arena-chip">
                    {arena.icon} {arena.label}
                  </span>
                  {isDone ? (
                    <span className="scene-done-pill">✓ {best ? `${best}%` : 'Selesai'}</span>
                  ) : (
                    <span className="scene-hsk-chip">{sceneWordBadge(scene, activeId)}</span>
                  )}
                </div>
                <span className="scene-list-title">{scene.title}</span>
                <span className="scene-situation">{scene.situation}</span>
              </button>
            )
          })}
        </div>
      </main>
    </div>
  )
}
