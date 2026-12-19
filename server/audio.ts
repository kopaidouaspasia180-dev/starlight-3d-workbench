// 本地语音转写：ffmpeg 抽音轨 → FunASR（SenseVoice，中文更准、带标点）优先，失败再用 whisper-cli。
// 全程离线，不把视频/音频上传到任何第三方；引擎或模型缺失时如实返回失败原因，调用方在附件说明里写明「声音没读」。
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

export type AudioTranscription = { ok: boolean; text?: string; note?: string; engine?: 'funasr' | 'whisper' }

function findBin(explicit: string | undefined, candidates: string[]) {
  if (explicit) return explicit
  // 优先 PATH 中的名字（desktop 主进程已把 /opt/homebrew/bin 加进 PATH），再试常见绝对路径。
  return candidates.find((item) => existsSync(item)) ?? candidates.at(-1)!
}

function findWhisperModel() {
  const explicit = process.env.STARLIGHT_WHISPER_MODEL
  if (explicit && existsSync(explicit)) return explicit
  const home = homedir()
  const candidates = [
    join(home, '.starlight/models/ggml-base.bin'),
    join(home, '.starlight/models/ggml-small.bin'),
    '/opt/homebrew/share/whisper-cpp/models/ggml-base.bin',
    '/opt/homebrew/share/whisper-cpp/models/ggml-small.bin',
    join(home, '.cache/whisper/ggml-base.bin'),
    join(home, '.cache/whisper.cpp/ggml-base.bin'),
    join(home, 'Documents/DeepSeek/.cache/ggml-base.bin'),
  ]
  return candidates.find((item) => existsSync(item)) ?? null
}

/** FunASR 独立虚拟环境：默认装在 ~/.starlight/funasr，可用 STARLIGHT_FUNASR_PY / STARLIGHT_FUNASR_HOME 指定。 */
function findFunasrPython() {
  const explicit = process.env.STARLIGHT_FUNASR_PY
  if (explicit) return existsSync(explicit) ? explicit : null
  const home = process.env.STARLIGHT_FUNASR_HOME || join(homedir(), '.starlight/funasr')
  const candidates = [join(home, 'venv/bin/python'), join(home, 'venv/bin/python3')]
  return candidates.find((item) => existsSync(item)) ?? null
}

// SenseVoice 会输出 <|zh|><|NEUTRAL|> 之类的控制标记，这里统一去掉；标点和数字用 itn 规范化。
const FUNASR_SCRIPT = `
import sys, re, contextlib
wav, model_id = sys.argv[1], sys.argv[2]
out = sys.stdout
# FunASR 加载时会往 stdout 打版本号和进度条，全部赶到 stderr，stdout 只留识别结果。
with contextlib.redirect_stdout(sys.stderr):
    from funasr import AutoModel
    model = AutoModel(model=model_id, device="cpu", disable_update=True)
    res = model.generate(input=wav, language="zh", use_itn=True, batch_size_s=60)
parts = []
for item in res or []:
    text = item.get("text", "") if isinstance(item, dict) else str(item)
    text = re.sub(r"<\\|[^|]*\\|>", "", text)
    text = text.replace("\\n", " ").strip()
    if text:
        parts.append(text)
out.write(" ".join(parts))
`

async function transcribeWithFunasr(wav: string, dir: string): Promise<string | null> {
  const python = findFunasrPython()
  if (!python) return null
  const script = join(dir, 'funasr_asr.py')
  await writeFile(script, FUNASR_SCRIPT, 'utf8')
  const model = process.env.STARLIGHT_FUNASR_MODEL || 'iic/SenseVoiceSmall'
  try {
    const { stdout } = await run(python, [script, wav, model], {
      timeout: 300000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', HF_HUB_DISABLE_TELEMETRY: '1' },
    })
    const text = String(stdout).replace(/\s+/g, ' ').trim()
    return text || null
  } catch {
    return null
  }
}

async function transcribeWithWhisper(wav: string, dir: string): Promise<AudioTranscription> {
  const whisper = findBin(process.env.STARLIGHT_WHISPER_BIN, [
    'whisper-cli',
    '/opt/homebrew/bin/whisper-cli',
    '/usr/local/bin/whisper-cli',
  ])
  const model = findWhisperModel()
  if (!model) return { ok: false, note: '本机没有语音转写模型（FunASR 和 whisper 模型都没找到）' }
  const base = join(dir, 'transcript')
  try {
    await run(whisper, ['-m', model, '-f', wav, '-l', 'zh', '-nt', '-np', '-otxt', '-of', base], {
      timeout: 240000,
      maxBuffer: 8 * 1024 * 1024,
    })
  } catch (problem) {
    const code = (problem as { code?: string }).code
    return { ok: false, note: code === 'ENOENT' ? '本机缺少 whisper-cli，声音读不到' : '语音转写超时或失败' }
  }
  const text = (await readFile(base + '.txt', 'utf8').catch(() => '')).replace(/\s+/g, ' ').trim()
  if (!text) return { ok: false, note: '没有识别出语音内容' }
  return { ok: true, text: text.slice(0, 6000), engine: 'whisper' }
}

/** 把媒体文件的音轨转写成中文文字。没有音轨、工具缺失或超时都返回 ok:false + 一句原因。 */
export async function transcribeMediaFile(file: string): Promise<AudioTranscription> {
  const ffmpeg = process.env.STARLIGHT_FFMPEG || 'ffmpeg'
  const dir = await mkdtemp(join(tmpdir(), 'starlight-asr-'))
  try {
    const wav = join(dir, 'audio.wav')
    try {
      await run(ffmpeg, ['-v', 'error', '-y', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 'wav', wav], {
        timeout: 90000,
        maxBuffer: 4 * 1024 * 1024,
      })
    } catch (problem) {
      const code = (problem as { code?: string }).code
      return { ok: false, note: code === 'ENOENT' ? '本机缺少 ffmpeg，声音读不到' : '没有可转写的语音轨' }
    }
    // FunASR 优先；不可用或没识别出文字时，回退到本地 whisper。
    const funasr = await transcribeWithFunasr(wav, dir)
    if (funasr) return { ok: true, text: funasr.slice(0, 6000), engine: 'funasr' }
    return await transcribeWithWhisper(wav, dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
