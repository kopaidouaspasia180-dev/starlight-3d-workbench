"""Build a clean, title-free source reel from verified UE image sequences."""
from pathlib import Path
import sys,subprocess as sp,tempfile,shutil,json,os
root=Path(sys.argv[1]).resolve()
dest=Path(sys.argv[2]).resolve()
dest.mkdir(exist_ok=True,parents=True)
def old(a,b,r=1):return [('Base',j)for j in range(a,b)if j not in (150,246,358,428,534,626,732,1842,2004,2214)for _ in range(r)]
def fresh(a,b,r=1):return [('ActionFrames',j)for j in range(a,b)for _ in range(r)]
hero=fresh(22,360)
cut=fresh(53,217)+old(0,732)+hero+fresh(361,450)+fresh(465,598)+old(627,732,2)+fresh(22,360,2)+old(2005,2214)+old(1849,1924)+old(2215,2433)
assert len(cut)==2838
with tempfile.TemporaryDirectory() as tmp:
 t=Path(tmp)
 for i,(folder,j) in enumerate(cut):
  fn=root/folder/('Mill.%04d.png'%j)
  if j==68 and folder=='Base' and not fn.is_file():fn=root/'missing68.png'
  if not fn.is_file():raise ValueError(fn)
  (t/('f%04d.png'%i)).symlink_to(fn)
 graph="[0:v]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,eq=gamma=1.025:saturation=0.91:contrast=0.994,split=3[base][detail][grip];[detail]crop=1026:1824:22:58,scale=1080:1920:flags=lanczos[cu];[grip]crop=756:1344:162:288,scale=1080:1920:flags=lanczos[hand];[base][cu]overlay=enable='lt(n,165)+between(n,1661,2336)'[mid];[mid][hand]overlay=enable='between(n,1451,1660)'[raw]"
 sp.run(['ffmpeg','-v','error','-nostdin','-xerror','-filter_complex_threads','3','-threads','3','-framerate','50','-i',str(t/'f%04d.png'),'-filter_complex',graph,'-map','[raw]','-c:v','libx264','-threads','6','-preset','veryfast','-crf','14','-g','50','-pix_fmt','yuv420p','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-movflags','+faststart','-progress',str(t/'progress'),str(t/'clean.mp4')],check=True)
 shutil.move(t/'clean.mp4',dest/'workshop.mp4')
 for name in ('V5.wav','V5.json','FX5.wav'):shutil.copyfile(root/'Audio'/name,dest/name)
