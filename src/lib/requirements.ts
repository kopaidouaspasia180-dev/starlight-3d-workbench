export const departments = ['人物','设备','场景'] as const
export type Department = typeof departments[number]
export type Need = {kind: Department; name:string; detail:string}
export const keyOf = (v:string) => v.toLowerCase().replace(/[-_\s]/g,'').replace(/草模[a-f0-9]{10}$/,'')
export function classify(name:string):Department {
  if (/工人|人员|司机|操作员|师傅|员工|工友|工长|角色|人物|检修工|焊工|班长|技师/.test(name)) return '人物'
  if (/场景|车间|地面|厂房|墙|天花|立柱|窗|地板|通道|安全线|轨道|凹槽|护栏|环境|厂区|道路|照明/.test(name)) return '场景'
  return '设备'
}
export const manifest = /```starlight-plan\s*([\s\S]*?)```/g
export function requirements(text:string):Need[] {
  const out:Need[]=[]
  function add(name:string,kind?:Department,detail=''){
    name=name.replace(/[*`#]/g,'').trim()
    if(!name || name.length>48 || out.some(a=>keyOf(a.name)===keyOf(name)) || out.length>=60)return
    out.push({name,kind:kind && departments.includes(kind)?kind:classify(name),detail:String(detail).slice(0,200)})
  }
  for(const match of text.matchAll(manifest)){
    try{for(const item of JSON.parse(match[1]).items) if(typeof item?.name==='string') add(item.name,item.kind,item.detail)}catch{ /* 兼容旧消息 */ }
  }
  if(out.length)return out
  const lines=text.replace(/\*/g,'').split('\n')
  const start=lines.findLastIndex(s=>/最小.*清单|最低.*清单|项目需求清单|模型清单|素材清单|资产清单|准备以下/.test(s))
  let group:Department|undefined
  for(const line of lines.slice(start+1)){
    const s=line.trim()
    if(/^#/.test(s)&&out.length&&start>=0)break
    if(/^(?:#+\s*|[一二三四\d]+[、.]\s*)?(人物|角色|设备|场景|环境)(?:类|模型|需求|清单|部分|搭建|道具|与道具|[：: ])*$/.test(s)){group=/人物|角色/.test(s)?'人物':/场景|环境/.test(s)?'场景':'设备';continue}
    const bullet=s.match(/^(?:[-+•]|\d+[.、])\s*(.+)$/)
    if(!bullet)continue
    const m=bullet[1].match(/^((?:\d+|[一二三四五六七八九十两]+)\s*[名个台组套辆件道根座张间只位段块扇把条])?\s*(.*)$/)
    if(!m||(!group && start<0 && !m[1]))continue
    const [label,...rest]=m[2].split(/[：:（(，,]/)
    if(/[。！？]|^(建议|需要|如果|先|可以|注意)/.test(label))continue
    for(const name of label.split('、'))add(name,group,[m[1],...rest].filter(Boolean).join(' '))
  }
  return start<0 && !group && out.length<2?[]:out
}
