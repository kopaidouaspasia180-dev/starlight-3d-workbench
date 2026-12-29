// A correction peaks at one frame. The same curves feed Three.js and the offline baker.
export const actors={Helper:'蓝衣工人',Supervisor:'现场同伴'}
export const parts={
 head:['头部','低头','侧倾','转头'],chest:['上身','前倾','侧倾','转身'],
 'upper_arm.L':['左臂','前后','抬放','向前伸'], 'upper_arm.R':['右臂','前后','抬放','向前伸'],
 'lower_arm.L':['左肘','翻转','弯曲','收回'],'lower_arm.R':['右肘','翻转','弯曲','收回'],
 'upper_leg.L':['左大腿','抬腿','向外','转向'],'upper_leg.R':['右大腿','抬腿','向外','转向'],
 'lower_leg.L':['左膝','弯曲'],'lower_leg.R':['右膝','弯曲']
}
export const beats=[['扶板',32],['脱手',59],['避让',70],['失衡',80],['落地',86],['侧滚',98],['俯身',142]]
export function clean(list){
 if(!Array.isArray(list)||list.length>120)throw Error('每版最多保留 120 处调整')
 const keys=new Set()
 return list.map(({who,part,frame,span,values})=>{
   const key=[who,part,frame].join('/')
   if(!Object.hasOwn(actors,who)||!Object.hasOwn(parts,part)||keys.has(key)||
     !Number.isInteger(frame)||frame<0||frame>149||![5,10,20].includes(span)||
     !Array.isArray(values)||values.length!==3||!values.every((v,i)=>Number.isInteger(v)&&Math.abs(v)<=22&&(v===0||i<parts[part].length-1)))throw Error('动作数据无效，请重新载入')
   keys.add(key)
   return {who,part,frame,span,values:[...values]}
 })
}
export function at(list,frame){
 const result={}
 for(const e of list){
  const t=1-Math.abs(frame-e.frame)/e.span
  if(t<=0)continue
  const values=((result[e.who]??={})[e.part]??=[0,0,0])
  const side=e.part.endsWith('.R')?-1:1
  const signs=e.part.startsWith('upper_leg')?[-1,-side,side]:e.part.includes('arm')?[1,-side,-side]:[1,1,1]
  for(let i=0;i<3;i++)values[i]+=signs[i]*e.values[i]*t*t*(3-2*t)
 }
 for(const joints of Object.values(result))for(const v of Object.values(joints))
   for(let i=0;i<3;i++)v[i]=Math.min(30,Math.max(-30,v[i]))
 return result
}
export function preset(){
 return clean([
  ['Helper','upper_leg.L',70,5,[16,0,0]],
  ['Helper','chest',69,5,[7,0,-4]],
  ['Supervisor','upper_arm.R',72,10,[22,0,0]],
  ['Supervisor','upper_arm.R',80,10,[22,0,0]],
  ['Supervisor','lower_arm.R',76,20,[17,0,0]],
  ['Helper','upper_leg.L',92,10,[11,4,0]],
  ['Helper','lower_leg.L',95,10,[9,0,0]],
  ['Helper','lower_leg.R',96,10,[-12,0,0]],
  ['Helper','upper_leg.R',102,10,[6,1,0]],
  ['Helper','lower_arm.L',87,10,[0,7,6]],
  ['Helper','upper_arm.R',93,10,[0,-6,9]],
  ['Supervisor','head',83,10,[9,0,-7]],
  ['Supervisor','head',113,20,[10,0,6]]
 ].map(([who,part,frame,span,values])=>({who,part,frame,span,values})))
}
export function sequence(list){list=clean(list);return Array.from({length:150},(_,f)=>at(list,f))}
