import type { CoupleMemberId } from '../../lib/coupleProfile.ts'
import type { SceneArenaId, SceneArenaMeta } from './types.ts'

export const SCENE_ARENAS: readonly SceneArenaMeta[] = [
  {
    id: 'kantor',
    label: 'Kantor',
    zh: '职场',
    icon: '💼',
    shortHint: 'Magang, progres & rapat',
  },
  {
    id: 'bisnis',
    label: 'Bisnis',
    zh: '谈生意',
    icon: '🤝',
    shortHint: 'Founder, harga & WeChat',
  },
  {
    id: 'kampus',
    label: 'Kampus',
    zh: '校园面试',
    icon: '🎓',
    shortHint: 'ZJU, dosen & interview',
  },
  {
    id: 'harian',
    label: 'Harian',
    zh: '日常生存',
    icon: '☕',
    shortHint: 'Kopi, DiDi & kurir',
  },
  {
    id: 'ngobrol',
    label: 'Ngobrol',
    zh: '日常聊天',
    icon: '💬',
    shortHint: 'Reaksi spontan & janji',
  },
] as const

export const ARENA_BY_ID: Record<SceneArenaId, SceneArenaMeta> = Object.fromEntries(
  SCENE_ARENAS.map((a) => [a.id, a]),
) as Record<SceneArenaId, SceneArenaMeta>

/** Richie prioritizes work/business/campus; Renita starts with audio-first daily & chat arenas. */
export const ARENA_PRIORITY_BY_MEMBER: Record<CoupleMemberId, readonly SceneArenaId[]> = {
  richie: ['kantor', 'bisnis', 'kampus', 'harian', 'ngobrol'],
  renita: ['harian', 'ngobrol', 'kampus', 'kantor', 'bisnis'],
}
