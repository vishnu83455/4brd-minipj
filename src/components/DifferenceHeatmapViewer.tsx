import { useState } from 'react';
import { DELTA_PALETTE } from '../utils/differenceHeatmap';
import type { ArchivedDifferenceHeatmap, DifferenceAnalysisResult } from '../types';

const validPhoto=(url:string)=>/^\/(?:api\/uploads\/[a-f0-9-]+|src\/assets\/images\/[A-Za-z0-9_-]+)\.(?:jpg|jpeg|png|webp)$/i.test(url)||/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url);
const validHeatmap=(url:string)=>/^\/api\/uploads\/[a-f0-9-]+\.png$/.test(url)||/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(url);
const palette=DELTA_PALETTE.map(stop=>`rgb(${stop.rgb.join(',')}) ${100*stop.value/255}%`).join(', ');
type Mode='heatmap'|'reference'|'capture';

function HeatmapFrame({diff,heatmapUrl,originalUrl,mode,opacity}:{diff:DifferenceAnalysisResult;heatmapUrl:string;originalUrl:string;mode:Mode;opacity:number}){
  const [heatmapState,setHeatmapState]=useState<'loading'|'ready'|'failed'|'mismatch'>('loading');
  const [imageState,setImageState]=useState<'loading'|'ready'|'failed'|'mismatch'>('loading');
  const info=diff.preprocessing!,h=diff.heatmap!,a=diff.alignment!,w=h.width,height=h.height;
  const rect=mode==='capture'?info.captureContent:info.referenceContent;
  const original=mode==='capture'?info.captureOriginal:info.referenceOriginal;
  const overlay=mode!=='heatmap';
  const validMap=validHeatmap(heatmapUrl),validOriginal=validPhoto(originalUrl);
  const transform=mode==='capture'?`translate(${100*a.shiftX/w}%, ${100*a.shiftY/height}%) rotate(${a.rotationDegrees}deg)`:undefined;
  const clipPath=overlay?`inset(${100*rect.y/height}% ${100*(w-rect.x-rect.width)/w}% ${100*(height-rect.y-rect.height)/height}% ${100*rect.x/w}%)`:undefined;
  const ready=heatmapState==='ready'&&(!overlay||imageState==='ready');
  return <div className="space-y-1.5">
    <div className="relative w-full overflow-hidden border border-[#223047]" style={{aspectRatio:`${w}/${height}`,backgroundColor:'#080d16',backgroundImage:'repeating-conic-gradient(#142033 0% 25%, #080d16 0% 50%)',backgroundSize:'16px 16px'}}>
      {overlay&&validOriginal&&imageState!=='failed'&&<img src={originalUrl} alt={mode==='capture'?'Original capture in processing coordinates':'Original reference in processing coordinates'} referrerPolicy="no-referrer" className="absolute object-fill" style={{left:100*rect.x/w+'%',top:100*rect.y/height+'%',width:100*rect.width/w+'%',height:100*rect.height/height+'%',opacity:imageState==='ready'?1:0}} onLoad={e=>setImageState(e.currentTarget.naturalWidth===original.width&&e.currentTarget.naturalHeight===original.height?'ready':'mismatch')} onError={()=>setImageState('failed')} />}
      {validMap&&heatmapState!=='failed'&&<div className="pointer-events-none absolute inset-0" style={{clipPath}}><img src={heatmapUrl} alt="Composite difference intensity heatmap" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full object-fill" style={{opacity:ready?(overlay?opacity/100:1):0,transform,transformOrigin:'center center',imageRendering:'pixelated'}} onLoad={e=>setHeatmapState(e.currentTarget.naturalWidth===w&&e.currentTarget.naturalHeight===height?'ready':'mismatch')} onError={()=>setHeatmapState('failed')} /></div>}
      {!ready&&<div className="absolute inset-0 flex items-center justify-center p-3 text-center text-xs text-amber-200" role="status">{!validMap||heatmapState==='failed'||heatmapState==='mismatch'?'Heatmap unavailable or dimensions do not match.':overlay&&(!validOriginal||imageState==='failed'||imageState==='mismatch')?'Original image unavailable or dimensions differ; overlay withheld.':'Loading visible evidence…'}</div>}
    </div>
    <p className="text-[11px] text-slate-400">{mode==='capture'?'Heatmap projected to the original capture using the recorded rigid transform.':mode==='reference'?'Heatmap aligned with the reference processing frame.':'Unobserved areas are transparent (checkerboard), not zero-difference pixels.'}</p>
  </div>;
}

export function DifferenceHeatmapViewer({diff,heatmapUrl,referenceUrl,captureUrl,archived}:{diff:DifferenceAnalysisResult;heatmapUrl:string;referenceUrl:string;captureUrl:string;archived?:ArchivedDifferenceHeatmap}){
  const [mode,setMode]=useState<Mode>('capture');
  const [opacity,setOpacity]=useState(65);
  const h=diff.heatmap;
  if(!h||!diff.preprocessing||!diff.alignment)return <p className="text-xs text-slate-400">Fixed-scale heatmap metadata is not available for this legacy comparison.</p>;
  const originalUrl=mode==='capture'?captureUrl:referenceUrl;
  const archiveMatches=!archived||(archived.imageUrl===heatmapUrl&&archived.profile===h.profile&&archived.width===h.width&&archived.height===h.height);
  return <section className="space-y-3 border border-[#223047] bg-[#0b1220] p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-slate-100">Difference heatmap</h3><span className="text-slate-400">{archived?'Archived derivative PNG':'Live derived preview'} · {h.width} × {h.height} px</span></div>
    <div className="flex flex-wrap gap-1.5">{(['heatmap','reference','capture'] as const).map(value=><button key={value} type="button" aria-pressed={mode===value} onClick={()=>setMode(value)} className={`border px-2.5 py-1.5 ${mode===value?'border-sky-500 text-sky-200':'border-[#354663] text-slate-300'}`}>{value==='heatmap'?'Heatmap only':value==='reference'?'Reference overlay':'Capture overlay'}</button>)}</div>
    {mode!=='heatmap'&&<label className="flex flex-wrap items-center gap-2 text-slate-300">Overlay opacity <input type="range" min={0} max={100} step={5} value={opacity} onChange={e=>setOpacity(Number(e.target.value))} className="w-32 accent-sky-500"/><span className="font-mono">{opacity}%</span></label>}
    {archiveMatches?<HeatmapFrame key={mode+':'+heatmapUrl.slice(-96)+':'+originalUrl.slice(-96)} diff={diff} heatmapUrl={heatmapUrl} originalUrl={originalUrl} mode={mode} opacity={opacity}/>:<p role="alert" className="text-amber-300">Archive heatmap metadata does not match this comparison.</p>}
    <div className="space-y-1.5">
      <div className="relative h-3 rounded-sm" style={{background:`linear-gradient(to right, ${palette})`}}><span className="absolute -top-1 -bottom-1 w-0.5 bg-white shadow" style={{left:100*diff.thresholdUsed/255+'%'}} title={`Recorded threshold ${diff.thresholdUsed}`}/></div>
      <div className="flex justify-between font-mono text-[10px] text-slate-300">{DELTA_PALETTE.map(stop=><span key={stop.value}>{stop.value}</span>)}</div>
      <p className="text-slate-400">Composite visual delta (0–255). White marker: threshold {diff.thresholdUsed}. Colour indicates intensity, not defect type or physical severity.</p>
      <div className="grid grid-cols-2 gap-1 text-[11px] font-mono text-slate-300">{h.bins.map((count,i)=><span key={i}>{i*64}–{i===3?255:(i+1)*64-1}: {count.toLocaleString()} px</span>)}</div>
      <p className="text-slate-400">{h.validPixelCount.toLocaleString()} compared pixels · {h.maskedPixelCount.toLocaleString()} excluded. Direct pixel differences are shown; region extraction and silhouette detection use separate rules.</p>
    </div>
    {archived&&<details className="text-slate-400"><summary className="cursor-pointer">Archived PNG details</summary><p className="mt-1 break-all font-mono">SHA-256: {archived.sha256}</p><p>{(archived.byteLength/1024).toFixed(1)} KiB · {new Date(archived.archivedAt).toLocaleString()}</p><p>Checksum identifies the stored derivative; it does not independently verify pixel analysis.</p></details>}
  </section>;
}
