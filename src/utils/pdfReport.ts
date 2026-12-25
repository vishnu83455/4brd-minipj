import { jsPDF } from 'jspdf';
import type { DifferenceAnalysisResult, InspectionRecord, ImageQualityMetrics } from '../types';
import { formatInspectionStatusLabel } from './coverageMath';

type EvidenceImage = { data: string; width: number; height: number };
type EvidenceExpectation = { sha256: string; byteLength: number; width?: number; height?: number };

const human = (value: string) => value.replace(/_/g, ' ');
const utc = (value: string) => value.replace('T', ' ').replace('Z', ' UTC');
const safeFilename = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, '_');

// Only load locally served evidence; an archived image must match its saved digest.
async function loadEvidence(url: string, token: string | null, expected?: EvidenceExpectation): Promise<EvidenceImage> {
  if (!/^\/(?:api\/uploads\/[a-f0-9-]+\.(?:jpg|jpeg|png|webp)|src\/assets\/images\/[a-zA-Z0-9_./-]+\.(?:jpg|jpeg|png|webp))$/i.test(url) || url.includes('..')) {
    throw new Error('Evidence path is not an allowed local image.');
  }
  const response = await fetch(url, {
    headers: token ? { Authorization: 'Bearer ' + token } : {},
    cache: 'no-store', redirect: 'error', credentials: 'same-origin',
  });
  if (!response.ok) throw new Error('Local evidence is unavailable (' + response.status + ').');
  const bytes = await response.arrayBuffer();
  if (expected) {
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
    if (bytes.byteLength !== expected.byteLength || hash !== expected.sha256) {
      throw new Error('Archived evidence integrity check failed. Export stopped.');
    }
  }
  const objectUrl = URL.createObjectURL(new Blob([bytes]));
  try {
    const image = new Image();
    image.src = objectUrl;
    await image.decode();
    const width = image.naturalWidth, height = image.naturalHeight;
    if (!width || !height || (expected?.width !== undefined && width !== expected.width) ||
        (expected?.height !== undefined && height !== expected.height)) {
      throw new Error('Archived evidence dimensions do not match.');
    }
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1800 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image rendering is unavailable.');
    ctx.fillStyle = '#676767'; // Make excluded/transparent heatmap pixels distinct.
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { data: canvas.toDataURL('image/png'), width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** Prepare all pages before issuing an export log; does not save a file yet. */
export async function prepareInspectionPdfReport(inspection: InspectionRecord, token: string | null): Promise<jsPDF> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 15, contentWidth = pageWidth - margin * 2;
  let y = 17;
  const manifest = inspection.photoSet;
  const diff = inspection.diffAnalysis;

  function page() { doc.addPage(); y = 17; }
  function ensure(height: number) { if (y + height > pageHeight - 22) page(); }
  function text(value: string, bold = false, size = 10) {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(24, 35, 51);
    const lines: string[] = doc.splitTextToSize(value, contentWidth);
    for (const line of lines) {
      ensure(5);
      doc.text(line, margin, y);
      y += 5;
    }
    y += 1;
  }
  function heading(value: string) {
    ensure(17); y += 4;
    text(value, true, 12);
    doc.setDrawColor(148, 163, 184);
    doc.line(margin, y - 1, pageWidth - margin, y - 1);
    y += 3;
  }
  function field(label: string, value: unknown) { text(label + ': ' + String(value ?? 'Not recorded')); }
  function quality(label: string, q: ImageQualityMetrics) {
    text(label + ' optical quality: ' + q.overallStatus.toUpperCase(), true);
    text(q.width + ' x ' + q.height + ' px | Focus variance ' + q.sharpnessVariance +
      ' | Brightness ' + q.meanBrightness + '/255 | Contrast ' + q.contrastStdDev +
      ' | Glare ' + q.glarePercent + '% | Underexposure ' + q.underexposedPercent + '%');
    (q.notes ?? []).forEach(note => text('- ' + note));
  }
  function comparison(result: DifferenceAnalysisResult) {
    field('Reference SSIM', (result.ssimScore * 100).toFixed(2) + '%');
    field('Changed pixels', result.changedPixelPercent + '% | Peak delta ' + result.maxAbsDiff + '/255');
    field('Processing frame', result.analyzedWidth + ' x ' + result.analyzedHeight + ' px');
    if (result.alignment) {
      field('Registration', human(result.alignment.status) + ' | overlap ' + result.alignment.overlapPercent + '%');
      result.alignment.reasons.forEach(reason => text('- ' + reason));
    }
    const c = result.classification;
    if (c) {
      text('Prototype classification: ' + human(c.demoClass).toUpperCase(), true);
      field('Finding', human(c.finding));
      field('Heuristic confidence (not a probability)', c.confidence);
      field('Calibration', human(c.calibration) + ' | ' + c.profile);
      c.reasons.forEach(reason => text('- ' + reason));
    } else text('Classification was not recorded for this legacy comparison.');
    text('Indications (' + result.indications.length + ' recorded)', true);
    if (!result.indications.length) text('No regions recorded above the configured threshold; not proof of an intact component.');
    for (const ind of result.indications) {
      ensure(23);
      const regionClass = c?.regionClasses.find(r => r.indicationId === ind.id);
      text(ind.id + ' | ' + human(ind.regionKind ?? 'legacy indication') + ' | ' + human(regionClass?.type ?? 'unclassified'), true);
      text(ind.morphology + ' | heuristic severity: ' + ind.severity);
      text(ind.pixelCount + ' processing pixels' +
        (ind.imageAreaPercent !== undefined ? ' | ' + ind.imageAreaPercent + '% of image area' : '') +
        ' | peak ' + ind.peakDelta + '/255 | mean ' + ind.meanDelta);
      const b = ind.mappedBox?.capture.pixelBounds;
      if (b) text('Original capture box (px): x=' + b.x + ', y=' + b.y + ', w=' + b.width + ', h=' + b.height + (ind.mappedBox?.capture.clipped ? ' (clipped)' : ''));
      else text('Original-image mapped box not recorded.');
    }
  }
  function picture(label: string, image: EvidenceImage, result?: DifferenceAnalysisResult, frame?: 'reference' | 'capture') {
    const scale = Math.min(contentWidth / image.width, 112 / image.height);
    const w = image.width * scale, h = image.height * scale;
    ensure(h + 29);
    text(label, true);
    const x = margin + (contentWidth - w) / 2, top = y;
    doc.addImage(image.data, 'PNG', x, top, w, h);
    if (result && frame) {
      doc.setLineWidth(0.55);
      for (const ind of result.indications) {
        const points = ind.mappedBox?.[frame].polygon;
        if (!points || points.length < 3) continue;
        const clamped = points.map(p => ({ x: x + Math.max(0, Math.min(1, p.x)) * w, y: top + Math.max(0, Math.min(1, p.y)) * h }));
        // White halo and magenta outline make the mapped polygons readable against the image.
        for (const [weight, r, g, b] of [[1.1, 255, 255, 255], [0.55, 190, 0, 110]]) {
          doc.setLineWidth(weight); doc.setDrawColor(r, g, b);
          clamped.forEach((p, i) => {
            const next = clamped[(i + 1) % clamped.length];
            doc.line(p.x, p.y, next.x, next.y);
          });
        }
        const anchor = clamped.reduce((best, p) => p.y < best.y ? p : best);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(7);
        const labelWidth = doc.getTextWidth(ind.id) + 2;
        const lx = Math.max(x, Math.min(x + w - labelWidth, anchor.x));
        const ly = Math.max(top, Math.min(top + h - 3.5, anchor.y - 3.5));
        doc.setFillColor(255, 255, 255); doc.rect(lx, ly, labelWidth, 3.5, 'F');
        doc.setTextColor(135, 0, 80); doc.text(ind.id, lx + 1, ly + 2.6);
      }
    }
    y += h + 4;
    text(image.width + ' x ' + image.height + ' original pixels' +
      (result && frame ? ' | Magenta outlines: recorded mapped indications only' : ''), false, 9);
  }
  async function archivedPicture(label: string, url: string, expected: EvidenceExpectation, result?: DifferenceAnalysisResult, frame?: 'reference' | 'capture') {
    try { picture(label, await loadEvidence(url, token, expected), result, frame); }
    catch (error) { throw new Error(label + ': ' + (error instanceof Error ? error.message : 'Evidence could not be read.')); }
    field('Archived SHA-256', expected.sha256);
    field('Archived bytes', expected.byteLength);
  }

  text('AERO-ENGINE QA WORKSTATION', true, 17);
  text('Offline inspection evidence dossier | ' + inspection.recordCode, true, 12);
  text('DEMONSTRATION / INSPECTION ASSISTANCE ONLY - NOT AN AIRWORTHINESS CERTIFICATE', true, 10);
  text('Visual results are unvalidated heuristics, not a safety determination or an alternative to qualified inspection. Geometry values are prototype simulations, not measured dimensional certification.');
  heading('1. Identification and recorded disposition');
  field('Engine', inspection.engineSerial + ' | ' + inspection.engineModel);
  field('Component', inspection.componentName + ' (' + inspection.componentCode + ') | ' + inspection.componentSection);
  field('Item', inspection.serialNumber + ' | Blade #' + inspection.bladeIndex);
  field('Inspection type / work order', inspection.inspectionType + ' | ' + (inspection.metadata.workOrderRef || 'Not recorded'));
  field('Technician / capture time', inspection.technicianName + ' | ' + utc(inspection.createdAt));
  field('Station / optics / lighting', inspection.metadata.cameraStationId + ' | ' + inspection.metadata.magnification + ' | ' + inspection.metadata.lightingCondition);
  field('Current disposition', formatInspectionStatusLabel(inspection.status).toUpperCase());
  field('Recorded reviewer', inspection.reviewedBy ?? 'Pending review');
  field('Review timestamp', inspection.reviewedAt ? utc(inspection.reviewedAt) : 'Not signed off');
  field('Inspector notes', inspection.reviewNotes || 'None recorded');
  text('Reviewer identity and timestamp are recorded electronic disposition metadata, not a cryptographic or handwritten signature.', false, 9);

  heading('2. Multi-view evidence decision');
  const follow = manifest?.followUp;
  if (follow) {
    text('Combined result: ' + human(follow.decision.demoClass).toUpperCase(), true);
    field('Evidence status', human(follow.decision.status));
    field('Additional capture / review required', follow.decision.requiresRetake ? 'YES - unresolved evidence; approval blocked' : 'No outstanding automated retake request');
    field('Compared photo count', follow.decision.comparedPhotoCount);
    follow.decision.reasons.forEach(reason => text('- ' + reason));
    if (follow.referralReason) field('Referral reason', follow.referralReason);
    text('Other-angle photographs are manual evidence, not equivalent reference comparisons.');
  } else text('No combined evidence decision recorded (legacy inspection).');

  heading('3. Primary comparison');
  quality('Primary capture', inspection.qualityMetrics);
  if (inspection.metadata.referenceQuality) quality('Reference', inspection.metadata.referenceQuality);
  if (inspection.metadata.qualityWarningAcknowledged) field('Quality warning acknowledgement', inspection.metadata.qualityWarningReason || 'Acknowledged; no reason recorded');
  comparison(diff);

  heading('4. Original photographic evidence and mapped indications');
  if (manifest) {
    if (!manifest.photos.some(p => p.id === manifest.primaryPhotoId)) throw new Error('Archived primary photo is missing from the manifest.');
    if (!manifest.referenceSha256 || !manifest.referenceBytes) throw new Error('Archived reference integrity metadata is missing.');
    field('Archived at', utc(manifest.archivedAt));
    await archivedPicture('Archived reference', inspection.referenceImageUrl,
      { sha256: manifest.referenceSha256, byteLength: manifest.referenceBytes,
        width: diff.preprocessing?.referenceOriginal.width, height: diff.preprocessing?.referenceOriginal.height }, diff, 'reference');
    for (const photo of manifest.photos) {
      const primary = photo.id === manifest.primaryPhotoId;
      const followUp = follow?.comparisons.find(c => c.photoId === photo.id);
      const result = primary ? diff : followUp?.status === 'completed' ? followUp.diff : undefined;
      heading((primary ? 'Primary' : 'Additional') + ' photo: ' + photo.angle);
      field('Photo ID / source', photo.id + ' | ' + photo.source);
      field('Capture time / revision / retakes', utc(photo.capturedAt) + ' | ' + photo.revision + ' | ' + photo.retakes);
      quality('Photo', photo.quality);
      await archivedPicture('Archived ' + photo.angle + ' capture', photo.imageUrl,
        { sha256: photo.sha256, byteLength: photo.byteLength, width: photo.quality.width, height: photo.quality.height }, result, 'capture');
      if (!primary) {
        if (followUp?.status === 'completed') { text('Follow-up reference comparison', true); quality('Reference', followUp.referenceQuality); comparison(followUp.diff); }
        else if (followUp) field('Follow-up ' + followUp.status, followUp.reason);
        else text('Manual evidence only; no recorded automated comparison.');
      }
    }
  } else {
    text('Legacy record: no archived manifest or digest. Images below, if available, are unverified.');
    for (const [label, url] of [['Legacy reference', inspection.referenceImageUrl], ['Legacy capture', inspection.capturedImageUrl]]) {
      try { picture(label, await loadEvidence(url, token)); }
      catch { text(label + ': unavailable. This report does not establish image integrity.'); }
    }
  }

  heading('5. Archived primary difference heatmap');
  if (manifest?.heatmap) {
    const heatmap = manifest.heatmap;
    if (heatmap.primaryPhotoId !== manifest.primaryPhotoId || !diff.heatmap ||
        diff.heatmap.width !== heatmap.width || diff.heatmap.height !== heatmap.height || diff.heatmap.profile !== heatmap.profile) {
      throw new Error('Heatmap and primary comparison metadata do not agree.');
    }
    await archivedPicture('Primary difference heatmap (reference processing coordinates)', heatmap.imageUrl, heatmap);
    field('Profile / metric', heatmap.profile + ' | ' + diff.heatmap.metric);
    field('Valid / masked pixels', diff.heatmap.validPixelCount + ' / ' + diff.heatmap.maskedPixelCount);
    ensure(17);
    const colors = [[13,24,55], [32,105,178], [46,190,184], [253,201,65], [221,54,58]];
    const sw = contentWidth / colors.length;
    colors.forEach(([r,g,b], i) => { doc.setFillColor(r,g,b); doc.rect(margin+i*sw,y,sw,4,'F'); });
    y += 8;
    text('Delta scale: 0 (navy) to 255 (red); gray = excluded / transparent pixels. Color is not defect severity.', false, 9);
    field('Pixel bins [0-63, 64-127, 128-191, 192-255]', diff.heatmap.bins.join(', '));
  } else {
    if (manifest && diff.heatmap) throw new Error('Recorded primary heatmap is missing from the evidence manifest.');
    text('No archived heatmap was recorded; a new one has not been reconstructed.');
  }

  heading('6. Retakes and evidence history');
  if (manifest?.history.length) manifest.history.forEach(event => text(utc(event.time) + ' | ' + event.text));
  else text('No recorded capture history.');
  heading('7. Technician observations and simulated geometry');
  field('Technician notes', inspection.metadata.technicianNotes || 'None recorded');
  field('Simulated profile', inspection.geometryDeviation.profileNote);
  field('Simulated RMS / max deviation', inspection.geometryDeviation.rmsDeviationMm.toFixed(3) + ' / ' + inspection.geometryDeviation.maxAbsDeviationMm.toFixed(3) + ' mm (not calibrated measurements)');
  return doc;
}

/** Add the authoritative export identity only after preparation and log creation. */
export function downloadInspectionPdfReport(doc: jsPDF, recordCode: string, reportCode: string, generatedBy: string, createdAt: string): void {
  const pages = doc.getNumberOfPages();
  const width = doc.internal.pageSize.getWidth(), height = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setDrawColor(148, 163, 184); doc.line(15, height - 19, width - 15, height - 19);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(70, 85, 105);
    const footer: string[] = doc.splitTextToSize(reportCode + ' | ' + recordCode + ' | ' + generatedBy, width - 30);
    // Identity is also recorded by the server; avoid clipping overly long operator labels.
    doc.text(footer.slice(0, 2), 15, height - 15);
    doc.text(utc(createdAt) + ' | Page ' + i + ' / ' + pages + ' | NON-CERTIFICATION', 15, height - 6);
  }
  doc.save(safeFilename(reportCode) + '_' + safeFilename(recordCode) + '.pdf');
}
