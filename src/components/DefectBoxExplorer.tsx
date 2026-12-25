import { useState } from 'react';
import type { DetectedIndication, DifferenceAnalysisResult, OriginalImageBox, RegionKind } from '../types';
const KIND_COLORS:Record<RegionKind,string>={missing_material:'#fb7185',added_material:'#c084fc',surface_change:'#fbbf24',unclassified_change:'#38bdf8'};
const KIND_LABELS:Record<RegionKind,string>={missing_material:'Missing material',added_material:'Added/displaced material',surface_change:'Surface change',unclassified_change:'Unclassified change'};
const localImage=(url:string)=>/^\/(?:api\/uploads\/[a-f0-9-]+|src\/assets\/images\/[A-Za-z0-9_-]+)\.(?:jpg|jpeg|png|webp)$/i.test(url)||/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url);
const color=(ind:DetectedIndication)=>KIND_COLORS[ind.regionKind??'unclassified_change'];

function MappedImage({url,frame,indications,selected,onSelect,show,original}:{url:string;frame:'reference'|'capture';indications:DetectedIndication[];selected:string|null;onSelect:(id:string)=>void;show:boolean;original:{width:number;height:number}}){
  const [state,setState]=useState<'loading'|'ready'|'mismatch'|'failed'>('loading');
  if(!localImage(url))return <p className="text-xs text-amber-300">Invalid local image reference.</p>;
  return <div className="space-y-1">
    <div className="relative overflow-hidden border border-[#223047] bg-[#080d16]">
      {state==='failed'?<p role="status" className="p-4 text-xs text-amber-300">Image unavailable.</p>:<img src={url} alt={frame==='capture'?'Original inspection image':'Original reference image'} className="block h-auto w-full" referrerPolicy="no-referrer" onLoad={e=>setState(e.currentTarget.naturalWidth===original.width&&e.currentTarget.naturalHeight===original.height?'ready':'mismatch')} onError={()=>setState('failed')} />}
      {show&&state==='ready'&&<svg className="absolute inset-0 h-full w-full" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
        {indications.map(ind=>{
          const geometry=ind.mappedBox?.[frame];if(!geometry)return null;
          const active=selected===ind.id;
          return <polygon key={ind.id} points={geometry.polygon.map(p=>`${p.x*1000},${p.y*1000}`).join(' ')} fill={color(ind)} fillOpacity={active?0.2:0.07} stroke={active?'#f8fafc':color(ind)} strokeWidth={active?2.5:1.5} strokeDasharray={geometry.clipped?'5 3':undefined} vectorEffect="non-scaling-stroke" className="cursor-pointer" onClick={()=>onSelect(ind.id)}><title>{ind.id} · {KIND_LABELS[ind.regionKind??'unclassified_change']}</title></polygon>;
        })}
      </svg>}
      {show&&state==='ready'&&indications.filter(ind=>ind.id===selected&&ind.mappedBox).map(ind=><span key={ind.id} className="pointer-events-none absolute bg-[#080d16]/95 px-1 font-mono text-[10px] font-semibold text-white" style={{left:Math.min(85,100*ind.mappedBox![frame].normalizedBounds.x)+'%',top:Math.max(0,100*ind.mappedBox![frame].normalizedBounds.y-4)+'%'}}>{ind.id}</span>)}
    </div>
    {state==='mismatch'&&<p role="alert" className="text-xs text-amber-300">Image dimensions differ from the recorded frame. Overlays withheld.</p>}
    {state==='loading'&&<p className="text-xs text-slate-400">Loading original image…</p>}
  </div>;
}

function BoxCoordinates({label,geometry}:{label:string;geometry:OriginalImageBox}){
  const b=geometry.pixelBounds;
  return <div className="space-y-1">
    <p className="font-medium text-slate-200">{label}</p>
    <p className="font-mono text-slate-400">X {b.x} · Y {b.y} · W {b.width} · H {b.height} px</p>
    {geometry.clipped&&<p className="text-amber-300">Projection clipped at image boundary.</p>}
  </div>;
}

export function DefectBoxExplorer({diff,referenceUrl,captureUrl}:{diff:DifferenceAnalysisResult;referenceUrl:string;captureUrl:string}){
  const [frame,setFrame]=useState<'capture'|'reference'>('capture');
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [show,setShow]=useState(true);
  const info=diff.preprocessing;
  if(diff.boxProfile!=='mapped-boxes-v1'||!info)return <p className="text-xs text-slate-400">Original-image box geometry was not recorded for this comparison.</p>;
  const indications=diff.indications.filter(ind=>ind.mappedBox);
  const selected=indications.find(ind=>ind.id===selectedId)??indications[0]??null;
  const original=frame==='capture'?info.captureOriginal:info.referenceOriginal,url=frame==='capture'?captureUrl:referenceUrl;
  const box=selected?.mappedBox;
  return <section className="space-y-3 border border-[#223047] bg-[#0b1220] p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-slate-100">Mapped defect boxes · {indications.length} displayed</h3>
      <label className="flex items-center gap-1.5 text-slate-300"><input type="checkbox" checked={show} onChange={e=>setShow(e.target.checked)} className="accent-sky-500" /> Show boxes</label>
    </div>
    <div className="flex flex-wrap gap-1">
      {(['capture','reference'] as const).map(value=><button type="button" key={value} aria-pressed={frame===value} onClick={()=>setFrame(value)} className={`border px-2.5 py-1.5 ${frame===value?'border-sky-500 text-sky-200':'border-[#354663] text-slate-300'}`}>{value==='capture'?'Original capture':'Original reference'}</button>)}
    </div>
    <MappedImage key={frame+':'+url.slice(-96)} url={url} frame={frame} original={original} indications={indications} selected={selected?.id??null} onSelect={setSelectedId} show={show} />
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-slate-300">{(Object.keys(KIND_LABELS) as RegionKind[]).map(kind=><span key={kind} className="flex items-center gap-1"><span className="h-2.5 w-2.5 border" style={{borderColor:KIND_COLORS[kind],backgroundColor:KIND_COLORS[kind]+'35'}} />{KIND_LABELS[kind]}</span>)}</div>
    {indications.length>0?<div className="space-y-2">
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">{indications.map(ind=><button key={ind.id} type="button" aria-pressed={selected?.id===ind.id} onClick={()=>setSelectedId(ind.id)} className={`border p-2 text-left ${selected?.id===ind.id?'border-slate-200 bg-[#151f30]':'border-[#223047] text-slate-300'}`}><span className="block font-mono font-semibold" style={{color:color(ind)}}>{ind.id}</span><span className="block text-[10px]">{KIND_LABELS[ind.regionKind??'unclassified_change']} · {ind.pixelCount} px</span></button>)}</div>
      {selected&&box&&<div className="space-y-2 border border-[#354663] p-2.5">
        <p className="font-semibold" style={{color:color(selected)}}>{selected.id} · {selected.morphology}</p>
        <p className="text-slate-300">{selected.pixelCount.toLocaleString()} candidate pixels · {selected.imageAreaPercent??'—'}% of compared area · mean/peak delta {selected.meanDelta}/{selected.peakDelta}</p>
        <p className="font-mono text-slate-400">Processing box: X {box.processingBounds.x} · Y {box.processingBounds.y} · W {box.processingBounds.width} · H {box.processingBounds.height} px</p>
        <BoxCoordinates label="Original reference bounds" geometry={box.reference}/><BoxCoordinates label="Original capture bounds" geometry={box.capture}/>
        {selected.touchesReferenceBoundary&&<p className="text-amber-300">Candidate touches the reference boundary.</p>}
      </div>}
    </div>:<p className="text-slate-400">No reportable boxes for these settings. This does not establish absence of damage.</p>}
    <p className="text-slate-400">Boxes are projected from detected image regions; they are not exact damage contours or calibrated physical measurements. IDs identify regions within this comparison and can change after recomputation.</p>
  </section>;
}
