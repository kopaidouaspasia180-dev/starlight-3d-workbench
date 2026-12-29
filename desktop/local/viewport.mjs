import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {actors,at,parts} from './motion-model.mjs'

const set=(o,a)=>{
 o.position.fromArray(a);o.quaternion.set(a[4],a[5],a[6],a[3]).normalize();o.scale.fromArray(a,7)
}
const axes=[new T.Vector3(1,0,0),new T.Vector3(0,1,0),new T.Vector3(0,0,1)]
export async function viewport(host,{pick,adjust,commit,pause}){
 const {mesh,take}=await window.studio.invoke('motionScene')
 const gltf=await new GLTFLoader().parseAsync(mesh.buffer.slice(mesh.byteOffset,mesh.byteOffset+mesh.byteLength),'')
 const view=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true})
 const canvas=view.domElement
 view.setPixelRatio(Math.min(1.6,devicePixelRatio))
 view.shadowMap.enabled=true;view.shadowMap.type=T.PCFShadowMap
 const scene=gltf.scene,cam=new T.PerspectiveCamera(36,1,.06,90)
 cam.up.set(0,0,1)
 const orbit=new OrbitControls(cam,canvas)
 orbit.maxPolarAngle=Math.PI*.495;orbit.minDistance=.95;orbit.maxDistance=20
 const light=new T.DirectionalLight(0xfff5e5,2)
 light.position.set(-3,-5,9);light.castShadow=true;light.shadow.mapSize.set(1536,1536)
 Object.assign(light.shadow.camera,{left:-6,right:6,bottom:-5,top:5,far:24})
 light.shadow.normalBias=.009;light.shadow.bias=-.0002
 scene.background=new T.Color(0xb8b8bc)
 const hemi=new T.HemisphereLight(0xf4f6ff,0xebdfd7,1.9)
 hemi.position.set(0,0,5);scene.add(light,hemi)
 const names={},rigs={},owners=new Map()
 scene.traverse(o=>{
  if(o.userData.name)names[o.userData.name]=o
  if(o.isMesh){
   o.receiveShadow=true;o.castShadow=true
   if(o.isSkinnedMesh)o.frustumCulled=false
  }
 })
 for(const k in actors){
  const root=names[k],bones={}
  root.traverse(o=>{
    if(o.isBone)bones[o.userData.name]=o
    if(o.isMesh)owners.set(o,k)
  })
  const hat=names[k+'Cap']
  hat.traverse(o=>{if(o.isMesh)owners.set(o,k)})
  if(take.tracks[k].bones.some(name=>!bones[name]))throw Error('人物骨骼不完整')
  bones.head.add(hat)
  rigs[k]={root,bones,hat}
 }
 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.Float32BufferAttribute(new Float32Array(12),3));geo.setIndex([0,1,2,0,2,3])
 const flange=new T.Mesh(geo,new T.MeshStandardMaterial({side:T.DoubleSide,color:0x47494b}))
 flange.frustumCulled=false;scene.add(flange)
 const gizmo=new T.Group()
 for(const [inner,outer,color] of [[.57,1,0xffffff],[0,.64,0x6040c8]]){
   const m=new T.Mesh(new T.RingGeometry(inner,outer,32),new T.MeshBasicMaterial({color,depthTest:false,depthWrite:false,transparent:true}))
   m.renderOrder=100+gizmo.children.length;gizmo.add(m)
 }
 scene.add(gizmo)
 const posts=Object.entries(names).filter(([k,o])=>o.position.y<0&&/^(立柱|翼缘|柱脚|柱箍|电缆|走线盒)/.test(k))
 let width=0,height=0,mode='detail',actor='Helper',part='upper_arm.L',playing=false,busy=false
 const vec=new T.Vector3()
 function render(){
   if(!width||!height)return
   const bone=rigs[actor].bones[part]
   bone.getWorldPosition(gizmo.position)
   gizmo.quaternion.copy(cam.quaternion)
   gizmo.scale.setScalar(19*Math.tan(cam.fov*Math.PI/360)*cam.position.distanceTo(gizmo.position)/height)
   gizmo.visible=!playing&&!busy&&mode!=='main'
   view.render(scene,cam)
 }
 function update(frame,edits,who,segment,play,lock){
   const row=take.frames[frame],curves=at(edits,frame)
   actor=who;part=segment;playing=play;busy=lock
   for(const k in rigs){
     const {root,bones,hat}=rigs[k]
     set(root,row[k]);set(hat,row[k+'Hat'])
     take.tracks[k].bones.forEach((name,i)=>set(bones[name],row[k+'Bones'][i]))
     for(const [name,angles] of Object.entries(curves[k]||{})){
       const [w,x,y,z]=take.tracks[k].axes[name],axis=new T.Quaternion(x,y,z,w).normalize()
       const q=bones[name].quaternion.multiply(axis.clone().invert())
       angles.forEach((v,i)=>q.multiply(new T.Quaternion().setFromAxisAngle(axes[i],T.MathUtils.degToRad(v))))
       q.multiply(axis).normalize()
     }
   }
   for(const k of ['锈面板','夹层','底板','背面折板','侧导臂'])set(names[k],row[k])
   names['侧导臂'].visible=frame<66
   flange.visible=frame<65
   geo.attributes.position.array.set(row.flange.flat());geo.attributes.position.needsUpdate=true;geo.computeVertexNormals()
   render()
 }
 function size(){
   width=host.clientWidth;height=host.clientHeight
   if(!width||!height)return
   if(mode==='main'){width=Math.min(width,Math.round(height*720/640));height=Math.round(width*640/720)}
   cam.aspect=width/height;cam.updateProjectionMatrix();view.setSize(width,height)
   render()
 }
 function camera(name){
   mode=name
   for(const [,o] of posts)o.visible=mode==='main'
   orbit.enabled=mode!=='main'
   if(mode==='main'){
     cam.fov=T.MathUtils.radToDeg(2*Math.atan(320/1140))
     set(cam,take.camera);orbit.target.set(0,0,0)
   }else{
     cam.fov=mode==='side'?24:27
     cam.position.set(...(mode==='side'?[6.93,-5.35,2.14]:[2.2,-5.6,2.05]))
     orbit.target.set(2.33,-.1,.87)
     orbit.update()
   }
   size()
 }
 const ray=new T.Raycaster()
 let down,drag
 const pos=e=>{const r=canvas.getBoundingClientRect();return new T.Vector2(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height)}
 canvas.addEventListener('pointerdown',e=>{
   if(busy||e.button!==0)return
   pause()
   down=[e.clientX,e.clientY]
   const p=pos(e),a=vec.copy(gizmo.position).project(cam)
   if(gizmo.visible&&Math.hypot((p.x-a.x)*width/2,(p.y-a.y)*height/2)<17){
     drag=e.pointerId;orbit.enabled=false;canvas.setPointerCapture(drag);e.stopImmediatePropagation()
   }
 },true)
 canvas.addEventListener('pointermove',e=>{
   if(drag===e.pointerId)adjust(e.clientX-down[0],down[1]-e.clientY)
 })
 function end(e){
   if(!down)return
   const moved=Math.hypot(e.clientX-down[0],e.clientY-down[1])
   down=null
   if(drag!==undefined){drag=undefined;orbit.enabled=mode!=='main';commit();return}
   if(moved>4||busy)return
   ray.setFromCamera(pos(e),cam)
   const hit=ray.intersectObjects([...owners.keys()],false)[0]
   if(!hit)return
   const k=owners.get(hit.object)
   let target='chest',dist=Infinity
   for(const name in parts){
     const bone=rigs[k].bones[name]
     const d=bone.getWorldPosition(vec).distanceTo(hit.point)
     if(d<dist){dist=d;target=name}
   }
   pick(k,target)
 }
 canvas.addEventListener('pointerup',end);canvas.addEventListener('pointercancel',end)
 orbit.addEventListener('change',render)
 host.replaceChildren(canvas)
 new ResizeObserver(size).observe(host)
 camera('detail')
 return {camera,update,point(){return rigs[actor].bones[part].getWorldPosition(vec).toArray()}}
}
