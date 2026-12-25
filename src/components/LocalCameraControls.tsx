import { useCallback, useEffect, useRef, useState } from 'react';

export type LocalCameraStatus = 'idle' | 'starting' | 'active' | 'error';
type DeviceListStatus = 'checking' | 'ready' | 'unavailable' | 'error';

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
  const [status, setStatus] = useState<LocalCameraStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceStatus, setDeviceStatus] = useState<DeviceListStatus>('checking');
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [activeDeviceLabel, setActiveDeviceLabel] = useState<string | null>(null);
  const [resolution, setResolution] = useState<{ width: number; height: number } | null>(null);

  const release = useCallback(() => {
    requestGeneration.current++;
    trackCleanup.current?.();
    trackCleanup.current = null;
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

  const start = useCallback(async () => {
    if (!activeRef.current || !enabled) return;
    release();
    const generation = requestGeneration.current;
    setStatus('starting');
    setError(null);
    setActiveDeviceLabel(null);
    setResolution(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Camera API unavailable. Open the local workstation through localhost or use file upload.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          width: { ideal: 1280 }, height: { ideal: 960 },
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
        void refreshDevices();
      };
      track.addEventListener('ended', ended);
      trackCleanup.current = () => track.removeEventListener('ended', ended);
      video.srcObject = stream;
      await video.play();
      if (!activeRef.current || generation !== requestGeneration.current) return;
      if (track.readyState !== 'live') { ended(); return; }
      setActiveDeviceLabel(track.label || 'Selected camera');
      setResolution(video.videoWidth && video.videoHeight ? { width: video.videoWidth, height: video.videoHeight } : null);
      setStatus('active');
      void refreshDevices(); // labels may become visible after permission
    } catch (err) {
      if (activeRef.current && generation === requestGeneration.current) {
        release();
        setStatus('error');
        setError(describeCameraError(err));
        void refreshDevices();
      }
    }
  }, [enabled, selectedDeviceId, release, refreshDevices]);

  return {
    videoRef, status, error, devices, deviceStatus, selectedDeviceId, activeDeviceLabel,
    resolution, selectDevice, refreshDevices, start, stop,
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
      {camera.status === 'active' && <p className="font-mono text-emerald-400">{camera.activeDeviceLabel}{camera.resolution ? ` · ${camera.resolution.width} × ${camera.resolution.height}` : ''}</p>}
      {camera.error && <p role="alert" className="text-amber-300">{camera.error}</p>}
    </div>
  );
}
