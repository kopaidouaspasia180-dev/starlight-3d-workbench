// Fixed reconstruction. Replaying an approved case must not be described as analysing arbitrary CCTV.
export const liftTopic = (s:string)=>/(钢板|铁板)/.test(s)&&/吊装|起吊|吊运|行车/.test(s)&&/翻|落|坠|倒|脱|事故/.test(s)
export const liftLines=[
 [0,'站在钢板旁边，就安全吗？'],[64,'看，钢板突然翻落'],[111,'一名工人倒地'],
 [148,'慢放看，蓝衣工人就在钢板右侧'],[229,'换个角度，黄圈标出两人的站位'],
 [294,'钢板一翻，边缘就会扫向侧面'],[383,'吊装时，别站在吊物下方'],[443,'也要避开它可能摆动、翻落的方向']
] as const
export const liftScript=liftLines.map(([,line])=>line).join('\n')
export const liftCues=liftLines.map(([a,l],i):[number,number,string]=>[a,liftLines[i+1]?.[0]??531,l])
export const liftShots=['吊装现场','钢板翻落','侧面慢放','俯视站位','翻落路径','安全提醒'].map((badge,i)=>{
 const marks=[0,64,148,229,294,383,531]
 return {badge,frame:marks[i],count:marks[i+1]-marks[i]}
})
export const lessonShots=liftShots.map((shot,i)=>({...shot,badge:['板边近景','翻落全景','工人反应','俯视站位','板角轨迹','隔离示范'][i]}))
