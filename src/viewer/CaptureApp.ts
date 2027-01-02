import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildOmegamonPartsStub } from '../builders/omegamonParts';
import { buildSphereModel } from '../builders/sphere';
import {
  applySubdivLevel,
  DEFAULT_SUBDIV_LEVEL,
  type SubdivLevel,
} from '../geometry/subdivision';
import { auditObject3D, type GlbAuditResult } from '../geometry/hardSurface';
import { exportObjectToGlb } from '../glb/exporter';
import { loadGlbFromFile } from '../glb/loader';
import { disposeObject3D } from './inspect';
import {
  KEY_LIGHT_RADIUS,
  LIGHTING_PRESETS,
  resolveEnvMapIntensity,
  type HeadViewAngle,
  type LightingPreset,
} from './SceneViewer';

export type CaptureBuiltinSource = 'omegamon' | 'sphere';

export interface CaptureFrustum {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface CaptureViewConfig {
  width: number;
  height: number;
  azimuthDeg: number;
  elevationDeg: number;
  target: [number, number, number];
  frustum: CaptureFrustum;
  cameraDistance?: number;
  isolateNode?: string | null;
  subdivLevel?: SubdivLevel;
  lightingPreset?: LightingPreset;
  keyLightAzimuthDeg?: number;
  clay?: boolean;
  background?: 'transparent' | string | number;
}

export interface CaptureWindowApi {
  ready: boolean;
  setBuiltinSource: (source: CaptureBuiltinSource) => Promise<{ source: string; nodeName: string }>;
  loadGlbBase64: (
    base64: string,
    fileName?: string,
  ) => Promise<{ source: string; fileName: string; byteLength: number }>;
  configureView: (config: CaptureViewConfig) => void;
  renderFrame: () => void;
  capturePngDataUrl: () => string;
  exportGlbBase64: () => Promise<string>;
  auditActiveModel: (maxHeadTriangles?: number) => GlbAuditResult;
  getHeadTopologyMeta: () => Record<string, unknown> | null;
  getModelInfo: () => {
    hasModel: boolean;
    rootName: string | null;
    isolatedNode: string | null;
    isolatedFound: boolean;
    subdivLevel: SubdivLevel;
    clay: boolean;
  };
}

declare global {
  interface Window {
    __GLB_LAB_CAPTURE__?: CaptureWindowApi;
  }
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return window.btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function parseHeadViewParam(raw: string | null): HeadViewAngle | null {
  if (raw === 'front' || raw === 'side' || raw === 'back' || raw === '3quarter') {
    return raw;
  }
  return null;
}

function getDefaultDebugViewConfig(view: HeadViewAngle): CaptureViewConfig {
  const width = Math.max(window.innerWidth, 400);
  const height = Math.max(window.innerHeight, 400);
  const halfH = 0.18;
  const halfW = halfH * (width / height);
  const azimuthByView: Record<HeadViewAngle, number> = {
    front: 0,
    side: -90,
    back: 180,
    '3quarter': -45,
  };
  return {
    width,
    height,
    azimuthDeg: azimuthByView[view],
    elevationDeg: 0,
    target: [0, 1.84, 0],
    frustum: { left: -halfW, right: halfW, top: halfH, bottom: -halfH },
    cameraDistance: 4.0,
    isolateNode: 'HeadGroup',
    subdivLevel: DEFAULT_SUBDIV_LEVEL,
    lightingPreset: 'studio',
    clay: false,
    background: 'transparent',
  };
}

/**
 * アセット3（多方向重ね合わせ検証スクリプト）専用の平行投影・透過背景撮影モード。
 * 通常の 3D Viewer および Landmark Picker とは完全に分離されたコンテキストで動作する。
 */
export class CaptureApp {
  private readonly container: HTMLElement;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.OrthographicCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly envRenderTarget: THREE.WebGLRenderTarget;
  private readonly modelSlot: THREE.Group;

  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;

  private readonly clayMainMaterial: THREE.MeshStandardMaterial;
  private readonly clayEyeWhiteMaterial: THREE.MeshStandardMaterial;
  private readonly clayEyeIrisMaterial: THREE.MeshStandardMaterial;
  private readonly originalMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private readonly originalVisibility = new Map<THREE.Object3D, boolean>();

  private activeModel: THREE.Object3D | null = null;
  private lightingPreset: LightingPreset = 'studio';
  private keyLightAzimuthDeg = 40;
  private subdivLevel: SubdivLevel = DEFAULT_SUBDIV_LEVEL;
  private clayModeEnabled = false;
  private isolatedNodeName: string | null = null;
  private isolatedNodeFound = false;
  private disposed = false;

  constructor(container: HTMLElement) {
    this.container = container;

    this.scene = new THREE.Scene();
    this.scene.background = null;

    this.camera = new THREE.OrthographicCamera(-0.2, 0.2, 0.2, -0.2, 0.01, 20);
    this.camera.position.set(0, 1.84, 4.0);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(0, 1.84, 0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'default',
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setSize(
      Math.max(container.clientWidth, 1),
      Math.max(container.clientHeight, 1),
      false,
    );
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = LIGHTING_PRESETS.studio.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const canvas = this.renderer.domElement;
    canvas.setAttribute('aria-label', 'キャプチャ用3Dキャンバス');
    canvas.style.display = 'block';
    canvas.style.background = 'transparent';
    container.replaceChildren(canvas);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = LIGHTING_PRESETS.studio.envIntensity;
    roomEnv.dispose();
    pmrem.dispose();

    this.clayMainMaterial = new THREE.MeshStandardMaterial({
      name: 'viewer_clay_main',
      color: 0xcccccc,
      roughness: 0.65,
      metalness: 0.0,
      envMapIntensity: 0.35,
    });
    this.clayEyeWhiteMaterial = new THREE.MeshStandardMaterial({
      name: 'viewer_clay_eye_white',
      color: 0xdadada,
      roughness: 0.6,
      metalness: 0.0,
      envMapIntensity: 0.35,
    });
    this.clayEyeIrisMaterial = new THREE.MeshStandardMaterial({
      name: 'viewer_clay_eye_iris',
      color: 0x9c9c9c,
      roughness: 0.65,
      metalness: 0.0,
      envMapIntensity: 0.35,
    });

    this.hemiLight = new THREE.HemisphereLight(0xf2f6ff, 0x222a3a, 0.42);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfffdf8, 1.45);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 20;
    this.keyLight.shadow.camera.left = -3;
    this.keyLight.shadow.camera.right = 3;
    this.keyLight.shadow.camera.top = 3;
    this.keyLight.shadow.camera.bottom = -3;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.target.position.set(0, 1.84, 0);
    this.scene.add(this.keyLight);
    this.scene.add(this.keyLight.target);

    this.fillLight = new THREE.DirectionalLight(0xb8d0f2, 0.45);
    this.scene.add(this.fillLight);

    this.rimLight = new THREE.DirectionalLight(0xdbeafe, 0.72);
    this.scene.add(this.rimLight);

    this.applyLightingPreset('studio', this.keyLightAzimuthDeg, [0, 1.84, 0]);

    this.modelSlot = new THREE.Group();
    this.modelSlot.name = 'CaptureModelSlot';
    this.scene.add(this.modelSlot);

    this.exposeWindowApi();
    this.applyDebugUrlQueryIfPresent();
  }

  public async setBuiltinSource(
    source: CaptureBuiltinSource,
  ): Promise<{ source: string; nodeName: string }> {
    const model =
      source === 'sphere'
        ? buildSphereModel()
        : buildOmegamonPartsStub({ includePlaceholders: true }).root;
    this.setModel(model);
    return { source, nodeName: model.name };
  }

  public async loadGlbBase64(
    base64: string,
    fileName = 'model.glb',
  ): Promise<{ source: string; fileName: string; byteLength: number }> {
    const bytes = base64ToUint8Array(base64);
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const file = new File([buffer], fileName, { type: 'model/gltf-binary' });
    const loaded = await loadGlbFromFile(file);
    this.setModel(loaded.root);
    return {
      source: 'glb',
      fileName: loaded.fileName,
      byteLength: loaded.byteLength,
    };
  }

  public configureView(config: CaptureViewConfig): void {
    const width = Math.max(1, Math.round(config.width));
    const height = Math.max(1, Math.round(config.height));

    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    const canvas = this.renderer.domElement;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    this.container.style.width = `${width}px`;
    this.container.style.height = `${height}px`;

    if (config.background === undefined || config.background === 'transparent') {
      this.scene.background = null;
      this.renderer.setClearColor(0x000000, 0);
    } else {
      const color = new THREE.Color(config.background);
      this.scene.background = color;
      this.renderer.setClearColor(color, 1);
    }

    const nextPreset = config.lightingPreset ?? this.lightingPreset;
    const nextAzimuth = config.keyLightAzimuthDeg ?? this.keyLightAzimuthDeg;
    this.applyLightingPreset(nextPreset, nextAzimuth, config.target);

    if (config.subdivLevel !== undefined) {
      this.setSubdivLevel(config.subdivLevel);
    }
    if (config.clay !== undefined) {
      this.setClayMode(config.clay);
    }
    if (config.isolateNode !== undefined) {
      this.applyNodeIsolation(config.isolateNode);
    }

    const dist = config.cameraDistance ?? 4.0;
    const [tx, ty, tz] = config.target;
    const az = THREE.MathUtils.degToRad(config.azimuthDeg);
    const el = THREE.MathUtils.degToRad(config.elevationDeg);
    const cosEl = Math.cos(el);

    this.camera.position.set(
      tx + dist * Math.sin(az) * cosEl,
      ty + dist * Math.sin(el),
      tz + dist * Math.cos(az) * cosEl,
    );
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(tx, ty, tz);

    this.camera.left = config.frustum.left;
    this.camera.right = config.frustum.right;
    this.camera.top = config.frustum.top;
    this.camera.bottom = config.frustum.bottom;
    this.camera.near = 0.01;
    this.camera.far = 20;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
  }

  public renderFrame(): void {
    if (this.disposed) return;
    if (this.activeModel) {
      this.activeModel.updateMatrixWorld(true);
    }
    this.renderer.render(this.scene, this.camera);
  }

  public capturePngDataUrl(): string {
    this.renderFrame();
    return this.renderer.domElement.toDataURL('image/png');
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (window.__GLB_LAB_CAPTURE__) {
      delete window.__GLB_LAB_CAPTURE__;
    }

    if (this.activeModel) {
      this.restoreOriginalMaterials(this.activeModel);
      this.restoreOriginalVisibility();
      this.modelSlot.remove(this.activeModel);
      disposeObject3D(this.activeModel);
      this.activeModel = null;
    }

    this.clayMainMaterial.dispose();
    this.clayEyeWhiteMaterial.dispose();
    this.clayEyeIrisMaterial.dispose();
    this.envRenderTarget.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  public async exportGlbBase64(): Promise<string> {
    if (!this.activeModel) {
      throw new Error('No active model to export.');
    }
    const wasClay = this.clayModeEnabled;
    if (wasClay) {
      this.restoreOriginalMaterials(this.activeModel);
    }
    try {
      const blob = await exportObjectToGlb(this.activeModel);
      const buffer = await blob.arrayBuffer();
      return uint8ArrayToBase64(new Uint8Array(buffer));
    } finally {
      if (wasClay && this.activeModel) {
        this.applyClayMaterials(this.activeModel);
      }
    }
  }

  public auditActiveModel(maxHeadTriangles = 4000): GlbAuditResult {
    if (!this.activeModel) {
      throw new Error('No active model to audit.');
    }
    return auditObject3D(this.activeModel, { maxHeadTriangles });
  }

  public getHeadTopologyMeta(): Record<string, unknown> | null {
    if (!this.activeModel) return null;
    const head = this.activeModel.getObjectByName('HeadGroup');
    if (!head || !head.userData) return null;
    return { ...head.userData };
  }

  private exposeWindowApi(): void {
    window.__GLB_LAB_CAPTURE__ = {
      ready: true,
      setBuiltinSource: (source) => this.setBuiltinSource(source),
      loadGlbBase64: (base64, fileName) => this.loadGlbBase64(base64, fileName),
      configureView: (config) => this.configureView(config),
      renderFrame: () => this.renderFrame(),
      capturePngDataUrl: () => this.capturePngDataUrl(),
      exportGlbBase64: () => this.exportGlbBase64(),
      auditActiveModel: (maxHeadTriangles) => this.auditActiveModel(maxHeadTriangles),
      getHeadTopologyMeta: () => this.getHeadTopologyMeta(),
      getModelInfo: () => ({
        hasModel: this.activeModel !== null,
        rootName: this.activeModel ? this.activeModel.name : null,
        isolatedNode: this.isolatedNodeName,
        isolatedFound: this.isolatedNodeFound,
        subdivLevel: this.subdivLevel,
        clay: this.clayModeEnabled,
      }),
    };
  }

  private applyDebugUrlQueryIfPresent(): void {
    const params = new URLSearchParams(window.location.search);
    const viewParam = parseHeadViewParam(params.get('view'));
    if (!viewParam) return;
    void this.setBuiltinSource('omegamon').then(() => {
      if (this.disposed) return;
      this.configureView(getDefaultDebugViewConfig(viewParam));
      this.renderFrame();
    });
  }

  private setModel(root: THREE.Object3D): void {
    if (this.activeModel) {
      this.restoreOriginalMaterials(this.activeModel);
      this.restoreOriginalVisibility();
      this.modelSlot.remove(this.activeModel);
      disposeObject3D(this.activeModel);
      this.activeModel = null;
    }

    this.activeModel = root;
    this.modelSlot.add(root);

    this.originalVisibility.clear();
    root.traverse((obj) => {
      this.originalVisibility.set(obj, obj.visible);
    });

    applySubdivLevel(root, this.subdivLevel);
    this.applyMaterialEnvIntensities(root);

    if (this.clayModeEnabled) {
      this.applyClayMaterials(root);
    }

    this.applyNodeIsolation(this.isolatedNodeName);
  }

  private setSubdivLevel(level: SubdivLevel): void {
    if (this.subdivLevel === level && !this.activeModel) return;
    this.subdivLevel = level;
    if (!this.activeModel) return;

    const wasClay = this.clayModeEnabled;
    if (wasClay) {
      this.restoreOriginalMaterials(this.activeModel);
    }
    applySubdivLevel(this.activeModel, level);
    this.applyMaterialEnvIntensities(this.activeModel);
    if (wasClay) {
      this.applyClayMaterials(this.activeModel);
    }
  }

  private setClayMode(enabled: boolean): void {
    if (this.clayModeEnabled === enabled) return;
    this.clayModeEnabled = enabled;
    if (!this.activeModel) return;

    if (enabled) {
      this.applyClayMaterials(this.activeModel);
    } else {
      this.restoreOriginalMaterials(this.activeModel);
    }
  }

  private applyNodeIsolation(nodeName: string | null): void {
    this.isolatedNodeName = nodeName;
    this.isolatedNodeFound = false;
    if (!this.activeModel) return;

    this.restoreOriginalVisibility();
    if (!nodeName || nodeName.trim().length === 0) {
      return;
    }

    const target = this.activeModel.getObjectByName(nodeName);
    if (!target) {
      // 単体GLBなどで対象ノードが存在しない場合は全ノード表示にフォールバック
      return;
    }

    this.isolatedNodeFound = true;
    const keepVisible = new Set<THREE.Object3D>();
    let curr: THREE.Object3D | null = target;
    while (curr) {
      keepVisible.add(curr);
      if (curr === this.activeModel) break;
      curr = curr.parent;
    }
    target.traverse((obj) => {
      keepVisible.add(obj);
    });

    this.activeModel.traverse((obj) => {
      obj.visible = keepVisible.has(obj) ? (this.originalVisibility.get(obj) ?? true) : false;
    });
  }

  private restoreOriginalVisibility(): void {
    for (const [obj, visible] of this.originalVisibility.entries()) {
      obj.visible = visible;
    }
  }

  private applyLightingPreset(
    preset: LightingPreset,
    keyLightAzimuthDeg: number,
    target: [number, number, number],
  ): void {
    this.lightingPreset = preset;
    this.keyLightAzimuthDeg = ((keyLightAzimuthDeg % 360) + 360) % 360;
    const cfg = LIGHTING_PRESETS[preset];

    this.renderer.toneMappingExposure = cfg.exposure;
    this.scene.environmentIntensity = cfg.envIntensity;

    this.hemiLight.color.setHex(cfg.hemiSky);
    this.hemiLight.groundColor.setHex(cfg.hemiGround);
    this.hemiLight.intensity = cfg.hemiIntensity;

    this.keyLight.color.setHex(cfg.keyColor);
    this.keyLight.intensity = cfg.keyIntensity;

    this.fillLight.color.setHex(cfg.fillColor);
    this.fillLight.intensity = cfg.fillIntensity;
    this.fillLight.position.set(cfg.fillPos[0], cfg.fillPos[1], cfg.fillPos[2]);

    this.rimLight.color.setHex(cfg.rimColor);
    this.rimLight.intensity = cfg.rimIntensity;
    this.rimLight.position.set(cfg.rimPos[0], cfg.rimPos[1], cfg.rimPos[2]);

    const az = THREE.MathUtils.degToRad(this.keyLightAzimuthDeg);
    const el = THREE.MathUtils.degToRad(cfg.keyElevationDeg);
    const cosEl = Math.cos(el);
    this.keyLight.position.set(
      Math.sin(az) * cosEl * KEY_LIGHT_RADIUS,
      Math.sin(el) * KEY_LIGHT_RADIUS + 1.0,
      Math.cos(az) * cosEl * KEY_LIGHT_RADIUS,
    );
    this.keyLight.target.position.set(target[0], target[1], target[2]);
    this.keyLight.target.updateMatrixWorld();
  }

  private applyMaterialEnvIntensities(root: THREE.Object3D): void {
    const seen = new Set<THREE.Material>();
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat || seen.has(mat)) continue;
        seen.add(mat);
        if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
        const targetIntensity = resolveEnvMapIntensity(mat);
        if (targetIntensity !== null) {
          mat.envMapIntensity = targetIntensity;
        }
      }
    });
  }

  private pickClayMaterial(original: THREE.Material): THREE.Material {
    if (original.name === 'armor_eye_ball' || original.name === 'armor_eye_white') {
      return this.clayEyeWhiteMaterial;
    }
    if (original.name === 'armor_eye_iris' || original.name === 'armor_eye_dark') {
      return this.clayEyeIrisMaterial;
    }
    return this.clayMainMaterial;
  }

  private applyClayMaterials(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (!this.originalMaterials.has(obj)) {
        this.originalMaterials.set(obj, obj.material);
      }
      const orig = this.originalMaterials.get(obj)!;
      if (Array.isArray(orig)) {
        obj.material = orig.map((m) => this.pickClayMaterial(m));
      } else {
        obj.material = this.pickClayMaterial(orig);
      }
    });
  }

  private restoreOriginalMaterials(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const orig = this.originalMaterials.get(obj);
      if (orig !== undefined) {
        obj.material = orig;
        this.originalMaterials.delete(obj);
      }
    });
  }
}
