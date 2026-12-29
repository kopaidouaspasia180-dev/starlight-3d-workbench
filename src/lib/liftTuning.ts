// One bounded schema for the desktop editor, preflight and Blender instructions.
export const groups=['近处工人','远处工人','车间','设备']
type Field={group:number;label:string;min:number;max:number;initial:number;unit:string;choices?:string[]}
const value=(group:number,label:string,min:number,max:number,initial=0,unit='°'):Field=>({group,label,min,max,initial,unit})
const pick=(group:number,label:string,choices:string[],initial=0):Field=>({...value(group,label,0,choices.length-1,initial,''),choices})
const actor=(index:number)=>[
 value(index,'头部左右',-25,25),value(index,'低头 / 抬头',-16,16),
 value(index,'左手腕',-25,25),value(index,'右手腕',-25,25),
 value(index,'手指弯曲',40,145,100,'%'),value(index,'反应延迟',100,350,index?230:140,'ms'),
 pick(index,'工装上衣',index?['原色','橙红','青绿','石灰黄']:['原色','钴蓝','湖蓝','灰蓝'],index?1:0)
]
const items=['钢板','管材','工具柜','托盘','料架','留空']
export const fields:Record<string,Field>={}
for(const [i,prefix] of ['near','far'].entries()){
 const keys=['Yaw','Pitch','Left','Right','Grip','Delay','Coat']
 actor(i).forEach((f,j)=>fields[prefix+keys[j]]=f)
}
Object.assign(fields,{
 left:pick(2,'左侧物料',items,1),right:pick(2,'右侧物料',items,3),rear:pick(2,'后方中央',items),
 layers:value(2,'板材堆叠',3,18,9,'层'),rust:value(2,'钢板锈色',5,65,24,'%'),
 key:value(2,'主灯功率',950,2400,1800,'W'),side:pick(2,'主光位置',['右侧','左侧']),
 aisle:pick(2,'通道标线',['黄色','白色']),windows:value(2,'后墙窗组',3,7,5,'组'),
 bay:pick(3,'安装区域',['右后方','左侧','右侧','后方中央']),size:value(3,'最长边',40,180,140,'cm'),
 yaw:value(3,'水平旋转',-180,180,15),rough:value(3,'表面粗糙度',25,85,60,'%')
})
export type Tuning=Record<string,number>
export function tuning(raw:unknown={}):Tuning{
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!Object.hasOwn(fields,k)))throw Error('微调项目无效')
 const result:Tuning={}
 for(const [k,f] of Object.entries(fields)){
  const v=Object.hasOwn(raw,k)?(raw as Tuning)[k]:f.initial
  if(!Number.isInteger(v)||v<f.min||v>f.max)throw Error(f.label+' 超出微调范围')
  result[k]=v
 }
 return result
}
export function localDesign(input:Tuning,device:boolean){
 const t=tuning(input)
 const names=['plates','pipes','cabinets','pallets','rack','empty']
 const layout:Record<string,string>={west:names[t.left],east:names[t.right],backLeft:'cabinets',backMid:'plates',backCenter:names[t.rear],backRight:'pipes',farRight:'empty'}
 const bay=['farRight','west','east','backCenter'][t.bay]
 if(device)layout[bay]='empty'
 const move=(reaction:number,far=false)=>({reaction:reaction/1000,strideScale:far?1.05:1,pace:far?1.02:1,guard:far?1.1:1})
 return {layout,motion:{near:move(t.nearDelay),far:move(t.farDelay,true)},stackLayers:t.layers,backWindows:t.windows,windowGlow:1.65,
   keySide:t.side?'left':'right',keyWatts:t.key,rimWatts:760,oxidation:t.rust/100,aislePaint:t.aisle?'white':'yellow',
   ...(device?{equipment:{bay,size:t.size/100,yaw:t.yaw,roughness:t.rough/100}}:{})}
}
