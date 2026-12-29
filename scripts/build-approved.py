"""Pack approved graphics separately from the clean reel, bind the document and rig audit to their actual assets."""
from pathlib import Path
import hashlib,json,runpy,sys,shutil
root=Path(__file__).resolve().parents[1]
lib=root/'motion/library'
src=root.parent/'龙门铣床卷入事故-V6/制作资料'
def sha(raw):return hashlib.sha256(raw).hexdigest()
def write(p,x):p.write_text(json.dumps(x,ensure_ascii=False,indent=1))
rig=json.loads(Path(sys.argv[1]).read_text())
assert rig['handFrames']==285 and not rig['errorCount']
film=runpy.run_path(str(root.parent/'GripRunV6/film.py'))
shutil.copyfile(src/'成片字幕.srt',lib/'approved.srt')
overlay=lib/'overlays'
overlay.mkdir(exist_ok=True)
cache={};index=[]
assert film['entries']==json.loads((lib/'V5.json').read_text())
for i in range(2838):
 label=next((l for a,z,l in film['entries'] if 2*a<=i<2*z),'')
 key=label,(i if 2336<=i<2546 else sum(i>=2*tm for tm in [261,289,725,830,944,1011,1104,1135,1168,1273,1310,1334,1374]))
 if key not in cache:
  film['graphics'](i,label).save(overlay/f'{i}.png',compress_level=3)
  cache[key]=i
 index.append(cache[key])
write(lib/'overlay.json',index)
write(lib/'verified.json',dict(brief=sha((src/'车间事故制作单.md').read_text().strip().encode()),rig=rig,files={str(p.relative_to(lib)):sha(p.read_bytes()) for p in [*(lib/x for x in ['workshop.blend','workshop.mp4','FX5.wav','V5.wav','V5.json','approved.srt','overlay.json']),*(overlay/f'{i}.png' for i in cache.values())]}))
