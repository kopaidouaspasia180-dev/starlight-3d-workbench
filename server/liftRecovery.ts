import {existsSync,readFileSync,statSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {execFileSync} from 'node:child_process'
import {safeTarget} from './workspaces.ts'
import {digest} from './editorial.ts'

export type LiftReuse={movie:string;digest:string;version:number}

// A detached Blender render may have finished after the host stopped, without a published film.
// Validate its own final audit AND the on-disk stream before admitting it as a render cache.
export function verifiedLiftRender(dir:string,id:string,plan:{count:number;fps:number;size:number[];profile?:string},ff:string,renderer:'Blender Cycles'|'UE5.9 MRQ'='Blender Cycles'):LiftReuse|undefined{
  if(!/^\d{13}-[0-9a-f]{8}$/.test(id))return
  const path=(name:string)=>safeTarget(dir,'镜头制作/'+id+'/'+name)
  try{
    const movie=path('visual.mp4')
    const audit=path('visual.audit.json')
    if(!existsSync(audit)||!existsSync(movie)||!statSync(path('visual.blend')).isFile())return
    const proof=JSON.parse(readFileSync(audit,'utf8'))
    const old=JSON.parse(readFileSync(path('plan.json'),'utf8'))
    if(old.mode!=='lift'||plan.fps!==old.fps||old.count!==plan.count||JSON.stringify(old.size)!==JSON.stringify(plan.size))return
    if(proof.renderer!==renderer||proof.source!=='workshop.blend'||proof.liveActionFrames!==0||
        proof.errorCount!==0||proof.checked!==plan.count||proof.actors!==2||proof.motionVersion!==3||!plan.profile||proof.profile!==plan.profile||old.profile!==plan.profile)return
    if(proof.reusedFrames+proof.renderedFrames!==plan.count)return
    const info=statSync(movie)
    if(!info.isFile()||info.size>=512*1024**2||digest(readFileSync(movie))!==proof.videoDigest)return
    const streams=JSON.parse(execFileSync(join(dirname(ff),'ffprobe'),['-v','error','-protocol_whitelist','file,pipe','-f','mov','-count_frames','-show_streams','-of','json',movie],{encoding:'utf8',timeout:60000})).streams
    const v=streams[0]
    if(streams.length!==1||v.codec_type!=='video'||Number(v.nb_read_frames)!==plan.count||v.width!==plan.size[0]||v.height!==plan.size[1]||v.avg_frame_rate!==plan.fps+'/1')return
    return {movie,digest:proof.videoDigest,version:3}
  }catch{return}
}
