"""Check evidence against the actual encoded stream. The checks don't certify physical fidelity."""
import json,hashlib,tempfile
from fractions import Fraction
from pathlib import Path

def validate_assets(lib,plan):
 if plan['mode'] not in ('mill','sample','rig'):return
 manifest=json.loads((lib/'verified.json').read_text())
 if manifest['rig']['errorCount']!=0:raise ValueError('动作库检查未通过')
 for name,value in manifest['files'].items():
  if name.startswith('overlays/') and not plan.get('art'):continue
  if hashlib.sha256((lib/name).read_bytes()).hexdigest()!=value:raise ValueError('素材版本不一致，请恢复工作台素材库 '+name)
 if plan.get('lockedTimeline'):
  if plan['cues']!=[[a*2,b*2,t] for a,b,t in json.loads((lib/'V5.json').read_text())]:raise ValueError('原版音轨与解说不一致')

def evidence(lib,plan,ff,cmd,info,label):
 fps=plan['fps'];count=plan['count']
 video=next(v for v in info if v['codec_type']=='video')
 if Fraction(video['avg_frame_rate'])!=fps:raise ValueError('导出帧率异常')
 cues=plan['cues'];end=0;expected=[]
 for idx,(a,b,line) in enumerate(cues):
  if not end<=a<b<=count or not line.strip():raise ValueError('字幕重叠或缺失')
  end=b;expected.append(f'{idx+1}\n{label(a)} --> {label(b)}\n{line}')
 if Path('captions.srt').read_text().strip()!='\n\n'.join(expected):raise ValueError('字幕文件与计划不符')
 audio=cmd([ff,'-v','error','-i','pending.mp4','-vn','-ac','1','-ar','8000','-f','s16le','-'],capture=True)
 if not any(audio):raise ValueError('成片音轨为空')
 result=dict(captions=len(cues),checks=[])
 if plan['mode'] not in ('mill','sample'):
  report=json.loads(Path('visual.audit.json').read_text())
  if report['errorCount']:raise ValueError('三维检查有未处理的问题')
  result['geometry']=report
  if plan['mode']=='lift':
   from lift_guard import enforce
   if report.get('motionVersion')!=3 or not plan.get('profile') or report.get('profile')!=plan['profile']:
    raise ValueError('三维渲染版本或机位不一致')
   centres=json.loads(Path('lesson.json').read_text())['centres'] if plan.get('safetyLesson') else None
   result['exposure']=enforce(ff,'visual.mp4',count,centres=centres)
   enforce(ff,'pending.mp4',count,fade=6,centres=centres)
   if plan.get('safetyLesson'):
    lesson=json.loads(Path('lesson.json').read_text())
    actors=lesson['actors']
    if len(actors)!=2 or any(v['frames']!=148 or v['outside'] is not True for v in actors):
     raise ValueError('缺少结尾双人站位检查')
    result['lesson']=dict(actors=actors,tracked=len(lesson['trace']))
   if (report.get('renderedFrames',0)+report.get('reusedFrames',0)!=count or (report.get('reusedFrames') and not report.get('previousDigest'))):
    raise ValueError('三维帧数或来源标记不完整')
   if (report.get('checked')!=count or report.get('liveActionFrames')!=0 or
       report.get('renderer')!=('UE5.9 MRQ' if plan.get('unreal') else 'Blender Cycles') or report.get('source')!='workshop.blend' or
       not Path('visual.blend').is_file() or
       hashlib.sha256(Path('visual.mp4').read_bytes()).hexdigest()!=report.get('videoDigest')):
    raise ValueError('吊装工程或原始渲染与制作记录不一致')
   def central(file):
    # Use the scene area outside both title and caption boxes. Decode in frame order.
    buf=cmd([ff,'-v','error','-xerror','-i',file,'-an','-vf','crop=iw:ih*0.48:0:ih*0.19,scale=40:34:flags=area,format=gray','-fps_mode','passthrough','-f','rawvideo','-'],capture=True,timeout=600)
    if len(buf)!=1360*count:raise ValueError('原始三维画面帧数不一致')
    return [buf[i:i+1360] for i in range(0,len(buf),1360)]
   original,encoded=central('visual.mp4'),central('pending.mp4')
   at=0
   for cut in plan['cuts']:
    start=cut['frame'];end=start+cut['count']
    if start!=at or end>count or start>=end:raise ValueError('分镜不连续')
    errors=[]
    for i in range(start,end):
     gain=max(0,min(1,(count-i)/6)) if i>=count-6 else 1
     errors.append(sum(abs(x*gain-y) for x,y in zip(original[i],encoded[i]))/1360)
    if max(errors)>10 or len(set(original[start:end]))<3:raise ValueError('三维画面与成片不一致或镜头无变化 '+cut['badge'])
    result['checks'].append(dict(event=cut['badge'],frame=start,frames=end-start,worstError=round(max(errors),2)))
    at=end
   if at!=count:raise ValueError('缺少尾段画面')
  return result
 result['geometry']=json.loads((lib/'verified.json').read_text())['rig']
 # Compare the image region away from titles and subtitles against the planned clean reel.
 # Reconstruct reference frames with the approved transparent artwork, including risk cards.
 indices=[cut['frame']+round(cut['count']*r) for cut in plan['cuts'] for r in [.2,.5,.8]]
 def frames(src,reference=False):
  args=[ff,'-v','error','-threads','4','-i',src,'-an']
  with tempfile.TemporaryDirectory(dir=Path.cwd()) as tmp:
   filt='crop=iw*0.8:ih*0.4:iw*0.1:ih*0.27,scale=24:32:flags=area,format=gray'
   if plan.get('lockedTimeline'):
    select="select='" + '+'.join('eq(n,%d)'%i for i in indices)+"'" 
    if reference and plan.get('art'):
     ids=json.loads((lib/'overlay.json').read_text())
     for k,n in enumerate(indices):(Path(tmp)/('%04d.png'%k)).symlink_to(lib/'overlays'/f'{ids[n]}.png')
     args+=['-framerate',fps,'-i',Path(tmp)/'%04d.png','-filter_complex',f'[0:v]{select},setpts=N/({fps}*TB)[v];[v][1:v]overlay=shortest=1,{filt}']
    else:args+=['-vf',select+','+filt]
   else:args+=['-vf',filt]
   raw=cmd([*args,'-fps_mode','passthrough','-f','rawvideo','-'],timeout=600,capture=True)
  result=[raw[i:i+768] for i in range(0,len(raw),768)]
  if plan.get('lockedTimeline'):
   if len(result)!=len(indices):raise ValueError('分镜抽检帧缺失')
   return dict(zip(indices,result))
  return result
 reel=frames(lib/'workshop.mp4',True);out=frames('pending.mp4')
 if not plan.get('lockedTimeline') and (len(out)!=count or len(reel)!=2838):raise ValueError('来源帧数不匹配')
 at=0
 for cut in plan['cuts']:
  start=cut['frame'];length=cut['count']
  if start!=at or length<=0:raise ValueError('剪辑不连续')
  at+=length
  lo,hi=[round(t*fps) for t in cut['span']] if 'span' in cut else (start,at)
  errors=[]
  for ratio in [.2,.5,.8]:
   offset=round(length*ratio)
   src=lo+round((offset+.5)*(hi-lo)/length-.5)
   frame=out[start+offset]
   err=min(sum(abs(a-b) for a,b in zip(frame,reel[j]))/768 for j in ([start+offset] if plan.get("lockedTimeline") else range(max(lo,src-2),min(hi,src+3))))
   errors.append(round(err,2))
  result['checks'].append(dict(event=cut['badge'],frame=start,source=[lo,hi],mae=errors))
  if max(errors)>12:raise ValueError('成片与分镜画面不一致，请检查 '+cut['badge']+' '+str(errors))
 if at!=count:raise ValueError('剪辑总时长不一致')
 return result
