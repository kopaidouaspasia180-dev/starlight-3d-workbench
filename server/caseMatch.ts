// Offline recognition only identifies an existing storyboard. Never pass camera footage to Blender or the mixer.
import {spawnSync} from 'node:child_process'
import {readFileSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
export function movementKey(ffmpeg:string,file:string) {
  // Ignore the upper and lower thirds (frequently changed titles, stickers and credits).
  const decoded=spawnSync(ffmpeg,['-v','error','-nostdin','-protocol_whitelist','file,pipe','-f','mov','-threads','2','-i',file,
    '-an','-sn','-dn','-filter_threads','2','-vf','fps=2,crop=iw*0.75:ih*0.41:iw*0.18:ih*0.28,scale=12:10:flags=area,format=gray','-frames:v','30','-f','rawvideo','pipe:1'],
    {timeout:12000,maxBuffer:65536})
  if(decoded.status!==0||decoded.stdout?.length!==3600)return ''
  // Store signs of temporal brightness changes only, no source image or audio.
  const bits=Buffer.alloc(29*30)
  for(let j=0;j<3480;j++){
    const delta=decoded.stdout[j+120]-decoded.stdout[j]
    if(Math.abs(delta)>8)bits[j>>2]|=(delta>0?1:2)<<((j%4)*2)
  }
  return bits.toString('base64')
}
export function compareKeys(observed:string,reference:string) {
  if(!observed||!reference)return 0
  const a=Buffer.from(observed,'base64'),b=Buffer.from(reference,'base64')
  if(a.length!==870||b.length!==870)return 0
  let agree=0,n=0
  for(let i=0;i<a.length;i++)for(let shift=0;shift<8;shift+=2){
    const one=(a[i]>>shift)&3,two=(b[i]>>shift)&3
    if(!one&&!two)continue
    n++
    if(one===two)agree++
  }
  return n>100?agree/n:0
}
export function recognizeLift(root:string,ref:string,ff:string){
  const source=statSync(ref)
  if(!source.isFile())return ''
  const known=JSON.parse(readFileSync(join(root,'library','lift-case.json'),'utf8'))
  if(source.size===known.bytes){
    const hash=createHash('sha256').update(readFileSync(ref)).digest('hex')
    if(hash===known.sha256)return hash
  }
  const key=movementKey(ff,ref)
  if(compareKeys(key,known.movement)<0.79)return ''
  return createHash('sha256').update(key).digest('hex')
}
