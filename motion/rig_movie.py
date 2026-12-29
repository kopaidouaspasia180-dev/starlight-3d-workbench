"""Render the bundled rig and camera. Use the source event frames, not a movie file."""
import bpy as b,sys,json,subprocess as sp,os,math,shutil
base=sys.argv[sys.argv.index('--')+1]
d=json.load(open(base+'.json'))
s=b.context.scene
sys.dont_write_bytecode=True
sys.path.insert(0,os.path.dirname(__file__))
from check_rig import inspect_rig
inspect_rig(base+'.audit.json')
assert all(b.data.objects.get(k) for k in ('Operator','HardHat5','EndMill','Helper','Responder','Supervisor','Observer','RearWorker'))
s.render.engine='CYCLES'
s.cycles.samples=d['samples'];s.cycles.use_denoising=True
s.render.resolution_x,s.render.resolution_y=d['size'];s.render.resolution_percentage=100
s.render.image_settings.file_format='PNG';s.render.filepath=base+'.png'
s.render.use_motion_blur=False
s.frame_set(226)
b.ops.wm.save_as_mainfile(filepath=base+'.blend',compress=True)
cmd=[d['ffmpeg'],'-v','error','-nostdin','-n','-f','image2pipe','-framerate',str(d['fps']),'-vcodec','png','-i','-','-c:v','libx264','-pix_fmt','yuv420p','-crf','16','-movflags','+faststart',base+'.mp4']
proc=sp.Popen(cmd,stdin=sp.PIPE)
try:
 for i in range(d['count']):
  f=1+i*1252/max(1,d['count']-1)
  s.frame_set(int(f),subframe=f%1)
  if shutil.disk_usage(os.path.dirname(base)).free<1024**3:raise RuntimeError('渲染空间不足')
  if not s.camera or not all(math.isfinite(n) for n in s.camera.location):raise RuntimeError('镜头异常')
  b.ops.render.render(write_still=True)
  with open(s.render.filepath,'rb') as f:shutil.copyfileobj(f,proc.stdin)
  with open(base+'.progress','w')as out:out.write(str(i+1))
finally:
 proc.stdin.close();code=proc.wait()
 if os.path.isfile(s.render.filepath):os.unlink(s.render.filepath)
if code:raise RuntimeError('动作模板编码失败')
