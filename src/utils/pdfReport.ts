import { jsPDF } from 'jspdf';
import type { InspectionRecord } from '../types';
import { formatInspectionStatusLabel } from './coverageMath';

export function exportInspectionPdfReport(
  inspection: InspectionRecord,
  reportCode: string,
  generatedBy: string
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 16;

  // Header band
  doc.setFillColor(12, 22, 38);
  doc.rect(0, 0, pageWidth, 28, 'F');
  doc.setTextColor(241, 245, 249);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('AERO-ENGINE QUALITY ASSURANCE & MAINTENANCE ASSISTANCE SYSTEM', 14, 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(148, 163, 184);
  doc.text(`4 BRD Offline Inspection Evidence Report  |  Report ID: ${reportCode}  |  Record: ${inspection.recordCode}`, 14, 19);
  doc.text(`Generated: ${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC  |  Operator: ${generatedBy}`, 14, 24);

  y = 35;

  // Mandatory Non-Certification Engineering Disclaimer
  doc.setFillColor(30, 41, 59);
  doc.setDrawColor(245, 158, 11);
  doc.rect(14, y, pageWidth - 28, 14, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(251, 191, 36);
  doc.text('INSPECTION ASSISTANCE NOTICE — NOT AN AIRWORTHINESS CERTIFICATE', 17, y + 5.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(226, 232, 240);
  doc.text(
    'This system assists visual and geometric inspection only. It does NOT independently certify an aero-engine as airworthy or replace a certified 4 BRD inspector.',
    17,
    y + 10.5
  );

  y += 22;

  // Section 1: Asset & Inspection Metadata
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('1. Engine & Component Identification', 14, y);
  y += 3;
  doc.setDrawColor(148, 163, 184);
  doc.line(14, y, pageWidth - 14, y);
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const metaPairs: Array<[string, string, string, string]> = [
    ['Engine Serial:', inspection.engineSerial, 'Engine Model:', inspection.engineModel],
    ['Component:', `${inspection.componentName} (${inspection.componentCode})`, 'Section:', inspection.componentSection.toUpperCase()],
    ['Item Serial No:', inspection.serialNumber, 'Blade Slot:', `#${inspection.bladeIndex}`],
    ['Inspection Type:', inspection.inspectionType, 'Work Order:', inspection.metadata.workOrderRef || 'N/A'],
    ['Technician:', inspection.technicianName, 'Captured At:', inspection.createdAt.slice(0, 19).replace('T', ' ')],
    ['Station / Optics:', `${inspection.metadata.cameraStationId} · ${inspection.metadata.magnification}`, 'Lighting:', inspection.metadata.lightingCondition],
  ];

  for (const [k1, v1, k2, v2] of metaPairs) {
    doc.setFont('helvetica', 'bold');
    doc.text(k1, 14, y);
    doc.setFont('helvetica', 'normal');
    doc.text(v1.slice(0, 38), 44, y);
    doc.setFont('helvetica', 'bold');
    doc.text(k2, 112, y);
    doc.setFont('helvetica', 'normal');
    doc.text(v2.slice(0, 36), 140, y);
    y += 6;
  }

  y += 4;

  // Section 2: Optical Quality & Reference Comparison Metrics
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('2. Optical Quality Validation & Reference Difference Summary', 14, y);
  y += 3;
  doc.line(14, y, pageWidth - 14, y);
  y += 6;

  doc.setFontSize(9);
  const q = inspection.qualityMetrics;
  const d = inspection.diffAnalysis;
  const g = inspection.geometryDeviation;

  const metricRows: Array<[string, string, string, string]> = [
    ['Quality Verdict:', q.overallStatus.toUpperCase(), 'Resolution:', `${q.width} × ${q.height} px`],
    ['Focus Variance:', `${q.sharpnessVariance} (Laplacian)`, 'Mean Brightness:', `${q.meanBrightness} / 255`],
    ['Contrast StdDev:', `${q.contrastStdDev}`, 'Specular Glare:', `${q.glarePercent}%`],
    ['Reference SSIM:', `${(d.ssimScore * 100).toFixed(2)}%`, 'Changed Area:', `${d.changedPixelPercent}%`],
    ['Max Pixel Delta:', `${d.maxAbsDiff} / 255`, 'Flagged Indications:', `${d.indications.length}`],
    ['3D RMS Deviation:', `${g.rmsDeviationMm.toFixed(3)} mm`, '3D Max Deviation:', `${g.maxAbsDeviationMm.toFixed(3)} mm (Tol ±${g.toleranceMm} mm)`],
  ];

  for (const [k1, v1, k2, v2] of metricRows) {
    doc.setFont('helvetica', 'bold');
    doc.text(k1, 14, y);
    doc.setFont('helvetica', 'normal');
    doc.text(v1, 48, y);
    doc.setFont('helvetica', 'bold');
    doc.text(k2, 112, y);
    doc.setFont('helvetica', 'normal');
    doc.text(v2, 148, y);
    y += 6;
  }

  y += 4;

  // Section 3: Detected Indications Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('3. Computer Vision Indications Requiring Inspector Evaluation', 14, y);
  y += 3;
  doc.line(14, y, pageWidth - 14, y);
  y += 6;

  if (d.indications.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text('No anomalous regions exceeded the calibrated reference difference threshold.', 14, y);
    y += 8;
  } else {
    doc.setFillColor(241, 245, 249);
    doc.rect(14, y - 4, pageWidth - 28, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.text('ID', 16, y);
    doc.text('Morphology Assessment', 34, y);
    doc.text('Severity', 108, y);
    doc.text('Est. Area', 132, y);
    doc.text('Peak Delta', 156, y);
    doc.text('Normalized Box (x,y)', 176, y);
    y += 6;

    doc.setFont('helvetica', 'normal');
    for (const ind of d.indications) {
      doc.text(ind.id, 16, y);
      doc.text(ind.morphology.slice(0, 42), 34, y);
      doc.text(ind.severity.toUpperCase(), 108, y);
      doc.text(`${ind.estimatedAreaMm2.toFixed(1)} mm²`, 132, y);
      doc.text(`${ind.peakDelta}`, 156, y);
      doc.text(`${ind.bbox.x.toFixed(2)}, ${ind.bbox.y.toFixed(2)}`, 176, y);
      y += 6;
    }
    y += 3;
  }

  // Section 4: Geometric Deviation & Technician Notes
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('4. Geometric Profile & Technician Observations', 14, y);
  y += 3;
  doc.line(14, y, pageWidth - 14, y);
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const geomLines = doc.splitTextToSize(`3D Point-Cloud Assessment: ${g.profileNote}`, pageWidth - 28);
  doc.text(geomLines, 14, y);
  y += geomLines.length * 5 + 2;

  const techLines = doc.splitTextToSize(
    `Technician Notes: ${inspection.metadata.technicianNotes || 'None recorded.'}`,
    pageWidth - 28
  );
  doc.text(techLines, 14, y);
  y += techLines.length * 5 + 6;

  // Section 5: Certified Inspector Sign-off Block
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('5. Certified Inspector Disposition & Sign-Off', 14, y);
  y += 3;
  doc.line(14, y, pageWidth - 14, y);
  y += 7;

  doc.setDrawColor(100, 116, 139);
  doc.rect(14, y - 3, pageWidth - 28, 34);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(`Current Disposition: ${formatInspectionStatusLabel(inspection.status).toUpperCase()}`, 18, y + 3);
  doc.setFont('helvetica', 'normal');
  doc.text(`Reviewed By: ${inspection.reviewedBy ?? 'Pending Certified Inspector Sign-Off'}`, 18, y + 10);
  doc.text(
    `Review Timestamp: ${inspection.reviewedAt ? inspection.reviewedAt.slice(0, 19).replace('T', ' ') + ' UTC' : 'Pending'}`,
    18,
    y + 16
  );
  const reviewLines = doc.splitTextToSize(
    `Inspector Findings: ${inspection.reviewNotes || 'Awaiting formal review by certified 4 BRD inspector.'}`,
    pageWidth - 36
  );
  doc.text(reviewLines, 18, y + 22);

  doc.save(`${reportCode}_${inspection.recordCode}.pdf`);
}
