// Internal review only. The submitted reference supplies its graphics, closing cards and audio.
import {composeArgs} from './replay.mjs'
import {mkdirSync,readFileSync,writeFileSync,copyFileSync,renameSync,statSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
const source='0411e1ad5b523a41f95aa2c54a936b122a57a3e03bc0a7a475c74cb66d6da915'
export async function cut({take,id,dir,root,ref,run,ff,update,validate}){
 if(statSync(ref).size!==1874831||hash(ref)!==source)throw Error('请选择《十不吊》原始 611 帧参考片')
 const folder=join(dir,'审片-'+randomUUID())
 mkdirSync(folder)
 const p=n=>join(folder,n)
 const input=hash(take)
 copyFileSync(ref,p('reference.mp4'))
 if(hash(p('reference.mp4'))!==source)throw Error('源片变化')
 update(8,'根据本次动作制作现场与慢放…')
 const graph=[
  '[0:v]split=2[normal][slow]',
  '[normal]tpad=stop_mode=clone:stop=10,setpts=PTS-STARTPTS[a]',
  '[slow]trim=start_frame=35:end_frame=99,setpts=5*(PTS-STARTPTS),tpad=stop_mode=clone:stop_duration=0.2,fps=30,trim=end_frame=320[b]',
  '[a][b]concat=n=2:v=1:a=0,fps=30,split=2[bg][fg]',
  '[bg]scale=1440:1280,crop=720:1280,gblur=sigma=24,eq=brightness=-0.17[back]',
  '[back][fg]overlay=0:336,setsar=1,format=yuv420p[out]'
 ].join(';')
 await run(ff,['-v','error','-nostdin','-n','-xerror','-i',take,'-filter_complex',graph,'-map','[out]','-frames:v','480','-an','-c:v','libx264','-crf','13','-preset','veryfast',p('visual.mp4')])
 update(40,'生成标题和接触扬尘…')
 await run(ff,['-v','error','-n','-ss','0.9','-i',p('reference.mp4'),'-frames:v','1','-update','1',p('graphics.png')])
 await run(join(root,'studio'),['replay',folder])
 update(64,'合成原声和片尾…')
 await run(ff,composeArgs(folder,p('reference.mp4')))
 update(92,'逐帧解码并检查音画…')
 const tmp=p('pending.mp4')
 const data=JSON.parse(await run(join(dirname(ff),'ffprobe'),['-v','error','-count_frames','-show_entries','stream=codec_type,width,height,avg_frame_rate,nb_read_frames,duration','-of','json',tmp]))
 const v=data.streams.find(s=>s.codec_type==='video'),a=data.streams.find(s=>s.codec_type==='audio')
 if(!v||!a||v.width!==720||v.height!==1280||v.avg_frame_rate!=='30/1'||+v.nb_read_frames!==611||!(Math.abs(+a.duration-611/30)<=.05))throw Error('整片音画校验未通过')
 validate()
 if(input!==hash(take)||hash(p('reference.mp4'))!==source)throw Error('审片素材已变化')
 writeFileSync(p('来源.json'),JSON.stringify({id,take:input,reference:source,output:hash(tmp),visualApproval:false,segments:['0–149 本次渲染','150–159 保持末帧','160–479 第35–98帧五倍慢放','480–610 原片提示及片尾'],audio:'参考原声',...data},null,2))
 const dest=p('十不吊-有声审片.mp4')
 renameSync(tmp,dest)
 return dest
}
