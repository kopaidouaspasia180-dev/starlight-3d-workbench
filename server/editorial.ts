import {createHash} from 'node:crypto'
import {readFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {safeTarget} from './workspaces.ts'

export type Cue=[number,number,string]
export const digest=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex')
const clean=(v:string)=>v.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim()
const admin=/^(?:项目名称|制作说明|标题|拍摄要求|镜头|分镜|画面|动作要求|音效|配音要求|备注|时长|导播|验收|输出规格|交付|角色与设备|事实依据|必须拍清|不得新增|已确认的解说|素材清单|资产清单|接稿时填写|导演|场景描述|制作要求|参考资料|字幕文件|注意事项[：:])/
const heading=/^(?:中文)?(?:旁白(?:稿|词)?|解说(?:词|稿)?|正文|文稿|配音文案|口播(?:稿)?|字幕)(?:[：:]\s*|$)(.*)$/
export function narration(raw:string){
 const value=clean(raw).replace(/```(?:starlight-plan|json)[^\n]*\n[\s\S]*?(?:```|$)/gi,'')
 const out:string[]=[]
 let inText=false,marked=false,brief=/制作单|验收标准|资产清单|制作需求|分镜表|starlight-plan|\.srt\b/i.test(raw)
 for(const row of value.split('\n')){
  const line=row.replace(/^\s*[-#>*\s]+/,'').replace(/[*_`]/g,'').trim()
  if(!line)continue
  const hit=heading.exec(line)
  if(hit){marked=inText=true;if(hit[1]&&!admin.test(hit[1])&&!/\.srt\b/i.test(hit[1]))out.push(hit[1]);continue}
  if(admin.test(line)||/^\|/.test(line)||/^\s*#/.test(row)){brief=true;inText=false;continue}
  if(inText)out.push(line)
 }
 const result=marked?out.join('\n'):brief?'':value
 if(!result||/\.srt\b|-->/.test(result))throw Error('制作说明不会被朗读。请一同添加对应的 SRT 字幕，或在「旁白」标题下填写要念的正文。')
 return result
}
export function readSrt(s:string,fps:number):Cue[]{
 if(s.length>30000)throw Error('字幕过长，请拆分制作')
 const frames=(t:string)=>{
  const [h,m,sec,ms]=t.split(/[:,.]/).map(Number)
  if(m>59||sec>59)throw Error('字幕时间格式错误')
  return Math.round((((h*60+m)*60+sec)*1000+ms)*fps/1000)
 }
 let end=0
 return clean(s).split(/\n[ \t]*\n+/).map((block,i)=>{
  const [no,stamp,...lines]=block.split('\n')
  const m=stamp?.match(/^(\d\d:\d\d:\d\d[,.]\d{3})\s*-->\s*(\d\d:\d\d:\d\d[,.]\d{3})\s*$/)
  const label=lines.map(l=>l.trim()).join('').trim()
  if(!m||Number(no)!==i+1||!label||label.length>44||admin.test(label)||/-->|[<>]/.test(label))throw Error('第 '+(i+1)+' 条字幕格式或内容异常，请检查序号、时码和正文（每条最多 44 字）')
  const a=frames(m[1]),b=frames(m[2])
  if(a<end||b-a<fps*.35||b>fps*180)throw Error('第 '+no+' 条字幕重叠、过短或超出三分钟')
  end=b
  return [a,b,label]
 })
}
export function resolveText(dir:string,root:string,input:any){
 const raw=clean(input.script)
 const lib=join(root,'library')
 const manifest=join(lib,'verified.json')
 const match=existsSync(manifest)&&digest(raw)===JSON.parse(readFileSync(manifest,'utf8')).brief
 let srt=input.subtitles||(/^\d+\s+\d\d:\d\d:\d\d[,.]\d{3}\s*-->/.test(raw)?raw:'')
 let origin=srt?'导入的 SRT 字幕':'提取的旁白'
 if(!srt&&/见成片字幕\.srt/i.test(raw)&&!/^\s*#*\s*(?:旁白|解说词)[：:\s]/m.test(raw)){
  const local=safeTarget(dir,'制作资料/成片字幕.srt')
  if(existsSync(local)){srt=readFileSync(local,'utf8');origin='项目内的成片字幕.srt'}
  else if(match){srt=readFileSync(join(lib,'approved.srt'),'utf8');origin='制作单版本吻合 · 随附的成片字幕.srt'}
 }
 if(!srt)return {script:narration(raw),origin}
 if(typeof srt!=='string')throw Error('无效的字幕文件')
 const timed=readSrt(srt,50)
 const approved=existsSync(join(lib,'V5.json'))&&JSON.stringify(timed)===JSON.stringify(JSON.parse(readFileSync(join(lib,'V5.json'),'utf8')).map(([a,b,t]:Cue)=>[a*2,b*2,t]))
 const script=timed.map(t=>t[2]).join('\n')
 if(approved&&!match&&raw!==clean(srt)&&/制作单|旁白[：:]/.test(raw))throw Error('制作单有变更，不能沿用锁定版本。请单独提交更新后的旁白或字幕。')
 return {script,origin,timedSrt:srt,approved}
}
export const events=[
 [0,'事故推演'],[164,'作业现场'],[300,'人员位置'],[675,'接触细节'],[890,'卷入过程'],[1013,'安全帽脱离'],[1173,'脱离与落点'],[1228,'人员反应'],[1450,'慢动作回放'],[2336,'风险提示']
] as const
// Consecutive intervals in the verified clean reel, in 50 fps frames.
const beats=[
 /走近|靠近|站位|跨上|登上|踏上/,/手套|抓握|接触|刀柄|碰到/,/缠绕|卷入|绕轴|旋转|绞入|卷进|带走/,/安全帽|头盔|甩帽/,/碰台|撞|跌|摔|脱手|甩出|离轴|脱开|甩飞.{0,2}(?:人|工人)/,/跑动|赶来|赶了过来|跑来|跑向|同伴|支援/,/回放|慢动作|放慢/,/教训|规程|停机|防范|禁止|严禁|预防|注意事项|检修|隔离/
]
export function incidentCuts(cues:Cue[],count:number,required:string){
 const hits=new Map<number,number>()
 for(const [a,b,t] of cues){
  const ids=beats.flatMap((r,i)=>r.test(t)?[i+2]:[])
  ids.forEach((id,j)=>{if(!hits.has(id))hits.set(id,a+Math.floor((b-a)*j/ids.length))})
 }
 // Fill missing required action between its neighbours, keeping the accident continuous.
 const ids=[2,3,4,5,6,7,8,9].filter(id=>hits.has(id)||beats[id-2].test(required))
 if(!ids.length)throw Error('未找到能对应铣床镜头的动作')
 if((hits.get(ids[0])||0)>=30)ids.unshift(1)
 const starts=ids.map(id=>hits.get(id)??-1);starts[0]=0
 starts.push(count)
 let from=0
 for(let i=1;i<starts.length;i++){
  if(starts[i]<0)continue
  for(let j=from+1;j<i;j++)starts[j]=Math.round(starts[from]+(starts[i]-starts[from])*(j-from)/(i-from))
  from=i
 }
 if(count<ids.length*30)throw Error('动作太密，请给每个关键镜头至少留 0.6 秒')
 for(let i=1;i<ids.length;i++)starts[i]=Math.min(count-30*(ids.length-i),Math.max(starts[i-1]+30,starts[i]))
 return ids.map((id,i)=>{
  const frame=starts[i],length=starts[i+1]-frame
  const [start,badge]=events[id],end=events[id+1]?.[0]??2838
  const lo=id===6?1120:id===5?997:start
  const hi=id===6?1228:id===5?1110:end
  if(length>(hi-lo)*3)throw Error('「'+badge+'」旁白过长，请分段补充后续动作或缩短这一段，避免拉慢画面。')
  return {frame,count:length,badge,span:[lo/50,hi/50]}
 })
}
