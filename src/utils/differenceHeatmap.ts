import type { DifferenceAnalysisResult, DifferenceHeatmapSummary } from '../types';
/** Fixed absolute intensity scale; no per-image autoscaling. */
export const DELTA_PALETTE = [
  { value: 0, rgb: [13, 24, 55] },
  { value: 64, rgb: [32, 105, 178] },
  { value: 128, rgb: [46, 190, 184] },
  { value: 192, rgb: [253, 201, 65] },
  { value: 255, rgb: [221, 54, 58] },
] as const;
export function deltaColor(value: number): [number,number,number] {
  const v=Math.max(0,Math.min(255,value));
  for(let i=1;i<DELTA_PALETTE.length;i++){
    const a=DELTA_PALETTE[i-1],b=DELTA_PALETTE[i];
    if(v<=b.value){
      const t=(v-a.value)/(b.value-a.value);
      return [0,1,2].map(k=>Math.round(a.rgb[k]+(b.rgb[k]-a.rgb[k])*t)) as [number,number,number];
    }
  }
  return [...DELTA_PALETTE[DELTA_PALETTE.length-1].rgb];
}
export function createDirectHeatmap(delta:Float32Array,valid:Uint8Array,width:number,height:number):{rgba:Uint8ClampedArray;summary:DifferenceHeatmapSummary}{
  const total=width*height;
  if(delta.length!==total||valid.length!==total)throw new Error('Invalid heatmap raster.');
  const rgba=new Uint8ClampedArray(total*4),bins:[number,number,number,number]=[0,0,0,0];
  let validPixelCount=0;
  for(let i=0;i<total;i++){
    if(!valid[i])continue; // RGBA zero: unobserved, not zero delta.
    const d=delta[i];
    if(!Number.isFinite(d)||d<0||d>255)throw new Error('Invalid pixel delta.');
    const color=deltaColor(d);rgba.set(color,i*4);rgba[i*4+3]=255;
    bins[Math.min(3,Math.floor(d/64))]++;validPixelCount++;
  }
  return {rgba,summary:{profile:'direct-heatmap-v1',palette:'delta-spectrum-v1',metric:'direct-composite',coordinateFrame:'reference-processing',width,height,validPixelCount,maskedPixelCount:total-validPixelCount,bins}};
}
/** Summary consistency only; the server does not independently regenerate the heatmap. */
export function isConsistentHeatmap(diff:DifferenceAnalysisResult){
  const h=diff?.heatmap,p=diff?.pixelDifference;
  if(!h||!p||h.profile!=='direct-heatmap-v1'||h.palette!=='delta-spectrum-v1'||h.metric!=='direct-composite'||h.coordinateFrame!=='reference-processing'||h.width!==diff.analyzedWidth||h.height!==diff.analyzedHeight)return false;
  const total=h.width*h.height;
  const validCount=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=total;
  return validCount(h.validPixelCount)&&validCount(h.maskedPixelCount)&&h.validPixelCount===p.comparedPixelCount&&h.maskedPixelCount===total-h.validPixelCount&&Array.isArray(h.bins)&&h.bins.length===4&&h.bins.every(validCount)&&h.bins.reduce((a,b)=>a+b,0)===h.validPixelCount;
}
