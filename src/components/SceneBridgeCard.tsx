import { ARENA_BY_ID, type LivingScene } from '../data/scenes/index.ts'
import { speak } from '../lib/speech'
import { ChevronRight, VolumeIcon } from './Icons'

/**
 * Calm, single-surface bridge showing how a textbook lesson/unit is actually spoken in China,
 * with one quiet action to practice in the linked Living Scene.
 */
export function SceneBridgeCard({
  scene,
  matchedWords,
  buttonLabel = 'Praktik di Adegan Nyata',
  pinyinFirst = false,
  onOpenScene,
}: {
  scene: LivingScene
  matchedWords?: string[]
  buttonLabel?: string
  pinyinFirst?: boolean
  onOpenScene?: (sceneId: string) => void
}) {
  const arena = ARENA_BY_ID[scene.arena]
  return (
    <section className="scene-bridge-card" aria-label="Dipakai di dunia nyata">
      <div className="scene-bridge-head">
        <span className="scene-bridge-kicker">Dipakai di dunia nyata · {arena.label}</span>
        {matchedWords && matchedWords.length > 0 && (
          <span className="scene-bridge-words" lang="zh-CN">
            {matchedWords.slice(0, 3).join(' · ')}
          </span>
        )}
      </div>

      <div className="scene-bridge-pair">
        <div className="scene-bridge-row is-textbook">
          <span className="scene-bridge-tag">Buku teks</span>
          <p className="scene-bridge-zh" lang="zh-CN">{scene.comparison.textbookZh}</p>
        </div>

        <button
          type="button"
          className="scene-bridge-row is-native"
          onClick={() => void speak(scene.comparison.nativeZh)}
        >
          <div className="scene-bridge-row-top">
            <span className="scene-bridge-tag">Sehari-hari</span>
            <VolumeIcon size={15} />
          </div>
          {pinyinFirst ? (
            <>
              <p className="scene-bridge-py-main">{scene.comparison.nativePinyin}</p>
              <p className="scene-bridge-zh-soft" lang="zh-CN">{scene.comparison.nativeZh}</p>
            </>
          ) : (
            <>
              <p className="scene-bridge-zh is-strong" lang="zh-CN">{scene.comparison.nativeZh}</p>
              <p className="scene-bridge-py">{scene.comparison.nativePinyin}</p>
            </>
          )}
        </button>
      </div>

      {onOpenScene && (
        <button
          type="button"
          className="scene-bridge-cta"
          onClick={() => onOpenScene(scene.id)}
        >
          <span>{buttonLabel}: {scene.title}</span>
          <ChevronRight size={16} />
        </button>
      )}
    </section>
  )
}
