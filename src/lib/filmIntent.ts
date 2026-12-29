import {liftTopic,liftScript} from './liftCase.ts'
export type FilmOrder={
  safetyLesson?:boolean;tuning?:Record<string,number>
  script:string;subtitles?:string;title:string;mode:string;voice:string;draft:boolean;useModel:boolean;visualReview?:boolean;nearCast?:string;farCast?:string;equipment?:string;unreal?:boolean;exchange?:boolean;proofOnly?:boolean;localTemplate?:boolean
  source:string;direction:string;topic:boolean;reference?:string
}
export type DocInput={uploadedPath?:string;file:{name:string};result?:{ok:boolean;text:string;truncated:boolean;note:string}}
export const docName=(name:string)=>/\.(txt|md|docx?|pdf|rtf|srt)$/i.test(name)
const ask=/怎么|如何|为什么|能不能|可不可以|是否|[?？]|建议|先别|不用做|别做|不要(?:做|生成|制作|出片|渲染)|暂不|先不|先讨论|先分析|分析一下|总结|概括|翻译|润色|检查一下|提取|哪种|区别|介绍一下|优化一下|调研|写.{0,10}(脚本|文案|分镜|旁白)/
const command=/(?:制作|生成|导出|做成|剪成|做|出|剪|渲染).{0,45}(?:视频|片子|短片|成片|动画|宣传片|科普片|教育片|培训片)|出片|开始制作|开始渲染|一键成片|文档成片|复用.{0,5}样片/i
const textLabel=/(?:旁白(?:稿)?|解说(?:词|稿)?|文稿|正文|文案|稿件)[：:]\s*/
export function adjustments(s:string){
  const v:Partial<FilmOrder>={}
  if(/不要配音|无配音|不配音|不需要配音|关掉配音|关闭配音|不要旁白|无旁白|只要字幕|仅字幕/.test(s))v.voice='none'
  else if(/自动配音/.test(s))v.voice='auto'
  else if(/必须有旁白|加上?旁白|要配音|加上?配音|中文配音/.test(s))v.voice='required'
  if(/预演|预览版|低清|540[pP]?/.test(s))v.draft=true
  else if(/正式版?|高清|1080[pP]?/.test(s))v.draft=false
  if(/当前场景|现有场景|这个场景/.test(s))v.mode='scene'
  else if(/铣床镜头库|铣床素材/.test(s))v.mode='mill'
  else if(/六人动作|动作模板/.test(s))v.mode='rig'
  else if(/新建场景|重新搭建/.test(s))v.mode='new'
  else if(/自动匹配/.test(s))v.mode='auto'
  else if(/V6\s*(标准)?样片/i.test(s))v.mode='sample'
  const title=s.match(/标题(?:改为|改成|设置为|用|叫|是|为|[：:])\s*[「《“"]?([^。\n，,」》”"]{1,23})/)
  if(title)v.title=title[1].trim()
  return v
}
export function intent(s:string,files:DocInput[],editing=false):'review'|'adjust'|'confirm'|'chat'{
  const t=s.trim(),lead=t.split(textLabel)[0].split('\n')[0]
  if(files.length===1&&files[0].uploadedPath&&/\.(mp4|mov|m4v)$/i.test(files[0].file.name)&&!ask.test(lead)&&(command.test(lead)||/全三维|全3[dD]|做成三维/.test(lead)))return 'review'
  if(files.some(f=>!docName(f.file.name)))return 'chat'
  if(ask.test(lead))return 'chat'
  if(editing&&!files.length&&/^(?:好[的了]?[,， ]*)?(?:就按这个|按这个|按这版|直接|可以|确认|继续)?(?:开始)?(?:制作|出片|渲染|做视频|做吧|生成视频|制作视频|做成视频|做成片)[了吧。！! ]*$/.test(t))return 'confirm'
  if(files.length&&(!t||command.test(lead)||/^(按|照|用|根据|做|生成|制作|直接)/.test(lead)))return 'review'
  if(editing&&!files.length&&!command.test(lead)&&!/(改写|缩短|调整人物|换成别的|改剧情|文案|重新写|[0-9]秒)/.test(t)&&t.length<=80&&!textLabel.test(t)&&Object.keys(adjustments(t)).length)return 'adjust'
  if(command.test(lead)||textLabel.test(t)||(!files.length&&t.length>45&&/[。！？].*[。！？]/s.test(t)&&!/^(请|帮|你|我想|分析|解释|修改)/.test(t)))return 'review'
  return 'chat'
}
export function makeOrder(text:string,files:DocInput[],prior='',literal=false):FilmOrder{
  const s=text.trim(),label=textLabel.exec(s)
  const first=s.split('\n')[0]
  const movie=files.length===1&&/\.(mp4|mov|m4v)$/i.test(files[0].file.name)?files[0]:null
  if(movie&&label)throw Error('参考匹配使用案例旁白。要配自己的文稿，请单独导入文稿。')
  if(movie||(!files.length&&command.test(first)&&liftTopic(s)&&!literal&&!label&&!s.includes('\n'))){
    if(movie&&!movie.uploadedPath)throw Error('参考视频尚未保存。')
    return {script:movie?'按参考匹配本地全三维案例':liftScript,direction:s,source:movie?'动作参考 · '+movie.file.name:'钢板吊装 · 固定案例',reference:movie?.uploadedPath,topic:false,voice:'auto',title:'',draft:false,useModel:false,safetyLesson:true,...adjustments(s),mode:movie?'reference':'lift'}
  }
  const plain=!command.test(first)||literal
  let script=s,direction='',source='输入的文稿',topic=false
  let subtitles:string|undefined
  if(files.length){
    script=files.map(f=>{
      if(!docName(f.file.name))throw Error('文稿制作支持 Word、PDF、Markdown 和文本。视频或图片可发给总指挥分析。')
      if(!f.result?.ok||!f.result.text.trim())throw Error(f.file.name+' 没读到正文，请粘贴文字或更换文件。')
      if(f.result.truncated)throw Error(f.file.name+' 只读到了部分内容，请先拆分文档。')
      if(/\.srt$/i.test(f.file.name)){
        if(subtitles)throw Error('请只选一份 SRT 字幕')
        subtitles=f.result.text.trim()
        return ''
      }
      return f.result.text.trim()
    }).filter(Boolean).join('\n')||subtitles||''
    source=files.map(f=>f.file.name).join('、')
    direction=s
  }else if(label&&!literal&&!s.slice(0,label.index).includes('\n')){
    direction=s.slice(0,label.index).trim()
    script=s.slice(label.index+label[0].length).trim()
  }else if(!plain){
    const split=s.search(/[：:\n]/)
    if(split>0&&s.slice(split+1).trim().length>=4){
      direction=s.slice(0,split);script=s.slice(split+1).trim()
    }else if(prior&&/上面|上述|刚才|这份|这版|这段|按这个|直接出片|开始制作|就按/.test(s)){
      script=prior;source='上一条回复';direction=s
    }else{
      topic=true;source='制作需求';direction=s
    }
  }
  const options=adjustments(direction)
  if(script.length>30000)throw Error('文稿超过 30000 字，请精简后再试。')
  if(script.length<4&&options.mode!=='sample')throw Error('请再补充几句旁白或放入一份文档。')
  return {script,subtitles,direction,source,topic,mode:'auto',voice:'auto',title:'',draft:false,useModel:false,...options}
}
export function filmKey(workspace:string,id:string|null){return 'film:brief:v2:'+JSON.stringify([workspace,id])}
export function readBrief(workspace:string,id:string|null):FilmOrder|null{
  try{
    const key=filmKey(workspace,id)
    const data=JSON.parse(localStorage.getItem(key)||'null')
    if(data?.script)return {...data,unreal:false,useModel:false,localTemplate:false,proofOnly:false}
    if(!id){
      const old=JSON.parse(localStorage.getItem('autofilm:draft:'+workspace)||'null')
      if(old?.script)return {...old,useModel:false,source:'上次保存的文稿',topic:false,direction:''}
    }
  }catch{/* Ignore damaged local drafts. */}
  return null
}
