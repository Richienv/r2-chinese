/**
 * Per-profile What's New state, audience filtering, and non-intrusive reveal gating.
 * Stored strictly under `yulu.seen-release.v1.<memberId>` (never touches learning progress).
 * Pure TypeScript so Node's native test runner executes it directly.
 */

import {
  APP_RELEASES,
  LATEST_RELEASE_ID,
  type AppRelease,
  type WhatsNewItem,
} from '../data/whatsNew.ts'
import type { CoupleMemberId } from './coupleProfile.ts'

export const SEEN_RELEASE_KEY_PREFIX = 'yulu.seen-release.v1.'

interface StorageLike {
  getItem(key: string): string | null
  setItem?(key: string, value: string): void
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

export function seenReleaseKeyFor(memberId: CoupleMemberId): string {
  return `${SEEN_RELEASE_KEY_PREFIX}${memberId}`
}

export function getLatestRelease(): AppRelease {
  return APP_RELEASES.find((r) => r.id === LATEST_RELEASE_ID) ?? APP_RELEASES[0]
}

export function getReleaseItemsForMember(
  release: AppRelease,
  memberId: CoupleMemberId,
): WhatsNewItem[] {
  return release.items.filter(
    (item) => item.audience === 'all' || item.audience === memberId,
  )
}

export function getSeenReleaseId(
  memberId: CoupleMemberId,
  storage?: StorageLike | null,
): string | null {
  const s = resolveStorage(storage)
  if (!s) return null
  try {
    const raw = s.getItem(seenReleaseKeyFor(memberId))
    return raw && raw.trim() ? raw.trim() : null
  } catch {
    return null
  }
}

export function markReleaseSeen(
  memberId: CoupleMemberId,
  releaseId: string = LATEST_RELEASE_ID,
  storage?: StorageLike | null,
): void {
  const s = resolveStorage(storage)
  if (!s?.setItem) return
  try {
    s.setItem(seenReleaseKeyFor(memberId), releaseId)
  } catch {
    /* ignore storage quota failures */
  }
}

export function hasUnseenRelease(
  memberId: CoupleMemberId,
  storage?: StorageLike | null,
): boolean {
  const latest = getLatestRelease()
  if (!latest) return false
  const items = getReleaseItemsForMember(latest, memberId)
  if (items.length === 0) return false
  return getSeenReleaseId(memberId, storage) !== latest.id
}

export function readWhatsNewQueryParam(search?: string): boolean {
  const raw =
    search !== undefined
      ? search
      : typeof window !== 'undefined'
        ? window.location.search
        : ''
  if (!raw) return false
  try {
    const params = new URLSearchParams(raw)
    return params.get('whatsnew') === '1'
  } catch {
    return false
  }
}

export function shouldAutoOpenWhatsNew(opts: {
  memberId: CoupleMemberId
  onboardingOpen: boolean
  hasActiveOverlay: boolean
  hasRevealOpen: boolean
  forceQueryParam?: boolean
  storage?: StorageLike | null
}): boolean {
  if (opts.hasRevealOpen) return false
  if (opts.forceQueryParam) return true
  if (opts.onboardingOpen || opts.hasActiveOverlay) return false
  return hasUnseenRelease(opts.memberId, opts.storage)
}
