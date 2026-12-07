import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ChevronDown, ChevronUp, Eye, Layers, RotateCcw } from 'lucide-react';
import type { EngineSectionId } from '../types';

interface Engine3DViewportProps {
  selectedSection: EngineSectionId;
  onSelectSection: (section: EngineSectionId) => void;
}

interface SectionGroupMeta {
  id: EngineSectionId;
  label: string;
  group: THREE.Group;
  baseX: number;
  explodeOffset: number;
  materials: THREE.MeshStandardMaterial[];
}

type CameraPreset = 'iso' | 'side' | 'front' | 'hot';

const CAMERA_PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  iso: { pos: [5.4, 2.5, 6.2], target: [0.1, 0, 0] },
  side: { pos: [0.1, 0.3, 8.6], target: [0.1, 0, 0] },
  front: { pos: [-7.4, 1.1, 2.2], target: [-1.2, 0, 0] },
  hot: { pos: [3.2, 1.5, 4.4], target: [1.5, 0, 0] },
};

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createBrushedMetalTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y++) {
      const lum = 116 + Math.round(Math.sin(y * 1.7) * 14 + ((y * 37) % 19));
      ctx.fillStyle = `rgb(${lum},${lum},${lum})`;
      ctx.fillRect(0, y, 256, 1);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

function addBladeRing(
  parent: THREE.Group,
  bladeCount: number,
  hubRadius: number,
  bladeLength: number,
  bladeChord: number,
  bladeThickness: number,
  twistRad: number,
  xPos: number,
  material: THREE.MeshStandardMaterial,
  sectionId: EngineSectionId
): void {
  const bladeGeo = new THREE.BoxGeometry(bladeThickness, bladeLength, bladeChord);
  const inst = new THREE.InstancedMesh(bladeGeo, material, bladeCount);
  const dummy = new THREE.Object3D();

  for (let i = 0; i < bladeCount; i++) {
    const angle = (i / bladeCount) * Math.PI * 2;
    const midR = hubRadius + bladeLength * 0.5;
    dummy.position.set(xPos, Math.cos(angle) * midR, Math.sin(angle) * midR);
    dummy.rotation.set(angle, twistRad, 0);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  inst.userData.sectionId = sectionId;
  parent.add(inst);
}

export function Engine3DViewport({ selectedSection, onSelectSection }: Engine3DViewportProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onSelectRef = useRef(onSelectSection);
  onSelectRef.current = onSelectSection;

  const selectedRef = useRef<EngineSectionId>(selectedSection);
  selectedRef.current = selectedSection;

  const [explodeFactor, setExplodeFactor] = useState(0);
  const [cutawayCasing, setCutawayCasing] = useState(true);
  const [dockOpen, setDockOpen] = useState(true);
  const [hoveredSection, setHoveredSection] = useState<string | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  const explodeTargetRef = useRef(0);
  const cutawayRef = useRef(true);
  const cameraPresetRequestRef = useRef<CameraPreset | null>(null);
  const requestRenderRef = useRef<(() => void) | null>(null);
  const updateHighlightsRef = useRef<((sec: EngineSectionId) => void) | null>(null);
  const updateCasingRef = useRef<((cutaway: boolean) => void) | null>(null);

  useEffect(() => {
    selectedRef.current = selectedSection;
    updateHighlightsRef.current?.(selectedSection);
    requestRenderRef.current?.();
  }, [selectedSection]);

  useEffect(() => {
    explodeTargetRef.current = explodeFactor;
    requestRenderRef.current?.();
  }, [explodeFactor]);

  useEffect(() => {
    cutawayRef.current = cutawayCasing;
    updateCasingRef.current?.(cutawayCasing);
    requestRenderRef.current?.();
  }, [cutawayCasing]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('WebGL rendering context unavailable in this browser.');
      return;
    }

    const width = Math.max(container.clientWidth, 480);
    const height = Math.max(container.clientHeight, 360);

    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x09101d);
    scene.fog = new THREE.FogExp2(0x09101d, 0.032);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 120);
    camera.position.set(...CAMERA_PRESETS.iso.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.iso.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.enablePan = true;
    controls.enableZoom = true;
    controls.minDistance = 3.2;
    controls.maxDistance = 16.5;

    // 3-point warm/cool industrial engineering studio lighting
    const hemiLight = new THREE.HemisphereLight(0xbcd8f5, 0x101827, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.2);
    keyLight.position.set(6, 8, 7);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.15);
    rimLight.position.set(-7, 3, -6);
    scene.add(rimLight);

    // Subtle engineering bench grid and grounding shadow disc
    const grid = new THREE.GridHelper(16, 24, 0x1e3a5f, 0x132033);
    grid.position.y = -2.15;
    scene.add(grid);

    const brushedBump = createBrushedMetalTexture();
    brushedBump.anisotropy = renderer.capabilities.getMaxAnisotropy();

    const makeMetal = (color: number, metalness: number, roughness: number) =>
      new THREE.MeshStandardMaterial({
        color,
        metalness,
        roughness,
        bumpMap: brushedBump,
        bumpScale: 0.012,
      });

    const engineRoot = new THREE.Group();
    scene.add(engineRoot);

    // Central drive shaft connecting spools
    const shaftMat = makeMetal(0x52637a, 0.9, 0.25);
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 6.2, 20),
      shaftMat
    );
    shaft.rotation.z = Math.PI / 2;
    shaft.position.x = 0.05;
    engineRoot.add(shaft);

    // Outer nacelle / intake cutaway casing
    const casingGroup = new THREE.Group();
    const casingMat = new THREE.MeshStandardMaterial({
      color: 0x263447,
      metalness: 0.72,
      roughness: 0.38,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outerShell = new THREE.Mesh(
      new THREE.CylinderGeometry(1.42, 1.56, 3.2, 32, 1, true, 0, Math.PI * 1.25),
      casingMat
    );
    outerShell.rotation.z = Math.PI / 2;
    outerShell.position.x = -1.6;
    outerShell.renderOrder = 2;
    casingGroup.add(outerShell);

    const coreShell = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 1.05, 4.1, 32, 1, true, 0, Math.PI * 1.25),
      casingMat
    );
    coreShell.rotation.z = Math.PI / 2;
    coreShell.position.x = 0.85;
    coreShell.renderOrder = 2;
    casingGroup.add(coreShell);
    engineRoot.add(casingGroup);

    const sections: SectionGroupMeta[] = [];
    const clickableMeshes: THREE.Object3D[] = [];

    const registerSection = (
      id: EngineSectionId,
      label: string,
      baseX: number,
      explodeOffset: number,
      builder: (group: THREE.Group, mats: THREE.MeshStandardMaterial[]) => void
    ) => {
      const group = new THREE.Group();
      group.position.x = baseX;
      const mats: THREE.MeshStandardMaterial[] = [];
      builder(group, mats);
      group.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          child.userData.sectionId = id;
          child.userData.sectionLabel = label;
          clickableMeshes.push(child);
        }
      });
      engineRoot.add(group);
      sections.push({ id, label, group, baseX, explodeOffset, materials: mats });
    };

    // 1. FAN STAGE (Front Intake + Spinner + Wide-Chord Titanium Blades)
    registerSection('fan', 'Fan Stage 1 Blade Set', -2.65, -1.65, (g, mats) => {
      const spinnerMat = makeMetal(0x3a4a5e, 0.55, 0.45);
      const bladeMat = makeMetal(0x9fb2c8, 0.92, 0.22);
      const ringMat = makeMetal(0x4b5c72, 0.82, 0.35);
      mats.push(spinnerMat, bladeMat, ringMat);

      const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.82, 28), spinnerMat);
      spinner.rotation.z = Math.PI / 2;
      spinner.position.x = -0.36;
      g.add(spinner);

      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.5, 0.45, 28), ringMat);
      hub.rotation.z = Math.PI / 2;
      hub.position.x = 0.16;
      g.add(hub);

      const shroudRing = new THREE.Mesh(new THREE.TorusGeometry(1.44, 0.055, 14, 36), ringMat);
      shroudRing.rotation.y = Math.PI / 2;
      shroudRing.position.x = 0.14;
      g.add(shroudRing);

      addBladeRing(g, 24, 0.46, 0.94, 0.26, 0.045, 0.42, 0.16, bladeMat, 'fan');
    });

    // 2. LPC (Low-Pressure Compressor 2-Stage)
    registerSection('lpc', 'LPC Stage 2 Rotor Assembly', -1.65, -1.05, (g, mats) => {
      const drumMat = makeMetal(0x647892, 0.85, 0.3);
      const bladeMat = makeMetal(0x8ea3bd, 0.9, 0.24);
      mats.push(drumMat, bladeMat);

      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.62, 0.82, 28), drumMat);
      drum.rotation.z = Math.PI / 2;
      g.add(drum);

      addBladeRing(g, 28, 0.57, 0.56, 0.14, 0.032, 0.35, -0.22, bladeMat, 'lpc');
      addBladeRing(g, 32, 0.6, 0.48, 0.13, 0.03, 0.32, 0.22, bladeMat, 'lpc');
    });

    // 3. HPC (High-Pressure Compressor Multi-Stage Tapered Core)
    registerSection('hpc', 'HPC Stage 4 Blade Set', -0.5, -0.45, (g, mats) => {
      const drumMat = makeMetal(0x7388a1, 0.88, 0.26);
      const bladeMat = makeMetal(0xa8bdd6, 0.93, 0.18);
      const flangeMat = makeMetal(0x46586e, 0.78, 0.42);
      mats.push(drumMat, bladeMat, flangeMat);

      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.64, 0.72, 1.15, 28), drumMat);
      drum.rotation.z = Math.PI / 2;
      g.add(drum);

      for (let s = 0; s < 4; s++) {
        const sx = -0.4 + s * 0.27;
        const r = 0.66 + s * 0.015;
        const len = 0.38 - s * 0.045;
        addBladeRing(g, 36, r, len, 0.095, 0.025, 0.28, sx, bladeMat, 'hpc');
      }

      const flange = new THREE.Mesh(new THREE.TorusGeometry(0.98, 0.045, 12, 32), flangeMat);
      flange.rotation.y = Math.PI / 2;
      flange.position.x = 0.56;
      g.add(flange);
    });

    // 4. COMBUSTOR (Annular Chamber + Fuel Manifold Ring)
    registerSection('combustor', 'Annular Combustor Liner', 0.68, 0.15, (g, mats) => {
      const linerMat = makeMetal(0x8f7356, 0.78, 0.44);
      const manifoldMat = makeMetal(0xb59573, 0.88, 0.28);
      mats.push(linerMat, manifoldMat);

      const outerLiner = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.88, 0.94, 30), linerMat);
      outerLiner.rotation.z = Math.PI / 2;
      g.add(outerLiner);

      const fuelManifold = new THREE.Mesh(new THREE.TorusGeometry(0.96, 0.045, 12, 32), manifoldMat);
      fuelManifold.rotation.y = Math.PI / 2;
      fuelManifold.position.x = -0.22;
      g.add(fuelManifold);

      // Injector bosses around circumference
      const bossGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.16, 10);
      const bossInst = new THREE.InstancedMesh(bossGeo, manifoldMat, 14);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        dummy.position.set(-0.22, Math.cos(a) * 0.96, Math.sin(a) * 0.96);
        dummy.rotation.set(a, 0, 0);
        dummy.updateMatrix();
        bossInst.setMatrixAt(i, dummy.matrix);
      }
      bossInst.instanceMatrix.needsUpdate = true;
      bossInst.computeBoundingSphere();
      g.add(bossInst);
    });

    // 5. HPT (High-Pressure Turbine Stage 1 — Primary Demo Inspection Component)
    registerSection('hpt', 'HPT Stage 1 Blade Set', 1.56, 0.65, (g, mats) => {
      const discMat = makeMetal(0x9a8268, 0.9, 0.28);
      const bladeMat = makeMetal(0xcbb394, 0.94, 0.19);
      const shroudMat = makeMetal(0x6e5e4f, 0.8, 0.4);
      mats.push(discMat, bladeMat, shroudMat);

      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.64, 0.64, 0.34, 30), discMat);
      disc.rotation.z = Math.PI / 2;
      g.add(disc);

      addBladeRing(g, 32, 0.63, 0.36, 0.12, 0.032, -0.36, 0, bladeMat, 'hpt');

      const tipRing = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.035, 12, 32), shroudMat);
      tipRing.rotation.y = Math.PI / 2;
      g.add(tipRing);
    });

    // 6. LPT (Low-Pressure Turbine Multi-Stage)
    registerSection('lpt', 'LPT Stage 1 Rotor Disc & Blades', 2.38, 1.15, (g, mats) => {
      const discMat = makeMetal(0x7c808a, 0.86, 0.32);
      const bladeMat = makeMetal(0xa8aeb8, 0.9, 0.24);
      mats.push(discMat, bladeMat);

      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.56, 0.92, 28), discMat);
      drum.rotation.z = Math.PI / 2;
      g.add(drum);

      addBladeRing(g, 36, 0.61, 0.42, 0.11, 0.028, -0.32, -0.25, bladeMat, 'lpt');
      addBladeRing(g, 40, 0.58, 0.48, 0.11, 0.028, -0.3, 0.22, bladeMat, 'lpt');
    });

    // 7. EXHAUST NOZZLE (Convergent-Divergent Variable Petals + Cone)
    registerSection('exhaust', 'Variable Exhaust Nozzle Petals', 3.45, 1.75, (g, mats) => {
      const nozzleMat = makeMetal(0x475261, 0.85, 0.34);
      const coneMat = makeMetal(0x5e6978, 0.8, 0.42);
      mats.push(nozzleMat, coneMat);

      const nozzleOuter = new THREE.Mesh(
        new THREE.CylinderGeometry(0.76, 1.04, 1.12, 20, 1, true),
        nozzleMat
      );
      nozzleOuter.material.side = THREE.DoubleSide;
      nozzleOuter.rotation.z = Math.PI / 2;
      g.add(nozzleOuter);

      const exhaustCone = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.25, 24), coneMat);
      exhaustCone.rotation.z = -Math.PI / 2;
      exhaustCone.position.x = 0.08;
      g.add(exhaustCone);
    });

    const applyHighlight = (activeId: EngineSectionId) => {
      for (const sec of sections) {
        const isActive = sec.id === activeId;
        for (const mat of sec.materials) {
          mat.emissive.setHex(isActive ? 0x0ea5e9 : 0x000000);
          mat.emissiveIntensity = isActive ? 0.55 : 0;
        }
      }
    };
    updateHighlightsRef.current = applyHighlight;
    applyHighlight(selectedRef.current);

    const applyCasing = (isCutaway: boolean) => {
      casingGroup.visible = true;
      casingMat.opacity = isCutaway ? 0.24 : 0.62;
    };
    updateCasingRef.current = applyCasing;
    applyCasing(cutawayRef.current);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Coalesced on-demand renderer + software WebGL fence sync
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;
    let currentExplode = 0;
    const _targetCamPos = new THREE.Vector3();
    const _targetLookAt = new THREE.Vector3();
    let animatingCamera = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (status === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 60);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 60);
      }
    };

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;

        let needsAnotherFrame = false;

        // Smoothly damp exploded axial offset
        const targetExp = explodeTargetRef.current;
        if (Math.abs(currentExplode - targetExp) > 0.004) {
          currentExplode = isSoftwareGl
            ? targetExp
            : THREE.MathUtils.lerp(currentExplode, targetExp, 0.18);
          for (const sec of sections) {
            sec.group.position.x = sec.baseX + sec.explodeOffset * currentExplode;
          }
          if (!isSoftwareGl) needsAnotherFrame = true;
        }

        // Camera preset transition
        if (cameraPresetRequestRef.current) {
          const preset = CAMERA_PRESETS[cameraPresetRequestRef.current];
          _targetCamPos.set(...preset.pos);
          _targetLookAt.set(...preset.target);
          cameraPresetRequestRef.current = null;
          animatingCamera = true;
        }

        if (animatingCamera) {
          if (isSoftwareGl) {
            camera.position.copy(_targetCamPos);
            controls.target.copy(_targetLookAt);
            animatingCamera = false;
          } else {
            camera.position.lerp(_targetCamPos, 0.16);
            controls.target.lerp(_targetLookAt, 0.16);
            if (
              camera.position.distanceTo(_targetCamPos) < 0.03 &&
              controls.target.distanceTo(_targetLookAt) < 0.03
            ) {
              animatingCamera = false;
            } else {
              needsAnotherFrame = true;
            }
          }
        }

        controls.update();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (!disposed && (renderDirty || needsAnotherFrame)) {
            requestRender();
          }
        };

        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    requestRenderRef.current = requestRender;
    requestRender();

    const onControlStart = () => {
      animatingCamera = false;
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('change', requestRender);

    // Raycasting for component picking (click vs drag guarded)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };
    let lastHoverTs = 0;

    const getHitSection = (clientX: number, clientY: number): { id: EngineSectionId; label: string } | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableMeshes, false);
      if (hits.length > 0) {
        const hitObj = hits[0].object;
        if (hitObj.userData.sectionId) {
          return {
            id: hitObj.userData.sectionId as EngineSectionId,
            label: String(hitObj.userData.sectionLabel ?? hitObj.userData.sectionId),
          };
        }
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (dist > 6) return; // orbit drag
      const hit = getHitSection(e.clientX, e.clientY);
      if (hit) {
        onSelectRef.current(hit.id);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const now = Date.now();
      if (now - lastHoverTs < 80) return;
      lastHoverTs = now;
      const hit = getHitSection(e.clientX, e.clientY);
      renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
      setHoveredSection(hit ? hit.label : null);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointermove', onPointerMove);

    const resizeObserver = new ResizeObserver(() => {
      if (!container || disposed) return;
      const w = Math.max(container.clientWidth, 320);
      const h = Math.max(container.clientHeight, 320);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      envTarget.dispose();
      brushedBump.dispose();
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        if (mesh.material) {
          if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
          else mesh.material.dispose();
        }
      });
      renderer.dispose();
    };
  }, []);

  const triggerCameraPreset = (preset: CameraPreset) => {
    cameraPresetRequestRef.current = preset;
    requestRenderRef.current?.();
  };

  if (webglError) {
    return (
      <div className="flex h-full min-h-[380px] flex-col items-center justify-center border border-[#223047] bg-[#09101d] p-6 text-center">
        <p className="text-sm font-medium text-slate-200">{webglError}</p>
        <p className="mt-1 text-xs text-slate-400">Use the synchronized 2D cross-section schematic to select engine components.</p>
      </div>
    );
  }

  return (
    <div
      className="relative h-full min-h-[420px] w-full overflow-hidden border border-[#223047] bg-[#09101d]"
      data-testid="engine-3d-viewport"
      data-selected-section={selectedSection}
    >
      {/* Dedicated empty Three.js WebGL canvas mount */}
      <div ref={mountRef} className="h-full w-full" />

      {/* Top-Left Illustrative Model Disclosure */}
      <div className="pointer-events-none absolute top-3 left-3 z-10 border border-[#223047] bg-[#0b1220]/95 px-3 py-1.5">
        <div className="text-xs font-semibold text-slate-100">
          3D Illustrative Engineering Model · Two-Spool Turbofan
        </div>
        <div className="text-[11px] text-amber-400">
          Illustrative geometry only — not a proprietary OEM engine blueprint
        </div>
      </div>

      {/* Hover readout (top-right) */}
      {hoveredSection && (
        <div className="pointer-events-none absolute top-3 right-3 z-10 border border-sky-500/40 bg-[#0b1220]/95 px-2.5 py-1 text-xs text-sky-300">
          Click to select: {hoveredSection}
        </div>
      )}

      {/* Collapsible Bottom Control Dock (solid dark fill, no backdrop-blur over WebGL) */}
      <div className="absolute bottom-2.5 left-1/2 z-10 flex w-[min(96%,740px)] -translate-x-1/2 flex-col items-center">
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          className="flex items-center gap-1 border border-b-0 border-[#223047] bg-[#0f1724] px-2.5 py-0.5 text-[10px] font-medium text-slate-300 hover:text-sky-300"
        >
          {dockOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
          {dockOpen ? 'Hide Controls' : 'Show Controls'}
        </button>

        {dockOpen && (
          <div className="flex w-full items-center justify-between gap-2 overflow-x-auto border border-[#223047] bg-[#0f1724]/95 px-3 py-1.5 text-[11px]">
            <div className="flex shrink-0 items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-sky-400" />
              <label htmlFor="engine-explode-slider" className="whitespace-nowrap text-slate-300">
                Explode
              </label>
              <input
                id="engine-explode-slider"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={explodeFactor}
                onChange={(e) => setExplodeFactor(Number(e.target.value))}
                className="w-20 accent-sky-500"
              />
              <span className="w-8 font-mono text-[10px] text-slate-400">
                {Math.round(explodeFactor * 100)}%
              </span>
            </div>

            <button
              type="button"
              onClick={() => setCutawayCasing((v) => !v)}
              className={`flex shrink-0 items-center gap-1 border px-2 py-1 whitespace-nowrap transition-colors ${
                cutawayCasing
                  ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                  : 'border-[#223047] bg-[#151f30] text-slate-300 hover:text-white'
              }`}
            >
              <Eye className="h-3 w-3" />
              {cutawayCasing ? 'Cutaway' : 'Full Casing'}
            </button>

            <div className="flex shrink-0 items-center gap-1">
              {(
                [
                  ['iso', 'Iso'],
                  ['side', 'Side'],
                  ['front', 'Intake'],
                  ['hot', 'Hot Sec'],
                ] as Array<[CameraPreset, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => triggerCameraPreset(key)}
                  className="border border-[#223047] bg-[#151f30] px-2 py-1 text-[11px] text-slate-300 hover:border-sky-500/60 hover:text-sky-200 whitespace-nowrap"
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                aria-label="Reset 3D view"
                onClick={() => {
                  setExplodeFactor(0);
                  triggerCameraPreset('iso');
                }}
                className="border border-[#223047] bg-[#151f30] p-1 text-slate-300 hover:border-sky-500/60 hover:text-sky-200"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
