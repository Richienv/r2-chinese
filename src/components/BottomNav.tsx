import { forwardRef, useLayoutEffect, useRef } from 'react'
import { BarsIcon, BookIcon, HeartIcon, HomeIcon, UserIcon } from './Icons'
import { t } from '../lib/i18n'
import {
  advanceDockSpring,
  dockSpringAt,
  dockSpringSettled,
  type DockSpring,
  type DockTarget,
} from '../lib/navigationMotion'
import '../styles/bottom-navigation.css'

export type NavigationTab = 'home' | 'learn' | 'couple' | 'stats' | 'profile'

const DESTINATIONS = [
  { key: 'home', label: t('Home'), Icon: HomeIcon },
  { key: 'learn', label: t('Materials'), Icon: BookIcon },
  { key: 'couple', label: 'Berdua', Icon: HeartIcon },
  { key: 'stats', label: t('Progress'), Icon: BarsIcon },
  { key: 'profile', label: t('Profile'), Icon: UserIcon },
] as const

/** A flow-layout dock: measured spring motion never changes the navigation semantics. */
export const BottomNav = forwardRef<
  HTMLElement,
  {
    tab: NavigationTab
    onTabChange: (tab: NavigationTab) => void
    syncStatus?: string
    onSyncNow?: () => void
    coupleUnread?: number
    partnerOnline?: boolean
  }
>(function BottomNav(
  { tab, onTabChange, syncStatus = 'saved', onSyncNow, coupleUnread = 0, partnerOnline = false },
  navRef,
) {
  const dock = useRef<HTMLDivElement>(null)
  const indicator = useRef<HTMLSpanElement>(null)
  const buttons = useRef<Partial<Record<NavigationTab, HTMLButtonElement>>>({})
  const active = useRef(tab)
  active.current = tab
  const target = useRef<DockTarget>({ x: 0, width: 0 })
  const spring = useRef<DockSpring>(dockSpringAt(target.current))
  const initialized = useRef(false)
  const frame = useRef(0)
  const lastTime = useRef(0)
  const reduced = useRef(false)
  const flourishes = useRef<Animation[]>([])

  function paint() {
    const marker = indicator.current
    if (!marker) return
    marker.style.width = '100px'
    marker.style.transform = `translate3d(${spring.current.x.position.toFixed(3)}px, 0, 0) scaleX(${Math.max(0.01, spring.current.width.position / 100).toFixed(4)})`
    marker.dataset.ready = 'true'
  }

  function animate(time: number) {
    const elapsed = lastTime.current ? (time - lastTime.current) / 1000 : 1 / 60
    lastTime.current = time
    spring.current = advanceDockSpring(spring.current, target.current, elapsed)
    if (dockSpringSettled(spring.current, target.current)) {
      spring.current = dockSpringAt(target.current)
      frame.current = 0
      lastTime.current = 0
      paint()
      return
    }
    paint()
    frame.current = window.requestAnimationFrame(animate)
  }

  function measure() {
    const container = dock.current
    const selected = buttons.current[active.current]
    if (!container || !selected) return
    const surface = container.getBoundingClientRect()
    const button = selected.getBoundingClientRect()
    target.current = { x: button.left - surface.left - container.clientLeft + 3, width: button.width - 6 }
    if (!initialized.current || reduced.current) {
      window.cancelAnimationFrame(frame.current)
      frame.current = 0
      lastTime.current = 0
      initialized.current = true
      spring.current = dockSpringAt(target.current)
      paint()
    } else if (!frame.current && !dockSpringSettled(spring.current, target.current))
      frame.current = window.requestAnimationFrame(animate)
  }

  useLayoutEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const syncMotion = () => {
      reduced.current = motion.matches
      if (motion.matches) {
        flourishes.current.forEach((animation) => animation.cancel())
        flourishes.current = []
        measure()
      }
    }
    syncMotion()
    motion.addEventListener('change', syncMotion)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    if (dock.current) observer?.observe(dock.current)
    window.addEventListener('resize', measure)
    measure()
    return () => {
      window.cancelAnimationFrame(frame.current)
      frame.current = 0
      lastTime.current = 0
      observer?.disconnect()
      window.removeEventListener('resize', measure)
      motion.removeEventListener('change', syncMotion)
      flourishes.current.forEach((animation) => animation.cancel())
      flourishes.current = []
    }
  }, [])

  useLayoutEffect(measure, [tab])

  function select(next: NavigationTab) {
    if (next === active.current) return
    flourishes.current.forEach((animation) => animation.cancel())
    flourishes.current = []
    const button = buttons.current[next]
    const icon = button?.querySelector<HTMLElement>('.bottom-nav-icon')
    const label = button?.querySelector<HTMLElement>('.bottom-nav-label')
    if (!reduced.current && icon && label && typeof icon.animate === 'function') {
      flourishes.current = [
        icon.animate(
          [
            { transform: 'translateY(0) rotate(0) scale(1)', offset: 0 },
            { transform: 'translateY(-2px) rotate(0) scale(1.03)', offset: 0.42 },
            { transform: 'translateY(0) rotate(0) scale(1)', offset: 0.76 },
            { transform: 'translateY(0) rotate(0) scale(1)', offset: 1 },
          ],
          { duration: 240, easing: 'cubic-bezier(.2,.8,.3,1)' },
        ),
        label.animate(
          [
            { opacity: 0.6, transform: 'translateY(2px)' },
            { opacity: 1, transform: 'translateY(0)' },
          ],
          { duration: 200, easing: 'ease-out' },
        ),
      ]
    }
    onTabChange(next)
  }

  const syncLabel =
    syncStatus === 'saved'
      ? t('Synced · Laptop ↔ iPhone')
      : syncStatus === 'pending'
        ? t('Syncing…')
        : syncStatus === 'offline'
          ? t('Offline · local')
          : t('Local device')

  return (
    <nav ref={navRef} className="bottom-nav" aria-label={t('Main')}>
      <div className="desktop-nav-top">
        <div className="desktop-nav-brand">
          <span className="desktop-nav-logo" aria-hidden="true">语</span>
          <div>
            <strong>Yulu</strong>
            <small>Mandarin HSK</small>
          </div>
        </div>
        <div ref={dock} className="bottom-nav-dock">
          <span ref={indicator} className="bottom-nav-marker" aria-hidden="true" />
          {DESTINATIONS.map(({ key, label, Icon }) => (
            <button
              key={key}
              ref={(button) => {
                if (button) buttons.current[key] = button
                else delete buttons.current[key]
              }}
              type="button"
              className="bottom-nav-item"
              aria-current={tab === key ? 'page' : undefined}
              onClick={() => select(key)}
            >
              <span className="bottom-nav-icon" aria-hidden="true">
                {key === 'couple' ? <HeartIcon size={21} filled={tab === 'couple'} /> : <Icon size={21} />}
                {key === 'couple' && partnerOnline && <i className="bottom-nav-online-dot" />}
                {key === 'couple' && coupleUnread > 0 && (
                  <b className="bottom-nav-badge">{coupleUnread > 9 ? '9+' : coupleUnread}</b>
                )}
              </span>
              <span className="bottom-nav-label">{label}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="desktop-nav-footer">
        <button
          type="button"
          className={`desktop-sync-pill is-${syncStatus}`}
          onClick={onSyncNow}
          disabled={!onSyncNow || syncStatus === 'pending'}
          title={syncLabel}
        >
          <span className="desktop-sync-dot" aria-hidden="true" />
          <span>{syncLabel}</span>
        </button>
      </div>
    </nav>
  )
})
