import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  disposeObject3D,
  inspectModel,
  setWireframeOnObject,
  type ModelInspection,
} from './inspect';

export type HeadViewAngle = 'front' | '3quarter' | 'side' | 'back';

interface CameraState {
  position: THREE.Vector3;
  target: THREE.Vector3;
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

  private readonly clayMainMaterial: THREE.MeshStandardMaterial;
  private readonly clayEyeWhiteMaterial: THREE.MeshStandardMaterial;
  private readonly clayEyeIrisMaterial: THREE.MeshStandardMaterial;
  private readonly originalMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();

  private activeModel: THREE.Object3D | null = null;
  private wireframeEnabled = false;
  private clayModeEnabled = false;
  private animationFrameId: number | null = null;
  private disposed = false;

  private homeCamera: CameraState = {
    position: new THREE.Vector3(1.85, 1.45, 2.35),
    target: new THREE.Vector3(0, 0.5, 0),
  };

  constructor(container: HTMLElement) {
    this.container = container;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x131720);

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
    this.renderer.toneMappingExposure = 0.92;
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
    this.scene.environmentIntensity = 0.45;
    roomEnv.dispose();
    pmrem.dispose();

    this.clayMainMaterial = new THREE.MeshStandardMaterial({
      name: 'viewer_clay_main',
      color: 0xcccccc,
      roughness: 0.65,
      metalness: 0.0,
    });
    this.clayEyeWhiteMaterial = new THREE.MeshStandardMaterial({
      name: 'viewer_clay_eye_white',
      color: 0xdadada,
      roughness: 0.6,
      metalness: 0.0,
    });
    this.clayEyeIrisMaterial = new THREE.MeshStandardMaterial({
      name: 'viewer_clay_eye_iris',
      color: 0x9c9c9c,
      roughness: 0.65,
      metalness: 0.0,
    });

    const hemiLight = new THREE.HemisphereLight(0xf2f6ff, 0x1e2536, 0.35);
    this.scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
    keyLight.position.set(3.2, 4.8, 3.8);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 20;
    keyLight.shadow.camera.left = -3;
    keyLight.shadow.camera.right = 3;
    keyLight.shadow.camera.top = 3;
    keyLight.shadow.camera.bottom = -3;
    keyLight.shadow.bias = -0.0005;
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xb8ccee, 0.3);
    fillLight.position.set(-3, 2.2, -3);
    this.scene.add(fillLight);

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

  public setModel(root: THREE.Object3D): ModelInspection {
    if (this.activeModel) {
      this.restoreOriginalMaterials(this.activeModel);
      this.modelSlot.remove(this.activeModel);
      disposeObject3D(this.activeModel);
      this.activeModel = null;
    }

    this.activeModel = root;
    this.modelSlot.add(root);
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
   * GLB 書き出し時にクレイオーバーライドが混入しないよう、一時的に元マテリアルへ復元して処理を実行する。
   */
  public async withOriginalMaterials<T>(fn: (model: THREE.Object3D) => Promise<T>): Promise<T> {
    if (!this.activeModel) {
      throw new Error('モデルが読み込まれていません');
    }
    const model = this.activeModel;
    const wasClay = this.clayModeEnabled;
    if (wasClay) {
      this.restoreOriginalMaterials(model);
    }
    try {
      return await fn(model);
    } finally {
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

  private pickClayMaterial(original: THREE.Material): THREE.Material {
    if (original.name === 'armor_eye_white') {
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

  private startLoop(): void {
    const tick = (): void => {
      if (this.disposed) return;
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.animationFrameId = window.requestAnimationFrame(tick);
    };
    tick();
  }
}
