import {Brief} from './Brief'
import {report} from './lib/dispatch'
import { useEffect, useRef, useState } from 'react'
import { Box, Check, CircleAlert, ImagePlus, Loader2, Sparkles, Upload } from 'lucide-react'
import './DeviceStudio.css'

type Task = {
  workspace?: string
  placed?: boolean
  sceneError?: string
  id: string
  status: string
  progress: number
  kind: string
  name: string
  file: string | null
  error: string | null
}

const STATUS_LABEL: Record<string, string> = {
  queued: '已排队',
  running: '生成中',
  processing: '生成中',
  success: '已完成',
  succeeded: '已完成',
  completed: '已完成',
  failed: '生成失败',
  cancelled: '已取消',
}

// 生成任务存本机，刷新后接着轮询进度，不用重新上传。
const taskStorageKey = 'starlight:workshop_cctv:device-task'

function loadStoredTask(): Task | null {
  try {
    const raw = window.localStorage.getItem(taskStorageKey)
    if (!raw) return null
    const task = JSON.parse(raw) as Task
    return task && typeof task.id === 'string' && typeof task.status === 'string' ? task : null
  } catch {
    return null
  }
}

export default function DeviceStudio({ onOpenAssets, workspace, onScene }: { onOpenAssets: () => void; workspace: string; onScene: () => void }) {
  const [ready, setReady] = useState<boolean | null>(null)
  const [reason, setReason] = useState('')
  const [modelName, setModelName] = useState('星尘flash')
  const [kind, setKind] = useState<'device' | 'character'>('device')
  const [name, setName] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  const [image, setImage] = useState<File | null>(null)
  const [task, setTask] = useState<Task | null>(loadStoredTask)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void fetch('/api/device/health')
      .then((response) => response.json())
      .then((data: { ready: boolean; reason?: string; model?: string }) => {
        setReady(data.ready)
        setReason(data.reason ?? '')
        setModelName(data.model ?? '星尘flash')
      })
      .catch(() => { setReady(false); setReason('生成服务暂时不可用') })
  }, [])

  useEffect(() => {
    try {
      if (task) window.localStorage.setItem(taskStorageKey, JSON.stringify(task))
      else window.localStorage.removeItem(taskStorageKey)
    } catch {
      // 存不下不影响本次生成。
    }
  }, [task])

  useEffect(() => {
    if (!task || ['success', 'succeeded', 'completed', 'failed', 'cancelled'].includes(task.status)) return
    const timer = window.setTimeout(() => {
      void fetch(`/api/device/task?id=${encodeURIComponent(task.id)}`)
        .then((response) => response.json())
        .then((data: Task | { error: string }) => {
          if ('error' in data && !('status' in data)) {
            setError(data.error)
            return
          }
          if('placed' in data&&data.placed&&data.workspace)report(data.workspace,data.kind==='character'?'人物':'设备',data.name,'手动生成完成 · 已入场')
          setTask(data as Task)
        })
        .catch(() => setError('查询生成进度失败'))
    }, 1800)
    return () => window.clearTimeout(timer)
  }, [task])

  const pickImage = (file: File | undefined) => {
    if (!file) return
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      setError('请上传 PNG、JPEG 或 WebP 图片')
      return
    }
    setImage(file)
    setError('')
    if (!name) setName(file.name.replace(/\.[^.]+$/, ''))
    const reader = new FileReader()
    reader.onload = () => setPreview(String(reader.result))
    reader.readAsDataURL(file)
  }

  const submit = async () => {
    if (!image || !name.trim() || busy) return
    setBusy(true)
    setError('')
    setTask(null)
    try {
      const response = await fetch('/api/device/generate', {
        method: 'POST',
        headers: {
          'Content-Type': image.type,
          'X-Model-Name': btoa(unescape(encodeURIComponent(name.trim()))),
          'X-Model-Kind': kind,
          'X-Workspace': workspace,
        },
        body: image,
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? '提交生成失败')
      setTask(data as Task)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem))
    } finally {
      setBusy(false)
    }
  }

  const done = !!task && ['success', 'succeeded', 'completed'].includes(task.status)
  const percent = Math.round((task?.progress ?? 0) * 100)

  return (
    <section className="device-studio">
      <div className="device-intro">
        <div className="device-intro-mark"><Box size={20} /></div>
        <div>
          <h2>三维设备生成</h2>
          <p>给一张设备照片或设计图，生成可放进场景的三维模型。完成后自动加入资产库和提交时的工作区场景。</p>
        </div>
        <span className={'device-health ' + (ready ? 'is-online' : '')}>
          <span className="dot" />
          {modelName} · {ready ? '生成服务可用' : reason || '检查生成服务'}
        </span>
      </div>

      <div className="device-grid">
        <div className="device-panel">
          <div className="device-panel-head"><span>1</span><b>选择参考图</b></div>
          <button
            className={'device-drop ' + (preview ? 'has-image' : '')}
            onClick={() => inputRef.current?.click()}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => { event.preventDefault(); pickImage(event.dataTransfer.files[0]) }}
          >
            {preview ? <img src={preview} alt="参考图预览" /> : (
              <span className="device-drop-empty">
                <ImagePlus size={30} />
                <b>点击或拖入图片</b>
                <small>PNG / JPEG / WebP，不超过 20MB</small>
              </span>
            )}
          </button>
          <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(event) => pickImage(event.target.files?.[0])} />

          <div className="device-panel-head"><span>2</span><b>模型信息</b></div>
          <label className="device-field">
            <span>名称</span>
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：二号机床" maxLength={60} />
          </label>
          <label className="device-field">
            <span>类型</span>
            <select value={kind} onChange={(event) => setKind(event.target.value as 'device' | 'character')}>
              <option value="device">设备模型</option>
              <option value="character">人物模型</option>
            </select>
          </label>

          <button className="device-submit" disabled={!image || !name.trim() || busy || ready === false} onClick={() => void submit()}>
            {busy ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />}
            {busy ? '提交中' : '开始生成'}
          </button>
          {error && <p className="device-error"><CircleAlert size={14} />{error}</p>}
        </div>

        <div className="device-panel device-result">
          <div className="device-panel-head"><span>3</span><b>生成进度</b></div>
          <Brief project={workspace} role="设备"/>
          {!task ? (
            <div className="device-empty"><Upload size={28} /><span>提交参考图后，这里显示生成进度。</span></div>
          ) : (
            <div className="device-progress">
              <div className="device-progress-top">
                <b>{task.name}</b>
                <span className={'device-state ' + (done ? 'is-done' : '')}>{STATUS_LABEL[task.status] ?? task.status}</span>
              </div>
              <div className="device-bar"><i style={{ width: `${Math.max(3, percent)}%` }} /></div>
              <p>{done ? task.placed ? '模型已加入资产库和原工作区场景。' : '已入库。' + (task.sceneError || '') : task.error ? task.error : `正在生成，约 ${percent}%`}</p>
              {done && task.file && (
                <div className="device-done-note"><Check size={15} /><span>{task.file}</span></div>
              )}
              <div className="device-result-actions">
                {done && task.placed && task.workspace === workspace && <button className="solid-button is-small" onClick={onScene}>查看场景</button>}
                {done && (
                  <button className="solid-button is-small" onClick={onOpenAssets}>去资产库看模型</button>
                )}
                {(done || task.status === 'failed' || task.status === 'cancelled') && (
                  <button className="text-button" onClick={() => setTask(null)}>清除这条记录</button>
                )}
              </div>
            </div>
          )}
          <div className="device-tip">
            <b>入库说明</b>
            <p>设备模型写入「设备模型」，人物模型写入「人物模型」。两个来源都会出现在左侧资产库，可以直接预览。模型精修请到场景页的 AI 编辑里切换「Blender 精修 / 设备建模」通道。</p>
          </div>
        </div>
      </div>
    </section>
  )
}
