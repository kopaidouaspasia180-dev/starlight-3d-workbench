import {callShot,media} from './lib/shots'
import { useEffect, useState } from 'react'
import {
  Sparkles, CircleAlert, Film, Loader2, MonitorPlay } from 'lucide-react'
import { fetchFilm, filmPreviewUrl, filmUrl, formatBytes } from './lib/libraryClient'
import type { FilmInfo } from './lib/libraryClient'

// 像素流地址存本机，用户填了就把实时画面嵌进来；没填就只播成片文件。
const streamStorageKey = 'starlight:workshop_cctv:pixelstream'

function loadStreamUrl(): string {
  try {
    return window.localStorage.getItem(streamStorageKey) ?? ''
  } catch {
    return ''
  }
}

/** 只接受本机或内网的 http(s) 地址，避免把javascript:之类的塞进 iframe。 */
function normalizeStreamUrl(raw: string): { url: string; error: string } {
  const value = raw.trim()
  if (!value) return { url: '', error: '' }
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { url: '', error: '只支持 http:// 或 https:// 开头的地址' }
    }
    return { url: parsed.toString(), error: '' }
  } catch {
    return { url: '', error: '地址格式不对，请填完整地址，例如 http://127.0.0.1:8888' }
  }
}

export default function FilmStage({workspace}:{workspace:string}) {
  const [clips,list]=useState<string[]>([])
  const [clip,pick]=useState<string>()
  useEffect(()=>{
    let alive=true
    const poll=()=>callShot(workspace,'status').then(d=>{
      if(alive)list(d.state.outputs.filter((n:string)=>n.endsWith('.mp4')))
    }).catch(()=>{})
    void poll()
    const timer=setInterval(poll,5000)
    return ()=>{alive=false;clearInterval(timer)}
  },[workspace])
  const selected=clip??clips[0]
  const [info, setInfo] = useState<FilmInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [streamUrl, setStreamUrl] = useState(loadStreamUrl)
  const [streamDraft, setStreamDraft] = useState(loadStreamUrl)
  const [streamError, setStreamError] = useState('')

  useEffect(() => {
    void fetchFilm()
      .then(setInfo)
      .catch((problem) => setError(problem instanceof Error ? problem.message : String(problem)))
  }, [])

  const saveStream = () => {
    const { url, error: bad } = normalizeStreamUrl(streamDraft)
    if (bad) {
      setStreamError(bad)
      return
    }
    setStreamError('')
    setStreamUrl(url)
    setStreamDraft(url)
    try {
      window.localStorage.setItem(streamStorageKey, url)
    } catch {
      setStreamError('地址已应用，但本机保存失败，刷新后需要重填。')
    }
  }

  const clearStream = () => {
    setStreamDraft('')
    setStreamUrl('')
    setStreamError('')
    try { window.localStorage.removeItem(streamStorageKey) } catch { /* 清不掉也先关掉画面 */ }
  }

  if (error) {
    return (
      <section className="film">
        <div className="library-alert is-error">
          <CircleAlert size={15} />
          <span>成片信息没读出来：{error}</span>
        </div>
      </section>
    )
  }

  if (!info) {
    return (
      <section className="film">
        <div className="library-loading">
          <Loader2 size={16} className="spin" />
          <span>正在读取成片和 UE5 工程状态…</span>
        </div>
      </section>
    )
  }

  const film = info.film
  const ue = info.ue

  return (
    <section className="film">
      <div className="film-stage">
        <div className="film-head">
          <h2>
            项目成片
            <Sparkles className="head-sparkle" size={17} />
          </h2>
          {clips.length>0&&<select className="project-picker" aria-label="选择项目成片" value={selected} onChange={e=>pick(e.target.value)}>{clips.map(n=><option value={n} key={n}>项目输出 · {new Date(Number(n.split('-')[0])).toLocaleString()}</option>)}<option value="">UE5 成片与像素流</option></select>}
        </div>

        {selected?<div className="film-player"><video controls preload="metadata" src={media(workspace,selected)}/><p>{selected}</p></div>:streamUrl ? (
          <div className="film-player">
            <iframe className="film-stream" src={streamUrl} title="UE5 像素流实时画面" allow="autoplay; fullscreen; gamepad" />
            <p className="film-note">实时画面来自你配置的像素流地址；连不上时这里是空白，请检查像素流服务是否已启动。</p>
          </div>
        ) : film ? (
          <>
            <div className="film-player">
              <video controls preload="metadata" poster={film.preview ? filmPreviewUrl() : undefined} src={filmUrl()} />
            </div>
            <div className="film-facts">
              <span>
                <Film size={13} />
                {film.name}
              </span>
              {film.durationSec ? <span>{film.durationSec} 秒</span> : null}
              {film.width && film.height ? (
                <span>
                  {film.width} × {film.height}
                </span>
              ) : null}
              {film.fps ? <span>{film.fps} fps</span> : null}
              {film.codec ? <span>{film.codec.toUpperCase()}</span> : null}
              <span>{formatBytes(film.bytes)}</span>
            </div>
          </>
        ) : (
          <p className="library-empty">07_渲染与成片 里没有找到 mp4。</p>
        )}
      </div>

      <aside className="film-side">
        <div className="film-panel">
          <h3>
            <MonitorPlay size={15} />
            UE5 工程状态
          </h3>
          {ue ? (
            <dl className="library-facts">
              <div>
                <dt>引擎</dt>
                <dd>UE {ue.engine}</dd>
              </div>
              <div>
                <dt>编辑器</dt>
                <dd>{info.editorRunning ? '本机有 UnrealEditor 在跑' : '本机没有 UnrealEditor 进程'}</dd>
              </div>
              <div>
                <dt>本工程</dt>
                <dd>{info.projectOpen ? '已打开' : '没打开'}</dd>
              </div>
              <div>
                <dt>像素流</dt>
                <dd>{ue.pixelStreaming ? '已装插件' : '没装 PixelStreaming 插件'}</dd>
              </div>
              <div className="is-wide">
                <dt>插件</dt>
                <dd className="film-plugins">
                  {ue.plugins.map((plugin) => (
                    <span key={plugin}>{plugin}</span>
                  ))}
                </dd>
              </div>
              <div className="is-wide">
                <dt>工程路径</dt>
                <dd className="library-path">{ue.projectPath}</dd>
              </div>
            </dl>
          ) : (
            <p className="library-empty">没读到 UE5 工程文件。</p>
          )}
        </div>

        <div className="film-panel">
          <h3>像素流地址</h3>
          <p className="film-note">配好流服务后，把地址填在这里，上方会切成实时画面；清空地址就回到成片文件。</p>
          <input
            className="film-stream-input"
            value={streamDraft}
            onChange={(event) => setStreamDraft(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') saveStream() }}
            placeholder="例如 http://127.0.0.1:8888"
            aria-label="像素流地址"
          />
          {streamError && <p className="film-stream-error"><CircleAlert size={13} />{streamError}</p>}
          <div className="film-stream-actions">
            <button className="solid-button is-small" onClick={saveStream} disabled={!streamDraft.trim()}>
              应用地址
            </button>
            {streamUrl && (
              <button className="text-button" onClick={clearStream}>清除，回到成片</button>
            )}
          </div>
          <ol className="film-steps">
            <li>在 UE5 工程里启用 Pixel Streaming 插件并重启编辑器</li>
            <li>用独立进程启动像素流服务，默认端口 8888</li>
            <li>把流地址填进上面的输入框并点「应用地址」</li>
          </ol>
        </div>
      </aside>
    </section>
  )
}
