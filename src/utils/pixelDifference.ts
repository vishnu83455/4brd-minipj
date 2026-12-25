import type { DifferenceAnalysisResult, PixelDifferenceSummary } from '../types';

const MAX_OFFSET = 24;
const MIN_TILES = 8;
const MIN_AGREEMENT = 75;
const MIN_SAMPLE_FRACTION = 0.2;
const round = (n: number, decimals = 2) => Number(n.toFixed(decimals));
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
function median(values: number[]) {
  if (!values.length) return 0;
  values.sort((a,b) => a-b);
  const m = Math.floor(values.length/2);
  return values.length % 2 ? values[m] : (values[m-1]+values[m])/2;
}

/** One global additive offset, estimated independently in spatial tiles.
 * No local exposure equalization or histogram matching: genuine differences
 * must remain visible. Saturated/shadow-clipped samples are excluded.
 */
export function estimateGlobalIllumination(ref: Float32Array, cap: Float32Array, valid: Uint8Array, width: number, height: number): PixelDifferenceSummary['illumination'] {
  const tiles: number[][] = Array.from({ length: 16 }, () => []);
  let sampleCount = 0, validCount = 0;
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const i=y*width+x;
    if (!valid[i]) continue;
    validCount++;
    if (ref[i] <= 16 || ref[i] >= 239 || cap[i] <= 16 || cap[i] >= 239) continue;
    const cell = Math.min(3,Math.floor(x*4/width))+4*Math.min(3,Math.floor(y*4/height));
    tiles[cell].push(cap[i]-ref[i]); sampleCount++;
  }
  const medians = tiles.filter(samples => samples.length >= 64).map(median);
  const estimatedOffset = round(median([...medians]));
  const agreementPercent = round(medians.length ? 100*medians.filter(n => Math.abs(n-estimatedOffset)<=6).length/medians.length : 0);
  const reliable = medians.length >= MIN_TILES && agreementPercent >= MIN_AGREEMENT && sampleCount >= validCount*MIN_SAMPLE_FRACTION;
  const status = !reliable ? 'unreliable' : Math.abs(estimatedOffset)>MAX_OFFSET ? 'out_of_range' : Math.abs(estimatedOffset)<2 ? 'not_needed' : 'applied';
  return { status, estimatedOffset, appliedOffset: status==='applied' ? estimatedOffset : 0, eligibleTileCount: medians.length, agreementPercent, sampleCount };
}

function sobel(gray: Float32Array, i: number, w: number): [number,number] {
  const tl=gray[i-w-1], tc=gray[i-w], tr=gray[i-w+1], ml=gray[i-1], mr=gray[i+1], bl=gray[i+w-1], bc=gray[i+w], br=gray[i+w+1];
  return [(-tl+tr-2*ml+2*mr-bl+br)/4,(-tl-2*tc-tr+bl+2*bc+br)/4];
}
export function calculateDirectPixelDeltas(
  refRgba: Uint8ClampedArray, capRgba: Uint8ClampedArray,
  ref: Float32Array, rawCap: Float32Array, correctedCap: Float32Array,
  rawUsable: Uint8Array, usable: Uint8Array, width: number, height: number, threshold: number
) {
  const count=width*height;
  const combined=new Float32Array(count), edges=new Float32Array(count);
  const histogram=new Uint32Array(256);
  let compared=0, changed=0, rawMae=0, correctedMae=0, squared=0, signed=0, chromaSum=0, edgeSum=0;
  for(let y=1;y<height-1;y++) for(let x=1;x<width-1;x++) {
    const i=y*width+x;
    if(!rawUsable[i]) continue;
    const residual=correctedCap[i]-ref[i], luma=Math.abs(residual);
    const a=sobel(ref,i,width), b=sobel(correctedCap,i,width);
    // Signed Sobel vector delta differentiates edge orientation as well as magnitude.
    const edge=clamp(Math.hypot(a[0]-b[0],a[1]-b[1]),0,255);
    let chroma=0;
    for(let k=0;k<3;k++) {
      // Subtract each pixel's own luma so neutral brightness changes are not counted twice.
      chroma += Math.abs((capRgba[4*i+k]-rawCap[i])-(refRgba[4*i+k]-ref[i]));
    }
    chroma=clamp(chroma/3,0,255);
    // Direct corresponding pixels: no local minimum-match that can hide narrow differences.
    const delta=clamp(Math.max(0.7*luma+0.2*chroma+0.1*edge,0.8*edge,0.8*chroma),0,255);
    combined[i]=delta; edges[i]=edge;
    if(!usable[i]) continue;
    compared++;
    if(combined[i]>=threshold)changed++;
    rawMae+=Math.abs(rawCap[i]-ref[i]); correctedMae+=luma; squared+=residual*residual;
    signed+=residual; chromaSum+=chroma; edgeSum+=edge;
    histogram[Math.min(255,Math.floor(luma))]++;
  }
  if(!compared) throw new Error('No valid pixels for direct comparison.');
  let cumulative=0, p95=255;
  for(let j=0;j<histogram.length;j++){cumulative+=histogram[j]; if(cumulative>=Math.ceil(compared*0.95)){p95=j;break;}}
  return {
    combined, edges,
    metrics: {
      comparedPixelCount: compared, comparedFramePercent: round(100*compared/count), changedPixelCount: changed,
      rawLuminanceMae: round(rawMae/compared), correctedLuminanceMae: round(correctedMae/compared),
      correctedLuminanceRmse: round(Math.sqrt(squared/compared)), correctedLuminanceP95: p95,
      meanSignedLuminanceDelta: round(signed/compared), meanChromaDelta: round(chromaSum/compared), meanEdgeDelta: round(edgeSum/compared),
    }
  };
}

/** Validate browser-derived summary consistency, not physical defect claims. */
export function isConsistentPixelDifference(diff: DifferenceAnalysisResult): boolean {
  const p=diff?.pixelDifference, a=diff?.alignment;
  if(!p || !a || p.profile!=='direct-pixel-v1') return false;
  const frame=diff.analyzedWidth*diff.analyzedHeight, count=p.comparedPixelCount, illum=p.illumination;
  const finiteRange=(n: unknown, lo:number, hi:number)=>typeof n==='number' && Number.isFinite(n) && n>=lo && n<=hi;
  const pixelCount=(n:unknown, max:number)=>typeof n==='number' && Number.isSafeInteger(n) && n>=0 && n<=max;
  if(!pixelCount(count,a.validPixelCount)||count===0||!pixelCount(p.changedPixelCount,count)||!pixelCount(p.regionCandidatePixelCount,count)||
    !Number.isSafeInteger(p.minRegionPixels)||p.minRegionPixels<1||p.minRegionPixels>frame||
    !finiteRange(diff.thresholdUsed,1,255)||!finiteRange(diff.ssimScore,0,1)||!finiteRange(p.rawSsim,0,1)||
    !finiteRange(diff.meanAbsDiff,0,255)||!finiteRange(diff.maxAbsDiff,0,255)||diff.meanAbsDiff>diff.maxAbsDiff+0.06||
    !finiteRange(diff.edgeDiffScore,0,1)||!finiteRange(p.comparedFramePercent,0,100)||!finiteRange(diff.changedPixelPercent,0,100)||
    Math.abs(p.comparedFramePercent-100*count/frame)>0.011||Math.abs(diff.changedPixelPercent-100*p.changedPixelCount/count)>0.011) return false;
  if(![p.rawLuminanceMae,p.correctedLuminanceMae,p.correctedLuminanceRmse,p.correctedLuminanceP95,p.meanChromaDelta,p.meanEdgeDelta].every(n=>finiteRange(n,0,255))||
    !finiteRange(p.meanSignedLuminanceDelta,-255,255)||p.correctedLuminanceRmse+0.02<p.correctedLuminanceMae||Math.abs(p.meanSignedLuminanceDelta)>p.correctedLuminanceMae+0.02) return false;
  if(!illum||!finiteRange(illum.estimatedOffset,-255,255)||!finiteRange(illum.appliedOffset,-MAX_OFFSET,MAX_OFFSET)||
    !pixelCount(illum.eligibleTileCount,16)||!pixelCount(illum.sampleCount,count)||!finiteRange(illum.agreementPercent,0,100))return false;
  const reliable=illum.eligibleTileCount>=MIN_TILES&&illum.agreementPercent>=MIN_AGREEMENT&&illum.sampleCount>=count*MIN_SAMPLE_FRACTION;
  const expected=!reliable?'unreliable':Math.abs(illum.estimatedOffset)>MAX_OFFSET?'out_of_range':Math.abs(illum.estimatedOffset)<2?'not_needed':'applied';
  return illum.status===expected&&illum.appliedOffset===(expected==='applied'?illum.estimatedOffset:0);
}
