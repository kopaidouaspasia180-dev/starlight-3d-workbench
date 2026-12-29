import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { workbenchGateways } from './server/gateways.js'

const projectRoot = dirname(fileURLToPath(import.meta.url))
/**
 * 对话式规划用的模型网关。全部走环境变量，不把密钥写进代码：
 *   STARLIGHT_LLM_BASE_URL  OpenAI 兼容接口根地址，默认本机 8091
 *   STARLIGHT_LLM_API_KEY   Bearer 密钥，没有就留空
 *   STARLIGHT_LLM_MODEL     模型名
 * 环境变量支持从项目根的 .env / .env.local 读取（loadEnv），本机配置不进仓库。
 */
// 从 .env / .env.local 读取 STARLIGHT_ 前缀变量并合入 process.env，密钥不进仓库
Object.assign(process.env, loadEnv(process.env.NODE_ENV ?? 'development', projectRoot, 'STARLIGHT_'))
const llmBaseUrl = (process.env.STARLIGHT_LLM_BASE_URL ?? 'http://127.0.0.1:8091/v1').replace(/\/+$/, '')
const llmApiKey = process.env.STARLIGHT_LLM_API_KEY ?? ''
const llmModel = process.env.STARLIGHT_LLM_MODEL ?? 'swe-2-flash-medium'

/**
 * 角色工作室（Charakuru）内嵌：不再依赖 8766 独立进程，
 * 直接由工作台这台 Vite 服务器同源提供 /app/ 与它的 /api/*。
 * 运行时动态加载，避免把 Charakuru 的源码并进 vite 配置的打包过程。
 */
function charakuruEmbedGateway() {
  return {
    name: 'starlight-charakuru-embed',
    async configureServer(server: { middlewares: { use: (handler: (req: any, res: any, next: () => void) => void) => void } }) {
      const embedPath = pathToFileURL(join(projectRoot, 'opensource/charakuru-embed.mjs')).href
      const mod = (await import(/* @vite-ignore */ embedPath)) as {
        createCharakuruMiddleware: (options: { kitDir: string; port?: number }) => (req: any, res: any, next: () => void) => void
      }
      const middleware = mod.createCharakuruMiddleware({ kitDir: join(projectRoot, 'opensource/charakuru'), port: 5173 })
      server.middlewares.use(middleware)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  optimizeDeps: { entries: ['index.html'] },
  // 对话网关必须排在 planGateway 前面：Vite 中间件按前缀匹配，
  // 否则 /api/plan 会把 /api/plan/chat、/api/plan/chat/health 和 /api/plan/attach 一并吃掉。
  plugins: [
    charakuruEmbedGateway(), react(),
    ...workbenchGateways(projectRoot, projectRoot, {
      pickFolder: process.platform !== 'darwin' ? undefined : async () => {
        const script = 'try\nreturn POSIX path of (choose folder with prompt "请选择可信的工作区文件夹")\non error number -128\nreturn ""\nend try'
        const { stdout } = await promisify(execFile)('/usr/bin/osascript', ['-e', script])
        return stdout.trimEnd() || undefined
      },
      baseUrl: llmBaseUrl, apiKey: llmApiKey, model: llmModel, planFile: process.env.STARLIGHT_PLAN_FILE,
      self: { base: 'http://127.0.0.1:5173', headers: {} },
    }),
  ],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.starlight-workspaces.local*', '**/工作区/**', '**/会话工作区/**'] },
  },
  build: {
    // three.js 只在「程序化预览」模式下按需加载，主包约 250 KB。
    chunkSizeWarningLimit: 700,
  },
})
