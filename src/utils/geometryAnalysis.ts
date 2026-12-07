import type { GeometryDeviationSummary } from '../types';

export interface AirfoilPointSample {
  x: number;
  y: number;
  z: number;
  nominalX: number;
  nominalY: number;
  nominalZ: number;
  deviationMm: number;
  uSpan: number;
  vChord: number;
}

export interface PointCloudComparison {
  points: AirfoilPointSample[];
  summary: GeometryDeviationSummary;
}

export type DefectProfileType = 'nominal' | 'leading_edge_nick' | 'tip_curl' | 'thermal_warp';

/**
 * Generates a deterministic 3D twisted aerospace airfoil point cloud (nominal vs scanned)
 * and computes signed point-to-nominal geometric deviation metrics in millimeters.
 */
export function generateBladePointCloudComparison(
  defectProfile: DefectProfileType = 'leading_edge_nick',
  toleranceMm: number = 0.15,
  spanSteps: number = 45,
  chordSteps: number = 20
): PointCloudComparison {
  const points: AirfoilPointSample[] = [];
  const bladeLength = 4.2; // normalized scene units (1 unit = 25 mm)
  const chordBase = 1.65;

  let sumSqDev = 0;
  let maxPositiveMm = 0;
  let maxNegativeMm = 0;
  let outOfToleranceCount = 0;

  for (let si = 0; si < spanSteps; si++) {
    const u = si / (spanSteps - 1); // 0 = root, 1 = tip
    const chord = chordBase * (1 - 0.18 * u);
    const twistAngle = -0.35 + u * 0.58; // aerodynamic twist from root to tip
    const cosT = Math.cos(twistAngle);
    const sinT = Math.sin(twistAngle);

    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? 1 : -1; // suction vs pressure side
      for (let ci = 0; ci < chordSteps; ci++) {
        const v = ci / (chordSteps - 1); // 0 = leading edge, 1 = trailing edge
        const localX = (v - 0.5) * chord;

        // NACA-inspired camber + thickness profile
        const camber = 0.24 * Math.sin(Math.PI * v) * (1 - 0.15 * u);
        const thickness =
          0.18 *
          (0.2969 * Math.sqrt(Math.max(0.0001, v)) -
            0.126 * v -
            0.3516 * v * v +
            0.2843 * v * v * v -
            0.1015 * v * v * v * v) *
          4.2;

        const localZ = camber + sign * thickness;

        // Rotate chord cross-section by spanwise twist
        const rotX = localX * cosT - localZ * sinT;
        const rotZ = localX * sinT + localZ * cosT;
        const nominalX = (u - 0.5) * bladeLength;
        const nominalY = rotX;
        const nominalZ = rotZ;

        // Deterministic micro-measurement noise (±0.025 mm)
        const deterministicJitter =
          Math.sin(si * 12.9898 + ci * 78.233 + side * 41.1) * 0.024;
        let deviationMm = deterministicJitter;

        if (defectProfile === 'leading_edge_nick') {
          // Sharp localized leading-edge FOD recess at mid-span (u ~ 0.56, v < 0.18)
          const du = (u - 0.56) / 0.085;
          const dv = v / 0.13;
          const distSq = du * du + dv * dv;
          if (distSq < 2.2) {
            deviationMm -= 0.61 * Math.exp(-distSq * 1.45);
          }
          // Subtle thermal bow near tip trailing zone
          if (u > 0.78 && v > 0.45) {
            const tipFactor = ((u - 0.78) / 0.22) * ((v - 0.45) / 0.55);
            deviationMm += 0.14 * tipFactor;
          }
        } else if (defectProfile === 'tip_curl') {
          if (u > 0.8) {
            const tipFactor = (u - 0.8) / 0.2;
            deviationMm += 0.48 * tipFactor * tipFactor * (1 - v * 0.4);
          }
        } else if (defectProfile === 'thermal_warp') {
          const midSpan = Math.sin(Math.PI * u);
          deviationMm += 0.34 * midSpan * Math.sin(Math.PI * (v - 0.25));
        }

        const displacedScale = deviationMm / 25; // convert mm to scene units
        const x = nominalX;
        const y = nominalY + (v < 0.15 ? displacedScale * 0.8 : 0);
        const z = nominalZ + sign * displacedScale;

        sumSqDev += deviationMm * deviationMm;
        if (deviationMm > maxPositiveMm) maxPositiveMm = deviationMm;
        if (deviationMm < maxNegativeMm) maxNegativeMm = deviationMm;
        if (Math.abs(deviationMm) > toleranceMm) outOfToleranceCount++;

        points.push({
          x,
          y,
          z,
          nominalX,
          nominalY,
          nominalZ,
          deviationMm: Number(deviationMm.toFixed(4)),
          uSpan: u,
          vChord: v,
        });
      }
    }
  }

  const pointCount = points.length;
  const rmsDeviationMm = Math.sqrt(sumSqDev / Math.max(1, pointCount));
  const maxAbsDeviationMm = Math.max(Math.abs(maxPositiveMm), Math.abs(maxNegativeMm));
  const outOfTolerancePercent = (outOfToleranceCount / Math.max(1, pointCount)) * 100;

  let profileNote = `Airfoil profile conforms to nominal 3D tolerance envelope (±${toleranceMm.toFixed(2)} mm).`;
  if (outOfToleranceCount > 0) {
    if (defectProfile === 'leading_edge_nick') {
      profileNote = `Localized leading-edge material recess (${maxNegativeMm.toFixed(3)} mm) exceeds ±${toleranceMm.toFixed(2)} mm limit.`;
    } else if (defectProfile === 'tip_curl') {
      profileNote = `Tip curl deflection (+${maxPositiveMm.toFixed(3)} mm) exceeds ±${toleranceMm.toFixed(2)} mm limit.`;
    } else if (defectProfile === 'thermal_warp') {
      profileNote = `Mid-span thermal camber distortion (${maxAbsDeviationMm.toFixed(3)} mm) exceeds ±${toleranceMm.toFixed(2)} mm limit.`;
    }
  }

  return {
    points,
    summary: {
      pointCount,
      toleranceMm,
      rmsDeviationMm: Number(rmsDeviationMm.toFixed(3)),
      maxPositiveMm: Number(maxPositiveMm.toFixed(3)),
      maxNegativeMm: Number(maxNegativeMm.toFixed(3)),
      maxAbsDeviationMm: Number(maxAbsDeviationMm.toFixed(3)),
      outOfTolerancePercent: Number(outOfTolerancePercent.toFixed(2)),
      profileNote,
      defectProfile,
    },
  };
}

/**
 * Maps signed geometric deviation in mm to RGB (0..1) for Three.js point cloud rendering.
 * Negative recess -> cobalt/blue, Nominal -> emerald/cyan, Positive warp -> amber/crimson.
 */
export function deviationMmToRgb(deviationMm: number, toleranceMm: number = 0.15): [number, number, number] {
  const ratio = Math.max(-3, Math.min(3, deviationMm / Math.max(0.01, toleranceMm)));
  if (Math.abs(ratio) <= 0.75) {
    return [0.18, 0.78, 0.68]; // Nominal teal/emerald
  }
  if (ratio < -0.75) {
    const k = Math.min(1, (-ratio - 0.75) / 2.25);
    return [0.15 - 0.05 * k, 0.52 - 0.35 * k, 0.96]; // Deep recess cobalt/blue-magenta
  }
  const k = Math.min(1, (ratio - 0.75) / 2.25);
  return [0.96, 0.68 - 0.48 * k, 0.12 + 0.12 * k]; // Positive protrusion amber -> crimson
}
