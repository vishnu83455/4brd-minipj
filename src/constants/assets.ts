export const LOCAL_BLADE_ASSETS = {
  hptReference: '/src/assets/images/blade_hpt_reference_1796633386056.jpg',
  hptDefectNick: '/src/assets/images/blade_hpt_defect_nick_1796633388659.jpg',
  hpcReference: '/src/assets/images/blade_hpc_reference_1796633389054.jpg',
  fanReference: '/src/assets/images/blade_fan_reference_1796633388838.jpg',
} as const;

export interface ReferencePreset {
  id: string;
  label: string;
  section: 'hpt' | 'hpc' | 'fan' | 'lpc' | 'lpt' | 'combustor' | 'exhaust';
  imageUrl: string;
  partNumber: string;
  notes: string;
}

export const REFERENCE_IMAGE_LIBRARY: ReferencePreset[] = [
  {
    id: 'ref-hpt-stg1',
    label: 'HPT Stage 1 Blade — Nominal Reference (CMSX-4)',
    section: 'hpt',
    imageUrl: LOCAL_BLADE_ASSETS.hptReference,
    partNumber: 'PN-4BRD-HPT1-001',
    notes: 'Calibrated diffuse overhead lighting, fir-tree root left, 1.0x macro fixture.',
  },
  {
    id: 'ref-hpc-stg4',
    label: 'HPC Stage 4 Blade — Nominal Reference (Ti-6Al-4V)',
    section: 'hpc',
    imageUrl: LOCAL_BLADE_ASSETS.hpcReference,
    partNumber: 'PN-4BRD-HPC4-018',
    notes: 'Orthogonal bench fixture on 25 mm metrology grid.',
  },
  {
    id: 'ref-fan-stg1',
    label: 'Fan Stage 1 Wide-Chord Blade — Nominal Reference',
    section: 'fan',
    imageUrl: LOCAL_BLADE_ASSETS.fanReference,
    partNumber: 'PN-4BRD-FAN1-004',
    notes: 'Leading-edge titanium sheath reference profile.',
  },
];

export const OFFLINE_CALIBRATION_SAMPLES = [
  {
    id: 'sample-hpt-fod-nick',
    label: 'HPT Stage 1 — Leading-Edge FOD Nick & Tip Oxidation Sample',
    section: 'hpt' as const,
    imageUrl: LOCAL_BLADE_ASSETS.hptDefectNick,
    defectProfile: 'leading_edge_nick' as const,
    suggestedSerial: 'HPT1-B042',
    description: 'Field-returned HPT blade exhibiting leading-edge impact nick and localized tip oxidation.',
  },
  {
    id: 'sample-hpt-nominal',
    label: 'HPT Stage 1 — Nominal Serviceable Blade Sample',
    section: 'hpt' as const,
    imageUrl: LOCAL_BLADE_ASSETS.hptReference,
    defectProfile: 'nominal' as const,
    suggestedSerial: 'HPT1-B019',
    description: 'Clean post-overhaul HPT blade matching nominal baseline geometry.',
  },
  {
    id: 'sample-hpc-nominal',
    label: 'HPC Stage 4 — Nominal Airfoil Sample',
    section: 'hpc' as const,
    imageUrl: LOCAL_BLADE_ASSETS.hpcReference,
    defectProfile: 'nominal' as const,
    suggestedSerial: 'HPC4-B011',
    description: 'Nominal twisted titanium compressor blade on calibration grid.',
  },
  {
    id: 'sample-fan-nominal',
    label: 'Fan Stage 1 — Wide-Chord Sheath Sample',
    section: 'fan' as const,
    imageUrl: LOCAL_BLADE_ASSETS.fanReference,
    defectProfile: 'nominal' as const,
    suggestedSerial: 'FAN1-B008',
    description: 'Wide-chord titanium fan airfoil section under diffuse hangar lighting.',
  },
];
