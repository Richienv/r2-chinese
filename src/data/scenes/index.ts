import { BISNIS_SCENES } from './bisnis.ts'
import { HARIAN_SCENES } from './harian.ts'
import { KAMPUS_SCENES } from './kampus.ts'
import { KANTOR_SCENES } from './kantor.ts'
import { NGOBROL_SCENES } from './ngobrol.ts'
import type { LivingScene, RoleplayCue, SceneArenaId } from './types.ts'

export * from './types.ts'
export * from './arenas.ts'

export const ALL_SCENES: readonly LivingScene[] = [
  ...KANTOR_SCENES,
  ...BISNIS_SCENES,
  ...KAMPUS_SCENES,
  ...HARIAN_SCENES,
  ...NGOBROL_SCENES,
]

export const SCENES_BY_ID: Record<string, LivingScene> = Object.fromEntries(
  ALL_SCENES.map((s) => [s.id, s]),
)

export const SCENES_BY_ARENA: Record<SceneArenaId, LivingScene[]> = {
  kantor: KANTOR_SCENES,
  bisnis: BISNIS_SCENES,
  kampus: KAMPUS_SCENES,
  harian: HARIAN_SCENES,
  ngobrol: NGOBROL_SCENES,
}

const WORD_TO_SCENE = new Map<string, LivingScene>()
for (const scene of ALL_SCENES) {
  for (const w of [...scene.hsk4Words, ...scene.kerjaWords, ...scene.hsk1Words]) {
    if (!WORD_TO_SCENE.has(w)) WORD_TO_SCENE.set(w, scene)
  }
}

/** Find a living scene that uses a given HSK/Kerja word so Review can offer `Refleks Situasi` mode. */
export function findSceneForWord(zh: string): LivingScene | null {
  return WORD_TO_SCENE.get(zh) ?? null
}

export interface ReflexRound {
  scene: LivingScene
  cue: RoleplayCue
}

/** Build all reflex rounds with their parent scene. */
export const ALL_REFLEX_ROUNDS: readonly ReflexRound[] = ALL_SCENES.flatMap((scene) =>
  scene.roleplay.map((cue) => ({ scene, cue })),
)
