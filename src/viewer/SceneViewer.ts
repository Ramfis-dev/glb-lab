import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  applySubdivLevel,
  DEFAULT_SUBDIV_LEVEL,
  type SubdivLevel,
} from '../geometry/subdivision';
import {
  disposeObject3D,
  inspectModel,
  setWireframeOnObject,
  type ModelInspection,
} from './inspect';

export type HeadViewAngle = 'front' | '3quarter' | 'side' | 'back';
export type LightingPreset = 'studio' | 'outdoor' | 'dramatic';

interface CameraState {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

export interface LightingPresetConfig {
  background: number;
  exposure: number;
  envIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  keyColor: number;
  keyIntensity: number;
  keyElevationDeg: number;
  fillColor: number;
  fillIntensity: number;
  fillPos: [number, number, number];
  rimColor: number;
  rimIntensity: number;
  rimPos: [number, number, number];
}

export const LIGHTING_PRESETS: Record<LightingPreset, LightingPresetConfig> = {
  studio: {
    background: 0x131720,
    exposure: 0.96,
    envIntensity: 0.65,
    hemiSky: 0xf2f6ff,
    hemiGround: 0x222a3a,
    hemiIntensity: 0.42,
    keyColor: 0xfffdf8,
    keyIntensity: 1.45,
    keyElevationDeg: 42,
    fillColor: 0xb8d0f2,
    fillIntensity: 0.45,
    fillPos: [-3.4, 2.4, 2.4],
    rimColor: 0xdbeafe,
    rimIntensity: 0.72,
    rimPos: [-1.6, 3.2, -3.8],
  },
  outdoor: {
    background: 0x1f3042,
    exposure: 1.02,
    envIntensity: 0.58,
    hemiSky: 0xaadfff,
    hemiGround: 0x4b7a38,
    hemiIntensity: 0.85,
    keyColor: 0xfff4dc,
    keyIntensity: 2.15,
    keyElevationDeg: 52,
    fillColor: 0x9fd0ff,
    fillIntensity: 0.25,
    fillPos: [-3.2, 2.6, 2.0],
    rimColor: 0xfff3d4,
    rimIntensity: 0.28,
    rimPos: [0.0, 2.8, -4.0],
  },
  dramatic: {
    background: 0x0a0d14,
    exposure: 0.98,
    envIntensity: 0.42,
    hemiSky: 0x627ea8,
    hemiGround: 0x0c101a,
    hemiIntensity: 0.16,
    keyColor: 0xfff6ea,
    keyIntensity: 2.05,
    keyElevationDeg: 32,
    fillColor: 0x3b527a,
    fillIntensity: 0.12,
    fillPos: [-3.4, 1.8, 2.2],
    rimColor: 0x8fd4ff,
    rimIntensity: 1.75,
    rimPos: [-1.4, 2.8, -3.6],
  },
};

export const KEY_LIGHT_RADIUS = 5.5;

export function resolveEnvMapIntensity(material: THREE.Material): number | null {
  const name = material.name;
  if (
    name === 'armor_gold' ||
    name === 'armor_silver' ||
    name === 'armor_gunmetal' ||
    name.startsWith('weapon_')
  ) {
    return 1.65;
  }
  if (name === 'armor_eye_ball') {
    return 1.35;
  }
  if (name === 'armor_jewel') {
    return 1.4;
  }
  if (name === 'armor_white' || name === 'armor_blue' || name === 'armor_orange') {
    return 0.95;
  }
  if (name === 'armor_black_tape') {
    return 0.20;
  }
  if (name === 'armor_eye_dark') {
    return 0.05;
  }
  if (name.startsWith('cape_')) {
    return 0.22;
  }
  return null;
}

/**
 * スマホ・タブレットでのタッチ操作に対応した最小Three.jsビューワ。
 */
export class SceneViewer {
  private readonly container: HTMLElement;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly controls: OrbitControls;
  private readonly grid: THREE.GridHelper;
  private readonly modelSlot: THREE.Group;
  private readonly envRenderTarget: THREE.WebGLRenderTarget;
  private readonly resizeObserver: ResizeObserver;

  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;

  private readonly clayMainMaterial: THREE.MeshStandardMaterial;
  private readonly clayEyeWhiteMaterial: THREE.MeshStandardMaterial;
  private readonly clayEyeIrisMaterial: THREE.MeshStandardMaterial;
  private readonly originalMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();

  private activeModel: THREE.Object3D | null = null;
  private wireframeEnabled = false;
  private clayModeEnabled = false;
  private subdivLevel: SubdivLevel = DEFAULT_SUBDIV_LEVEL;
  private lightingPreset: LightingPreset = 'studio';
  private keyLightAzimuthDeg = 40;
  private animationFrameId: number | null = null;
  private paused = false;
  private disposed = false;

  private homeCamera: CameraState = {
    position: new THREE.Vector3(1.85, 1.45, 2.35),
    target: new THREE.Vector3(0, 0.5, 0),
  };

  constructor(container: HTMLElement) {
    this.container = container;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(LIGHTING_PRESETS.studio.background);

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 200);
    this.camera.position.copy(this.homeCamera.position);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'default',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = LIGHTING_PRESETS.studio.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const canvas = this.renderer.domElement;
    canvas.setAttribute('aria-label', '3Dモデルビューワ');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    container.appendChild(canvas);

    // オフラインでも PBR マテリアルの金属感・粗さが自然に映るスタジオ環境マップ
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
    this.keyLight.target.position.set(0, 1.1, 0);
    this.scene.add(this.keyLight);
    this.scene.add(this.keyLight.target);

    this.fillLight = new THREE.DirectionalLight(0xb8d0f2, 0.45);
    this.scene.add(this.fillLight);

    this.rimLight = new THREE.DirectionalLight(0xdbeafe, 0.72);
    this.scene.add(this.rimLight);

    this.setLightingPreset('studio');

    this.grid = new THREE.GridHelper(10, 10, 0x4b5568, 0x28303e);
    this.grid.position.y = 0;
    this.scene.add(this.grid);

    this.modelSlot = new THREE.Group();
    this.modelSlot.name = 'ViewerModelSlot';
    this.scene.add(this.modelSlot);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.15;
    this.controls.maxDistance = 80;
    this.controls.target.copy(this.homeCamera.target);
    this.controls.update();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.startLoop();
  }

  public setLightingPreset(preset: LightingPreset): void {
    this.lightingPreset = preset;
    const cfg = LIGHTING_PRESETS[preset];

    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.setHex(cfg.background);
    } else {
      this.scene.background = new THREE.Color(cfg.background);
    }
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

    this.updateKeyLightPosition();
  }

  public getLightingPreset(): LightingPreset {
    return this.lightingPreset;
  }

  public setKeyLightAzimuth(degrees: number): void {
    const normalized = ((degrees % 360) + 360) % 360;
    this.keyLightAzimuthDeg = normalized;
    this.updateKeyLightPosition();
  }

  public getKeyLightAzimuth(): number {
    return this.keyLightAzimuthDeg;
  }

  public setModel(root: THREE.Object3D): ModelInspection {
    if (this.activeModel) {
      this.restoreOriginalMaterials(this.activeModel);
      this.modelSlot.remove(this.activeModel);
      disposeObject3D(this.activeModel);
      this.activeModel = null;
    }

    this.activeModel = root;
    this.modelSlot.add(root);
    applySubdivLevel(root, this.subdivLevel);
    this.applyMaterialEnvIntensities(root);
    setWireframeOnObject(root, this.wireframeEnabled);

    const inspection = inspectModel(root);

    if (this.clayModeEnabled) {
      this.applyClayMaterials(root);
    }

    this.frameActiveModel();
    return inspection;
  }

  public getActiveModel(): THREE.Object3D | null {
    return this.activeModel;
  }

  public getSubdivLevel(): SubdivLevel {
    return this.subdivLevel;
  }

  public setSubdivLevel(level: SubdivLevel): ModelInspection | null {
    this.subdivLevel = level;
    if (!this.activeModel) return null;

    const wasClay = this.clayModeEnabled;
    if (wasClay) {
      this.restoreOriginalMaterials(this.activeModel);
    }
    applySubdivLevel(this.activeModel, level);
    setWireframeOnObject(this.activeModel, this.wireframeEnabled);
    const inspection = inspectModel(this.activeModel);
    if (wasClay) {
      this.applyClayMaterials(this.activeModel);
    }
    return inspection;
  }

  public setGridVisible(visible: boolean): void {
    this.grid.visible = visible;
  }

  public setWireframe(enabled: boolean): void {
    this.wireframeEnabled = enabled;
    this.clayMainMaterial.wireframe = enabled;
    this.clayEyeWhiteMaterial.wireframe = enabled;
    this.clayEyeIrisMaterial.wireframe = enabled;
    if (this.activeModel) {
      if (this.clayModeEnabled) {
        this.restoreOriginalMaterials(this.activeModel);
        setWireframeOnObject(this.activeModel, enabled);
        this.applyClayMaterials(this.activeModel);
      } else {
        setWireframeOnObject(this.activeModel, enabled);
      }
    }
  }

  public setClayMode(enabled: boolean): void {
    if (this.clayModeEnabled === enabled) return;
    this.clayModeEnabled = enabled;
    this.clayMainMaterial.wireframe = this.wireframeEnabled;
    this.clayEyeWhiteMaterial.wireframe = this.wireframeEnabled;
    this.clayEyeIrisMaterial.wireframe = this.wireframeEnabled;

    if (!this.activeModel) return;
    if (enabled) {
      this.applyClayMaterials(this.activeModel);
    } else {
      this.restoreOriginalMaterials(this.activeModel);
      setWireframeOnObject(this.activeModel, this.wireframeEnabled);
    }
  }

  /**
   * GLB 書き出し時にクレイオーバーライドや低細分化レベルが混入しないよう、
   * 一時的に元マテリアルかつ本番品質（Level 2）へ復元して処理を実行する。
   */
  public async withOriginalMaterials<T>(fn: (model: THREE.Object3D) => Promise<T>): Promise<T> {
    if (!this.activeModel) {
      throw new Error('モデルが読み込まれていません');
    }
    const model = this.activeModel;
    const wasClay = this.clayModeEnabled;
    const prevLevel = this.subdivLevel;
    const needsSubdivRestore = prevLevel !== DEFAULT_SUBDIV_LEVEL;

    if (wasClay) {
      this.restoreOriginalMaterials(model);
    }
    if (needsSubdivRestore) {
      applySubdivLevel(model, DEFAULT_SUBDIV_LEVEL);
    }
    try {
      return await fn(model);
    } finally {
      if (needsSubdivRestore && this.activeModel === model) {
        applySubdivLevel(model, prevLevel);
        setWireframeOnObject(model, this.wireframeEnabled);
      }
      if (wasClay && this.activeModel === model) {
        this.applyClayMaterials(model);
      }
    }
  }

  public resetView(): void {
    this.camera.position.copy(this.homeCamera.position);
    this.controls.target.copy(this.homeCamera.target);
    this.controls.update();
  }

  public focusOnHead(targetY = 1.80): void {
    this.setHeadView('3quarter', targetY);
  }

  public setHeadView(angle: HeadViewAngle, targetY = 1.80): void {
    const aspect = Math.max(this.camera.aspect, 0.5);
    const baseDistance = 0.72;
    const distance = aspect < 1 ? baseDistance / Math.max(aspect, 0.68) : baseDistance;

    let target: THREE.Vector3;
    let viewDir: THREE.Vector3;
    if (angle === 'front') {
      target = new THREE.Vector3(0, targetY, 0.01);
      viewDir = new THREE.Vector3(0, 0.02, 1).normalize();
    } else if (angle === '3quarter') {
      // 斜め45度（docs/ref/omegamon/head-3quarter.jpg 準拠アングル）
      target = new THREE.Vector3(0, targetY, 0.0);
      viewDir = new THREE.Vector3(-0.707, 0.08, 0.707).normalize();
    } else if (angle === 'side') {
      // -X 側から +X を向き、+Z（顔前方）が画面右を向く側面ビュー（3面図 SIDE VIEW 準拠）
      target = new THREE.Vector3(0, targetY, 0.0);
      viewDir = new THREE.Vector3(-1, 0.02, 0).normalize();
    } else {
      target = new THREE.Vector3(0, targetY, -0.01);
      viewDir = new THREE.Vector3(0, 0.03, -1).normalize();
    }

    this.camera.near = 0.01;
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = 0.16;
    this.camera.position.copy(target).addScaledVector(viewDir, distance);
    this.controls.target.copy(target);
    this.controls.update();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.animationFrameId !== null) {
      window.cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }

    this.resizeObserver.disconnect();
    this.controls.dispose();

    if (this.activeModel) {
      this.restoreOriginalMaterials(this.activeModel);
      this.modelSlot.remove(this.activeModel);
      disposeObject3D(this.activeModel);
      this.activeModel = null;
    }

    this.clayMainMaterial.dispose();
    this.clayEyeWhiteMaterial.dispose();
    this.clayEyeIrisMaterial.dispose();
    this.envRenderTarget.dispose();
    this.grid.geometry.dispose();
    const gridMat = this.grid.material;
    if (Array.isArray(gridMat)) {
      gridMat.forEach((m) => m.dispose());
    } else {
      gridMat.dispose();
    }

    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private updateKeyLightPosition(): void {
    const cfg = LIGHTING_PRESETS[this.lightingPreset];
    const az = THREE.MathUtils.degToRad(this.keyLightAzimuthDeg);
    const el = THREE.MathUtils.degToRad(cfg.keyElevationDeg);
    const cosEl = Math.cos(el);
    this.keyLight.position.set(
      Math.sin(az) * cosEl * KEY_LIGHT_RADIUS,
      Math.sin(el) * KEY_LIGHT_RADIUS + 1.0,
      Math.cos(az) * cosEl * KEY_LIGHT_RADIUS,
    );
    this.keyLight.target.position.set(0, 1.1, 0);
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

  private frameActiveModel(): void {
    const center = new THREE.Vector3(0, 0.5, 0);
    let radius = 0.7;

    if (this.activeModel) {
      this.activeModel.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(this.activeModel);
      if (!box.isEmpty()) {
        const sphere = new THREE.Sphere();
        box.getBoundingSphere(sphere);
        center.copy(sphere.center);
        radius = Math.max(sphere.radius, 0.25);
      }
    }

    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const aspect = Math.max(this.camera.aspect, 0.5);
    const horizontalFactor = Math.min(aspect, 1);
    const fitDistance = (radius / Math.sin(fovRad / 2)) * (1.28 / horizontalFactor);
    const distance = Math.max(fitDistance, 1.35);

    const viewDir = new THREE.Vector3(0.72, 0.42, 0.92).normalize();
    const position = center.clone().addScaledVector(viewDir, distance);

    this.camera.near = Math.max(0.01, distance * 0.005);
    this.camera.far = Math.max(100, distance * 25);
    this.camera.updateProjectionMatrix();

    this.controls.minDistance = Math.max(0.08, radius * 0.4);
    this.controls.maxDistance = Math.max(20, distance * 12);

    this.homeCamera = {
      position,
      target: center,
    };
    this.resetView();
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
  }

  public setPaused(paused: boolean): void {
    if (this.disposed || this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      if (this.animationFrameId !== null) {
        window.cancelAnimationFrame(this.animationFrameId);
        this.animationFrameId = null;
      }
    } else {
      this.handleResize();
      if (this.animationFrameId === null) {
        this.startLoop();
      }
    }
  }

  private startLoop(): void {
    if (this.disposed || this.paused || this.animationFrameId !== null) return;
    const tick = (): void => {
      if (this.disposed || this.paused) {
        this.animationFrameId = null;
        return;
      }
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.animationFrameId = window.requestAnimationFrame(tick);
    };
    tick();
  }
}
