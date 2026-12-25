import type { DetectedIndication, DifferenceAnalysisResult, ImagePreprocessingSummary, ImageRegistrationSummary, RegionDetectionSummary, RegionKind } from '../types';

import { mapIndicationBox } from './defectBoxes';

type Rect=ImagePreprocessingSummary['referenceContent'];
type Component={pixels:number[];minX:number;minY:number;maxX:number;maxY:number};
const KINDS: RegionKind[]=['missing_material','added_material','surface_change','unclassified_change'];
const counts=():Record<RegionKind,number>=>({missing_material:0,added_material:0,surface_change:0,unclassified_change:0});
const round=(n:number,d=2)=>Number(n.toFixed(d));
const MAX_REGIONS=24;
const inside=(rect:Rect,x:number,y:number)=>x>=rect.x&&x<rect.x+rect.width&&y>=rect.y&&y<rect.y+rect.height;
const distance=(rgba:Uint8ClampedArray,i:number,bg:number[])=>Math.hypot(rgba[4*i]-bg[0],rgba[4*i+1]-bg[1],rgba[4*i+2]-bg[2])/Math.sqrt(3);
const quantile=(values:number[],q:number)=>{values.sort((a,b)=>a-b);return values[Math.min(values.length-1,Math.floor(q*(values.length-1)))]??0;};

function components(mask:Uint8Array,width:number,height:number):Component[]{
  const seen=new Uint8Array(mask.length), queue=new Int32Array(mask.length), result:Component[]=[];
  for(let i=0;i<mask.length;i++){
    if(!mask[i]||seen[i])continue;
    let head=0,tail=0,minX=i%width,maxX=minX,minY=Math.floor(i/width),maxY=minY;
    seen[i]=1;queue[tail++]=i;
    while(head<tail){
      const p=queue[head++], x=p%width,y=Math.floor(p/width);
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
      for(const n of [x>0?p-1:-1,x<width-1?p+1:-1,y>0?p-width:-1,y<height-1?p+width:-1]){
        if(n>=0&&mask[n]&&!seen[n]){seen[n]=1;queue[tail++]=n;}
      }
    }
    result.push({pixels:Array.from(queue.subarray(0,tail)),minX,minY,maxX,maxY});
  }
  return result;
}

function segment(rgba:Uint8ClampedArray,width:number,height:number,rect:Rect){
  const ring=Math.max(3,Math.round(Math.min(rect.width,rect.height)*0.035));
  const channels=[[] as number[],[] as number[],[] as number[]], border:number[]=[];
  for(let y=rect.y;y<rect.y+rect.height;y++)for(let x=rect.x;x<rect.x+rect.width;x++){
    if(x-rect.x<ring||rect.x+rect.width-1-x<ring||y-rect.y<ring||rect.y+rect.height-1-y<ring){
      const i=y*width+x;border.push(i);for(let c=0;c<3;c++)channels[c].push(rgba[i*4+c]);
    }
  }
  const bg=channels.map(c=>quantile(c,0.5));
  const spread=quantile(border.map(i=>distance(rgba,i,bg)),0.9);
  const fgLimit=Math.max(24,spread+12), bgLimit=Math.max(10,spread+5);
  const initial=new Uint8Array(width*height), background=new Uint8Array(width*height);
  for(let y=rect.y;y<rect.y+rect.height;y++)for(let x=rect.x;x<rect.x+rect.width;x++){
    const i=y*width+x,d=distance(rgba,i,bg);
    if(d>=fgLimit)initial[i]=1;
    else if(d<=bgLimit)background[i]=1;
  }
  // Suppress isolated tiny foreground speckles; do not fill holes that could be defects.
  const fg=new Uint8Array(initial.length);
  const cutoff=Math.max(8,Math.round(rect.width*rect.height*0.00015));
  let total=0,largest=0,borderFg=0;
  for(const comp of components(initial,width,height)){
    if(comp.pixels.length<cutoff)continue;
    total+=comp.pixels.length;largest=Math.max(largest,comp.pixels.length);
    for(const i of comp.pixels){fg[i]=1;const x=i%width,y=Math.floor(i/width);if(x-rect.x<2||rect.x+rect.width-1-x<2||y-rect.y<2||rect.y+rect.height-1-y<2)borderFg++;}
  }
  const fraction=total/(rect.width*rect.height);
  const reliable=border.length>=100&&spread<=18&&fraction>=0.025&&fraction<=0.8&&largest>=total*0.6&&borderFg<=Math.max(4,total*0.005);
  return {fg,background,bg,spread,total,reliable};
}

function near(mask:Uint8Array,i:number,width:number,height:number,value:number,radius=1){
  const x=i%width,y=Math.floor(i/width);
  for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){
    const nx=x+dx,ny=y+dy;
    if(nx>=0&&nx<width&&ny>=0&&ny<height&&mask[ny*width+nx]===value)return true;
  }
  return false;
}

export function detectRegions(input:{
  reference:Uint8ClampedArray;capture:Uint8ClampedArray;usable:Uint8Array;
  preprocessing:ImagePreprocessingSummary;alignment:ImageRegistrationSummary;
  rawDelta:Float32Array;smoothedMask:Uint8Array;minRegionPixels:number;mmPerPixel:number;
  illuminationStatus:string;appliedOffset:number; mapBoxes?:boolean;
}):{summary:RegionDetectionSummary;indications:DetectedIndication[]}{
  const {reference,capture,usable,preprocessing:info,alignment:a,rawDelta,smoothedMask,minRegionPixels,mmPerPixel}=input;
  const {width,height}=info,total=width*height;
  const ref=segment(reference,width,height,info.referenceContent),cap=segment(capture,width,height,info.captureContent);
  const capFg=new Uint8Array(total),capBg=new Uint8Array(total);
  const cx=(width-1)/2,cy=(height-1)/2,radians=a.rotationDegrees*Math.PI/180,cos=Math.cos(radians),sin=Math.sin(radians);
  let compared=0,refVisible=0,capVisible=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=y*width+x;
    if(!usable[i])continue;
    compared++;refVisible+=ref.fg[i];
    const sx=Math.round(cx+cos*(x-cx)-sin*(y-cy)+a.shiftX),sy=Math.round(cy+sin*(x-cx)+cos*(y-cy)+a.shiftY);
    if(inside(info.captureContent,sx,sy)){
      const j=sy*width+sx;capFg[i]=cap.fg[j];capBg[i]=cap.background[j];capVisible+=capFg[i];
    }
  }
  const refCoverage=ref.total?Math.min(100,100*refVisible/ref.total):0,capCoverage=cap.total?Math.min(100,100*capVisible/cap.total):0;
  const reasons:string[]=[];
  if(!ref.reliable)reasons.push('Reference silhouette is not reliably isolated. Use a complete blade on a uniform contrasting background.');
  if(!cap.reliable)reasons.push('Capture silhouette is not reliably isolated. Remove clutter and keep the whole blade in frame.');
  if(refCoverage<90||capCoverage<90)reasons.push('Alignment does not cover enough of both silhouettes.');
  const backdropDelta=Math.hypot(...cap.bg.map((v,i)=>v-input.appliedOffset-ref.bg[i]))/Math.sqrt(3);
  if(backdropDelta>28)reasons.push('Background appearance changed significantly; use the same background and lighting.');
  const silhouetteUsable=reasons.length===0;
  const masks:Record<RegionKind,Uint8Array>={missing_material:new Uint8Array(total),added_material:new Uint8Array(total),surface_change:new Uint8Array(total),unclassified_change:new Uint8Array(total)};
  let backgroundOnly=0;
  for(let i=0;i<total;i++){
    if(!usable[i])continue;
    if(!silhouetteUsable){if(smoothedMask[i])masks.unclassified_change[i]=1;continue;}
    // Require confident background and at least a one-pixel separation to
    // reduce false fringes due to imperfect registration/antialiasing.
    if(ref.fg[i]&&capBg[i]&&!near(capFg,i,width,height,1))masks.missing_material[i]=1;
    else if(capFg[i]&&ref.background[i]&&!near(ref.fg,i,width,height,1))masks.added_material[i]=1;
    else if(ref.fg[i]&&capFg[i]&&smoothedMask[i])masks.surface_change[i]=1;
    else if(smoothedMask[i]){if(ref.background[i]&&capBg[i])backgroundOnly++;else masks.unclassified_change[i]=1;}
  }
  const kindCounts=counts(),pixelCounts=counts();
  let suppressed=backgroundOnly;
  const detected:Array<{kind:RegionKind;component:Component;boundary:boolean;peak:number;mean:number}>=[];
  for(const kind of KINDS){
    for(const component of components(masks[kind],width,height)){
      const n=component.pixels.length;
      const material=kind==='missing_material'||kind==='added_material';
      // A thin disconnected halo is not sufficient evidence of silhouette loss.
      const core=material?component.pixels.filter(i=>!near(masks[kind],i,width,height,0)).length:n;
      if(n<minRegionPixels||(material&&core<Math.max(3,n*0.08))){suppressed+=n;continue;}
      let peak=0,sum=0,boundary=false;
      for(const i of component.pixels){
        const d=rawDelta[i];peak=Math.max(peak,d);sum+=d;
        if(kind==='missing_material'&&near(ref.fg,i,width,height,0,3))boundary=true;
      }
      kindCounts[kind]++;pixelCounts[kind]+=n;
      detected.push({kind,component,boundary,peak,mean:sum/n});
    }
  }
  const material=kindCounts.missing_material+kindCounts.added_material>0;
  const illuminationUncertain=input.illuminationStatus==='unreliable'||input.illuminationStatus==='out_of_range';
  if(illuminationUncertain)reasons.push('Lighting compensation is uncertain; compare under consistent illumination before interpreting differences.');
  if(!detected.length&&suppressed>=minRegionPixels)reasons.push('Significant candidate pixels were suppressed by noise, background or thin-region rules; inspect the original evidence.');
  const assessment=material?'material_change_candidate':detected.length?'visual_change_candidate':!silhouetteUsable||illuminationUncertain||suppressed>=minRegionPixels?'inconclusive':'no_region_above_threshold';
  detected.sort((a,b)=>Number(b.kind==='missing_material'||b.kind==='added_material')-Number(a.kind==='missing_material'||a.kind==='added_material')||b.component.pixels.length-a.component.pixels.length||b.peak-a.peak);
  const indications:DetectedIndication[]=detected.slice(0,MAX_REGIONS).map((r,index)=>{
    const c=r.component,n=c.pixels.length,fraction=100*n/compared;
    const morphology=r.kind==='missing_material'?(r.boundary?'Possible missing material at blade boundary':'Possible internal missing material'):r.kind==='added_material'?'Possible added or displaced material':r.kind==='surface_change'?'Possible surface change':'Unclassified visual difference';
    const severity:DetectedIndication['severity']=fraction>=5||r.peak>=110?'critical':fraction>=1||r.peak>=75?'moderate':'minor';
    const bounds={x:c.minX,y:c.minY,width:c.maxX-c.minX+1,height:c.maxY-c.minY+1};
    return {id:`IND-${String(index+1).padStart(2,'0')}`,...(input.mapBoxes?{mappedBox:mapIndicationBox(bounds,info,a)}:{}),regionKind:r.kind,touchesReferenceBoundary:r.boundary,imageAreaPercent:round(fraction,3),
      bbox:{x:round(c.minX/width,4),y:round(c.minY/height,4),width:round((c.maxX-c.minX+1)/width,4),height:round((c.maxY-c.minY+1)/height,4)},
      pixelCount:n,estimatedAreaMm2:round(n*mmPerPixel*mmPerPixel),peakDelta:round(r.peak,1),meanDelta:round(r.mean,1),severity,morphology};
  });
  return {summary:{profile:'silhouette-regions-v1',silhouetteStatus:silhouetteUsable?'usable':'inconclusive',assessment,reasons,comparedPixelCount:compared,
    referenceForegroundPixels:silhouetteUsable?refVisible:null,captureForegroundPixels:silhouetteUsable?capVisible:null,
    referenceVisiblePercent:ref.total?round(refCoverage):null,captureVisiblePercent:cap.total?round(capCoverage):null,
    referenceBackgroundSpread:round(ref.spread),captureBackgroundSpread:round(cap.spread),counts:kindCounts,pixelCounts,
    totalRegions:detected.length,displayedRegions:indications.length,suppressedCandidatePixels:suppressed},indications};
}

/** Structural consistency only; original pixels are not independently analyzed on the server. */
export function isConsistentRegionDetection(diff:DifferenceAnalysisResult){
  const r=diff?.regionDetection,p=diff?.pixelDifference;
  if(!r||!p||r.profile!=='silhouette-regions-v1'||!['usable','inconclusive'].includes(r.silhouetteStatus)||r.comparedPixelCount!==p.comparedPixelCount||!r.counts||!r.pixelCounts)return false;
  const count=r.comparedPixelCount,integer=(v:unknown,max=count)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=max;
  if(!KINDS.every(k=>integer(r.counts[k])&&integer(r.pixelCounts[k])&&r.pixelCounts[k]>=r.counts[k]*p.minRegionPixels))return false;
  const sum=KINDS.reduce((n,k)=>n+r.counts[k],0),pixels=KINDS.reduce((n,k)=>n+r.pixelCounts[k],0);
  if(!integer(r.totalRegions)||r.totalRegions!==sum||!integer(r.suppressedCandidatePixels)||pixels+r.suppressedCandidatePixels>count||r.displayedRegions!==Math.min(sum,MAX_REGIONS)||!Array.isArray(diff.indications)||diff.indications.length!==r.displayedRegions)return false;
  if(!Array.isArray(r.reasons)||r.reasons.some(v=>typeof v!=='string'||v.length>400))return false;
  if(r.silhouetteStatus==='usable'){
    if(!integer(r.referenceForegroundPixels)||!integer(r.captureForegroundPixels)||!r.referenceForegroundPixels||!r.captureForegroundPixels||r.pixelCounts.missing_material>r.referenceForegroundPixels||r.pixelCounts.added_material>r.captureForegroundPixels)return false;
  }else if(r.referenceForegroundPixels!==null||r.captureForegroundPixels!==null||r.counts.missing_material||r.counts.added_material||r.counts.surface_change)return false;
  const material=r.counts.missing_material+r.counts.added_material>0, uncertain=p.illumination.status==='unreliable'||p.illumination.status==='out_of_range';
  const expected=material?'material_change_candidate':sum?'visual_change_candidate':r.silhouetteStatus==='inconclusive'||uncertain||r.suppressedCandidatePixels>=p.minRegionPixels?'inconclusive':'no_region_above_threshold';
  if(r.assessment!==expected)return false;
  const displayCounts=counts(),displayPixels=counts();
  for(const i of diff.indications){
    const k=i?.regionKind;if(!k||!KINDS.includes(k)||!integer(i.pixelCount)||i.pixelCount<p.minRegionPixels||typeof i.imageAreaPercent!=='number'||Math.abs(i.imageAreaPercent-100*i.pixelCount/count)>0.001)return false;
    displayCounts[k]++;displayPixels[k]+=i.pixelCount;
  }
  return KINDS.every(k=>displayCounts[k]<=r.counts[k]&&displayPixels[k]<=r.pixelCounts[k]);
}
