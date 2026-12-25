export type UserRole = 'technician' | 'inspector' | 'admin';

export type WorkspaceId =
  | 'overview'
  | 'engine-explorer'
  | 'inspection-studio'
  | 'test-workspace'
  | 'difference-explorer'
  | 'coverage-map'
  | 'evidence-explorer'
  | 'inspector-review'
  | 'reports'
  | 'administration';

export type EngineSectionId =
  | 'fan'
  | 'lpc'
  | 'hpc'
  | 'combustor'
  | 'hpt'
  | 'lpt'
  | 'exhaust';

export type InspectionStatus = 'pending_review' | 'approved' | 'hold' | 'rejected';

export interface AuthUser {
  id: number;
  username: string;
  fullName: string;
  role: UserRole;
  badgeNumber: string;
  active: boolean;
  createdAt: string;
}

export interface EngineRecord {
  id: number;
  serialNumber: string;
  modelCode: string;
  engineFamily: string;
  status: string;
  bayLocation: string;
  totalHours: number;
  hoursRecordedAt?: string | null;
  totalCycles: number;
  notes: string;
  createdAt: string;
  componentCount?: number;
  inspectionCount?: number;
}

export interface ComponentRecord {
  activeBladeIds?: Record<number, number>;
  lifecycleStatus?: 'active' | 'retired';
  id: number;
  engineId: number;
  engineSerial?: string;
  componentCode: string;
  name: string;
  section: EngineSectionId;
  partNumber: string;
  bladeCount: number;
  inspectionIntervalHrs: number;
  materialSpec: string;
  referenceImageUrl: string;
  status: string;
  createdAt: string;
  inspectedCount?: number;
  indicationCount?: number;
  lastInspectedAt?: string | null;
}

export interface ImageQualityLimits {
  minWidth: number;
  minHeight: number;
  minSharpnessVariance: number;
  minBrightness: number;
  maxBrightness: number;
  minContrastStdDev: number;
  maxGlarePercent: number;
  maxUnderexposedPercent: number;
}

export interface ImageQualityMetrics {
  qualityProfile?: 'optical-v2';
  sampleWidth?: number;
  sampleHeight?: number;
  limits?: ImageQualityLimits;
  width: number;
  height: number;
  sharpnessVariance: number;
  meanBrightness: number;
  contrastStdDev: number;
  glarePercent: number;
  underexposedPercent: number;
  overallStatus: 'pass' | 'warning' | 'fail';
  checks: {
    resolutionOk: boolean;
    sharpnessOk: boolean;
    brightnessOk: boolean;
    contrastOk: boolean;
    glareOk: boolean;
    underexposureOk?: boolean;
  };
  notes: string[];
}

export type RegionKind = 'missing_material' | 'added_material' | 'surface_change' | 'unclassified_change';
export interface RegionDetectionSummary {
  profile: 'silhouette-regions-v1';
  silhouetteStatus: 'usable' | 'inconclusive';
  assessment: 'material_change_candidate' | 'visual_change_candidate' | 'no_region_above_threshold' | 'inconclusive';
  reasons: string[];
  comparedPixelCount: number;
  referenceForegroundPixels: number | null;
  captureForegroundPixels: number | null;
  referenceVisiblePercent: number | null;
  captureVisiblePercent: number | null;
  referenceBackgroundSpread: number;
  captureBackgroundSpread: number;
  counts: Record<RegionKind, number>;
  pixelCounts: Record<RegionKind, number>;
  totalRegions: number;
  displayedRegions: number;
  suppressedCandidatePixels: number;
}
export interface BoxRectangle { x: number; y: number; width: number; height: number }
export interface OriginalImageBox {
  polygon: Array<{ x: number; y: number }>;
  normalizedBounds: BoxRectangle;
  pixelBounds: BoxRectangle;
  clipped: boolean;
}
export interface MappedIndicationBox {
  processingBounds: BoxRectangle;
  reference: OriginalImageBox;
  capture: OriginalImageBox;
}
export interface DetectedIndication {
  mappedBox?: MappedIndicationBox;
  regionKind?: RegionKind;
  touchesReferenceBoundary?: boolean;
  imageAreaPercent?: number;
  id: string;
  bbox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  pixelCount: number;
  estimatedAreaMm2: number;
  peakDelta: number;
  meanDelta: number;
  severity: 'minor' | 'moderate' | 'critical';
  morphology: string;
}

export interface ImagePreprocessingSummary {
  profile: 'optical-preprocess-v1';
  width: number;
  height: number;
  referenceOriginal: { width: number; height: number };
  captureOriginal: { width: number; height: number };
  referenceContent: { x: number; y: number; width: number; height: number };
  captureContent: { x: number; y: number; width: number; height: number };
  aspectMismatchPercent: number;
  noiseReduction: 'edge-preserving-luma';
}

export interface ImageRegistrationSummary {
  profile: 'rigid-v1';
  status: 'accepted' | 'retake';
  /** Inverse sampling transform: reference coordinates to capture coordinates. */
  shiftX: number;
  shiftY: number;
  rotationDegrees: number;
  matchScore: number;
  uniquenessGap: number;
  matchedFeaturePercent: number;
  featureCount: number;
  occupiedFeatureCells: number;
  overlapPercent: number;
  validPixelCount: number;
  reasons: string[];
}

export interface PixelDifferenceSummary {
  profile: 'direct-pixel-v1';
  comparedPixelCount: number;
  comparedFramePercent: number;
  changedPixelCount: number;
  regionCandidatePixelCount: number;
  minRegionPixels: number;
  rawLuminanceMae: number;
  correctedLuminanceMae: number;
  correctedLuminanceRmse: number;
  correctedLuminanceP95: number;
  meanSignedLuminanceDelta: number;
  meanChromaDelta: number;
  meanEdgeDelta: number;
  rawSsim: number;
  illumination: {
    status: 'not_needed' | 'applied' | 'unreliable' | 'out_of_range';
    estimatedOffset: number;
    appliedOffset: number;
    eligibleTileCount: number;
    agreementPercent: number;
    sampleCount: number;
  };
}

export interface DifferenceHeatmapSummary {
  profile: 'direct-heatmap-v1';
  palette: 'delta-spectrum-v1';
  metric: 'direct-composite';
  coordinateFrame: 'reference-processing';
  width: number;
  height: number;
  validPixelCount: number;
  maskedPixelCount: number;
  /** Four bins: [0,64), [64,128), [128,192), [192,255]. */
  bins: [number, number, number, number];
}

export type DemoDefectClass = 'intact_candidate' | 'damaged_candidate' | 'inconclusive';
export type CandidateDefectType = 'boundary_material_loss' | 'internal_material_loss' | 'material_displacement' | 'surface_change' | 'unclassified';
export interface DefectClassificationSummary {
  profile: 'rule-classifier-v1';
  demoClass: DemoDefectClass;
  finding: 'no_damage_indicated' | 'suspected_missing_material' | 'suspected_displaced_material' | 'suspected_surface_change' | 'mixed_visual_changes' | 'inconclusive';
  confidence: 'low' | 'moderate' | 'high';
  calibration: 'unvalidated_heuristic';
  reasons: string[];
  referenceQuality: ImageQualityMetrics['overallStatus'];
  captureQuality: ImageQualityMetrics['overallStatus'];
  thresholds: { minimumMaterialPixels: number; minimumSurfacePixels: number };
  significantCandidates: { missingMaterial: boolean; addedMaterial: boolean; surfaceChange: boolean };
  regionClasses: Array<{ indicationId: string; type: CandidateDefectType }>;
}

export interface DifferenceAnalysisResult {
  classification?: DefectClassificationSummary;
  heatmap?: DifferenceHeatmapSummary;
  boxProfile?: 'mapped-boxes-v1';
  regionDetection?: RegionDetectionSummary;
  pixelDifference?: PixelDifferenceSummary;
  alignment?: ImageRegistrationSummary;
  preprocessing?: ImagePreprocessingSummary;
  ssimScore: number;
  meanAbsDiff: number;
  maxAbsDiff: number;
  changedPixelPercent: number;
  edgeDiffScore: number;
  thresholdUsed: number;
  indications: DetectedIndication[];
  analyzedWidth: number;
  analyzedHeight: number;
}

export interface GeometryDeviationSummary {
  pointCount: number;
  toleranceMm: number;
  rmsDeviationMm: number;
  maxPositiveMm: number;
  maxNegativeMm: number;
  maxAbsDeviationMm: number;
  outOfTolerancePercent: number;
  profileNote: string;
  defectProfile: 'nominal' | 'leading_edge_nick' | 'tip_curl' | 'thermal_warp';
}

export interface InspectionMetadata {
  shift: string;
  lightingCondition: string;
  captureSource: 'webcam' | 'upload' | 'calibration_sample';
  magnification: string;
  cameraStationId: string;
  workOrderRef: string;
  technicianNotes: string;
  referenceQuality?: ImageQualityMetrics;
  qualityWarningAcknowledged?: boolean;
  qualityWarningReason?: string;
}

export interface ArchivedInspectionPhoto {
  id: string;
  angle: string;
  source: 'sample' | 'upload' | 'webcam';
  imageUrl: string;
  capturedAt: string;
  revision: number;
  retakes: number;
  quality: ImageQualityMetrics;
  sha256: string;
  byteLength: number;
  captureMetadata: Record<string, unknown>;
}

export interface ArchivedDifferenceHeatmap {
  imageUrl: string;
  sha256: string;
  byteLength: number;
  primaryPhotoId: string;
  width: number;
  height: number;
  profile: DifferenceHeatmapSummary['profile'];
  archivedAt: string;
}
export type FollowUpComparison =
  | { photoId: string; status: 'completed'; diff: DifferenceAnalysisResult; quality: ImageQualityMetrics; referenceQuality: ImageQualityMetrics }
  | { photoId: string; status: 'failed' | 'duplicate'; reason: string };
export interface EvidenceResolution {
  profile: 'multi-view-review-v1';
  status: 'single_view_candidate' | 'corroborated_candidate' | 'retake_required' | 'conflicting' | 'inconclusive';
  demoClass: DemoDefectClass;
  requiresRetake: boolean;
  comparedPhotoCount: number;
  reasons: string[];
}
export interface InspectionFollowUp {
  comparisons: FollowUpComparison[];
  decision: EvidenceResolution;
  referralReason: string;
}
export interface InspectionPhotoSet {
  followUp?: InspectionFollowUp;
  heatmap?: ArchivedDifferenceHeatmap;
  primaryPhotoId: string;
  photos: ArchivedInspectionPhoto[];
  history: Array<{ id: string; time: string; text: string }>;
  referenceSourceUrl: string;
  referenceSha256: string;
  referenceBytes: number;
  archivedAt: string;
}

export interface InspectionRecord {
  photoSet?: InspectionPhotoSet | null;
  bladeId?: number | null;
  id: number;
  recordCode: string;
  engineId: number;
  engineSerial: string;
  engineModel: string;
  componentId: number;
  componentCode: string;
  componentName: string;
  componentSection: EngineSectionId;
  serialNumber: string;
  bladeIndex: number;
  inspectionType: string;
  technicianName: string;
  referenceImageUrl: string;
  capturedImageUrl: string;
  metadata: InspectionMetadata;
  qualityMetrics: ImageQualityMetrics;
  diffAnalysis: DifferenceAnalysisResult;
  geometryDeviation: GeometryDeviationSummary;
  indicationsCount: number;
  maxDeviationMm: number;
  status: InspectionStatus;
  reviewNotes: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface ReportLogRecord {
  id: number;
  reportCode: string;
  inspectionId: number;
  recordCode: string;
  componentName: string;
  serialNumber: string;
  generatedBy: string;
  dispositionAtExport: string;
  createdAt: string;
}

export interface AuditLogRecord {
  id: number;
  actor: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  createdAt: string;
}

export interface WorkstationHealth {
  serverStatus: 'online';
  databaseConnected: boolean;
  databasePath: string;
  offlineMode: boolean;
  localUploadsCount: number | null;
  evidenceStorageAccessible: boolean;
  serverTimestamp: string;
  port: number;
  uptimeSeconds: number;
}

export interface HealthMonitorState {
  status: 'checking' | 'reachable' | 'unreachable';
  snapshot: WorkstationHealth | null;
  checkedAt: string | null;
}

export interface BladeProgress {
  bladeCount: number;
  inspectedBlades: number;
  remainingBlades: number;
  approvedBlades: number;
  pendingReviewBlades: number;
  holdBlades: number;
  rejectedBlades: number;
  coveragePercent: number;
}

export interface EngineProgress extends BladeProgress {
  engineId: number;
  engineSerial: string;
  modelCode: string;
  activeComponents: number;
  coveredComponents: number;
  retiredComponents: number;
}

export type MaintenanceDeadlineStatus = 'overdue' | 'due' | 'upcoming' | 'scheduled';

export interface MaintenanceDeadline {
  id: number;
  workOrder: string;
  kind: 'inspection' | 'repair' | 'replacement' | 'service';
  description: string;
  engineId: number;
  engineSerial: string;
  componentId: number;
  componentCode: string;
  componentName: string;
  componentLifecycle: 'active' | 'retired';
  dueDate: string;
  daysRemaining: number;
  dueEngineHours: number | null;
  recordedEngineHours: number;
  hoursRecordedAt: string | null;
  hoursRemaining: number | null;
  deadlineStatus: MaintenanceDeadlineStatus;
}

export interface MaintenanceDashboard {
  asOfDate: string;
  upcomingDays: number;
  upcomingHours: number;
  counts: Record<MaintenanceDeadlineStatus, number>;
  orders: MaintenanceDeadline[];
}

export interface InspectionReviewSummary {
  inspectionId: number;
  recordCode: string;
  engineId: number;
  engineSerial: string;
  componentCode: string;
  componentName: string;
  bladeIndex: number;
  status: InspectionStatus;
  technicianName: string;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  captureSource: InspectionMetadata['captureSource'] | 'unknown';
  reportedIndications: number;
  criticalIndications: number;
  severityDataIncomplete: boolean;
  ageHours: number | null;
  reviewDeadlineAt: string | null;
  overdue: boolean;
}

export interface InspectionReviewDashboard {
  asOf: string;
  pendingReviewTargetHours: number;
  counts: Record<InspectionStatus, number>;
  overduePendingRecords: number;
  openCriticalRecords: number;
  openCriticalIndications: number;
  openIncompleteSeverityRecords: number;
  openUnknownAgeRecords: number;
  records: InspectionReviewSummary[];
}

export type EvidenceFileStatus = 'present' | 'missing' | 'unreadable' | 'invalid' | 'not_served' | 'unknown';
export type RecordedCaptureSource = InspectionMetadata['captureSource'] | 'unknown';

export interface EvidenceIssue {
  inspectionId: number | null;
  componentId: number;
  recordCode: string;
  engineSerial: string;
  componentCode: string;
  field: 'captured_image' | 'inspection_reference' | 'component_reference' | 'additional_photo' | 'difference_heatmap';
  photoId?: string;
  angle?: string;
  status: Exclude<EvidenceFileStatus, 'present'>;
}

export interface EvidenceActivityDashboard {
  asOf: string;
  storage: {
    accessible: boolean;
    uploadFiles: number | null;
    uploadBytes: number | null;
    unreferencedUploadFiles: number | null;
  };
  captureSources: Record<RecordedCaptureSource, number>;
  bundledCaptureRecords: number;
  uploadCaptureRecords: number;
  referenceStatusCounts: Record<EvidenceFileStatus, number>;
  affectedInspections: number;
  affectedComponentBaselines: number;
  issues: EvidenceIssue[];
  reports: {
    total: number;
    recent: ReportLogRecord[];
  };
  recentAuditEvents: Array<Omit<AuditLogRecord, 'details'>> | null;
}

export interface DashboardPayload {
  counts: {
    registeredEngines: number;
    registeredComponents: number;
    totalInspections: number;
    pendingReviews: number;
    indicationsRequiringReview: number;
  };
  systemStatus: WorkstationHealth;
  engineProgress: EngineProgress[];
  maintenance: MaintenanceDashboard;
  reviews: InspectionReviewDashboard;
  evidenceActivity: EvidenceActivityDashboard;
  componentStatus: Array<BladeProgress & {
    componentId: number;
    lifecycleStatus: 'active' | 'retired';
    engineId: number;
    componentCode: string;
    name: string;
    section: EngineSectionId;
    engineSerial: string;
    totalRecords: number;
    pendingRecords: number;
    indicationsCount: number;
    status: string;
    lastInspectedAt: string | null;
  }>;
  inspectionHistory: Array<{
    date: string;
    total: number;
    withIndications: number;
    approved: number;
  }>;
  recentActivity: InspectionRecord[];
}
