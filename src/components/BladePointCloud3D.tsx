import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  deviationMmToRgb,
  generateBladePointCloudComparison,
  type DefectProfileType,
} from '../utils/geometryAnalysis';

interface BladePointCloud3DProps {
  defectProfile: DefectProfileType;
  toleranceMm: number;
}

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function BladePointCloud3D({ defectProfile, toleranceMm }: BladePointCloud3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: !isSoftwareGl, powerPreference: 'high-performance' });
    } catch {
      return;
    }

    const width = Math.max(container.clientWidth, 360);
    const height = Math.max(container.clientHeight, 300);
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x09101d);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 80);
    camera.position.set(2.4, 2.2, 4.4);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.target.set(0, 0, 0);

    const grid = new THREE.GridHelper(8, 16, 0x1e3a5f, 0x132033);
    grid.position.y = -1.2;
    scene.add(grid);

    const { points } = generateBladePointCloudComparison(defectProfile, toleranceMm, 44, 18);
    const positions = new Float32Array(points.length * 3);
    const colors = new Float32Array(points.length * 3);
    const nominalPositions = new Float32Array(points.length * 3);

    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      positions[i * 3] = p.x;
      positions[i * 3 + 1] = p.y;
      positions[i * 3 + 2] = p.z;

      nominalPositions[i * 3] = p.nominalX;
      nominalPositions[i * 3 + 1] = p.nominalY;
      nominalPositions[i * 3 + 2] = p.nominalZ;

      const [r, g, b] = deviationMmToRgb(p.deviationMm, toleranceMm);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    const scanGeo = new THREE.BufferGeometry();
    scanGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    scanGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const scanMat = new THREE.PointsMaterial({
      size: 0.068,
      vertexColors: true,
      sizeAttenuation: true,
    });
    const scanCloud = new THREE.Points(scanGeo, scanMat);
    scene.add(scanCloud);

    const nomGeo = new THREE.BufferGeometry();
    nomGeo.setAttribute('position', new THREE.BufferAttribute(nominalPositions, 3));
    const nomMat = new THREE.PointsMaterial({
      size: 0.032,
      color: 0x475569,
      transparent: true,
      opacity: 0.35,
    });
    const nomCloud = new THREE.Points(nomGeo, nomMat);
    scene.add(nomCloud);

    // Coordinate axes gizmo
    const axes = new THREE.AxesHelper(1.2);
    axes.position.set(-2.3, -1.1, -0.8);
    scene.add(axes);

    let disposed = false;
    let frameId = 0;
    let busy = false;
    let dirty = false;

    const requestRender = () => {
      if (disposed) return;
      if (busy) {
        dirty = true;
        return;
      }
      busy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        dirty = false;
        controls.update();
        renderer.render(scene, camera);
        const done = () => {
          busy = false;
          if (!disposed && dirty) requestRender();
        };
        if (isSoftwareGl) {
          frameId = window.setTimeout(done, 70);
        } else {
          done();
        }
      });
    };

    requestRender();
    controls.addEventListener('change', requestRender);

    const ro = new ResizeObserver(() => {
      if (!container || disposed) return;
      const w = Math.max(container.clientWidth, 320);
      const h = Math.max(container.clientHeight, 260);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    ro.observe(container);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      scanGeo.dispose();
      scanMat.dispose();
      nomGeo.dispose();
      nomMat.dispose();
      renderer.dispose();
    };
  }, [defectProfile, toleranceMm]);

  return (
    <div
      className="relative h-[340px] w-full overflow-hidden border border-[#223047] bg-[#09101d]"
      data-testid="blade-pointcloud-3d"
    >
      <div ref={mountRef} className="h-full w-full" />
      <div className="pointer-events-none absolute top-2.5 left-2.5 border border-[#223047] bg-[#0b1220]/95 px-2.5 py-1 text-[11px] text-slate-300">
        3D Airfoil Point-Cloud Deviation · Signed Surface Offset (mm)
      </div>
      <div className="pointer-events-none absolute right-2.5 bottom-2.5 flex items-center gap-2 border border-[#223047] bg-[#0b1220]/95 px-2.5 py-1 font-mono text-[11px] text-slate-300">
        <span className="text-blue-400">-{ (toleranceMm * 3).toFixed(2) } mm Recess</span>
        <span className="text-slate-600">|</span>
        <span className="text-emerald-400">±{ toleranceMm.toFixed(2) } Nominal</span>
        <span className="text-slate-600">|</span>
        <span className="text-amber-400">+{ (toleranceMm * 3).toFixed(2) } mm Warp</span>
      </div>
    </div>
  );
}
