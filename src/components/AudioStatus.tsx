import { useSpeechSnapshot } from './Hear'
import { VolumeOffIcon } from './Icons'
import { speak, stopSpeech } from '../lib/speech'
import { t } from '../lib/i18n'
import { useStore } from '../store/store'

function AudioBannerContent({ inline }: { inline?: boolean }) {
  const snapshot = useSpeechSnapshot()
  const store = useStore()
  const soundMuted = !store.prefs.soundOn
  const hasError = Boolean(snapshot.error)
  if (!hasError && !(inline && soundMuted)) return null

  const isMutedError = soundMuted || snapshot.error?.toLowerCase().includes('sound is off') || snapshot.error?.toLowerCase().includes('suaranya lagi mati')
  return (
    <aside
      className={inline ? 'audio-inline-bar' : 'audio-status'}
      role="status"
      aria-live="polite"
    >
      <VolumeOffIcon size={14} />
      <span className="audio-inline-msg">
        {isMutedError ? 'Suara nonaktif' : snapshot.error}
      </span>
      {isMutedError ? (
        <button
          type="button"
          className="audio-inline-action"
          onClick={() => {
            store.setPref('soundOn', true)
            stopSpeech()
          }}
        >
          Nyalakan
        </button>
      ) : (
        snapshot.text && (
          <button type="button" className="audio-inline-action" onClick={() => void speak(snapshot.text)}>
            {t('Retry audio')}
          </button>
        )
      )}
      {hasError && (
        <button type="button" className="audio-inline-dismiss" onClick={stopSpeech} aria-label={t('Dismiss')}>
          ×
        </button>
      )}
    </aside>
  )
}

/** Slim in-flow notice placed directly beneath a session header so it NEVER overlaps cards. */
export function AudioNoticeInline() {
  return <AudioBannerContent inline />
}

/** Quiet bottom-docked fallback outside full-screen learning overlays. */
export function AudioStatus({ hidden = false }: { hidden?: boolean }) {
  if (hidden) return null
  return <AudioBannerContent />
}
