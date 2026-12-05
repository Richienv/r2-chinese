import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))

test('Zero-friction launch & universal escape-hatch source contract across all Yulu modals', () => {
  const appSrc = readFileSync(join(root, 'src/App.tsx'), 'utf8')
  const storeSrc = readFileSync(join(root, 'src/store/store.tsx'), 'utf8')
  const modalCss = readFileSync(join(root, 'src/styles/modal-escape.css'), 'utf8')

  // 1. No auto-blocking gates on fresh launch
  assert.equal(appSrc.includes('if (!isAuthEnabled && !gateUnlocked)'), false, 'CoupleAuthGate must not block fresh launch')
  assert.equal(appSrc.includes('if (!session) return <AuthScreen'), false, 'AuthScreen must not block fresh launch')
  assert.equal(appSrc.includes('if (!isOnboardingDone(activeId))'), false, 'OnboardingModal must not auto-open on launch')
  assert.equal(appSrc.includes('shouldAutoOpenWhatsNew('), false, 'WhatsNewSheet must not auto-open without ?whatsnew=1')

  // 2. Full-screen .storage-blocker trap is completely removed and replaced with non-blocking dismissible banner
  assert.equal(storeSrc.includes('storage-blocker'), false, 'Full-screen .storage-blocker trap must be removed')
  assert.match(storeSrc, /className="storage-banner"/)
  assert.match(storeSrc, /Nanti Saja/)
  assert.match(storeSrc, /yulu-close-x/)

  // 3. Universal >=40px close button and 90dvh flex-col layout tokens exist
  assert.match(modalCss, /min-width:\s*40px/)
  assert.match(modalCss, /min-height:\s*40px/)
  assert.match(modalCss, /max-height:\s*90dvh/)
  assert.match(modalCss, /flex-direction:\s*column/)
  assert.match(modalCss, /min-height:\s*0/)

  // 4. Every modal/dialog component supports Escape + backdrop + X + Later/Close
  const modals = [
    'src/components/SaveProgressModal.tsx',
    'src/components/CoupleAuthGate.tsx',
    'src/auth/AuthScreen.tsx',
    'src/components/OnboardingModal.tsx',
    'src/components/WhatsNewSheet.tsx',
    'src/components/SkipLevelModal.tsx',
    'src/components/CoupleHub.tsx',
    'src/components/BeastStageCard.tsx',
    'src/components/BeastRevealOverlay.tsx',
    'src/components/MediaImportSheet.tsx',
    'src/screens/SongPlayer.tsx',
  ]
  for (const rel of modals) {
    const src = readFileSync(join(root, rel), 'utf8')
    assert.match(src, /key === 'Escape'/, `${rel} must handle Escape key`)
    assert.match(src, /e\.target (===|!==) e\.currentTarget/, `${rel} must support backdrop click dismiss`)
    assert.match(
      src,
      /yulu-close-x|wn-close-btn|lr-close-x|dictionary-close/,
      `${rel} must render a >=40x40px X close button`,
    )
  }
})

test('SSR confirms fresh empty-localStorage launch renders zero blocking modals and SaveProgressModal renders all escape hatches', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yulu-zero-friction-'))
  try {
    const res = await build({
      stdin: {
        contents: `
          import React from 'react';
          import { renderToStaticMarkup } from 'react-dom/server';
          import App from './src/App';
          import { Home } from './src/screens/Home';
          import { SaveProgressModal } from './src/components/SaveProgressModal';
          import { CoupleAuthGate } from './src/components/CoupleAuthGate';
          import { OnboardingModal } from './src/components/OnboardingModal';
          import { StoreProvider } from './src/store/store';
          import { CourseProvider } from './src/lib/course';
          import { AuthProvider } from './src/auth/AuthProvider';

          export function renderAll() {
            const store = new Map();
            const prevLS = globalThis.localStorage;
            const prevDoc = globalThis.document;
            globalThis.localStorage = {
              get length() { return store.size },
              key(i) { return [...store.keys()][i] ?? null },
              getItem(k) { return store.has(k) ? store.get(k) : null },
              setItem(k, v) { store.set(k, String(v)) },
              removeItem(k) { store.delete(k) },
            };
            globalThis.document = { body: { dataset: {} }, documentElement: { dataset: {} }, addEventListener() {}, removeEventListener() {} };
            try {
              const noop = () => {};
              const freshAppHtml = renderToStaticMarkup(<App />);
              const freshHomeHtml = renderToStaticMarkup(
                <AuthProvider><CourseProvider><StoreProvider>
                  <Home
                    onSession={noop}
                    onLesson={noop}
                    onPlacement={noop}
                    onReview={noop}
                    onTrail={noop}
                    onBrowse={noop}
                    onKerjaSession={noop}
                    onJiaochengSession={noop}
                    onJiaochengMidterm={noop}
                    onMagangSession={noop}
                    onInterviewSession={noop}
                    onBooksSession={noop}
                    onJiayinSession={noop}
                    onOpenSaveProgress={noop}
                    onOpenOnboarding={noop}
                  />
                </StoreProvider></CourseProvider></AuthProvider>
              );
              const saveModalHtml = renderToStaticMarkup(
                <AuthProvider><CourseProvider><StoreProvider>
                  <SaveProgressModal open={true} onClose={() => {}} onOpenAccountSwitch={() => {}} />
                </StoreProvider></CourseProvider></AuthProvider>
              );
              const accountModalHtml = renderToStaticMarkup(
                <CoupleAuthGate onClose={() => {}} />
              );
              const onboardingHtml = renderToStaticMarkup(
                <OnboardingModal open={true} onClose={() => {}} />
              );
              return { freshAppHtml, freshHomeHtml, saveModalHtml, accountModalHtml, onboardingHtml };
            } finally {
              if (prevLS) globalThis.localStorage = prevLS;
              else delete globalThis.localStorage;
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
          name: 'headless-zf',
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
    const out = join(dir, 'zf.cjs')
    writeFileSync(out, res.outputFiles[0].contents)
    const mod = createRequire(import.meta.url)(out)
    const { freshAppHtml, freshHomeHtml, saveModalHtml, accountModalHtml, onboardingHtml } = mod.renderAll()

    // Fresh launch with empty localStorage has ZERO blocking dialogs
    assert.equal(freshAppHtml.includes('role="dialog"'), false, 'Fresh launch must have zero blocking dialogs')
    assert.equal(freshAppHtml.includes('role="alertdialog"'), false, 'Fresh launch must have zero alertdialogs')
    assert.equal(freshAppHtml.includes('Siapa yang belajar sekarang?'), false, 'Fresh launch must not show CoupleAuthGate wall')
    assert.equal(freshAppHtml.includes('storage-blocker'), false, 'Fresh launch must never render storage-blocker')
    assert.match(freshHomeHtml, /home-sync-pill/, 'Fresh Home shows calm non-blocking auto-save pill')
    assert.match(freshHomeHtml, /Mulai Sesi: Pelajaran 1/, 'Fresh Home exposes 1-click HSK study CTA immediately')

    // SaveProgressModal exposes X close button + Nanti Saja + auto-save messaging
    assert.match(saveModalHtml, /yulu-close-x/)
    assert.match(saveModalHtml, /Tutup Simpan Progress/)
    assert.match(saveModalHtml, /Nanti Saja · Lanjut Belajar/)
    assert.match(saveModalHtml, /Auto-save aktif/)

    // CoupleAuthGate opt-in modal exposes X close button + Nanti Saja
    assert.match(accountModalHtml, /yulu-close-x/)
    assert.match(accountModalHtml, /Tutup pilih akun/)
    assert.match(accountModalHtml, /Nanti Saja · Lanjut Belajar/)

    // OnboardingModal exposes X close button + Nanti Saja
    assert.match(onboardingHtml, /yulu-close-x/)
    assert.match(onboardingHtml, /Tutup panduan belajar/)
    assert.match(onboardingHtml, /Nanti Saja/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
