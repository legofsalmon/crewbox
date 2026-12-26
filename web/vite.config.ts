import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
// By path, not as '@crewbox/shared': the config loader leaves a package to
// Node, which can't run the shared package's TypeScript. A path is bundled.
import { PROTOCOL_VERSION } from '../shared/src/protocol.ts'
import { SCREENS_NATIVE_API } from './src/lib/nativeApi.ts'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
// The same token the server falls back to (server/src/version.ts). They used
// to differ — 'dev' here, 'unknown' there — so a build made outside a git
// checkout produced two version strings that could never match, and the
// client raised "New version available" against a server running the very
// same build, for ever.
let commit = 'unknown'
try {
  commit = execSync('git rev-parse --short HEAD').toString().trim()
} catch {
  // Not a git checkout (a release tarball). Both sides say 'unknown', and
  // the reload pill declines to compare two of those.
}
// e.g. "0.2.0+a1b2c3d" — bump pkg.version for user-facing releases.
const appVersion = `${pkg.version}+${commit}`

/**
 * `crewbox-web.json`, which says which screens a build is: the version they
 * were built as, the protocol they speak, and the contract with the apps'
 * native code they keep. A release signs it with the rest of the screens
 * (scripts/sign-web.mjs), and an app reads it before it runs screens a box
 * serves.
 */
function webInfo(): Plugin {
  return {
    name: 'crewbox-web-info',
    apply: 'build',
    generateBundle() {
      const info = {
        kind: 'crewbox-web',
        version: appVersion,
        protocol: PROTOCOL_VERSION,
        nativeApi: SCREENS_NATIVE_API,
      }
      this.emitFile({
        type: 'asset',
        fileName: 'crewbox-web.json',
        source: JSON.stringify(info, null, 2) + '\n',
      })
    },
  }
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  plugins: [
    react(),
    webInfo(),
    VitePWA({
      // 'prompt': never yank a crew member's app out mid-message — surface an
      // "Update available" pill and let them reload when it's safe.
      registerType: 'prompt',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Crewbox — crew comms',
        short_name: 'Crewbox',
        description: 'Offline-first crew chat for festivals',
        theme_color: '#141415',
        background_color: '#141415',
        display: 'standalone',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // The app shell loads offline; live data comes over our own WS/API
        // (with its own Dexie cache), so never let the SW intercept those.
        // Server-rendered pages, which the app shell must never stand in
        // for. `/setup` is the one that bit: a box reused for a second event
        // has a service worker cached from the first, so its first-run page
        // — the one that names the event and sets the PIN — was replaced by
        // the app shell, which then asked for a PIN nobody had been given.
        navigateFallbackDenylist: [
          /^\/api/,
          /^\/ws/,
          /^\/connect/,
          /^\/setup/,
          /^\/crewbox\.apk/,
          /^\/third-party-notices\.txt/,
        ],
        /**
         * The voice chunk is fetched when somebody uses voice, not on install.
         *
         * It is the LiveKit SDK: 484 KB, nearly 40% of what a phone downloads,
         * and it is already a lazy import — but the service worker precached
         * it, so "loaded on demand" was true exactly once, on the very first
         * page load, and false for every install after. Every crew member on
         * a chat-only box paid for it, over festival Wi-Fi, at the moment
         * everybody is joining at once.
         *
         * The runtime rule below puts it in the cache the first time it is
         * actually used, so it stays available afterwards.
         *
         * The ST 2110 checks' WebAssembly is left out for the same reason,
         * at twice the size: the precache takes .wasm by default, and a
         * megabyte only the Network page's tools use would reach every
         * phone on install. Its runtime rule is below too. So is the reader
         * of a venue's DWG, another megabyte.
         */
        /**
         * Workbox's own default, plus IBM Plex's Latin files (about 130 KB
         * for the six weights main.tsx imports), so the type is there the
         * first time the app opens with no network. The other scripts'
         * subsets (Cyrillic, Greek, Vietnamese, Latin Extended) are fetched
         * only when a name or message needs them, and kept by the runtime
         * rule below; until then the system font draws them.
         */
        globPatterns: ['**/*.{js,wasm,css,html}', '**/ibm-plex-*-latin-[0-9]00-normal-*.woff2'],
        globIgnores: [
          '**/voice-*.js',
          '**/voice-*.js.br',
          '**/voice-*.js.gz',
          '**/st2110_wasm_bg-*.wasm',
          '**/st2110_wasm_bg-*.wasm.br',
          '**/st2110_wasm_bg-*.wasm.gz',
          '**/dwg-*.js',
          '**/dwg-*.js.br',
          '**/dwg-*.js.gz',
        ],
        runtimeCaching: [
          {
            // IBM Plex's other subsets, kept once a phone has needed one.
            // Content-hashed, so a cached copy can never be the wrong one.
            urlPattern: ({ url }) => /\/assets\/ibm-plex-.*\.woff2?$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'crewbox-fonts',
              expiration: { maxEntries: 40 },
            },
          },
          {
            // Content-hashed, so a cached copy can never be the wrong one.
            urlPattern: ({ url }) => /\/assets\/voice-.*\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'crewbox-voice',
              expiration: { maxEntries: 4 },
            },
          },
          {
            // The ST 2110 checks (web/src/lib/st2110.ts): a megabyte fetched
            // only by someone using the Network page's tools, so never
            // precached (globIgnores, above), but kept once used, so the
            // tools work offline from then on. The capture analyser's
            // worker fetches it through this rule too.
            urlPattern: ({ url }) => /\/assets\/st2110_wasm_bg-.*\.wasm$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'crewbox-st2110',
              expiration: { maxEntries: 2 },
            },
          },
          {
            // What reads a venue's DWG (lighting/venue/dwg.ts), kept once a
            // device has opened one.
            urlPattern: ({ url }) => /\/assets\/dwg-.*\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'crewbox-dwg',
              expiration: { maxEntries: 2 },
            },
          },
          {
            // Uploaded files are content-addressed → cache forever once seen.
            urlPattern: ({ url }) => url.pathname.startsWith('/api/files/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'crewbox-files',
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
        ],
      },
    }),
  ],
  // The capture analyser's worker (web/src/lib/st2110.ts) is started as a
  // module worker, which is what the dev server serves it as; built the
  // same way, the two cannot drift apart.
  worker: { format: 'es' },
  optimizeDeps: {
    // Workspace package ships TS source; let Vite transform it directly.
    exclude: ['@crewbox/shared'],
  },
  server: {
    host: true, // reachable from other devices on the LAN
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:8787', changeOrigin: true },
      '/ws': { target: 'ws://localhost:8787', ws: true },
    },
  },
})
