/**
 * Living Scenes (`场景短句 / 即时沟通`) curriculum types.
 * Every unit teaches a real-life situation through whole spoken chunks first,
 * then unlocks Hanzi + textbook-vs-native contrast + substitution patterns + FSRS mapping.
 */

export type SceneArenaId = 'kantor' | 'bisnis' | 'kampus' | 'harian' | 'ngobrol'

export interface SceneArenaMeta {
  id: SceneArenaId
  label: string
  zh: string
  icon: string
  shortHint: string
}

export interface SceneLine {
  speaker: 'partner' | 'you'
  speakerLabel: string
  zh: string
  pinyin: string
  id: string
  en: string
  /** Optional voice override so partner and learner sound distinct. */
  voice?: string
}

export interface TextbookVsNative {
  textbookZh: string
  textbookPinyin: string
  textbookNote: string
  nativeZh: string
  nativePinyin: string
  nativeNote: string
}

export interface SubstitutionSlot {
  zh: string
  pinyin: string
  id: string
  /** Full spoken sentence when this slot is plugged into the pattern. */
  fullZh: string
  fullPinyin: string
  fullId: string
}

export interface SubstitutionPattern {
  patternZh: string
  patternPinyin: string
  patternId: string
  slots: [SubstitutionSlot, SubstitutionSlot, SubstitutionSlot]
}

export interface LivingChunk {
  zh: string
  pinyin: string
  id: string
  en: string
  /** Short cue of when natives drop this chunk. */
  usageCue: string
}

export interface RoleplayCue {
  id: string
  /** Short Indonesian situational cue shown during listening / reflex. */
  situationId: string
  /** Partner audio trigger line. */
  partnerZh: string
  partnerPinyin: string
  partnerId: string
  /** Ideal native reply. */
  targetZh: string
  targetPinyin: string
  targetId: string
  /** Additional natural native replies accepted as exact/close. */
  acceptedVariants: string[]
  /** Key Hanzi chunks that prove the learner nailed the core meaning. */
  keyChunks: string[]
  /** Short spoken hint if learner taps Hint. */
  hintId: string
}

export interface LivingScene {
  id: string
  arena: SceneArenaId
  order: number
  title: string
  titleZh: string
  /** 1 concise Indonesian sentence describing where you are and what you need to say. */
  situation: string
  durationSec: number
  /** Audio-first friendly for HSK 1-2 learners (Renita). */
  renitaFriendly: boolean
  /** Short natural 2-4 line dialogue (15-30s). */
  dialogue: SceneLine[]
  /** 2-3 whole living phrases taught as chunks (not isolated characters). */
  chunks: LivingChunk[]
  /** Crisp stiff textbook vs real native China contrast. */
  comparison: TextbookVsNative
  /** 1 pattern -> 3 real-life substitutions. */
  substitution: SubstitutionPattern
  /** 1-2 live shadowing / roleplay turns (also powers 60s Reflex Drill & Recall Refleks). */
  roleplay: RoleplayCue[]
  /** Verified vocabulary mapped into FSRS + 🛡️ AMAN. */
  hsk4Words: string[]
  kerjaWords: string[]
  hsk1Words: string[]
}
