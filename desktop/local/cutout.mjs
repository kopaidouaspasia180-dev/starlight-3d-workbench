import * as T from 'three'
// Preserve original screen coordinates and rotate around the foreground, not the frame.
export async function cutout(bytes,p,camera){
 const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
 const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height
 const ctx=canvas.getContext('2d',{willReadFrequently:true})
 ctx.drawImage(bitmap,0,0);bitmap.close()
 const w=canvas.width,h=canvas.height
 const pixels=ctx.getImageData(0,0,w,h).data
 let left=w,right=0,top=h,bottom=0
 for(let i=3;i<pixels.length;i+=4)if(pixels[i]>16){
    const x=(i>>2)%w,y=Math.floor((i>>2)/w)
    left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y)
 }
 if(right<=left||bottom<=top)throw Error('选区为空，请点在清晰的物体内部')
 const region=ctx.getImageData(left,top,right-left+1,bottom-top+1)
 canvas.width=region.width;canvas.height=region.height;ctx.putImageData(region,0,0)
 const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace
 const ratio=2*4.8*Math.tan(T.MathUtils.degToRad(camera.fov*.5))/p.h
 const mesh=new T.Mesh(new T.PlaneGeometry(region.width*ratio,region.height*ratio),
    new T.MeshBasicMaterial({map:texture,transparent:true,alphaTest:.04,side:T.DoubleSide}))
 mesh.name='前景'
 const intersect=mesh.raycast
 mesh.raycast=function(ray,hits){
   const all=[];intersect.call(this,ray,all)
   for(const hit of all){
     const x=Math.floor(hit.uv.x*region.width),y=Math.floor((1-hit.uv.y)*region.height)
     if(region.data[(y*region.width+x)*4+3]>15)hits.push(hit)
   }
 }
 return {mesh,x:((left+right)/2-w/2)*ratio,y:(h/2-(top+bottom)/2)*ratio}
}
