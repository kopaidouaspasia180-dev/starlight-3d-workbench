"""Encode the actual approved .blend without rebuilding its scene."""
import hashlib, json, shutil, subprocess as sp, sys
from pathlib import Path
import bpy as b
sys.dont_write_bytecode=True
sys.path.insert(0,str(Path(__file__).resolve().parent))
from lift_guard import scan,ranges as groups,enforce

def encode(base,params):
 d=base.parent
 s=b.context.scene
 count=params['count']
 if params.get('sceneDigest'):
  path=base.with_suffix('.blend')
  if Path(b.data.filepath)!=path or hashlib.sha256(path.read_bytes()).hexdigest()!=params['sceneDigest']:
   raise ValueError('生产工程与试渲工程不一致')
  if not s.get('industrial_set') or s.frame_end!=count or [s.render.resolution_x,s.render.resolution_y]!=params['size']:
   raise ValueError('缺少已审核场景或渲染设置发生变化')
 def write(rel,data): (d/rel).write_text(json.dumps(data,ensure_ascii=False))
 def render(i):
  # Keep the twelve approved proof images available for version comparison.
  s.frame_set(i+1);s.render.filepath=str(d/f'encode-{i:04d}.png')
  b.ops.render.render(write_still=True)
  return Path(s.render.filepath)
 write('progress.json',dict(line='吊装车间 · Cycles 三维渲染',percent=18))
 args=[params['ffmpeg'],'-v','error','-nostdin','-y','-f','image2pipe','-framerate','25','-vcodec','png','-i','-','-an','-c:v','libx264','-threads','3','-preset','veryfast','-crf','14','-pix_fmt','yuv420p',str(base)+'.mp4']
 reuse=params.get('reuse')
 movie=d/'visual.mp4'
 if reuse:
  cache=Path(reuse['movie'])
  if reuse['version']!=3 or hashlib.sha256(cache.read_bytes()).hexdigest()!=reuse['digest']:raise ValueError('已验收的渲染文件发生变化')
  shutil.copyfile(cache,movie)
 else:
  def sequence(start,end,target):
   proc=sp.Popen(args[:-1]+[str(target)],stdin=sp.PIPE)
   try:
    for i in range(start,end):
     path=render(i)
     with path.open('rb')as src:shutil.copyfileobj(src,proc.stdin)
     path.unlink()
     (d/'visual.progress').write_text(str(i+1))
   finally:
    proc.stdin.close();code=proc.wait()
   if code:raise RuntimeError('三维编码失败')
  sequence(0,count,movie)
 centres=json.loads((d/'lesson.json').read_text())['centres'] if params.get('safetyLesson') else None
 bad=scan(params['ffmpeg'],movie,count,centres)
 if bad:
  spans=groups(bad)
  if len(spans)>12 or len(bad)>count//3:raise ValueError('大范围曝光异常，暂停制作 '+str(spans[:10]))
  write('progress.json',dict(line='人物曝光异常 · 正在单独重渲 '+str(len(bad))+' 帧',percent=44))
  s.cycles.samples=max(8,s.cycles.samples)
  cmd=[params['ffmpeg'],'-v','error','-nostdin','-y','-i',str(movie)]
  filters=[];marks=[];at=0
  for idx,(start,end) in enumerate(spans+[(count,count)]):
   if start>at:
    filters.append(f'[0:v]trim=start_frame={at}:end_frame={start},setpts=PTS-STARTPTS[b{idx}]')
    marks.append(f'[b{idx}]')
   if start==count:break
   target=d/f'patch-{idx}.mp4'
   sequence(start,end,target)
   cmd+=['-i',str(target)];marks.append(f'[{idx+1}:v]');at=end
  filters.append(''.join(marks)+f'concat=n={len(marks)}:v=1:a=0[out]')
  fixed=d/'rechecked.mp4'
  sp.run(cmd+['-filter_complex',';'.join(filters),'-map','[out]','-an','-c:v','libx264','-crf','13','-pix_fmt','yuv420p',str(fixed)],check=True)
  enforce(params['ffmpeg'],fixed,count,centres=centres)
  fixed.replace(movie)
 frames=count if not reuse else len(bad)
 write('visual.audit.json',dict(motionVersion=3,profile=params.get('profile'),exposureRepair=bad,reusedFrames=count-frames,renderedFrames=frames,previousDigest=reuse['digest'] if reuse else None,errorCount=0,sceneDigest=params.get("sceneDigest"),checked=count,renderer='Blender Cycles',actors=2,source='workshop.blend',liveActionFrames=0,videoDigest=hashlib.sha256(movie.read_bytes()).hexdigest(),scope='钢板最低点、人体顶点与曝光异常检查。事故轨迹为示意。'))

if __name__=='__main__':
 base=Path(sys.argv[sys.argv.index('--')+1])
 params=json.loads(base.with_suffix('.json').read_text())
 if not params.get('sceneDigest'):raise ValueError('未提供试渲工程校验值')
 encode(base,params)
