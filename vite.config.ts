import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** Serve production API handlers locally; keep assessment credentials on the server. */
function localApi(mode: string): Plugin {
  return {
    name: 'local-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? ''
        const path = url.split('?')[0]
        if (
          path !== '/api/tts' &&
          path !== '/api/assess' &&
          path !== '/api/dictionary' &&
          path !== '/api/cloud-sync' &&
          path !== '/api/couple' &&
          path !== '/api/push' &&
          path !== '/api/media-import' &&
          path !== '/api/media-lessons'
        ) return next()
        try {
          const mod = (await server.ssrLoadModule(`${path}.ts`)) as {
            default: (req: unknown, res: unknown) => Promise<void>
            handleAssessment?: (req: unknown, res: unknown, config: { apiKey?: string; model?: string }) => Promise<void>
            createMediaImportHandler?: (cfgFactory: () => Record<string, string | undefined>) => (req: unknown, res: unknown) => Promise<void>
          }
          if (path === '/api/assess' && mod.handleAssessment) {
            // Read the file on every assessment request. A newly added or rotated
            // key takes effect without copying stale file values into process.env.
            const env = loadEnv(mode, server.config.envDir, 'OPENAI_')
            await mod.handleAssessment(req, res, { apiKey: env.OPENAI_API_KEY, model: env.OPENAI_ASSESS_MODEL })
          } else if (path === '/api/media-import' && mod.createMediaImportHandler) {
            const env = loadEnv(mode, server.config.envDir, '')
            const handler = mod.createMediaImportHandler(() => ({
              geminiApiKey: env.GEMINI_API_KEY || process.env.GEMINI_API_KEY,
              geminiModel: env.GEMINI_MEDIA_MODEL || process.env.GEMINI_MEDIA_MODEL,
              openaiApiKey: env.OPENAI_API_KEY || process.env.OPENAI_API_KEY,
              openaiModel: env.OPENAI_ASSESS_MODEL || process.env.OPENAI_ASSESS_MODEL,
              mediaExtractorUrl: env.MEDIA_EXTRACTOR_URL || process.env.MEDIA_EXTRACTOR_URL,
              blobToken: env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_READ_WRITE_TOKEN,
            }))
            await handler(req, res)
          } else await mod.default(req, res)
        } catch (error) { next(error) }
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  return {
    plugins: [react(), localApi(mode)],
    server: { port: Number(process.env.PORT) || 5174 },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            const norm = id.replace(/\\/g, '/')
            if (norm.includes('/node_modules/react/') || norm.includes('/node_modules/react-dom/')) {
              return 'vendor-react'
            }
            if (norm.includes('/node_modules/@supabase/')) {
              return 'vendor-supabase'
            }
            if (norm.includes('/node_modules/hanzi-writer')) {
              return 'vendor-hanzi'
            }
            if (norm.includes('/src/data/hsk1')) {
              return 'data-hsk1'
            }
            if (
              norm.includes('/src/data/hsk4a') ||
              norm.includes('/src/data/teach/') ||
              norm.includes('/src/data/jiayin-audio')
            ) {
              return 'data-hsk'
            }
            if (norm.includes('/src/data/i18n/') || norm.includes('/src/i18n/')) {
              return 'data-i18n'
            }
          },
        },
      },
    },
  }
})
