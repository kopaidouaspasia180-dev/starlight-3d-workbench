"""Local editorial, speech, captions, mix and QC. No model, network or shell commands."""
from pathlib import Path
import sys,os,subprocess as sp,json,math,re,tempfile,shutil,signal,struct,wave
here=Path(__file__).resolve().parent
lib=here/'library'
sys.dont_write_bytecode=True
sys.path.insert(0,str(here))
from quality import evidence,validate_assets
ff=os.environ.get('STARLIGHT_FFMPEG') or shutil.which('ffmpeg') or '/opt/homebrew/bin/ffmpeg'
probe=str(Path(ff).with_name('ffprobe'))
studio=str(here/'studio')
folder=Path(sys.argv[1]).resolve()
plan=json.loads((folder/'plan.json').read_text())
os.chdir(folder)
fps=plan['fps']; w,h=plan['size']
def dump(name,d):
 p=Path(name+'.tmp');p.write_text(json.dumps(d,ensure_ascii=False,indent=2));p.replace(name)
def stage(line,percent):
 dump('progress.json',dict(line=line,percent=percent))
def cmd(args,timeout=240,capture=False):
 p=sp.run(list(map(str,args)),stdout=sp.PIPE if capture else sp.DEVNULL,stderr=sp.PIPE,timeout=timeout)
 if p.returncode:raise RuntimeError(p.stderr.decode(errors='replace')[-440:] or str(args[0])+' 运行失败')
 return p.stdout
def encode(*args,timeout=240):
 return cmd([ff,'-v','error','-xerror','-nostdin','-y','-filter_complex_threads','3',*args],timeout)
def streams(file):
 return json.loads(cmd([probe,'-v','error','-show_streams','-of','json',file],capture=True))['streams']
def label(n):
 n=round(n*1000/fps)
 return '%02d:%02d:%02d,%03d'%(n//3600000,n//60000%60,n//1000%60,n%1000)
def samples(file):
 with wave.open(str(file),'rb') as f:
  assert (f.getframerate(),f.getnchannels(),f.getsampwidth())==(48000,1,2)
  return f.readframes(f.getnframes())
def speech(tmp,cues):
 voice=plan['voice'];mode=None
 if voice=='none':return '未启用旁白'
 mix=bytearray(round(plan['count']*48000/fps)*2)
 for i,(a,b,line) in enumerate(cues):
  if not line:continue
  stage('配音 · %d / %d'%(i+1,len(cues)),48+int(14*i/len(cues)))
  src=tmp/'voice.txt';src.write_text(line)
  error=None
  for engine in ([mode] if mode else ['say','studio']):
   try:
    raw=tmp/('raw.aiff' if engine=='say' else 'raw.caf');raw.unlink(missing_ok=True)
    if engine=='say':cmd(['/usr/bin/say','-v','Tingting','-r','235','-f',src,'-o',raw],20)
    else:cmd([studio,'voice',src,raw],15)
    if not raw.is_file() or raw.stat().st_size<5000:raise RuntimeError('语音为空')
    encode('-i',raw,'-ac',1,'-ar',48000,tmp/'v.wav')
    pcm=samples(tmp/'v.wav')
    if len(pcm)<6000 or not any(pcm):raise RuntimeError('无有效语音')
    mode=engine;error=None;break
   except Exception as e:error=e
  if error:
   raise RuntimeError('本机中文语音不可用，请安装普通话声音后重试，或选择仅字幕与环境声。')
  count=round((b-a)*48000/fps)
  speed=max(1,len(pcm)/(2*(count-1600)))
  if speed>2.05:raise RuntimeError('旁白过密，请缩短本句或增加时长：'+line)
  encode('-i',tmp/'v.wav','-af',f'atempo={speed:.6f},apad,atrim=end_sample={count},afade=t=out:st={(count-1800)/48000}:d=0.035','-ar',48000,tmp/'n.wav')
  pos=round(a*48000/fps)*2
  data=samples(tmp/'n.wav')
  mix[pos:pos+len(data)]=data
 with wave.open(str(tmp/'narration.wav'),'wb') as f:
  f.setparams((1,2,48000,0,'NONE',''));f.writeframes(mix)
 return '本机普通话旁白'
def lift_mix(tmp):
 # Synthetic industrial ambience and two material impacts. No access to the reference file.
 import random,array
 rnd=random.Random(369)
 rate=48000
 n=round(plan['count']*rate/fps)
 data=array.array('h')
 l=0
 for i in range(n):
  t=i/rate
  l=l*.91+rnd.uniform(-1,1)
  hum=135*math.sin(2*math.pi*97*t)+94*math.sin(2*math.pi*191*t)+86*l
  for start,amp,tone in [(3.66,4200,886),(4.32,9700,84),(4.45,3500,164),(4.65,2210,65),(14.20,3500,78)]:
   dt=t-start
   if 0<=dt<1.1:
    hum+=amp*(math.sin(2*math.pi*tone*dt)*math.exp(-dt*13)+.37*math.sin(2*math.pi*431*dt)*math.exp(-dt*5)+rnd.uniform(-1,1)*math.exp(-dt*27))
  data.append(round(hum))
 bed=tmp/'amb.wav'
 with wave.open(str(bed),'wb')as f:
  f.setparams((1,2,rate,0,'NONE',''));f.writeframes(data.tobytes())
 if plan['voice']=='none':return bed,'环境声与模拟音效'
 graph='[1:a]asplit=2[l][r];[l]atrim=end=14.29,asetpts=PTS-STARTPTS,apad=pad_dur=0.5[a];[r]atrim=start=14.29,asetpts=PTS-STARTPTS[b];[a][b]concat=n=2:v=0:a=1,loudnorm=I=-16:TP=-2.2:LRA=7,aresample=48000,adelay=160:all=1[n];[0:a][n]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.92:latency=1[out]'
 dest=tmp/'mix.wav'
 encode('-i',bed,'-i',lib/'lift-zh.wav','-filter_complex',graph,'-map','[out]','-ar',48000,dest)
 return dest,'全三维案例 · 合成普通话与模拟音效'
def make_mix(tmp,cues):
 if plan['mode']=='lift':return lift_mix(tmp)
 if plan.get('lockedTimeline') and plan['voice']!='none':
  return lib/'V5.wav','原版中文旁白与音效'
 note=speech(tmp,cues)
 bed=tmp/'room.wav'
 if plan['mode'] in ('mill','sample'):
  encode('-stream_loop',-1,'-i',lib/'FX5.wav','-af','volume=0.23','-t',plan['count']/fps,bed)
 else:
  encode('-f','lavfi','-i','anoisesrc=color=pink:sample_rate=48000:amplitude=0.052:seed=12','-af','lowpass=f=850','-t',plan['count']/fps,bed)
 if not (tmp/'narration.wav').exists():return bed,note
 out=tmp/'mix.wav'
 encode('-i',bed,'-i',tmp/'narration.wav','-filter_complex','[1:a]loudnorm=I=-17:TP=-2:LRA=8[n];[0:a][n]amix=inputs=2:duration=first:normalize=0,alimiter=limit=.93','-ar',48000,out)
 return out,note
def overlays(tmp,cues):
 if plan.get('art'):
  ids=json.loads((lib/'overlay.json').read_text())
  if len(ids)!=plan['count'] or not all(type(i)==int and 0<=i<len(ids) for i in ids):raise ValueError('图层时码不匹配')
  for f,i in enumerate(ids):(tmp/('overlay%05d.png'%f)).symlink_to(lib/'overlays'/f'{i}.png')
  return
 labels=[];points={0,plan['count']}
 lesson=plan['mode']=='lift' and plan.get('safetyLesson',False)
 if lesson:
  data=json.loads(Path('lesson.json').read_text())
  trace=data['trace']
  if data['start']!=294 or len(trace)!=89 or any(len(trail)!=i+1 or
      any(not (.01<x<.99 and .04<y<.96) for x,y in trail) for i,trail in enumerate(trace)):
   raise ValueError('板角跟踪数据不完整')
  points.update(range(294,384))
 for a,b,line in cues:points.update([a,b])
 for cut in plan['cuts']:points.add(cut['frame'])
 marks=sorted(points)
 for i,start in enumerate(marks[:-1]):
  cap=next((line for a,b,line in cues if a<=start<b),'')
  badge=next((c['badge'] for c in reversed(plan['cuts']) if c['frame']<=start),'')
  labels.append(dict(title=plan['title'],badge=badge,caption=cap,index=i,lesson=lesson,
      trail=trace[start-294] if lesson and 294<=start<383 else None))
 (tmp/'cards.json').write_text(json.dumps(labels,ensure_ascii=False))
 cmd([studio,'cards',tmp])
 for i in range(len(labels)):
  for f in range(marks[i],marks[i+1]):(tmp/('overlay%05d.png'%f)).symlink_to('c%d.png'%i)
def reel(tmp):
 if plan.get('lockedTimeline') or plan.get('keepPicture'):return lib/'workshop.mp4'
 if plan['mode']!='mill':return folder/'visual.mp4'
 parts=[]
 for i,cut in enumerate(plan['cuts']):
  stage('剪辑 · '+cut['badge'],22+int(23*i/len(plan['cuts'])))
  count=cut['count'];dur=count/fps
  start,end=cut['span'];duration=end-start
  dest=tmp/('part%d.mp4'%i)
  vf=f'setpts=(PTS-STARTPTS)*{dur/duration},fps={fps},scale={w}:{h}:flags=lanczos,tpad=stop_mode=clone:stop_duration=0.24'
  encode('-ss',start,'-t',duration,'-i',lib/'workshop.mp4','-an','-vf',vf,'-frames:v',count,'-c:v','libx264','-threads',5,'-preset','veryfast','-crf',16,dest)
  parts.append("file '"+dest.name+"'")
 (tmp/'list.txt').write_text('\n'.join(parts))
 encode('-f','concat','-safe',1,'-i',tmp/'list.txt','-c','copy',tmp/'cut.mp4')
 return tmp/'cut.mp4'
def verify(path):
 info=streams(path)
 v=next(s for s in info if s['codec_type']=='video');a=next(s for s in info if s['codec_type']=='audio')
 if [v['width'],v['height']]!=[w,h] or int(v['nb_frames'])!=plan['count'] or abs(float(v['duration'])-float(a['duration']))>1/fps+.005:raise RuntimeError('音画帧数或时长不一致')
 cmd([ff,'-v','error','-xerror','-i',path,'-f','null','-'],600)
 thumb=cmd([ff,'-v','error','-i',path,'-vf','fps=3,scale=24:40,format=gray','-f','rawvideo','-'],capture=True)
 frames=[thumb[i:i+960]for i in range(0,len(thumb),960)]
 if len(frames)<2 or any(max(f)-min(f)<10 or sum(f)/960<6 for f in frames):raise RuntimeError('出现黑帧或空白画面')
 if len(set(frames))<2:raise RuntimeError('未检测到有效画面变化')
 return dict(width=w,height=h,frames=int(v['nb_frames']),fps=fps,seconds=float(v['duration']),samples=len(frames),audio=float(a['duration']))
def main():
 count=plan['count'];cues=plan['cues']
 validate_assets(lib,plan)
 if not all(0<=a<b<=count and len(line)<=44 for a,b,line in cues):raise ValueError('字幕时码或长度异常')
 dump('timeline.json',dict(cuts=plan['cuts'],fps=fps,cues=cues))
 Path('captions.srt').write_text('\n\n'.join(f'{i+1}\n{label(a)} --> {label(b)}\n{line}'for i,(a,b,line) in enumerate(cues))+'\n',encoding='utf-8')
 with tempfile.TemporaryDirectory(dir=folder) as scratch:
  tmp=Path(scratch)
  src=reel(tmp)
  stage('后期 · 配音与音效',47)
  audio,note=make_mix(tmp,cues)
  stage('字幕 · 校对时间轴',63)
  overlays(tmp,cues)
  stage('合成 · 输出竖版 H.264',70)
  graph=f'[0:v]fps={fps},scale={w}:{h}:flags=lanczos,setsar=1,format=yuv420p[v];[1:v]scale={w}:{h}:flags=lanczos[ov];[v][ov]overlay=shortest=1,fade=t=out:st={count/fps-.25}:d=0.24[final]'
  if plan['mode']=='lift' and plan.get('safetyLesson'):
   # Blender and MRQ image sequences are encoded as untagged SD-matrix YUV.
   # Convert the pixels before signalling the delivery matrix to the player.
   # Open shadow detail on navy cloth and rolled steel without shifting absolute black.
   graph=graph.replace('flags=lanczos,setsar',"flags=lanczos:in_color_matrix=bt601:out_color_matrix=bt709,lutyuv=y='val+min(5,max(0,(val-16)*1.8))*clip((110-val)/55,0,1)',setsar")
  fade=f'apad,atrim=duration={count/fps},afade=t=out:st={count/fps-.25}:d=0.24'
  if plan.get('art'):
   graph=graph.split('fade=t=out:')[0]+'fade=t=out:start_frame=2812:nb_frames=25[final]'
   if plan['voice']!='none':fade='volume=-0.65dB'
  encode('-i',src,'-framerate',fps,'-threads',3,'-i',tmp/'overlay%05d.png','-i',audio,'-filter_complex',graph,'-map','[final]','-map','2:a:0','-af',fade,'-t',count/fps,'-c:v','libx264','-threads',6,'-preset','veryfast','-crf',16,'-pix_fmt','yuv420p','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:a','aac','-ar',48000,'-b:a','192k','-movflags','+faststart','-progress','encode.log','pending.mp4',timeout=3600)
  stage('验收 · 完整解码与音画时长',92)
  qc=verify('pending.mp4')
  stage('验收 · 字幕、音轨与分镜画面',96)
  content=evidence(lib,plan,ff,cmd,streams('pending.mp4'),label)
  dump('content.json',content)
  n=len(content['checks'])
  note+=f" · {len(cues)} 句字幕"+(f" · {n} 段画面抽检通过" if n else ' · 三维场景抽检通过')+'。请复核动作与事实。'
  dump('qc.json',dict(**qc,note=note,content=content))
if __name__=='__main__':
 try:main()
 except Exception as e:print(str(e),file=sys.stderr);sys.exit(1)
