import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'
import {
  APP_RELEASES,
  LATEST_RELEASE_ID,
  VALID_WHATS_NEW_ROUTES,
} from '../src/data/whatsNew.ts'
import {
  SEEN_RELEASE_KEY_PREFIX,
  getLatestRelease,
  getReleaseItemsForMember,
  getSeenReleaseId,
  hasUnseenRelease,
  markReleaseSeen,
  readWhatsNewQueryParam,
  seenReleaseKeyFor,
  shouldAutoOpenWhatsNew,
} from '../src/lib/whatsNew.ts'

const root = fileURLToPath(new URL('..', import.meta.url))

function makeMemoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v))
    },
    keys: () => [...map.keys()],
  }
}

test('APP_RELEASES registry obeys permanent release notes contract (LATEST_RELEASE_ID, required copy, valid routes)', () => {
  assert.ok(APP_RELEASES.length >= 1, 'APP_RELEASES must contain at least one release')
  assert.equal(
    APP_RELEASES[0].id,
    LATEST_RELEASE_ID,
    'LATEST_RELEASE_ID must strictly match the newest release at APP_RELEASES[0].id',
  )
  assert.equal(getLatestRelease().id, LATEST_RELEASE_ID)

  const seenReleaseIds = new Set()
  const validRoutes = new Set(VALID_WHATS_NEW_ROUTES)

  for (const rel of APP_RELEASES) {
    assert.ok(rel.id.trim().length > 0)
    assert.ok(!seenReleaseIds.has(rel.id), `Duplicate release id: ${rel.id}`)
    seenReleaseIds.add(rel.id)
    assert.ok(rel.versionLabel.trim().length > 0, `${rel.id} versionLabel`)
    assert.ok(rel.versionShort.trim().length > 0, `${rel.id} versionShort`)
    assert.ok(rel.headline.trim().length > 0 && rel.headlineEn.trim().length > 0, `${rel.id} headline`)
    assert.ok(rel.subheadline.trim().length > 0 && rel.subheadlineEn.trim().length > 0, `${rel.id} subheadline`)
    assert.ok(rel.items.length >= 1 && rel.items.length <= 5, `${rel.id} should keep 1..5 concise highlights`)

    const seenItemIds = new Set()
    for (const item of rel.items) {
      assert.ok(item.id.trim().length > 0)
      assert.ok(!seenItemIds.has(item.id), `Duplicate item id ${item.id} in ${rel.id}`)
      seenItemIds.add(item.id)
      assert.ok(['Baru', 'Diperbaiki', 'Lebih Cepat'].includes(item.badge), `${item.id} valid badge`)
      assert.ok(item.title.trim().length > 0 && item.titleEn.trim().length > 0, `${item.id} title`)
      assert.ok(item.description.trim().length > 0 && item.descriptionEn.trim().length > 0, `${item.id} description`)
      assert.ok(item.whereToFind.trim().length > 0 && item.whereToFindEn.trim().length > 0, `${item.id} whereToFind`)
      assert.ok(item.actionLabel.trim().length > 0 && item.actionLabelEn.trim().length > 0, `${item.id} actionLabel`)
      assert.ok(validRoutes.has(item.route), `${item.id} route "${item.route}" must be in VALID_WHATS_NEW_ROUTES`)
      assert.ok(['all', 'richie', 'renita'].includes(item.audience), `${item.id} valid audience`)
    }
  }

  // Verify permanent rule doc exists and is referenced in README.md
  const rulePath = join(root, 'RELEASE_NOTES_RULE.md')
  assert.equal(existsSync(rulePath), true, 'RELEASE_NOTES_RULE.md must exist at repo root')
  const ruleDoc = readFileSync(rulePath, 'utf8')
  assert.match(ruleDoc, /LATEST_RELEASE_ID/)
  assert.match(ruleDoc, /src\/data\/whatsNew\.ts/)
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
  assert.match(readme, /RELEASE_NOTES_RULE\.md/)
})

test('audience filtering, per-profile seen-release isolation, and non-intrusive auto-open gating work accurately', () => {
  const customRelease = {
    ...APP_RELEASES[0],
    items: [
      { ...APP_RELEASES[0].items[0], id: 'for-all', audience: 'all' },
      { ...APP_RELEASES[0].items[1], id: 'for-richie', audience: 'richie' },
      { ...APP_RELEASES[0].items[2], id: 'for-renita', audience: 'renita' },
    ],
  }
  assert.deepEqual(
    getReleaseItemsForMember(customRelease, 'richie').map((i) => i.id),
    ['for-all', 'for-richie'],
  )
  assert.deepEqual(
    getReleaseItemsForMember(customRelease, 'renita').map((i) => i.id),
    ['for-all', 'for-renita'],
  )

  // Seen state is strictly isolated per profile under yulu.seen-release.v1.<memberId>
  assert.equal(seenReleaseKeyFor('richie'), `${SEEN_RELEASE_KEY_PREFIX}richie`)
  assert.equal(seenReleaseKeyFor('renita'), `${SEEN_RELEASE_KEY_PREFIX}renita`)

  const storage = makeMemoryStorage()
  assert.equal(getSeenReleaseId('richie', storage), null)
  assert.equal(hasUnseenRelease('richie', storage), true)
  assert.equal(hasUnseenRelease('renita', storage), true)

  // Marking Richie seen never marks Renita seen (and writes only seen-release key)
  markReleaseSeen('richie', LATEST_RELEASE_ID, storage)
  assert.equal(hasUnseenRelease('richie', storage), false)
  assert.equal(hasUnseenRelease('renita', storage), true)
  assert.deepEqual(storage.keys(), ['yulu.seen-release.v1.richie'])

  // Non-intrusive gating: never interrupts onboarding, active study overlay, or Beast reveal
  assert.equal(
    shouldAutoOpenWhatsNew({
      memberId: 'renita',
      onboardingOpen: true,
      hasActiveOverlay: false,
      hasRevealOpen: false,
      storage,
    }),
    false,
  )
  assert.equal(
    shouldAutoOpenWhatsNew({
      memberId: 'renita',
      onboardingOpen: false,
      hasActiveOverlay: true,
      hasRevealOpen: false,
      storage,
    }),
    false,
  )
  assert.equal(
    shouldAutoOpenWhatsNew({
      memberId: 'renita',
      onboardingOpen: false,
      hasActiveOverlay: false,
      hasRevealOpen: true,
      storage,
    }),
    false,
  )
  assert.equal(
    shouldAutoOpenWhatsNew({
      memberId: 'renita',
      onboardingOpen: false,
      hasActiveOverlay: false,
      hasRevealOpen: false,
      storage,
    }),
    true,
  )
  // Already seen Richie stays closed unless ?whatsnew=1 is explicitly set
  assert.equal(
    shouldAutoOpenWhatsNew({
      memberId: 'richie',
      onboardingOpen: false,
      hasActiveOverlay: false,
      hasRevealOpen: false,
      storage,
    }),
    false,
  )
  assert.equal(
    shouldAutoOpenWhatsNew({
      memberId: 'richie',
      onboardingOpen: false,
      hasActiveOverlay: false,
      hasRevealOpen: false,
      forceQueryParam: readWhatsNewQueryParam('?profile=qa_sandbox&whatsnew=1'),
      storage,
    }),
    true,
  )
  assert.equal(readWhatsNewQueryParam('?profile=qa_sandbox'), false)
})

test('whats-new.css uses dvh (zero raw vh) and respects prefers-reduced-motion', () => {
  const css = readFileSync(join(root, 'src/styles/whats-new.css'), 'utf8')
  assert.doesNotMatch(css, /\b\d+vh\b/)
  assert.match(css, /100dvh/)
  assert.match(css, /backdrop-filter:\s*blur\(20px\)/)
  assert.match(css, /prefers-reduced-motion:\s*reduce/)
})

test('SSR renders WhatsNewSheet, Profile entry, and HSK 4 TeachView smart pills cleanly', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yulu-whatsnew-ssr-'))
  try {
    const res = await build({
      stdin: {
        contents: `
          import React from 'react';
          import { renderToStaticMarkup } from 'react-dom/server';
          import { WhatsNewSheet } from './src/components/WhatsNewSheet';
          import { Profile } from './src/screens/Profile';
          import { TeachView } from './src/screens/TeachBeats';
          import { StoreProvider } from './src/store/store';
          import { CourseProvider } from './src/lib/course';
          import { AuthProvider } from './src/auth/AuthProvider';
          import { withLang } from './src/lib/i18n';

          export function renderSurfaces() {
            const prevDoc = globalThis.document;
            globalThis.document = { body: {}, documentElement: { dataset: {} }, addEventListener() {} };
            try {
              const sheetIdHtml = withLang('id', () =>
                renderToStaticMarkup(
                  <WhatsNewSheet open={true} onClose={() => {}} onNavigate={() => {}} />
                )
              );
              const sheetEnHtml = withLang('en', () =>
                renderToStaticMarkup(
                  <WhatsNewSheet open={true} onClose={() => {}} onNavigate={() => {}} />
                )
              );
              const profileHtml = renderToStaticMarkup(
                <AuthProvider><CourseProvider><StoreProvider>
                  <Profile onOpenOnboarding={() => {}} onOpenWhatsNew={() => {}} />
                </StoreProvider></CourseProvider></AuthProvider>
              );
              const teachHtml = renderToStaticMarkup(
                <CourseProvider><StoreProvider>
                  <TeachView
                    phase="hook"
                    word={{ zh: '负责', pinyin: 'fù zé', pos: 'v.', en: 'to be responsible for' }}
                    example={{ zh: '这件事我来负责。', pinyin: 'Zhè jiàn shì wǒ lái fùzé.', en: 'I will take care of this.' }}
                    hook={{ when: 'Used at work.', usage: '负责 + task' }}
                    lesson={1}
                    n={1}
                    of={5}
                  />
                </StoreProvider></CourseProvider>
              );
              return { sheetIdHtml, sheetEnHtml, profileHtml, teachHtml };
            } finally {
              if (prevDoc) globalThis.document = prevDoc;
              else delete globalThis.document;
            }
          }
        `,
        resolveDir: root,
        loader: 'tsx',
      },
      bundle: true,
      platform: 'node',
      format: 'cjs',
      write: false,
      logLevel: 'silent',
      define: { 'import.meta.env': '{}' },
      plugins: [
        {
          name: 'headless-wn-ssr',
          setup(b) {
            b.onResolve({ filter: /^react-dom$/ }, () => ({ path: 'react-dom', namespace: 'portal' }))
            b.onLoad({ filter: /.*/, namespace: 'portal' }, () => ({
              contents: 'export const createPortal = (c) => c;',
              loader: 'js',
            }))
            b.onResolve({ filter: /\.(css|bin|TXT)(\?url)?$/ }, (args) => ({ path: args.path, namespace: 'asset' }))
            b.onLoad({ filter: /.*/, namespace: 'asset' }, () => ({
              contents: 'export default "local-asset"',
              loader: 'js',
            }))
            b.onLoad({ filter: /[\/]src[\/]lib[\/].*\.ts$/ }, (args) => ({
              contents: readFileSync(args.path, 'utf8').replaceAll('import.meta.glob', '(() => ({}))'),
              loader: 'ts',
            }))
          },
        },
      ],
    })
    const out = join(dir, 'wn-ssr.cjs')
    writeFileSync(out, res.outputFiles[0].contents)
    const mod = createRequire(import.meta.url)(out)
    const { sheetIdHtml, sheetEnHtml, profileHtml, teachHtml } = mod.renderSurfaces()

    // Indonesian Apple-style What's New sheet (v2.5 Immersion Lab)
    assert.match(sheetIdHtml, /APLIKASI DIPERBARUI/)
    assert.match(sheetIdHtml, /Tonton &amp; Serap Hadir di Yulu|Tonton & Serap Hadir di Yulu/)
    assert.match(sheetIdHtml, /Impor YouTube, Xiaohongshu &amp; Klip MP4|Impor YouTube, Xiaohongshu & Klip MP4/)
    assert.match(sheetIdHtml, /18 Klip Harian China HSK 1–6 \(Tanpa VPN\)/)
    assert.match(sheetIdHtml, /Highlight Kata Real-Time \+ Kartu Kata &amp; Goresan|Highlight Kata Real-Time \+ Kartu Kata & Goresan/)
    assert.match(sheetIdHtml, /Adaptif untuk Profil Richie &amp; Renita|Adaptif untuk Profil Richie & Renita/)
    assert.match(sheetIdHtml, /Mulai pakai pembaruan/)
    assert.match(sheetIdHtml, /Lihat riwayat pembaruan/)
    assert.match(sheetIdHtml, /data-wn-route="songs"/)

    // English i18n variant
    assert.match(sheetEnHtml, /YOUR APP HAS BEEN UPDATED/)
    assert.match(sheetEnHtml, /What&#x27;s New in Yulu|What's New in Yulu/)
    assert.match(sheetEnHtml, /Start using updates/)

    // Profile exposes reopening button with latest version
    assert.match(profileHtml, /Apa yang Baru · v2\.5/)

    // TeachView shows frequency tier pill, 0/3 -> Aman graduation pill, and China real-life spoken contrast
    assert.match(teachHtml, /Kata inti|Top 300 harian/)
    assert.match(teachHtml, /0\/3 → 🛡️ Aman/)
    assert.match(teachHtml, /Obrolan asli di China vs bahasa buku/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
