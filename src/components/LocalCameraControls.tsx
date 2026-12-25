import { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_IMAGE_BYTES, MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE } from '../utils/imageValidation';

export type LocalCameraStatus = 'idle' | 'starting' | 'active' | 'error';
type DeviceListStatus = 'checking' | 'ready' | 'unavailable' | 'error';

const CAMERA_RESOLUTIONS = [
  { id: 'default', label: 'Camera default', width: 0, height: 0 },
  { id: '720p', label: '1280 × 720 (HD)', width: 1280, height: 720 },
  { id: '1280x960', label: '1280 × 960 (4:3)', width: 1280, height: 960 },
  { id: '1080p', label: '1920 × 1080 (Full HD)', width: 1920, height: 1080 },
  { id: '4k', label: '3840 × 2160 (4K)', width: 3840, height: 2160 },
] as const;
type CameraResolutionPreset = typeof CAMERA_RESOLUTIONS[number]['id'];

export interface CameraFrame {
  dataUrl: string;
  width: number;
  height: number;
  capturedAt: string;
  deviceLabel: string;
  encodedBytes: number;
}

const FRAME_FRESHNESS_MS = 2000;

function describeCameraError(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError': return 'Camera permission was denied or blocked. Allow camera access in your browser and operating system, then retry.';
    case 'NotFoundError':
    case 'DevicesNotFoundError': return 'Selected camera is not available. Connect the camera, refresh devices, or select another input.';
    case 'NotReadableError':
    case 'TrackStartError': return 'Camera could not be opened. Close other applications using it or reconnect the device.';
    case 'OverconstrainedError': return 'The selected camera is unavailable or cannot satisfy the request. Refresh devices and select an available camera.';
    case 'AbortError': return 'Camera startup was interrupted. Retry or select another input.';
    default: return error instanceof Error ? error.message : 'Camera access failed. Use image upload if needed.';
  }
}

export function useLocalCamera(enabled = true) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestGeneration = useRef(0);
  const deviceGeneration = useRef(0);
  const activeRef = useRef(false);
  const trackCleanup = useRef<(() => void) | null>(null);
  const lastFrameAt = useRef<number>(-Infinity);
  const frameReadyRef = useRef(false);
  const frameDimensions = useRef<{ width: number; height: number } | null>(null);
  const [status, setStatus] = useState<LocalCameraStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceStatus, setDeviceStatus] = useState<DeviceListStatus>('checking');
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [resolutionPreset, setResolutionPreset] = useState<CameraResolutionPreset>('1280x960');
  const [frameReady, setFrameReady] = useState(false);
  const [activeDeviceLabel, setActiveDeviceLabel] = useState<string | null>(null);
  const [resolution, setResolution] = useState<{ width: number; height: number } | null>(null);

  const release = useCallback(() => {
    requestGeneration.current++;
    trackCleanup.current?.();
    trackCleanup.current = null;
    lastFrameAt.current = -Infinity;
    frameReadyRef.current = false;
    frameDimensions.current = null;
    const stream = streamRef.current;
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    stream?.getTracks().forEach((track) => track.stop());
  }, []);

  const stop = useCallback(() => {
    release();
    setStatus('idle');
    setError(null);
    setActiveDeviceLabel(null);
    setResolution(null);
    setFrameReady(false);
  }, [release]);

  const refreshDevices = useCallback(async () => {
    const generation = ++deviceGeneration.current;
    if (!activeRef.current) return;
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices || !media?.getUserMedia) {
      setDevices([]);
      setDeviceStatus('unavailable');
      return;
    }
    setDeviceStatus('checking');
    try {
      // Enumeration does not request camera permission.
      const all = await media.enumerateDevices();
      if (!activeRef.current || generation !== deviceGeneration.current) return;
      setDevices(all.filter((device) => device.kind === 'videoinput'));
      setDeviceStatus('ready');
    } catch {
      if (activeRef.current && generation === deviceGeneration.current) {
        setDevices([]);
        setDeviceStatus('error');
      }
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      activeRef.current = false;
      stop();
      return;
    }
    activeRef.current = true;
    void refreshDevices();
    const media = navigator.mediaDevices;
    const onDeviceChange = () => { void refreshDevices(); };
    media?.addEventListener('devicechange', onDeviceChange);
    return () => {
      activeRef.current = false;
      deviceGeneration.current++;
      release(); // also invalidates any permission request that resolves later
      media?.removeEventListener('devicechange', onDeviceChange);
    };
  }, [enabled, refreshDevices, release, stop]);

  const selectDevice = useCallback((id: string) => {
    stop();
    setSelectedDeviceId(id);
  }, [stop]);

  const selectResolution = useCallback((preset: CameraResolutionPreset) => {
    stop();
    setResolutionPreset(preset);
  }, [stop]);

  const start = useCallback(async () => {
    if (!activeRef.current || !enabled) return;
    release();
    const generation = requestGeneration.current;
    setStatus('starting');
    setFrameReady(false);
    setError(null);
    setActiveDeviceLabel(null);
    setResolution(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Camera API unavailable. Open the local workstation through localhost or use file upload.');
      }
      const preset = CAMERA_RESOLUTIONS.find((item) => item.id === resolutionPreset) ?? CAMERA_RESOLUTIONS[0];
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          ...(preset.width ? { width: { ideal: preset.width }, height: { ideal: preset.height } } : {}),
          ...(selectedDeviceId ? { deviceId: { exact: selectedDeviceId } } : {}),
        },
      });
      if (!activeRef.current || generation !== requestGeneration.current || !videoRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        if (activeRef.current && generation === requestGeneration.current) {
          setStatus('error');
          setError('The camera preview is unavailable. Reopen camera mode and retry.');
        }
        return;
      }
      streamRef.current = stream;
      const video = videoRef.current;
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState !== 'live') throw new Error('No live video track was returned.');
      const ended = () => {
        if (!activeRef.current || generation !== requestGeneration.current) return;
        release();
        setStatus('error');
        setError('Camera stream ended or the device disconnected. Reconnect it and start the preview again.');
        setActiveDeviceLabel(null);
        setResolution(null);
        setFrameReady(false);
        void refreshDevices();
      };
      track.addEventListener('ended', ended);
      let lastVideoTime = -1;
      let frameCallback: number | null = null;
      const hasFrameCallback = typeof video.requestVideoFrameCallback === 'function';
      const current = () => activeRef.current && generation === requestGeneration.current;
      const updateReadiness = () => {
        if (!current()) return;
        const hasCurrentFrame = track.readyState === 'live' && !track.muted &&
          !video.paused && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
          video.videoWidth > 0 && video.videoHeight > 0;
        // Older browsers do not expose requestVideoFrameCallback; use playhead
        // progress in that case, not a guessed resolution or stale canvas.
        if (!hasFrameCallback && hasCurrentFrame && video.currentTime !== lastVideoTime) {
          lastVideoTime = video.currentTime;
          lastFrameAt.current = performance.now();
        }
        const ready = hasCurrentFrame && performance.now() - lastFrameAt.current <= FRAME_FRESHNESS_MS;
        if (frameReadyRef.current !== ready) {
          frameReadyRef.current = ready;
          setFrameReady(ready);
        }
        if (video.videoWidth && video.videoHeight) {
          const width = video.videoWidth, height = video.videoHeight;
          if (frameDimensions.current?.width !== width || frameDimensions.current?.height !== height) {
            frameDimensions.current = { width, height };
            setResolution(frameDimensions.current);
          }
        }
      };
      const invalidateFrame = () => {
        if (!current()) return;
        lastFrameAt.current = -Infinity;
        frameReadyRef.current = false;
        setFrameReady(false);
        lastVideoTime = video.currentTime;
      };
      const onFrame = () => {
        if (!current()) return;
        lastFrameAt.current = performance.now();
        updateReadiness();
        frameCallback = video.requestVideoFrameCallback(onFrame);
      };
      const readinessEvents = ['loadeddata', 'playing', 'resize', 'timeupdate'] as const;
      const invalidationEvents = ['waiting', 'stalled', 'pause', 'emptied', 'error'] as const;
      readinessEvents.forEach((name) => video.addEventListener(name, updateReadiness));
      invalidationEvents.forEach((name) => video.addEventListener(name, invalidateFrame));
      track.addEventListener('mute', invalidateFrame);
      track.addEventListener('unmute', updateReadiness);
      const watchdog = window.setInterval(updateReadiness, 250);
      trackCleanup.current = () => {
        window.clearInterval(watchdog);
        if (frameCallback !== null && typeof video.cancelVideoFrameCallback === 'function') video.cancelVideoFrameCallback(frameCallback);
        readinessEvents.forEach((name) => video.removeEventListener(name, updateReadiness));
        invalidationEvents.forEach((name) => video.removeEventListener(name, invalidateFrame));
        track.removeEventListener('mute', invalidateFrame);
        track.removeEventListener('unmute', updateReadiness);
        track.removeEventListener('ended', ended);
      };
      video.srcObject = stream;
      if (hasFrameCallback) frameCallback = video.requestVideoFrameCallback(onFrame);
      await video.play();
      if (!activeRef.current || generation !== requestGeneration.current) return;
      if (track.readyState !== 'live') { ended(); return; }
      setActiveDeviceLabel(track.label || 'Selected camera');
      setResolution(video.videoWidth && video.videoHeight ? { width: video.videoWidth, height: video.videoHeight } : null);
      setStatus('active');
      updateReadiness();
      void refreshDevices(); // labels may become visible after permission
    } catch (err) {
      if (activeRef.current && generation === requestGeneration.current) {
        release();
        setStatus('error');
        setFrameReady(false);
        setError(describeCameraError(err));
        void refreshDevices();
      }
    }
  }, [enabled, selectedDeviceId, resolutionPreset, release, refreshDevices]);

  const captureFrame = useCallback((): CameraFrame => {
    const video = videoRef.current;
    const track = streamRef.current?.getVideoTracks()[0];
    if (!activeRef.current || !video || !track || track.readyState !== 'live' || track.muted ||
        video.paused || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        !video.videoWidth || !video.videoHeight || !frameReadyRef.current ||
        performance.now() - lastFrameAt.current > FRAME_FRESHNESS_MS) {
      throw new Error('No recent camera frame is available. Wait for a live preview and retry.');
    }
    const width = video.videoWidth, height = video.videoHeight;
    if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) {
      throw new Error('Camera frame exceeds the local image dimension limit. Stop the preview and select a lower resolution.');
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to initialize the capture canvas.');
    ctx.drawImage(video, 0, 0, width, height);
    // Capture native video dimensions; the visible guide overlay is separate DOM.
    const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
    if (!dataUrl.startsWith('data:image/jpeg;base64,')) throw new Error('Camera frame could not be encoded.');
    const encoded = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const encodedBytes = Math.floor(encoded.length * 3 / 4) - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);
    if (encodedBytes < 16 || encodedBytes > MAX_IMAGE_BYTES) {
      throw new Error('Frame exceeds the local upload limit or could not be encoded. Stop the camera and choose a lower resolution.');
    }
    return { dataUrl, width, height, capturedAt: new Date().toISOString(), deviceLabel: track.label || 'Selected camera', encodedBytes };
  }, []);

  return {
    videoRef, status, error, devices, deviceStatus, selectedDeviceId, activeDeviceLabel,
    resolution, resolutionPreset, frameReady, selectResolution, selectDevice, refreshDevices, start, stop, captureFrame,
  };
}

export type LocalCameraController = ReturnType<typeof useLocalCamera>;

export function LocalCameraDeviceSelector({ camera, disabled = false }: {
  camera: LocalCameraController;
  disabled?: boolean;
}) {
  const identifiableDevices = camera.devices.filter((device) => device.deviceId);
  const missingSelection = camera.selectedDeviceId &&
    !identifiableDevices.some((device) => device.deviceId === camera.selectedDeviceId);
  const locked = disabled || camera.status === 'starting' || camera.status === 'active';
  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-40 flex-1 text-slate-300">
          Camera input
          <select
            value={camera.selectedDeviceId}
            disabled={locked}
            onChange={(event) => camera.selectDevice(event.target.value)}
            className="mt-1 block w-full border border-[#223047] bg-[#080d16] p-2 text-slate-100 disabled:opacity-60"
          >
            <option value="">System default camera</option>
            {missingSelection && <option value={camera.selectedDeviceId}>Previously selected camera (not currently listed)</option>}
            {identifiableDevices.map((device, index) => (
              <option key={device.deviceId} value={device.deviceId}>{device.label || `Camera ${index + 1}`}</option>
            ))}
          </select>
        </label>
        <label className="min-w-40 flex-1 text-slate-300">
          Requested resolution
          <select value={camera.resolutionPreset} disabled={locked} onChange={(event) => camera.selectResolution(event.target.value as CameraResolutionPreset)} className="mt-1 block w-full border border-[#223047] bg-[#080d16] p-2 text-slate-100 disabled:opacity-60">
            {CAMERA_RESOLUTIONS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
          </select>
        </label>
        <button type="button" disabled={disabled || camera.deviceStatus === 'checking'} onClick={() => void camera.refreshDevices()} className="border border-[#223047] bg-[#151f30] px-3 py-2 text-slate-200 disabled:opacity-50">Refresh devices</button>
      </div>
      <p className="text-slate-400" aria-live="polite">
        {camera.deviceStatus === 'checking' ? 'Checking video inputs…' :
          camera.deviceStatus === 'unavailable' ? 'Browser camera API unavailable.' :
          camera.deviceStatus === 'error' ? 'Could not enumerate cameras. Try refreshing devices.' :
          camera.devices.length === 0 ? 'No video inputs currently listed; permission or device connection may be required.' :
          `${camera.devices.length} video input(s) reported. Names and device IDs may be hidden until permission is granted.`}
      </p>
      {missingSelection && <p className="text-amber-300">The selected device is not currently listed. Refresh or choose the system default before retrying.</p>}
      {camera.status === 'active' && <p className="font-mono text-emerald-400">{camera.activeDeviceLabel}{camera.resolution ? ` · Actual ${camera.resolution.width} × ${camera.resolution.height}` : ' · Waiting for dimensions'}</p>}
      <p className="text-[11px] text-slate-400">Resolution is a preference; hardware and browser negotiate the actual stream. Stop the preview to change it.</p>
      {camera.error && <p role="alert" className="text-amber-300">{camera.error}</p>}
    </div>
  );
}

export function LocalCameraPreview({ camera }: { camera: LocalCameraController }) {
  const [guides, setGuides] = useState(true);
  const visible = camera.status === 'starting' || camera.status === 'active';
  const aspect = camera.resolution ? camera.resolution.width / camera.resolution.height : 4 / 3;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span aria-live="polite" className={camera.frameReady && camera.status === 'active' ? 'font-medium text-emerald-400' : 'text-amber-300'}>
          {camera.status === 'active' ? (camera.frameReady ? 'Live frame ready' : 'Waiting for a recent frame') : camera.status === 'starting' ? 'Starting camera — allow access if prompted' : 'Camera stopped'}
        </span>
        <label className="flex items-center gap-2 text-slate-300"><input type="checkbox" checked={guides} onChange={(event) => setGuides(event.target.checked)} className="accent-sky-500" /> Alignment guides</label>
      </div>
      <div className="relative mx-auto w-full overflow-hidden border border-[#223047] bg-[#060a12]" style={{ aspectRatio: aspect, maxWidth: `${Math.round(360 * aspect)}px` }}>
        <video ref={camera.videoRef} muted playsInline className={`absolute inset-0 h-full w-full object-contain ${visible ? '' : 'invisible'}`} />
        {camera.status !== 'active' && <div className="absolute inset-0 flex items-center justify-center bg-[#060a12]/90 p-4 text-center text-xs text-slate-400">{camera.status === 'starting' ? 'Waiting for camera feed…' : 'Choose an input and start the camera preview.'}</div>}
        {camera.status === 'active' && guides && camera.resolution && (
          <div className="pointer-events-none absolute inset-0" aria-hidden="true">
            <div className="absolute inset-[12%] border border-dashed border-sky-300/70" />
            <div className="absolute inset-y-0 left-1/3 border-l border-white/35" />
            <div className="absolute inset-y-0 left-2/3 border-l border-white/35" />
            <div className="absolute inset-x-0 top-1/3 border-t border-white/35" />
            <div className="absolute inset-x-0 top-2/3 border-t border-white/35" />
            <div className="absolute left-1/2 top-1/2 h-6 w-px -translate-x-1/2 -translate-y-1/2 bg-sky-300" />
            <div className="absolute left-1/2 top-1/2 h-px w-6 -translate-x-1/2 -translate-y-1/2 bg-sky-300" />
          </div>
        )}
        {camera.status === 'active' && !camera.frameReady && <div className="absolute bottom-2 left-2 bg-[#080d16]/90 px-2 py-1 text-xs text-amber-300">Capture disabled — frame not ready</div>}
      </div>
      {guides && <p className="text-[11px] text-slate-400">Use the center mark and frame guides for repeatable positioning. They are visual aids only and are not included in the captured image.</p>}
    </div>
  );
}
