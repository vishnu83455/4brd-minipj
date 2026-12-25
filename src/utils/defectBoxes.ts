import type { BoxRectangle, DifferenceAnalysisResult, ImagePreprocessingSummary, ImageRegistrationSummary, MappedIndicationBox, OriginalImageBox } from '../types';

type Point={x:number;y:number};
const clamp=(n:number)=>Math.max(0,Math.min(1,n));
const round=(n:number)=>Number(n.toFixed(6));
const corners=(r:BoxRectangle):Point[]=>[{x:r.x,y:r.y},{x:r.x+r.width,y:r.y},{x:r.x+r.width,y:r.y+r.height},{x:r.x,y:r.y+r.height}];
const normalized=(p:Point,r:BoxRectangle):Point=>({x:(p.x-r.x)/r.width,y:(p.y-r.y)/r.height});
function clipEdge(points:Point[],axis:'x'|'y',bound:number,keepGreater:boolean):Point[]{
  const result:Point[]=[];
  const inBounds=(p:Point)=>keepGreater?p[axis]>=bound:p[axis]<=bound;
  for(let i=0;i<points.length;i++){
    const a=points[i],b=points[(i+1)%points.length],insideA=inBounds(a),insideB=inBounds(b);
    if(insideA)result.push(a);
    if(insideA!==insideB){
      const t=(bound-a[axis])/(b[axis]-a[axis]);
      result.push({x:a.x+t*(b.x-a.x),y:a.y+t*(b.y-a.y)});
    }
  }
  return result;
}
function mapOriginal(points:Point[],content:BoxRectangle,original:{width:number;height:number}):OriginalImageBox{
  const projection=points.map(p=>normalized(p,content));
  const clipped=projection.some(p=>p.x< -1e-9||p.y< -1e-9||p.x>1+1e-9||p.y>1+1e-9);
  let polygon=projection;
  for(const axis of ['x','y'] as const){
    polygon=clipEdge(polygon,axis,0,true);
    polygon=clipEdge(polygon,axis,1,false);
  }
  if(polygon.length<3)throw new Error('Indication has no visible projection in an original image.');
  const xs=polygon.map(p=>clamp(p.x)),ys=polygon.map(p=>clamp(p.y));
  const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
  const x=Math.floor(minX*original.width+1e-8),y=Math.floor(minY*original.height+1e-8);
  const right=Math.min(original.width,Math.ceil(maxX*original.width-1e-8)),bottom=Math.min(original.height,Math.ceil(maxY*original.height-1e-8));
  return {polygon:polygon.map(p=>({x:round(clamp(p.x)),y:round(clamp(p.y))})),normalizedBounds:{x:round(minX),y:round(minY),width:round(maxX-minX),height:round(maxY-minY)},pixelBounds:{x,y,width:right-x,height:bottom-y},clipped};
}
/** Pixel-edge coordinates, not pixel centers. RegisterCapture samples from
 * (width-1)/2; the corresponding pixel-edge center is width/2.
 * The inverse reference-to-capture transform maps the entire region box.
 * A rotated rectangle is projected as a polygon, then clipped to actual content.
 */
export function mapIndicationBox(bounds:BoxRectangle,info:ImagePreprocessingSummary,pose:ImageRegistrationSummary):MappedIndicationBox{
  const refPoints=corners(bounds);
  const cx=info.width/2,cy=info.height/2,rad=pose.rotationDegrees*Math.PI/180,cos=Math.cos(rad),sin=Math.sin(rad);
  const capPoints=refPoints.map(p=>({x:cx+cos*(p.x-cx)-sin*(p.y-cy)+pose.shiftX,y:cy+sin*(p.x-cx)+cos*(p.y-cy)+pose.shiftY}));
  return {processingBounds:{...bounds},reference:mapOriginal(refPoints,info.referenceContent,info.referenceOriginal),capture:mapOriginal(capPoints,info.captureContent,info.captureOriginal)};
}
function validRect(r:unknown,width:number,height:number):r is BoxRectangle{
  if(!r||typeof r!=='object')return false;
  const b=r as BoxRectangle;
  return [b.x,b.y,b.width,b.height].every(Number.isSafeInteger)&&b.x>=0&&b.y>=0&&b.width>0&&b.height>0&&b.x+b.width<=width&&b.y+b.height<=height;
}
function positiveDimensions(v:unknown):v is {width:number;height:number}{
  if(!v||typeof v!=='object')return false;
  const d=v as {width:number;height:number};
  return Number.isSafeInteger(d.width)&&Number.isSafeInteger(d.height)&&d.width>0&&d.height>0;
}
const sameRect=(a:BoxRectangle|undefined,b:BoxRectangle)=>!!a&&(['x','y','width','height'] as const).every(k=>a[k]===b[k]);
function sameOriginal(a:OriginalImageBox|undefined,b:OriginalImageBox){
  return !!a&&a.clipped===b.clipped&&sameRect(a.pixelBounds,b.pixelBounds)&&sameRect(a.normalizedBounds,b.normalizedBounds)&&Array.isArray(a.polygon)&&a.polygon.length===b.polygon.length&&a.polygon.every((p,i)=>p&&p.x===b.polygon[i].x&&p.y===b.polygon[i].y);
}
/** Recompute mapping from recorded transform and exact processing extents.
 * This is consistency checking only, not independent region detection.
 */
export function isConsistentMappedBoxes(diff:DifferenceAnalysisResult){
  const info=diff?.preprocessing,a=diff?.alignment;
  if(diff?.boxProfile!=='mapped-boxes-v1'||!info||!a||a.status!=='accepted'||!Array.isArray(diff.indications)||
    info.width!==diff.analyzedWidth||info.height!==diff.analyzedHeight||
    !positiveDimensions(info.referenceOriginal)||!positiveDimensions(info.captureOriginal)||
    !validRect(info.referenceContent,info.width,info.height)||!validRect(info.captureContent,info.width,info.height))return false;
  const ids=new Set<string>();
  try{
    for(const ind of diff.indications){
      if(!ind||typeof ind.id!=='string'||!/^IND-\d{2}$/.test(ind.id)||ids.has(ind.id)||!ind.mappedBox||!validRect(ind.mappedBox.processingBounds,info.width,info.height)||
        !['minor','moderate','critical'].includes(ind.severity)||!Number.isSafeInteger(ind.pixelCount))return false;
      ids.add(ind.id);
      const b=ind.mappedBox.processingBounds;
      if(ind.pixelCount<1||ind.pixelCount>b.width*b.height||!ind.bbox)return false;
      if(!sameRect(ind.bbox,{x:Number((b.x/info.width).toFixed(4)),y:Number((b.y/info.height).toFixed(4)),width:Number((b.width/info.width).toFixed(4)),height:Number((b.height/info.height).toFixed(4))}))return false;
      const mapped=mapIndicationBox(b,info,a);
      if(!sameOriginal(ind.mappedBox.reference,mapped.reference)||!sameOriginal(ind.mappedBox.capture,mapped.capture))return false;
    }
    return true;
  }catch{return false;}
}
