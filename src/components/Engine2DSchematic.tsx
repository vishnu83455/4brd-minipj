import type { ComponentRecord, EngineSectionId } from '../types';

interface Engine2DSchematicProps {
  selectedSection: EngineSectionId;
  onSelectSection: (section: EngineSectionId) => void;
  components: ComponentRecord[];
}

interface SchematicZone {
  id: EngineSectionId;
  code: string;
  label: string;
  x: number;
  width: number;
  topY: number;
  bottomY: number;
}

const SCHEMATIC_ZONES: SchematicZone[] = [
  { id: 'fan', code: 'FAN', label: 'Fan Stage 1', x: 52, width: 72, topY: 32, bottomY: 228 },
  { id: 'lpc', code: 'LPC', label: 'LP Compressor', x: 130, width: 76, topY: 56, bottomY: 204 },
  { id: 'hpc', code: 'HPC', label: 'HP Compressor', x: 212, width: 96, topY: 68, bottomY: 192 },
  { id: 'combustor', code: 'CMB', label: 'Combustor', x: 314, width: 82, topY: 64, bottomY: 196 },
  { id: 'hpt', code: 'HPT', label: 'HP Turbine', x: 402, width: 66, topY: 66, bottomY: 194 },
  { id: 'lpt', code: 'LPT', label: 'LP Turbine', x: 474, width: 82, topY: 58, bottomY: 202 },
  { id: 'exhaust', code: 'EXH', label: 'Exhaust Nozzle', x: 562, width: 88, topY: 72, bottomY: 188 },
];

export function Engine2DSchematic({
  selectedSection,
  onSelectSection,
  components,
}: Engine2DSchematicProps) {
  const getSectionIndications = (id: EngineSectionId) =>
    components
      .filter((c) => c.section === id)
      .reduce((acc, c) => acc + (c.indicationCount ?? 0), 0);

  return (
    <div className="flex flex-col border border-[#223047] bg-[#0f1724]">
      <div className="flex items-center justify-between border-b border-[#223047] px-3.5 py-2">
        <div>
          <h3 className="text-xs font-semibold text-slate-100">
            2D Longitudinal Cross-Section Schematic
          </h3>
          <p className="text-[11px] text-slate-400">
            Synchronized with 3D model · Select any module to inspect
          </p>
        </div>
        <span className="font-mono text-[11px] text-slate-400">AXIS: X-LONGITUDINAL</span>
      </div>

      <div className="bg-tech-grid-fine p-3">
        <svg
          viewBox="0 0 680 264"
          className="h-auto w-full select-none"
          role="img"
          aria-label="2D Aero-Engine Cross-Section Schematic"
        >
          {/* Centerline datum */}
          <line
            x1="20"
            y1="130"
            x2="664"
            y2="130"
            stroke="#334155"
            strokeDasharray="6 4"
            strokeWidth="1"
          />

          {/* Outer nacelle & core contour */}
          <path
            d="M 46 28 L 220 34 L 220 58 L 560 56 L 652 72 M 46 232 L 220 226 L 220 202 L 560 204 L 652 188"
            fill="none"
            stroke="#3b4f6b"
            strokeWidth="1.5"
          />

          {/* Spinner nose */}
          <polygon points="24,130 52,102 52,158" fill="#1e293b" stroke="#475569" strokeWidth="1.2" />

          {/* Interactive component zones */}
          {SCHEMATIC_ZONES.map((zone) => {
            const isSelected = selectedSection === zone.id;
            const indications = getSectionIndications(zone.id);
            const fill = isSelected
              ? 'rgba(14, 165, 233, 0.24)'
              : indications > 0
                ? 'rgba(245, 158, 11, 0.14)'
                : 'rgba(30, 41, 59, 0.65)';
            const stroke = isSelected
              ? '#38bdf8'
              : indications > 0
                ? '#f59e0b'
                : '#334866';

            return (
              <g
                key={zone.id}
                onClick={() => onSelectSection(zone.id)}
                className="cursor-pointer"
              >
                <rect
                  x={zone.x}
                  y={zone.topY}
                  width={zone.width}
                  height={zone.bottomY - zone.topY}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={isSelected ? 2 : 1.2}
                />
                {/* Internal rotor/blade hatch marks */}
                <line
                  x1={zone.x + zone.width * 0.35}
                  y1={zone.topY + 6}
                  x2={zone.x + zone.width * 0.35}
                  y2={zone.bottomY - 6}
                  stroke={stroke}
                  strokeOpacity={0.45}
                  strokeWidth="1"
                />
                <line
                  x1={zone.x + zone.width * 0.68}
                  y1={zone.topY + 6}
                  x2={zone.x + zone.width * 0.68}
                  y2={zone.bottomY - 6}
                  stroke={stroke}
                  strokeOpacity={0.45}
                  strokeWidth="1"
                />
                <text
                  x={zone.x + zone.width / 2}
                  y={zone.topY - 8}
                  textAnchor="middle"
                  fill={isSelected ? '#38bdf8' : '#cbd5e1'}
                  fontSize="10.5"
                  fontFamily="monospace"
                  fontWeight={isSelected ? '700' : '500'}
                >
                  {zone.code}
                </text>
                <text
                  x={zone.x + zone.width / 2}
                  y={zone.bottomY + 15}
                  textAnchor="middle"
                  fill={indications > 0 ? '#fbbf24' : '#94a3b8'}
                  fontSize="9.5"
                  fontFamily="monospace"
                >
                  {indications > 0 ? `${indications} IND` : 'NOM'}
                </text>
              </g>
            );
          })}

          {/* Exhaust center cone */}
          <polygon points="562,108 650,130 562,152" fill="#1e293b" stroke="#475569" strokeWidth="1.2" />
        </svg>

        {/* Accessible button strip mirrored to the SVG zones for keyboard & assistive access */}
        <div className="mt-2 grid grid-cols-7 gap-1.5">
          {SCHEMATIC_ZONES.map((zone) => {
            const active = selectedSection === zone.id;
            return (
              <button
                key={zone.id}
                type="button"
                onClick={() => onSelectSection(zone.id)}
                className={`border px-2 py-1.5 text-center font-mono text-[11px] transition-colors ${
                  active
                    ? 'border-sky-400 bg-sky-500/20 font-semibold text-sky-200'
                    : 'border-[#223047] bg-[#151f30] text-slate-300 hover:border-sky-500/50 hover:text-white'
                }`}
              >
                {zone.code}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
