import type { ComponentRecord, InspectionRecord, InspectionStatus } from '../types';

export interface BladeSlotState {
  bladeIndex: number;
  angleDeg: number;
  state: 'uninspected' | 'approved' | 'pending_review' | 'hold' | 'rejected' | 'indication';
  latestInspection: InspectionRecord | null;
  indicationsCount: number;
}

export interface StageCoverageSummary {
  component: ComponentRecord;
  totalBlades: number;
  inspectedBlades: number;
  coveragePercent: number;
  approvedBlades: number;
  indicationBlades: number;
  pendingBlades: number;
  slots: BladeSlotState[];
}

export function computeComponentCoverage(
  component: ComponentRecord,
  inspections: InspectionRecord[]
): StageCoverageSummary {
  const relevant = inspections
    .filter((ins) => {
      if(ins.componentId!==component.id||ins.engineId!==component.engineId)return false;
      const activeId=component.activeBladeIds?.[ins.bladeIndex];
      return activeId===undefined ? ins.bladeId==null : ins.bladeId===activeId;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id-a.id);

  const latestByBlade = new Map<number, InspectionRecord>();
  for (const ins of relevant) {
    if (!latestByBlade.has(ins.bladeIndex)) {
      latestByBlade.set(ins.bladeIndex, ins);
    }
  }

  const totalBlades = Math.max(1, component.bladeCount);
  const slots: BladeSlotState[] = [];
  let inspectedBlades = 0;
  let approvedBlades = 0;
  let indicationBlades = 0;
  let pendingBlades = 0;

  for (let i = 1; i <= totalBlades; i++) {
    const latest = latestByBlade.get(i) ?? null;
    const angleDeg = ((i - 1) / totalBlades) * 360;

    let state: BladeSlotState['state'] = 'uninspected';
    if (latest) {
      inspectedBlades++;
      if (latest.status === 'approved') {
        approvedBlades++;
        state = 'approved';
      } else if (latest.status === 'rejected') {
        indicationBlades++;
        state = 'rejected';
      } else if (latest.status === 'hold') {
        indicationBlades++;
        pendingBlades++;
        state = 'hold';
      } else if (latest.indicationsCount > 0) {
        indicationBlades++;
        pendingBlades++;
        state = 'indication';
      } else {
        pendingBlades++;
        state = 'pending_review';
      }
    }

    slots.push({
      bladeIndex: i,
      angleDeg,
      state,
      latestInspection: latest,
      indicationsCount: latest?.indicationsCount ?? 0,
    });
  }

  return {
    component,
    totalBlades,
    inspectedBlades,
    coveragePercent: Number(((inspectedBlades / totalBlades) * 100).toFixed(1)),
    approvedBlades,
    indicationBlades,
    pendingBlades,
    slots,
  };
}

export function formatInspectionStatusLabel(status: InspectionStatus): string {
  switch (status) {
    case 'approved':
      return 'Approved';
    case 'hold':
      return 'Engineering Hold';
    case 'rejected':
      return 'Rejected';
    case 'pending_review':
    default:
      return 'Pending Review';
  }
}
