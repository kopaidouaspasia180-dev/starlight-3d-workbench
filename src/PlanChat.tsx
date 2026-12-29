import {useFilmChat,type FilmTools} from './Autopilot'
import {Brief} from './Brief'
import { ConfirmAction, RunDetails } from './RunDetails'
import { useEffect, useRef, useState } from 'react'
import { formatStamp, type PlanChatProps } from './useWorkspaceChat'
import type { useOpenCodeChat } from './useOpenCodeChat'
import { formatSeconds } from './lib/planChat'
import {
  ArrowUp,
  FolderOpen,
  FileUp,
  Clapperboard,
  Boxes,
  Check,
  CircleAlert,
  CircleCheck,
  FileText,
  Film,
  History,
  Loader2,
  PanelLeftClose,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Sparkles,
  TriangleAlert,
  X,
} from 'lucide-react'
import { assetKindLabels, assetSourceLabels, assetStatusLabels, planTotalFrames } from './lib/planTypes'
import type { Plan } from './lib/planTypes'

const suggestions = [
  '搭建一间冲压车间，放一台蓝灰色冲床、两排黄色防护栏和一条绿色人行通道，直接放到当前场景里。',
  '按时间点拆解参考视频，整理每个镜头的景别、动作和时长。',
  '为车间安全培训写一份 15 秒分镜脚本，标出需要现场核实的细节。',
  '盘点当前目录的三维素材，按人物、设备、场景列出可复用的文件。',
]
const starters = ['搭建车间', '拆解参考视频', '编写分镜脚本', '盘点三维素材']
const starterIcons = [Boxes, Film, Clapperboard, Boxes]
const composerHint = '描述你的想法，或拖入视频、图片和文档…'

function secLabel(frames: number, fps: number) {
  return `${(frames / fps).toFixed(1)} 秒`
}

type ChatViewProps = Omit<PlanChatProps, 'onPlanProposed' | 'context' | 'mode' | 'applyScene'> & {
  chat: ReturnType<typeof useOpenCodeChat>
  agentName?:string
  compact?: boolean
  sceneOpen?: boolean
  examples?: string[]
  placeholder?: string
  openAsset: (id: string) => void
  openScene: () => void
  openPlan: () => void
  filmTools?: FilmTools
  hideHistory?: boolean
}

export default function PlanChat({ chat, agentName="项目总指挥", compact, sceneOpen, examples, placeholder, plan, planSource, onApprove,
  errors, approved, approvedRevision, openAsset, openScene, openPlan, hideHistory, filmTools }: ChatViewProps) {
  const { messages, sessions, activeId, draft, setDraft, attachments, setAttachments, sending, health,
    requestError, setRequestError, openSession, startNewSession, deleteSession, addAttachment, reading,
    live, deciding, answer, cancel, taskId, applyLocal } = chat
  const film=useFilmChat(chat,filmTools)
  const [historyOpen, setHistoryOpen] = useState(!compact && !hideHistory && sessions.length > 0)
  const fileRef = useRef<HTMLInputElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [messages, live, !!film.card, film.running])
  const empty = messages.length === 0 && !film.card
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)
  const blocked = film.waiting || reading || chat.failed || chat.busy || (!draft.trim() && !attachments.length)
  useEffect(() => {
    if (!chat.busy && !compact) textareaRef.current?.focus()
  }, [activeId, chat.currentWorkspace, chat.busy, compact])

  const sendNow=()=>{if(!blocked)film.send()}
  const route=filmTools&&film.action!=='chat'
  const caption=film.action==='confirm'?'核对方案':film.action==='adjust'?'应用修改':film.editMode?'更新文稿':'查看方案'
  return (
    <div className={(compact ? 'chat agent-compact' : 'chat') + (hideHistory ? ' is-session' : '')}>
      {!hideHistory && (
      <aside className={'chat-history' + (historyOpen ? '' : ' is-closed')} aria-label="历史对话">
        <div className="history-head">
          <span className="history-title">
            <History size={13} />
            历史对话
          </span>
          <button className="history-new" onClick={() => startNewSession(chat.direct ? undefined : chat.currentWorkspace)} disabled={chat.busy} title="开始新对话（当前对话已自动保存）">
            <Plus size={14} />
          </button>
        </div>
        <div className="history-list">
          {sessions.length === 0 ? (
            <p className="history-empty">还没有历史对话。每轮对话会自动存到这里，随时可以回看。</p>
          ) : (
            sessions.map((session) => (
              <div
                key={session.id}
                className={'history-item' + (session.id === activeId ? ' is-active' : '')}
                aria-disabled={sending} onClick={() => { openSession(session.id); setHistoryOpen(false) }}
                role="button"
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    openSession(session.id)
                  }
                }}
              >
                <p className="history-item-title">{session.title}</p>
                <span className="history-item-meta">
                  {formatStamp(session.updatedAt)} · {session.messages.length} 条
                </span>
                <button
                  className="history-item-del"
                  onClick={(event) => {
                    event.stopPropagation()
                    deleteSession(session.id)
                  }}
                  disabled={sending} title="删除该对话"
                  aria-label={`删除对话：${session.title}`}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))
          )}
        </div>
      </aside>
      )}

      <div className={'chat-main' + (empty ? ' empty' : '')}
        onDragEnter={e => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          depth.current++
          setDragging(true)
        }}
        onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = chat.busy ? 'none' : 'copy' } }}
        onDragLeave={() => { if (--depth.current <= 0) { depth.current = 0; setDragging(false) } }}
        onDrop={e => {
          e.preventDefault()
          depth.current = 0
          setDragging(false)
          if (chat.busy) return
          for (const file of Array.from(e.dataTransfer.files)) addAttachment(file)
          textareaRef.current?.focus()
        }}>
        {dragging && <div className="chat-drop"><FileUp size={30} />{chat.busy ? '请等本轮任务完成' : '松开，添加到当前对话'}</div>}
        {!hideHistory && (
        <button
          className="history-toggle"
          onClick={() => setHistoryOpen((open) => !open)}
          title={historyOpen ? '收起历史对话' : '查看历史对话'}
          aria-label="历史对话"
        >
          {historyOpen ? <PanelLeftClose size={15} /> : <History size={15} />}
        </button>
        )}
        <div className="chat-scroll">

        {empty ? (
          <div className="chat-hero">
            {!compact && <img className="home-mark" src="/starlight-mark-v3.png" alt="" />}
            <h1>{compact ? agentName : chat.loading ? '正在载入对话…' : '今天想做什么视频？'}</h1>
            {filmTools&&!chat.loading&&<p className="film-intro">拖入文稿或参考视频，说「做成全三维动画」。先看分镜，再开始制作。</p>}
            {compact && <div className="chat-suggestions">
              {(examples ?? suggestions).map(item => <button key={item} onClick={() => setDraft(item)} disabled={chat.busy}>{item}</button>)}
            </div>}
          </div>
        ) : (
          <div className="chat-thread">
            {messages.map((message) => (
              <article key={message.id} className={'bubble ' + message.role}>
                {message.role === 'user' ? (
                  <>
                    <p>{message.text}</p>
                    {message.images && message.images.length > 0 && (
                      <div className="bubble-frames">
                        {message.images.map((image, index) => (
                          <figure key={index} className="bubble-frame">
                            <img src={image} alt={`关键帧 ${index + 1}`} />
                            {message.frameTimes?.[index] != null && (
                              <figcaption>{formatSeconds(message.frameTimes[index])}</figcaption>
                            )}
                          </figure>
                        ))}
                      </div>
                    )}
                    {message.files && message.files.length > 0 && (
                      <ul className="bubble-files">
                        {message.files.map((file, index) => (
                          <li key={index} className={file.ok ? '' : 'is-failed'}>
                            <FileText size={12} />
                            <span>{file.name}</span>
                            <em>{file.summary}</em>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                ) : (
                  <>
                    <div className="bubble-who">
                      <Sparkles size={13} />
                      <span>{agentName}</span>
                      <span className="bubble-time">{message.time ?? ''}</span>
                    </div>
                    {message.pending ? (
                      <p className="bubble-pending">
                        <Loader2 size={14} className="spin" />
                        {live?.approval ? '等待你的确认' : live?.steps.at(-1)?.ok === null ? live.steps.at(-1)?.label : message.text}
                      </p>
                    ) : (
                      <p className={message.failed ? 'agent-warning' : ''}>{message.text}</p>
                    )}
                    <RunDetails steps={message.pending ? live?.steps ?? message.steps : message.steps} files={message.pending ? live?.artifacts : message.artifacts}
                      live={Boolean(message.pending)} openAsset={openAsset} />
                    {message.pending && live?.approval && <ConfirmAction action={live.approval} sceneOpen={!!sceneOpen}
                      busy={deciding} onDecide={answer} openScene={openScene} />}
                    {filmTools&&!message.pending&&!message.failed&&message.text?.length>=12&&!film.running&&<button className="text-button film-use" disabled={chat.busy||film.waiting||!!draft||!!attachments.length} onClick={()=>film.prepare(message.text,true,true)}>用这段回复做视频 <ArrowUp size={12}/></button>}
                    {message.localPatch && <button className="text-button" onClick={() => sceneOpen ? void applyLocal(message) : openScene()}>
                      {sceneOpen ? '应用本地补丁' : '去场景核对'}</button>}
                    {message.producedPlan && (
                      <div className="bubble-note is-ok">
                        <CircleCheck size={14} />
                        <span>本轮草稿{message.snapshot ? ' r' + message.snapshot.revision : ''}已通过校验。</span>
                      </div>
                    )}
                    {message.snapshot && !compact && message.snapshot.revision !== plan?.revision &&
                      <button className="text-button" disabled={sending} onClick={() => void chat.restore(message.snapshot!)}>载入这版草稿</button>}
                    {message.steps?.length === 0 && !message.failed && <small className="muted-note">仅对话，未调用工具</small>}
                    {message.errors && message.errors.length > 0 && (
                      <div className="bubble-note is-error">
                        <CircleAlert size={14} />
                        <div>
                          <b>模型自检两次都没通过校验，方案没有采用：</b>
                          <ul>
                            {message.errors.map((error, index) => (
                              <li key={index}>{error}</li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </article>
            ))}
            {film.card}
            <div ref={endRef} />
          </div>
        )}
      </div>

      <div className="chat-compose">
        {!compact&&<Brief project={chat.currentWorkspace} thread={chat.activeId??null}/>}
        {chat.sceneResult && chat.sceneResult.session === activeId && !sending && <div className="scene-receipt" role="status">
          <CircleCheck size={14} />场景已更新 · 共 {chat.sceneResult.count} 个物件
          {!sceneOpen && <button className="text-button" onClick={openScene}>查看场景</button>}
        </div>}
        {requestError && (
          <div className="chat-error">
            <CircleAlert size={14} />
            <span>{requestError}</span>
            <button onClick={() => setRequestError(null)} aria-label="关闭错误">
              <X size={13} />
            </button>
          </div>
        )}

        {compact && plan && !approved && <button className="text-button agent-review" onClick={openPlan}>查看待审核方案 · r{plan.revision}</button>}
        {!compact && plan && !approved && (
          <div className={'review-bar' + (errors.length ? ' is-invalid' : '')}>
            {errors.length ? <CircleAlert size={14} /> : <TriangleAlert size={14} />}
            <span>
              {errors.length
                ? `方案第 r${plan.revision} 版还有 ${errors.length} 处要改，改好了才能审核。`
                : `方案第 r${plan.revision} 版写好了，等你点头。可以在左边说改什么，也可以在右边直接改。`}
            </span>
            <span className="spacer" />
            <button className="solid-button" onClick={onApprove} disabled={sending || errors.length > 0} title={errors.length ? '先改完校验错误' : undefined}>
              <Check size={14} />
              审核通过，送到场景
            </button>
          </div>
        )}

        {!compact && plan && approved && (
          <div className="review-bar is-approved">
            <CircleCheck size={14} />
            <span>
              方案 r{approvedRevision} 已审核通过，已送到场景时间线。
              {plan.revision !== approvedRevision && ' 对话里又改出了新版本，需要重新审核。'}
            </span>
            <span className="spacer" />
            {plan.revision !== approvedRevision && (
              <button className="solid-button" onClick={onApprove}>
                <Check size={14} />
                审核新版本
              </button>
            )}
          </div>
        )}

        {attachments.length > 0 && (
          <div className="attach-row" aria-live="polite">
            {attachments.map((item) => (
              <span key={item.id} className={'attach-chip is-' + item.status}>
                {item.status === 'reading' ? <Loader2 size={13} className="spin" /> : item.result?.kind === 'media' ? <Film size={13} /> : <FileText size={13} />}
                {item.result?.images?.[0] && <img width="42" height="28" src={item.result.images[0]} alt="视频首个关键帧" />}
                <span title={item.uploadedPath}>{item.file.name}</span>
                <span className="attach-state">{item.error || item.summary}</span>
                <button
                  disabled={sending}
                  onClick={() => setAttachments((items) => items.filter((entry) => entry.id !== item.id))}
                  aria-label={`移除 ${item.file.name}`}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}

        {chat.failed && <div className="chat-error">请移除上传失败的文件，再发送或重新添加。</div>}
        {filmTools&&(route||film.chatOnly||film.editMode||film.sharesScript)&&<div className="film-mode">
          <span>{film.editMode?'正在修改文稿':film.sharesScript?'将附上当前文稿，发给总指挥':film.chatOnly?'发送给总指挥':film.action==='adjust'?'将更新上面的方案':'只在本机检查，暂不制作'}</span>
          {film.editMode?<button onClick={film.cancelEdit}>取消修改</button>:film.chatOnly?<button onClick={film.reset}>自动识别</button>:<button onClick={film.normal}>{film.sharesScript?'不附文稿':'仅发消息'}</button>}
        </div>}
        <div className="compose-box">
          <textarea
            ref={textareaRef}
            value={draft}
            disabled={chat.busy}
            onPaste={event => {
              const files = Array.from(event.clipboardData.files)
              if (files.length) { event.preventDefault(); files.forEach(addAttachment) }
            }}
            onChange={(event) => {setDraft(event.target.value);if(!event.target.value&&!attachments.length&&!film.editMode)film.reset()}}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                sendNow()
              }
            }}
            placeholder={placeholder ?? (filmTools?(film.editMode?'在这里填写新的旁白稿…':film.pending?'继续修改，比如「改用当前场景，先做预演」':'说说你的需求，或拖入文稿、参考视频…'):composerHint)}
            rows={2}
          />
          <div className="compose-foot">
            <button className="icon-button" disabled={chat.busy} onClick={() => fileRef.current?.click()} title="附上素材文件" aria-label="附上素材文件">
              <Paperclip size={16} />
            </button>
            <input
              ref={fileRef}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                const files = Array.from(event.target.files ?? [])
                event.target.value = ''
                for (const file of files) addAttachment(file)
              }}
            />
            {!compact && <label className="workspace-switch" title={chat.workspaceDir || '独立素材目录'}>
              <FolderOpen size={14} />
              <select aria-label="新对话工作区" disabled={chat.busy || !!activeId || attachments.length > 0}
                value={chat.direct ? '' : chat.currentWorkspace}
                onChange={event => chat.switchDraft(event.target.value || undefined)}>
                <option value="">直接对话</option>
                {chat.workspaces.map(w => <option key={w.id} value={w.id} disabled={!w.available} title={w.path}>{w.name}</option>)}
              </select>
            </label>}
            {filmTools&&!route&&!film.running&&!film.chatOnly&&!film.sharesScript&&draft.trim().length>=4&&!/[？?]|怎么|如何|分析|请问|总结/.test(draft)&&!attachments.some(f=>f.result?.kind==='media')&&<button disabled={blocked} className="film-short" onClick={()=>film.prepare(draft,true)}>用作旁白</button>}
            <span className="compose-status"  title={health?.error || health?.model}>
              <span className={'dot' + (health?.ok ? ' is-online' : '')} />
              {health?.ok ? health.model : health ? '模型未就绪' : '连接中…'}
            </span>
            <span className="spacer" />
            {compact && messages.length > 0 && (
              <button className="text-button is-quiet" onClick={() => startNewSession(chat.direct ? undefined : chat.currentWorkspace)} disabled={chat.busy} title="开新对话，当前对话自动存进历史">
                <RotateCcw size={14} />
                新对话
              </button>
            )}
            {sending ? <button className="agent-stop" disabled={!taskId || deciding} onClick={() => void cancel()}>{chat.creatingSession ? '提交中…' : '停止'}</button> :
            <button
              className={'send-button'+(route?' film-send':'')}
              onClick={sendNow}
              disabled={blocked}
              aria-label={route?caption:'发送'}
            >
              {route&&caption}<ArrowUp size={16} />
            </button>}
          </div>
        </div>

        {!compact && empty && <div className="quick-prompts">
          {filmTools&&<button disabled={chat.busy||!!draft||!!attachments.length} onClick={()=>film.prepare('制作钢板吊装翻落事故视频，预演')}><Clapperboard size={15}/>钢板吊装 · 本地制作</button>}
          {filmTools&&<button disabled={chat.busy} onClick={()=>fileRef.current?.click()}><FileText size={15}/>导入文稿或视频</button>}
          {starters.map((label, index) => {
            const Icon = starterIcons[index]
            return <button key={label} disabled={chat.busy} onClick={() => { setDraft(suggestions[index]); textareaRef.current?.focus() }}>
              <Icon size={15} />{label}
            </button>
          })}
        </div>}
        <p className="compose-hint">{!route&&health && !health.ok ? health.error : route?'Enter '+caption+' · Shift + Enter 换行':'Enter 发送 · Shift + Enter 换行 · 视频解析可能发送关键帧'}
          {planSource && <span className="compose-source">当前方案来源：{planSource}</span>}
        </p>
        </div>
      </div>
    </div>
  )
}

export type PlanBoardProps = {
  plan: Plan | null
  errors: string[]
  warnings: string[]
  busy: boolean
  onOpenFrame: (frame: number) => void
  onLoadExample: () => void
  onPlanEdit: (plan: Plan) => Promise<boolean>
  onCancelEdit: () => void
  onAsk: (text: string) => void
}

const uid = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`

/**
 * 手工编辑后把引用收拾干净：删镜头重排帧号、删资产带走动作、清掉指向已删条目的引用。
 * 规则判断仍然只由 validate_plan.py 做，这里只保证界面改出来的东西自洽。
 */
function normalizePlan(plan: Plan): { plan: Plan; changes: string[] } {
  const next = structuredClone(plan)
  const changes: string[] = []
  const note = (text: string) => { if (!changes.includes(text)) changes.push(text) }
  const shotIds = new Set(next.shots.map((shot) => shot.id))
  const assetIds = new Set(next.assets.map((asset) => asset.id))
  const actionIds = new Set(next.actions.map((action) => action.id))
  const questionIds = new Set(next.openQuestions.map((question) => question.id))
  const inputIds = new Set(next.inputs.map((input) => input.id))

  const survivingActions = next.actions.filter((action) => assetIds.has(action.assetId))
  if (survivingActions.length !== next.actions.length) note(`删掉 ${next.actions.length - survivingActions.length} 条挂在已删资产上的动作`)
  next.actions = survivingActions
  for (const asset of next.assets) {
    if (asset.derivedFrom && !assetIds.has(asset.derivedFrom)) { delete asset.derivedFrom; note('清掉指向已删资产的来源引用') }
  }
  for (const question of next.openQuestions) {
    const kept = (question.blocks ?? []).filter((id) => shotIds.has(id) || assetIds.has(id) || actionIds.has(id))
    if (kept.length !== (question.blocks ?? []).length) note('清掉指向已删条目的待核实引用')
    question.blocks = kept
  }
  for (const holder of [...next.shots, ...next.actions]) {
    const keptBlocked = (holder.blockedBy ?? []).filter((id) => questionIds.has(id))
    const keptEvidence = (holder.evidence ?? []).filter((entry) => inputIds.has(entry.inputId))
    if (keptBlocked.length !== (holder.blockedBy ?? []).length) note('清掉指向已删待核实项的引用')
    if (keptEvidence.length !== (holder.evidence ?? []).length) note('清掉指向已删素材的证据')
    holder.blockedBy = keptBlocked
    holder.evidence = keptEvidence
  }
  for (const shot of next.shots) {
    if (shot.sourceInputId && !inputIds.has(shot.sourceInputId)) { delete shot.sourceInputId; note('清掉镜头指向已删素材的来源') }
    if (!shot.sourceInputId && shot.sourceRange) { delete shot.sourceRange; note('清掉没有来源的源区间') }
  }

  // 镜头从 0 帧连续排，每段保留自己的长度；总时长跟着帧数走，避免一删镜头就整份不过校验。
  let cursor = 0
  let reframed = false
  for (const [index, shot] of next.shots.entries()) {
    const length = Math.max(1, shot.outputRange.endExclusive - shot.outputRange.start)
    if (shot.order !== index + 1 || shot.outputRange.start !== cursor) reframed = true
    shot.order = index + 1
    shot.outputRange = { start: cursor, endExclusive: cursor + length }
    if (shot.sourceRange) shot.sourceRange = { start: shot.sourceRange.start, endExclusive: shot.sourceRange.start + length }
    cursor += length
  }
  if (reframed) note('按镜头新顺序重排了帧号')
  if (next.shots.length && next.target.durationSec !== cursor / next.target.fps) note('按镜头总长重算了成片时长')
  if (next.shots.length) next.target.durationSec = cursor / next.target.fps

  for (const action of next.actions) {
    if (!action.outputRange) continue
    const start = Math.min(action.outputRange.start, Math.max(0, cursor - 1))
    const end = Math.min(action.outputRange.endExclusive, cursor)
    if (end <= start) {
      delete action.outputRange
      delete action.sourceRange
      note(`裁掉了 ${action.id} 落在成片范围外的动作区间`)
      continue
    }
    const cropped = start !== action.outputRange.start || end !== action.outputRange.endExclusive
    if (cropped) note(`把 ${action.id} 的动作区间裁进成片范围`)
    if (cropped && action.sourceRange && action.sourceRange.endExclusive - action.sourceRange.start !== end - start) {
      // 区间被裁短后源区间长度对不上，去掉源区间比留着一份对不上的证据干净。
      delete action.sourceRange
      note(`去掉了 ${action.id} 与裁剪后长度对不上的源区间`)
    }
    action.outputRange = { start, endExclusive: end }
  }
  for (const check of next.acceptanceChecks) {
    if (typeof check.outputFrame === 'number' && check.outputFrame >= cursor) {
      delete check.outputFrame
      note(`去掉了 ${check.id} 超出成片范围的帧号`)
    }
  }

  // 既没证据也没待核实的镜头/动作等于凭空生成，自动补一条待核实把链路接上。
  let addedQuestions = 0
  for (const holder of [...next.shots, ...next.actions]) {
    if ((holder.evidence?.length ?? 0) > 0 || (holder.blockedBy?.length ?? 0) > 0) continue
    const questionId = uid('q')
    next.openQuestions.push({
      id: questionId,
      question: `${holder.id} 的依据待补充`,
      impact: '没有证据会削弱这一条的可信度',
      howToVerify: '补充素材证据，或写明这是制作假设',
      blocks: [holder.id],
    })
    holder.blockedBy = [questionId]
    addedQuestions++
  }
  if (addedQuestions) note(`给 ${addedQuestions} 条没有依据的镜头或动作补了待核实项`)
  next.revision = plan.revision + 1
  return { plan: next, changes }
}

function PlanField({
  value,
  onChange,
  placeholder,
  multiline,
  narrow,
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  multiline?: boolean
  narrow?: boolean
}) {
  const className = 'plan-field' + (narrow ? ' is-narrow' : '')
  return multiline ? (
    <textarea className={className} value={value} placeholder={placeholder} rows={2} onChange={(event) => onChange(event.target.value)} />
  ) : (
    <input className={className} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
  )
}

function PlanNumber({ value, onChange, min = 0, narrow }: { value: number; onChange: (value: number) => void; min?: number; narrow?: boolean }) {
  return <input className={'plan-field is-number' + (narrow ? ' is-narrow' : '')} type="number" value={value} min={min} onChange={(event) => onChange(Number(event.target.value))} />
}

function PlanSelect({ value, options, onChange }: { value: string; options: [string, string][]; onChange: (value: string) => void }) {
  return (
    <select className="plan-field is-select" value={value} onChange={(event) => onChange(event.target.value)}>
      {options.map(([key, label]) => (
        <option key={key} value={key}>{label}</option>
      ))}
    </select>
  )
}

const assetKindOptions: [string, string][] = [
  ['character', '角色'], ['object', '物体'], ['environment', '场景'],
  ['camera', '机位'], ['overlay', '叠层'], ['audio', '音频'],
]
const assetStatusOptions: [string, string][] = [
  ['missing', '缺失'], ['draft', '草稿'], ['ready', '已就绪'],
]
const assetSourceOptions: [string, string][] = [
  ['missing', '没有来源'], ['model', '需要建模'], ['generate', '需要生成'], ['existing', '已有文件'], ['reuse', '复用派生'],
]
const inputRoleOptions: [string, string][] = [
  ['event-reference', '复现依据'], ['fact-sheet', '事实资料'], ['benchmark', '仅风格参考'],
  ['breakdown', '拆解结论'], ['brand', '品牌素材'], ['other', '其他'],
]

/** 右侧方案面板：对话产出方案，在这里逐条核对、直接改、删掉不要的。 */
export function PlanBoard({ plan, errors, warnings, busy, onOpenFrame, onLoadExample, onPlanEdit, onCancelEdit, onAsk }: PlanBoardProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Plan | null>(null)
  const [saving, setSaving] = useState(false)
  const [localError, setLocalError] = useState('')
  const [autoChanges, setAutoChanges] = useState<string[]>([])
  // 面板里的「我来定这条 / 改这一镜」：就地写一句话，发给左边对话让星尘改方案。
  const [askKey, setAskKey] = useState<string | null>(null)
  const [askText, setAskText] = useState('')

  const editSource = useRef<Plan | null>(null)

  const toggleAsk = (key: string) => {
    setAskKey((current) => (current === key ? null : key))
    setAskText('')
  }
  const ask = (text: string) => {
    if (busy) return
    onAsk(text)
    setAskKey(null)
    setAskText('')
  }

  const mutate = (change: (next: Plan) => void) => {
    setDraft((previous) => {
      if (!previous) return previous
      const next = structuredClone(previous)
      change(next)
      return next
    })
    setLocalError('')
  }

  const startEdit = () => {
    if (!plan) return
    editSource.current = plan
    setDraft(structuredClone(plan))
    setLocalError('')
    setAutoChanges([])
    setEditing(true)
  }

  const cancelEdit = () => {
    onCancelEdit()
    setEditing(false)
    setDraft(plan ? structuredClone(plan) : null)
    setLocalError('')
    setAutoChanges([])
  }

  const applyEdit = async () => {
    if (!draft || saving || busy) return
    if (JSON.stringify(plan) !== JSON.stringify(editSource.current)) {
      setLocalError('工作台已收到更新的方案。请取消旧编辑，核对最新草稿后再修改。')
      return
    }
    setSaving(true)
    setLocalError('')
    setAutoChanges([])
    try {
      const normalized = normalizePlan(draft)
      const ok = await onPlanEdit(normalized.plan)
      if (ok) {
        setEditing(false)
        // 自动改动逐条说清楚，不让手工编辑被静默覆盖。
        if (normalized.changes.length) setAutoChanges(normalized.changes)
      } else {
        editSource.current = normalized.plan
        setLocalError('改动已存成草稿，但校验没过：下面逐条看错误，改完再点保存。')
      }
    } catch (problem) {
      setLocalError(problem instanceof Error ? problem.message : String(problem))
    } finally {
      setSaving(false)
    }
  }

  if (!plan) {
    return (
      <aside className="board">
        <div className="board-head">
          <h2>制作方案</h2>
        </div>
        <div className="board-empty">
          {errors.length > 0 ? (
            <div className="board-alert is-error">
              <CircleAlert size={14} />
              <div>
                <b>方案没通过校验，共 {errors.length} 个错误。</b>
                <ul>
                  {errors.map((error, index) => (
                    <li key={index}>{error}</li>
                  ))}
                </ul>
              </div>
            </div>
          ) : (
            <>
              <p>还没有方案。在左边描述你要做的片子，或附上素材，我出方案。</p>
              <button className="text-button" onClick={onLoadExample} disabled={busy}>
                <RotateCcw size={14} />
                {busy ? '读取中…' : '载入工程里的示例方案'}
              </button>
            </>
          )}
        </div>
      </aside>
    )
  }

  const shown = editing && draft ? draft : plan
  const totalFrames = planTotalFrames(shown)
  const fps = shown.target.fps
  const blockedAssets = shown.assets.filter((asset) => asset.status === 'missing')
  const missingAssets = blockedAssets
  const readyAssets = shown.assets.length - missingAssets.length
  const durationSec = Math.round((totalFrames / fps) * 10) / 10

  const addShot = () => mutate((next) => {
    const shotId = uid('shot')
    const questionId = uid('q')
    next.openQuestions.push({
      id: questionId,
      question: '新镜头的依据待补充',
      impact: '影响这一镜的可信度',
      howToVerify: '补充素材证据，或写明制作假设',
      blocks: [shotId],
    })
    next.shots.push({
      id: shotId,
      order: next.shots.length + 1,
      outputRange: { start: 0, endExclusive: next.target.fps },
      camera: '待定',
      description: '新镜头：待补充画面内容',
      confidence: 'inferred',
      blockedBy: [questionId],
    })
  })

  const addAsset = () => mutate((next) => {
    next.assets.push({ id: uid('asset'), name: '新资产', kind: 'object', source: 'missing', status: 'missing' })
  })

  const addAction = () => mutate((next) => {
    if (!next.assets.length) return
    const actionId = uid('action')
    const questionId = uid('q')
    next.openQuestions.push({
      id: questionId,
      question: '新动作的依据待补充',
      impact: '影响这一动作的可信度',
      howToVerify: '补充素材证据，或写明制作假设',
      blocks: [actionId],
    })
    next.actions.push({
      id: actionId,
      assetId: next.assets[0].id,
      label: '新动作：待补充',
      confidence: 'inferred',
      blockedBy: [questionId],
    })
  })

  const addQuestion = () => mutate((next) => {
    next.openQuestions.push({ id: uid('q'), question: '新的待核实项', impact: '待补充影响', howToVerify: '待补充核实方法' })
  })

  const addCheck = () => mutate((next) => {
    next.acceptanceChecks.push({ id: uid('check'), what: '新的验收点' })
  })

  const addAssumption = () => mutate((next) => {
    next.assumptions = [...(next.assumptions ?? []), { id: uid('assumption'), statement: '新的制作假设', risk: '待补充风险' }]
  })

  const addInput = () => mutate((next) => {
    next.inputs.push({ id: uid('input'), kind: 'text', role: 'other', path: '待补充路径', notes: '' })
  })

  const addButton = (label: string, onClick: () => void, disabled = false) => (
    <button className="plan-add" onClick={onClick} disabled={disabled}>
      <Plus size={12} />
      {label}
    </button>
  )

  const deleteButton = (label: string, onClick: () => void) => (
    <button className="plan-delete" onClick={onClick} title={`删除${label}`} aria-label={`删除${label}`}>
      <Trash2 size={13} />
    </button>
  )

  const askBox = (placeholder: string, build: (text: string) => string) => (
    <div className="ask-box">
      <textarea
        className="plan-field"
        rows={2}
        value={askText}
        placeholder={placeholder}
        onChange={(event) => setAskText(event.target.value)}
      />
      <div className="ask-box-actions">
        <button className="text-button" onClick={() => { setAskKey(null); setAskText('') }}>先算了</button>
        <button
          className="solid-button is-small"
          disabled={busy || !askText.trim()}
          onClick={() => ask(build(askText.trim()))}
        >
          发给助手
        </button>
      </div>
    </div>
  )

  return (
    <aside className={'board' + (editing ? ' is-editing' : '')}>
      <div className="board-head">
        <h2>制作方案</h2>
        <div className="board-meta-row">
          <span className="board-meta">
            第 r{shown.revision} 版 · {durationSec} 秒 · {shown.shots.length} 个镜头
          </span>
          {editing ? (
            <span className="board-actions">
              <button className="text-button" onClick={cancelEdit} disabled={saving}>取消</button>
              <button className="solid-button is-small" onClick={() => void applyEdit()} disabled={saving || busy}>
                <Check size={13} />
                {saving ? '校验中…' : '保存修改'}
              </button>
            </span>
          ) : (
            <button className="text-button" onClick={startEdit} disabled={busy}>
              <Pencil size={13} />
              编辑方案
            </button>
          )}
        </div>
      </div>

      <div className="board-scroll">
        {errors.length > 0 && (
          <div className="board-alert is-error">
            <CircleAlert size={14} />
            <div>
              <b>方案没通过校验，共 {errors.length} 个错误。</b>
              <ul>
                {errors.map((error, index) => (
                  <li key={index}>{error}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
        {localError && (
          <div className="board-alert is-error">
            <CircleAlert size={14} />
            <span>{localError}</span>
          </div>
        )}
        {autoChanges.length > 0 && (
          <div className="board-alert is-warn">
            <Sparkles size={14} />
            <div>
              <b>保存时自动整理了几处，避免方案自相矛盾：</b>
              <ul>
                  {autoChanges.map((change, index) => (
                    <li key={index}>{change}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        {warnings.filter((warning) => !warning.includes('jsonschema')).length > 0 && (
          <div className="board-alert is-warn">
            <TriangleAlert size={14} />
            <ul>
              {warnings
                .filter((warning) => !warning.includes('jsonschema'))
                .map((warning, index) => (
                  <li key={index}>{warning}</li>
                ))}
            </ul>
          </div>
        )}
        {editing && (
          <p className="board-edit-hint">直接改字、删掉不要的、加新的。点「保存修改」后助手会自动重新检查一遍。</p>
        )}

        <section className="board-plain" aria-label="方案速览">
          <p className="plain-lead">
            <b>一句话看懂：</b>这条片子 <b>{durationSec} 秒</b>，分 <b>{shown.shots.length} 个镜头</b>；要用到 <b>{shown.assets.length} 样东西</b>（{readyAssets} 样已有或正在做，{missingAssets.length} 样还没有着落）；还有 <b>{shown.openQuestions.length} 件事</b>要你拿主意。
          </p>
          {!editing && (
            <div className="plain-ask-row">
              <span className="plain-ask-label">不满意？点一下告诉助手：</span>
              <button className="inline-ask" disabled={busy} onClick={() => ask('请把方案写得更通俗：镜头描述和待确认项都用大白话，让完全没接触过影视和三维的人也能一眼看懂。')}>说得更通俗</button>
              <button className="inline-ask" disabled={busy} onClick={() => ask('请把每个镜头写得更具体：画面里有什么、谁在做什么、屏幕上出现什么字。写完更新方案。')}>镜头写细一点</button>
              {missingAssets.length > 0 && (
                <button className="inline-ask" disabled={busy} onClick={() => ask('方案里还没有着落的素材，请直接做出来；做不了就说明白该怎么办。做完更新方案。')}>缺的素材直接做</button>
              )}
            </div>
          )}
        </section>

        <section className="board-block">
          <h3>
            成片设置
            <span className="count">{shown.target.fps}fps</span>
          </h3>
          <p className="board-hint">片子多长、多清晰。不用懂这些数字，保持原样就行。</p>
          <div className="plan-target-grid">
            <label><span>帧率</span><PlanNumber value={shown.target.fps} min={1} onChange={(value) => mutate((next) => { next.target.fps = Math.max(1, value) })} /></label>
            <label><span>宽</span><PlanNumber value={shown.target.resolution[0]} min={1} onChange={(value) => mutate((next) => { next.target.resolution[0] = Math.max(1, value) })} /></label>
            <label><span>高</span><PlanNumber value={shown.target.resolution[1]} min={1} onChange={(value) => mutate((next) => { next.target.resolution[1] = Math.max(1, value) })} /></label>
            <label className="is-wide"><span>用途</span><PlanField value={shown.target.usage} onChange={(value) => mutate((next) => { next.target.usage = value })} /></label>
          </div>
        </section>

        <section className="board-block">
          <h3>
            参考素材
            <span className="count">{shown.inputs.length}</span>
            {editing && addButton('加素材', addInput)}
          </h3>
          <p className="board-hint">做片子时拿来参考的文件。</p>
          {shown.inputs.length === 0 ? (
            <p className="board-note">没有登记输入素材。</p>
          ) : (
            <ul className="plan-edit-list">
              {shown.inputs.map((input) => (
                <li key={input.id}>
                  <span className="plan-row-id">{input.id}</span>
                  {editing ? (
                    <span className="plan-row-fields">
                      <PlanSelect value={input.role} options={inputRoleOptions} onChange={(value) => mutate((next) => { const item = next.inputs.find((entry) => entry.id === input.id)!; item.role = value })} />
                      <PlanField value={input.path} onChange={(value) => mutate((next) => { const item = next.inputs.find((entry) => entry.id === input.id)!; item.path = value })} />
                    </span>
                  ) : (
                    <span className="plan-row-static">{input.path} · {inputRoleOptions.find(([key]) => key === input.role)?.[1] ?? input.role}</span>
                  )}
                  {editing && deleteButton('输入素材', () => mutate((next) => { next.inputs = next.inputs.filter((entry) => entry.id !== input.id) }))}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="board-block">
          <h3>
            <Film size={14} />
            镜头表：每一镜拍什么
            <span className="count">{shown.shots.length}</span>
            {editing && addButton('加镜头', addShot)}
          </h3>
          <p className="board-hint">从上到下就是片子的播放顺序。点左边的「第几镜」能跳到场景里看这一镜；想改就点「改这一镜」。</p>
          <ul className="shot-list">
            {shown.shots.map((shot) => (
              <li key={shot.id} className={shot.blockedBy?.length ? 'is-blocked' : ''}>
                <button className="shot-id" onClick={() => onOpenFrame(shot.outputRange.start)} title="在场景里跳到这一镜">
                  {editing ? shot.id : `第 ${shot.order} 镜`}
                </button>
                <span className="shot-body">
                  {editing ? (
                    <>
                      <PlanField multiline value={shot.description} onChange={(value) => mutate((next) => { const item = next.shots.find((entry) => entry.id === shot.id)!; item.description = value })} />
                      <span className="plan-row-fields">
                        <label className="plan-inline-label">时长 <PlanNumber narrow value={shot.outputRange.endExclusive - shot.outputRange.start} min={1} onChange={(value) => mutate((next) => { const item = next.shots.find((entry) => entry.id === shot.id)!; item.outputRange = { start: item.outputRange.start, endExclusive: item.outputRange.start + Math.max(1, value) } })} /> 帧</label>
                        <label className="plan-inline-label">机位 <PlanField narrow value={shot.camera ?? ''} onChange={(value) => mutate((next) => { const item = next.shots.find((entry) => entry.id === shot.id)!; item.camera = value })} /></label>
                      </span>
                    </>
                  ) : (
                    <>
                      <b>{shot.description}</b>
                      <span className="shot-meta">
                        {secLabel(shot.outputRange.start, fps)}–{secLabel(shot.outputRange.endExclusive, fps)}
                        {shot.camera ? ` · 机位：${shot.camera}` : ''}
                        <button className="inline-ask" disabled={busy} onClick={() => toggleAsk(`s:${shot.id}`)}>改这一镜</button>
                      </span>
                      {askKey === `s:${shot.id}` && askBox(
                        '想怎么改？比如：改成 3 秒，先拍警示牌再拍人',
                        (text) => `第 ${shot.order} 个镜头（${secLabel(shot.outputRange.start, fps)}–${secLabel(shot.outputRange.endExclusive, fps)}，现在写的是「${shot.description}」）请改成：${text}。改完更新方案。`,
                      )}
                    </>
                  )}
                  {shot.blockedBy?.length ? <span className="shot-flag">{editing ? `待核实 ${shot.blockedBy.join('、')}` : '这一镜还有事没定（见下面「还要你拿主意的几件事」）'}</span> : null}
                </span>
                {editing && deleteButton('镜头', () => mutate((next) => { next.shots = next.shots.filter((entry) => entry.id !== shot.id) }))}
              </li>
            ))}
          </ul>
        </section>

        <section className="board-block">
          <h3>
            要用到的东西
            <span className="count">{shown.assets.length}</span>
            {editing && addButton('加资产', addAsset)}
          </h3>
          <p className="board-hint">「现成的」直接用；「要做」的让助手去做；「还没着落」的得想办法补。</p>
          {blockedAssets.length > 0 && (
            <p className="board-note">
              还有 {blockedAssets.length} 样没着落：{blockedAssets.map((asset) => asset.name).join('、')}
            </p>
          )}
          <ul className="asset-list">
            {shown.assets.map((asset) => (
              <li key={asset.id} className={'is-' + asset.status}>
                {editing ? (
                  <span className="plan-asset-edit">
                    <PlanField value={asset.name} onChange={(value) => mutate((next) => { const item = next.assets.find((entry) => entry.id === asset.id)!; item.name = value })} />
                    <span className="plan-row-fields">
                      <PlanSelect value={asset.kind} options={assetKindOptions} onChange={(value) => mutate((next) => { const item = next.assets.find((entry) => entry.id === asset.id)!; item.kind = value })} />
                      <PlanSelect value={asset.source} options={assetSourceOptions} onChange={(value) => mutate((next) => { const item = next.assets.find((entry) => entry.id === asset.id)!; item.source = value; if (value === 'missing') item.status = 'missing' })} />
                      <PlanSelect value={asset.status} options={assetStatusOptions} onChange={(value) => mutate((next) => { const item = next.assets.find((entry) => entry.id === asset.id)!; item.status = value })} />
                    </span>
                  </span>
                ) : (
                  <>
                    <span className="asset-name">{asset.name}</span>
                    <span className="asset-kind">{assetKindLabels[asset.kind] ?? asset.kind}</span>
                    <span className={'asset-source is-' + asset.source}>{assetSourceLabels[asset.source] ?? asset.source}</span>
                    <span className={'asset-state is-' + asset.status}>{assetStatusLabels[asset.status] ?? asset.status}</span>
                    {(asset.path || asset.sceneEntityId) && <code title={asset.notes ?? ''}>{asset.path || asset.sceneEntityId}</code>}
                    {asset.status === 'missing' && (
                      <button
                        className="inline-ask"
                        disabled={busy}
                        onClick={() => ask(`方案里的「${asset.name}」还没有着落，请把它做出来；做不了就告诉我该用什么替代。做完更新方案。`)}
                      >
                        让助手去做
                      </button>
                    )}
                  </>
                )}
                {editing && deleteButton('资产', () => mutate((next) => { next.assets = next.assets.filter((entry) => entry.id !== asset.id) }))}
              </li>
            ))}
          </ul>
        </section>

        <section className="board-block">
          <h3>
            画面里会怎么动
            <span className="count">{shown.actions.length}</span>
            {editing && addButton('加动作', addAction, shown.assets.length === 0)}
          </h3>
          <p className="board-hint">谁（或哪个东西），在几秒到几秒做什么。</p>
          <ul className="action-list">
            {shown.actions.map((action) => (
              <li key={action.id} className={action.blockedBy?.length ? 'is-blocked' : ''}>
                {editing ? (
                  <span className="plan-action-edit">
                    <PlanField value={action.label} onChange={(value) => mutate((next) => { const item = next.actions.find((entry) => entry.id === action.id)!; item.label = value })} />
                    <span className="plan-row-fields">
                      <PlanSelect value={action.assetId} options={shown.assets.map((asset) => [asset.id, asset.name] as [string, string])} onChange={(value) => mutate((next) => { const item = next.actions.find((entry) => entry.id === action.id)!; item.assetId = value })} />
                      <label className="plan-inline-label">起 <PlanNumber narrow value={action.outputRange?.start ?? 0} onChange={(value) => mutate((next) => { const item = next.actions.find((entry) => entry.id === action.id)!; const end = item.outputRange?.endExclusive ?? value + 1; item.outputRange = { start: value, endExclusive: Math.max(value + 1, end) } })} /> 帧</label>
                      <label className="plan-inline-label">止 <PlanNumber narrow value={action.outputRange?.endExclusive ?? 0} onChange={(value) => mutate((next) => { const item = next.actions.find((entry) => entry.id === action.id)!; const start = item.outputRange?.start ?? 0; item.outputRange = { start, endExclusive: Math.max(start + 1, value) } })} /> 帧</label>
                    </span>
                  </span>
                ) : (
                  <>
                    <b>{action.label}</b>
                    <span className="action-meta">
                      {shown.assets.find((asset) => asset.id === action.assetId)?.name ?? action.assetId}
                      {action.outputRange ? ` · ${secLabel(action.outputRange.start, fps)}–${secLabel(action.outputRange.endExclusive, fps)}` : ''}
                      {action.keyMarks?.length ? ` · ${action.keyMarks.length} 个关键标记` : ''}
                    </span>
                  </>
                )}
                {action.blockedBy?.length ? <span className="shot-flag">{editing ? `待核实 ${action.blockedBy.join('、')}` : '这条还有事没定'}</span> : null}
                {editing && deleteButton('动作', () => mutate((next) => { next.actions = next.actions.filter((entry) => entry.id !== action.id) }))}
              </li>
            ))}
          </ul>
        </section>

        <section className="board-block">
          <h3>
            还要你拿主意的几件事
            <span className="count">{shown.openQuestions.length}</span>
            {editing && addButton('加待核实', addQuestion)}
          </h3>
          <p className="board-hint">这些地方现在还拿不准。你知道答案就点「我来定这条」告诉助手；不知道也没关系，先放着。</p>
          {shown.openQuestions.length === 0 ? (
            <p className="board-note">现在没有要你拿主意的事。</p>
          ) : (
            <ul className="question-list">
              {shown.openQuestions.map((question) => (
                <li key={question.id}>
                  {editing ? (
                    <span className="plan-question-edit">
                      <PlanField multiline value={question.question} onChange={(value) => mutate((next) => { const item = next.openQuestions.find((entry) => entry.id === question.id)!; item.question = value })} />
                      <PlanField value={question.impact} onChange={(value) => mutate((next) => { const item = next.openQuestions.find((entry) => entry.id === question.id)!; item.impact = value })} />
                      <PlanField value={question.howToVerify} onChange={(value) => mutate((next) => { const item = next.openQuestions.find((entry) => entry.id === question.id)!; item.howToVerify = value })} />
                    </span>
                  ) : (
                    <>
                      <b>{question.question}</b>
                      <span className="question-meta">拿不准会怎样：{question.impact}</span>
                      <span className="question-how">怎么才能确认：{question.howToVerify}</span>
                      <span className="plain-actions">
                        <button className="inline-ask" disabled={busy} onClick={() => toggleAsk(`q:${question.id}`)}>我来定这条</button>
                      </span>
                      {askKey === `q:${question.id}` && askBox(
                        '写下你知道的情况，比如：我问过车间，当时设备是停着的',
                        (text) => `关于「${question.question}」：${text}。请按我说的情况更新方案。`,
                      )}
                    </>
                  )}
                  {editing && deleteButton('待核实项', () => mutate((next) => { next.openQuestions = next.openQuestions.filter((entry) => entry.id !== question.id) }))}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="board-block">
          <h3>
            做完怎么算合格
            <span className="count">{shown.acceptanceChecks.length}</span>
            {editing && addButton('加验收点', addCheck)}
          </h3>
          <p className="board-hint">交片前照着这几条检查。</p>
          <ul className="check-list">
            {shown.acceptanceChecks.map((check) => (
              <li key={check.id}>
                {typeof check.outputFrame === 'number' && !editing ? (
                  <button className="shot-id" onClick={() => onOpenFrame(check.outputFrame!)}>
                    {check.outputFrame}
                  </button>
                ) : (
                  <span className="shot-id is-static">—</span>
                )}
                {editing ? (
                  <span className="plan-check-edit">
                    <PlanField value={check.what} onChange={(value) => mutate((next) => { const item = next.acceptanceChecks.find((entry) => entry.id === check.id)!; item.what = value })} />
                    <label className="plan-inline-label">帧 <input className="plan-field is-number" type="number" placeholder="不限" value={check.outputFrame ?? ''} onChange={(event) => mutate((next) => { const item = next.acceptanceChecks.find((entry) => entry.id === check.id)!; const raw = event.target.value; if (raw === '') delete item.outputFrame; else item.outputFrame = Number(raw) })} /></label>
                  </span>
                ) : (
                  <span>{check.what}</span>
                )}
                {editing && deleteButton('验收点', () => mutate((next) => { next.acceptanceChecks = next.acceptanceChecks.filter((entry) => entry.id !== check.id) }))}
              </li>
            ))}
          </ul>
        </section>

        {(shown.assumptions?.length || editing) ? (
          <section className="board-block">
            <h3>
              先这样假设的
              <span className="count">{shown.assumptions?.length ?? 0}</span>
              {editing && addButton('加假设', addAssumption)}
            </h3>
            <p className="board-hint">这些不是视频里看到的，是先按常理假设的；不对就告诉助手改。</p>
            <ul className="question-list">
              {(shown.assumptions ?? []).map((assumption) => (
                <li key={assumption.id}>
                  {editing ? (
                    <span className="plan-assumption-edit">
                      <PlanField multiline value={assumption.statement} onChange={(value) => mutate((next) => { const item = next.assumptions!.find((entry) => entry.id === assumption.id)!; item.statement = value })} />
                      <PlanField value={assumption.risk} onChange={(value) => mutate((next) => { const item = next.assumptions!.find((entry) => entry.id === assumption.id)!; item.risk = value })} />
                    </span>
                  ) : (
                    <>
                      <b>{assumption.statement}</b>
                      <span className="question-meta">要是假设错了：{assumption.risk}</span>
                    </>
                  )}
                  {editing && deleteButton('制作假设', () => mutate((next) => { next.assumptions = (next.assumptions ?? []).filter((entry) => entry.id !== assumption.id) }))}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </aside>
  )
}
