import { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { computeComponentCoverage, type BladeSlotState } from '../utils/coverageMath';
import type { ComponentRecord, InspectionRecord } from '../types';

interface CoverageMapWorkspaceProps {
  components: ComponentRecord[];
  inspections: InspectionRecord[];
  onInspectBlade: (componentId: number, bladeIndex: number) => void;
  onOpenInspectionDiff: (inspectionId: number) => void;
}

function slotColors(state: BladeSlotState['state']): { fill: string; stroke: string; text: string; label: string } {
  switch (state) {
    case 'approved':
      return { fill: '#10b981', stroke: '#34d399', text: 'text-emerald-400', label: 'Approved' };
    case 'rejected':
      return { fill: '#ef4444', stroke: '#f87171', text: 'text-rose-400', label: 'Rejected' };
    case 'hold':
    case 'indication':
      return { fill: '#f59e0b', stroke: '#fbbf24', text: 'text-amber-400', label: 'Indication / Hold' };
    case 'pending_review':
      return { fill: '#0ea5e9', stroke: '#38bdf8', text: 'text-sky-400', label: 'Pending Review' };
    case 'uninspected':
    default:
      return { fill: '#1e293b', stroke: '#334866', text: 'text-slate-400', label: 'Uninspected' };
  }
}

export function CoverageMapWorkspace({
  components,
  inspections,
  onInspectBlade,
  onOpenInspectionDiff,
}: CoverageMapWorkspaceProps) {
  const defaultComp = components.find((c) => c.section === 'hpt') ?? components[0];
  const [selectedComponentId, setSelectedComponentId] = useState<number>(defaultComp?.id ?? 1);
  const [activeBladeIndex, setActiveBladeIndex] = useState<number>(7);

  const selectedComponent = components.find((c) => c.id === selectedComponentId) ?? defaultComp;

  const coverage = useMemo(() => {
    if (!selectedComponent) return null;
    return computeComponentCoverage(selectedComponent, inspections);
  }, [selectedComponent, inspections]);

  const activeSlot = coverage?.slots.find((s) => s.bladeIndex === activeBladeIndex) ?? coverage?.slots[0] ?? null;

  if (!coverage || !selectedComponent) {
    return (
      <div className="border border-[#223047] bg-[#0f1724] p-6 text-xs text-slate-400">
        No registered engine components found.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#223047] pb-3.5">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-100">
            Inspection Coverage Map
          </h1>
          <p className="text-xs text-slate-400">
            Circumferential rotor blade inspection tracking derived directly from local SQLite records
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="coverage-comp-select" className="text-xs text-slate-400">
            Assembly Stage:
          </label>
          <select
            id="coverage-comp-select"
            value={selectedComponent.id}
            onChange={(e) => {
              setSelectedComponentId(Number(e.target.value));
              setActiveBladeIndex(1);
            }}
            className="border border-[#223047] bg-[#0f1724] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          >
            {components.map((c) => (
              <option key={c.id} value={c.id}>
                {c.engineSerial} · {c.name} ({c.bladeCount} blades)
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Stage Coverage Summary Bar */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="border border-[#223047] bg-[#0f1724] p-3.5">
          <div className="text-xs text-slate-400">Stage Coverage</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-sky-300">
            {coverage.coveragePercent}%
          </div>
          <div className="font-mono text-[11px] text-slate-400">
            {coverage.inspectedBlades} of {coverage.totalBlades} slots captured
          </div>
        </div>
        <div className="border border-[#223047] bg-[#0f1724] p-3.5">
          <div className="text-xs text-slate-400">Certified Approved</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-emerald-400">
            {coverage.approvedBlades}
          </div>
          <div className="font-mono text-[11px] text-slate-400">Cleared within limits</div>
        </div>
        <div className="border border-[#223047] bg-[#0f1724] p-3.5">
          <div className="text-xs text-slate-400">Flagged Indications / Hold</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-amber-400">
            {coverage.indicationBlades}
          </div>
          <div className="font-mono text-[11px] text-slate-400">Requires inspector review</div>
        </div>
        <div className="border border-[#223047] bg-[#0f1724] p-3.5">
          <div className="text-xs text-slate-400">Remaining Uninspected</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-200">
            {coverage.totalBlades - coverage.inspectedBlades}
          </div>
          <div className="font-mono text-[11px] text-slate-400">Click slot to inspect</div>
        </div>
      </div>

      {/* Polar Rotor Wheel + Blade Grid Matrix + Selected Slot Detail */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Circumferential Polar Rotor Wheel */}
        <section className="flex flex-col items-center border border-[#223047] bg-[#0f1724] p-4 xl:col-span-5">
          <div className="mb-2 flex w-full items-center justify-between text-xs">
            <span className="font-semibold text-slate-100">Polar Rotor Wheel (360° Index)</span>
            <span className="font-mono text-[11px] text-slate-400">{selectedComponent.componentCode}</span>
          </div>

          <svg viewBox="0 0 320 320" className="h-72 w-72 select-none">
            <circle cx="160" cy="160" r="134" fill="none" stroke="#1e2d44" strokeWidth="1" />
            <circle cx="160" cy="160" r="78" fill="#09101d" stroke="#223047" strokeWidth="1.5" />
            {coverage.slots.map((slot) => {
              const rad = ((slot.angleDeg - 90) * Math.PI) / 180;
              const innerR = 82;
              const outerR = 128;
              const x1 = 160 + Math.cos(rad) * innerR;
              const y1 = 160 + Math.sin(rad) * innerR;
              const x2 = 160 + Math.cos(rad) * outerR;
              const y2 = 160 + Math.sin(rad) * outerR;
              const colors = slotColors(slot.state);
              const isSelected = activeSlot?.bladeIndex === slot.bladeIndex;
              return (
                <g
                  key={slot.bladeIndex}
                  onClick={() => setActiveBladeIndex(slot.bladeIndex)}
                  className="cursor-pointer"
                >
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={isSelected ? '#38bdf8' : colors.fill}
                    strokeWidth={isSelected ? 7 : 4.5}
                    strokeLinecap="butt"
                  />
                </g>
              );
            })}
            <text x="160" y="152" textAnchor="middle" fill="#e2e8f0" fontSize="18" fontFamily="monospace" fontWeight="700">
              {coverage.coveragePercent}%
            </text>
            <text x="160" y="172" textAnchor="middle" fill="#94a3b8" fontSize="10" fontFamily="monospace">
              {coverage.inspectedBlades}/{coverage.totalBlades} BLADES
            </text>
          </svg>

          <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 font-mono text-[11px]">
            <span className="text-emerald-400">■ Approved</span>
            <span className="text-amber-400">■ Indication / Hold</span>
            <span className="text-sky-400">■ Pending Review</span>
            <span className="text-slate-400">■ Uninspected</span>
          </div>
        </section>

        {/* Slot Grid & Selected Blade Details */}
        <section className="flex flex-col border border-[#223047] bg-[#0f1724] p-4 xl:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-100">
              Sequential Blade Slot Matrix (Slots 1–{coverage.totalBlades})
            </h2>
            <span className="font-mono text-[11px] text-slate-400">
              Selected: Blade #{activeSlot?.bladeIndex} ({activeSlot?.angleDeg.toFixed(1)}°)
            </span>
          </div>

          <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8 md:grid-cols-10">
            {coverage.slots.map((slot) => {
              const isSelected = activeSlot?.bladeIndex === slot.bladeIndex;
              const style =
                slot.state === 'approved'
                  ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                  : slot.state === 'rejected'
                    ? 'border-rose-500/60 bg-rose-500/15 text-rose-300'
                    : slot.state === 'hold' || slot.state === 'indication'
                      ? 'border-amber-500/70 bg-amber-500/20 text-amber-300'
                      : slot.state === 'pending_review'
                        ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                        : 'border-[#223047] bg-[#0b1220] text-slate-400 hover:border-slate-500';
              return (
                <button
                  key={slot.bladeIndex}
                  type="button"
                  onClick={() => setActiveBladeIndex(slot.bladeIndex)}
                  className={`border py-2 text-center font-mono text-xs transition-colors ${style} ${
                    isSelected ? 'ring-2 ring-sky-400' : ''
                  }`}
                >
                  {String(slot.bladeIndex).padStart(2, '0')}
                </button>
              );
            })}
          </div>

          {/* Selected Blade Slot Detail */}
          {activeSlot && (
            <div className="mt-4 border border-[#223047] bg-[#0b1220] p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1b293f] pb-2.5">
                <div>
                  <div className="font-mono text-sm font-semibold text-slate-100">
                    Blade Slot #{activeSlot.bladeIndex} · Angular Position {activeSlot.angleDeg.toFixed(1)}°
                  </div>
                  <div className={`font-mono text-[11px] ${slotColors(activeSlot.state).text}`}>
                    Status: {slotColors(activeSlot.state).label}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {activeSlot.latestInspection && (
                    <button
                      type="button"
                      onClick={() => onOpenInspectionDiff(activeSlot.latestInspection!.id)}
                      className="border border-[#223047] bg-[#151f30] px-3 py-1.5 text-xs text-slate-200 hover:border-sky-500/60"
                    >
                      View Difference Analysis
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onInspectBlade(selectedComponent.id, activeSlot.bladeIndex)}
                    className="flex items-center gap-1.5 border border-sky-500 bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
                  >
                    Inspect Blade #{activeSlot.bladeIndex}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {activeSlot.latestInspection ? (
                <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-[11px] sm:grid-cols-4">
                  <div>
                    <span className="block text-slate-400">Record Code</span>
                    <span className="text-sky-300">{activeSlot.latestInspection.recordCode}</span>
                  </div>
                  <div>
                    <span className="block text-slate-400">Serial Number</span>
                    <span className="text-slate-200">{activeSlot.latestInspection.serialNumber}</span>
                  </div>
                  <div>
                    <span className="block text-slate-400">Indications</span>
                    <span className={activeSlot.indicationsCount > 0 ? 'text-amber-400' : 'text-emerald-400'}>
                      {activeSlot.indicationsCount}
                    </span>
                  </div>
                  <div>
                    <span className="block text-slate-400">Captured Date</span>
                    <span className="text-slate-200">{activeSlot.latestInspection.createdAt.slice(0, 10)}</span>
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-slate-400">
                  No optical or geometric evidence recorded for blade slot #{activeSlot.bladeIndex} yet.
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
