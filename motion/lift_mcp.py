"""Per-job Blender MCP server on stdin/stdout. No network listener or model-supplied code."""
import os, sys, json, runpy, hashlib, traceback
from pathlib import Path
import bpy

wire = os.fdopen(os.dup(1), 'w', encoding='utf-8', buffering=1)
os.dup2(2, 1)  # keep Blender's renderer messages out of JSON-RPC
here = Path(__file__).resolve().parent
source = Path(bpy.data.filepath)
base = Path(sys.argv[sys.argv.index('--')+1])
folder = base.parent
protocol = '2024-11-05'
sys.dont_write_bytecode = True
sites = {'west':[-6.4,0], 'east':[6.7,0], 'backLeft':[-6.6,6.5],
         'backMid':[-2.2,6.2], 'backCenter':[0.35,6.2], 'backRight':[3.1,6.6], 'farRight':[6.8,6.6]}
loads = ['plates','pipes','cabinets','pallets','rack','empty']
def obj(props):
    return dict(type='object',properties=props,required=list(props),additionalProperties=False)
def num(lo,hi,kind='number'):
    return dict(type=kind,minimum=lo,maximum=hi)
actor=obj({'reaction':num(.10,.35),'strideScale':num(.94,1.12),'pace':num(.92,1.08),'guard':num(.8,1.2)})
schema = obj({
    'motion':obj({'near':actor,'far':actor}),
    'layout':obj({slot:dict(type='string',enum=loads) for slot in sites}),
    'stackLayers':num(3,18,'integer'), 'backWindows':num(3,7,'integer'),
    'windowGlow':num(.3,3), 'keySide':dict(type='string',enum=['left','right']),
    'keyWatts':num(950,2400), 'rimWatts':num(400,1500), 'oxidation':num(.05,.65),
    'aislePaint':dict(type='string',enum=['yellow','white'])
})
equipment=folder/'equipment.glb'
if equipment.exists():
    schema['properties']['equipment']=obj({'bay':dict(type='string',enum=list(sites)),'size':num(.4,1.8),'yaw':num(-180,180),'roughness':num(.25,.85)})
    schema['required'].append('equipment')
targets=['workshop','device']+[actor+part for actor in ('near','far') for part in ('','-head','-left','-right')]
tools = [dict(name=name,description=desc,inputSchema=spec) for name,desc,spec in [
    ('get_scene_info','读取工作台资产及可搭景区域',obj({})),
    ('build_workshop','用给定完整布局新建或修订车间并保存 Blender 工程。至少三处非空。',schema),
    ('render_detail','单独试渲一个局部，不保存全片工程',obj({'design':schema,'target':dict(type='string',enum=targets)})),
    ('render_proof','试渲当前已保存的工程，返回十二个帧号',obj({}))]]
def validate(spec,v):
    k=spec['type']
    if k=='object':
        if type(v)!=dict or set(v)!=set(spec['properties']): raise ValueError('搭景工具字段不完整或存在额外字段')
        for key,child in spec['properties'].items(): validate(child,v[key])
    elif k=='string':
        if v not in spec['enum']: raise ValueError('未知车间物件或灯光方向')
    elif type(v) not in (int,float) or not spec['minimum']<=v<=spec['maximum'] or (k=='integer' and int(v)!=v):
        raise ValueError('场景参数越界 '+str(v)[:30])
revision=0
state=None
def invoke(name,args):
    global revision,state
    validate(next(t['inputSchema'] for t in tools if t['name']==name),args)
    if name=='get_scene_info':
        return dict(blender=bpy.app.version_string,source=source.name,objects=len(bpy.context.scene.objects),
                    actors=[n for n in ['Helper','Supervisor'] if n in bpy.data.objects],sites=sites,
                    units='meters; +Y toward rear wall; central crane and action corridor reserved')
    if name in ('build_workshop','render_detail'):
        design=args['design'] if name=='render_detail' else args
        if equipment.exists() and design['layout'][design['equipment']['bay']]!='empty':raise ValueError('设备区必须留空')
        if sum(x!='empty' for x in design['layout'].values())<3:raise ValueError('至少布置三个区域')
    if name=='render_detail':
        if revision:raise ValueError('单帧试渲需要独立会话')
        target=args['target']
        if target=='device' and not equipment.exists():raise ValueError('请先选取设备')
        revision=2  # single use, never eligible for render_proof or a saved scene
        result=runpy.run_path(str(here/'lift_movie.py'),init_globals={'design':design,'sites':sites,'focus':target})
        data=(folder/('detail-'+target+'.png')).read_bytes()
        return dict(target=target,frame=result['focus_frame'],checked=1,sha256=hashlib.sha256(data).hexdigest())
    if name=='build_workshop':
        if revision>=2: raise ValueError('超过本次搭景次数')
        if revision: bpy.ops.wm.open_mainfile(filepath=str(source),load_ui=False,use_scripts=False)
        revision+=1
        state=runpy.run_path(str(here/'lift_movie.py'),init_globals={'design':args,'sites':sites})
        scene=bpy.context.scene
        if scene.get('industrial_set')!=json.dumps(args,sort_keys=True): raise ValueError('未应用场景')
        scene.frame_set(1)
        path=folder/f'scene-{revision}.blend'
        bpy.ops.wm.save_as_mainfile(filepath=str(path),compress=True,relative_remap=False)
        return dict(revision=revision,objects=len(scene.objects),blend=path.name,
                    sha256=hashlib.sha256(path.read_bytes()).hexdigest(),checked=state['count'],
                    cast=[o.get('cast_source') for o in scene.objects if 'cast_source' in o],
                    simplified=[dict(before=o['source_triangles'],after=o['output_polygons']) for o in scene.objects if 'source_triangles' in o],
                    motion=args['motion'],layout=args['layout'],lights=[o.data.energy for o in scene.objects if o.type=='LIGHT'])
    if not state: raise ValueError('尚未搭景')
    scene=bpy.context.scene
    scene.render.resolution_x,scene.render.resolution_y=288,512
    scene.cycles.samples=3
    for i,f in enumerate(state['selected']):
        state['write']('progress.json',dict(line=f'Blender MCP · 第 {revision} 版试渲 {i+1}/12',percent=15))
        state['render'](f)
    if state.get('edits'):
        state['write']('progress.json',dict(line='检查人物与设备局部细节',percent=16))
        state['lift_lesson'].detail_views(scene,folder,state['design'],sites)
    return dict(revision=revision,frames=state['selected'])
def respond(i,**kwargs):
    print(json.dumps(dict(jsonrpc='2.0',id=i,**kwargs),ensure_ascii=False),file=wire,flush=True)
for line in sys.stdin:
    rid=None
    try:
        req=json.loads(line)
        rid=req.get('id')
        method=req['method']
        if rid is None: continue
        if method=='initialize':
            result=dict(protocolVersion=protocol,capabilities={'tools':{}},serverInfo=dict(name='starlight-blender',version='1.5.0'))
        elif method=='tools/list': result=dict(tools=tools)
        elif method=='tools/call':
            p=req['params']
            data=invoke(p['name'],p.get('arguments',{}))
            result=dict(content=[dict(type='text',text=json.dumps(data,ensure_ascii=False))],isError=False)
        elif method=='ping': result={}
        else:
            respond(rid,error=dict(code=-32601,message='method not found'))
            continue
        respond(rid,result=result)
    except Exception as exc:
        traceback.print_exc()
        respond(rid,error=dict(code=-32603,message=str(exc)[:400]))
