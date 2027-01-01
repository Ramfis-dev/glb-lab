import * as THREE from 'three';
import {
  DEFAULT_SUBDIV_LEVEL,
  buildSubdividedGeometry,
  registerSubdivUpdater,
  type CageQuad,
  type EdgeCrease,
  type QuadControlCage,
  type SubdivLevel,
  type Vec2Tuple,
  type Vec3Tuple,
  type VertexCrease,
} from '../geometry/subdivision';

export interface OmegamonHeadDims {
  head: {
    hornCenterTipY: number;
    hornSideTipY: number;
    hornSideSpanX: number;
    topY: number;
    eyeY: number;
    chinY: number;
    width: number;
    depth: number;
  };
  neck: {
    y: number;
    radius: number;
    height: number;
  };
}

export interface OmegamonHeadMaterials {
  armor_white: THREE.MeshStandardMaterial;
  armor_blue: THREE.MeshStandardMaterial;
  armor_gold: THREE.MeshStandardMaterial;
  armor_black_tape: THREE.MeshStandardMaterial;
  armor_eye_dark: THREE.MeshStandardMaterial;
  armor_eye_ball: THREE.MeshStandardMaterial;
}

export interface CageBuildResult {
  cage: QuadControlCage;
  vertexCount: number;
  quadCount: number;
}

const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _ref = new THREE.Vector3();

function addMesh(
  parent: THREE.Object3D,
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.Material | THREE.Material[],
  position: Vec3Tuple = [0, 0, 0],
  rotation: Vec3Tuple = [0, 0, 0],
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.position.set(position[0], position[1], position[2]);
  mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/**
 * 正面(+Z)を中心(u=0.5)、背面シーム(u=0/1)でクリーンに展開する円筒UV。
 * 頬の青い稲妻など将来のテクスチャ貼付向けに連続性を保つ。
 */
function calcHeadUv(
  p: Vec3Tuple,
  sideSign: 1 | -1,
  isBackSeam: boolean,
  anchorY: number,
): Vec2Tuple {
  const worldY = p[1] + anchorY;
  const v = THREE.MathUtils.clamp((worldY - 1.64) / 0.36, 0.0, 1.0);
  if (isBackSeam) {
    return [sideSign === 1 ? 1.0 : 0.0, v];
  }
  const theta = Math.atan2(p[0], p[2] + 0.012);
  const u = THREE.MathUtils.clamp(0.5 + theta / (Math.PI * 2), 0.0, 1.0);
  return [u, v];
}

/**
 * ヘルメット〜中央ツノ〜V字ひさし〜眼窩/アイリム〜頬〜顎ガード〜兜スカートを
 * 左右対称の純粋四角形制御ケージ（60〜120頂点規模）として定義する。
 *
 * 参照寸法（head-3view.jpg 正投影比率ベース）:
 * - 中央ツノ先端 worldY = 2.000 (vertexCrease = Infinity で全細分化レベル固定)
 * - 顎先端 worldY = 1.654
 * - 兜ドーム全幅 ~0.200 (ケージ幅 ~0.214 で Catmull-Clark 収縮を補正)
 * - 兜スカート裾全幅 ~0.268
 *
 * matIdx 0: armor_white / matIdx 1: armor_eye_dark
 */
export function buildHelmetControlCage(anchorY: number, tipWorldY: number): CageBuildResult {
  const vertices: Vec3Tuple[] = [];
  const quads: CageQuad[] = [];
  const creases: EdgeCrease[] = [];
  const vertexCreases: VertexCrease[] = [];

  const y = (wy: number): number => wy - anchorY;

  const addV = (x: number, wy: number, z: number): number => {
    vertices.push([x, y(wy), z]);
    return vertices.length - 1;
  };

  // c=0 (x=0) または isCenter=true は共有1頂点、それ以外は左右対称ペア [left(+X), right(-X)]
  const addSym = (x: number, wy: number, z: number, isCenter = false): [number, number] => {
    if (isCenter || Math.abs(x) < 1e-6) {
      const id = addV(0, wy, z);
      return [id, id];
    }
    return [addV(x, wy, z), addV(-x, wy, z)];
  };

  const addCrease = (a: number, b: number, sharpness: number): void => {
    if (a === b || sharpness <= 0) return;
    creases.push({ edge: [a, b], sharpness });
  };

  const addSymCrease = (pA: [number, number], pB: [number, number], sharpness: number): void => {
    addCrease(pA[0], pB[0], sharpness);
    if (pA[1] !== pA[0] || pB[1] !== pB[0]) {
      addCrease(pA[1], pB[1], sharpness);
    }
  };

  const pushOrientedQuad = (
    vIds: [number, number, number, number],
    outRef: Vec3Tuple,
    sideSign: 1 | -1,
    matIdx: number,
    backSeamMask: [boolean, boolean, boolean, boolean] = [false, false, false, false],
  ): void => {
    const p0 = vertices[vIds[0]];
    const p1 = vertices[vIds[1]];
    const p2 = vertices[vIds[2]];
    _v0.set(p0[0], p0[1], p0[2]);
    _v1.set(p1[0], p1[1], p1[2]);
    _v2.set(p2[0], p2[1], p2[2]);
    _e1.subVectors(_v1, _v0);
    _e2.subVectors(_v2, _v0);
    _n.crossVectors(_e1, _e2);
    _ref.set(outRef[0], outRef[1], outRef[2]);

    const uvs: [Vec2Tuple, Vec2Tuple, Vec2Tuple, Vec2Tuple] = [
      calcHeadUv(vertices[vIds[0]], sideSign, backSeamMask[0], anchorY),
      calcHeadUv(vertices[vIds[1]], sideSign, backSeamMask[1], anchorY),
      calcHeadUv(vertices[vIds[2]], sideSign, backSeamMask[2], anchorY),
      calcHeadUv(vertices[vIds[3]], sideSign, backSeamMask[3], anchorY),
    ];

    if (_n.dot(_ref) >= 0) {
      quads.push({ verts: vIds, uvs, matIdx });
    } else {
      quads.push({
        verts: [vIds[0], vIds[3], vIds[2], vIds[1]],
        uvs: [uvs[0], uvs[3], uvs[2], uvs[1]],
        matIdx,
      });
    }
  };

  // 左右対称ミラー配置（右側は頂点順を反転して対角線を左右完全対称にする）
  const pushMirrorQuad = (
    leftIds: [number, number, number, number],
    rightIds: [number, number, number, number],
    leftOutRef: Vec3Tuple,
    matIdx = 0,
    backSeamMask: [boolean, boolean, boolean, boolean] = [false, false, false, false],
  ): void => {
    pushOrientedQuad(leftIds, leftOutRef, 1, matIdx, backSeamMask);
    pushOrientedQuad(
      [rightIds[0], rightIds[3], rightIds[2], rightIds[1]],
      [-leftOutRef[0], leftOutRef[1], leftOutRef[2]],
      -1,
      matIdx,
      [backSeamMask[0], backSeamMask[3], backSeamMask[2], backSeamMask[1]],
    );
  };

  // --- 1. ドーム制御頂点（COLS = 5: 0°, 26°, 56°, 76°, 128°, 180°） ---
  // 頂点数の厳密内訳: cr(2) + d2(10) + d1(10) + h1(6) + apex(1) + d0(10)
  //   + skStep(5) + skHem(5) + skInner(5) + face(9x7=63) + sb(2) = 119頂点
  const crTop = addV(0, 1.898, -0.044);
  const crBack = addV(0, 1.886, -0.098);

  // d2: 上部ドーム環（d2[0]は中央ツノ後縁の根元、d2[1]は後側根元）
  const d2: Array<[number, number]> = [
    addSym(0, 1.868, 0.036, true),       // 0:  horn back root
    addSym(0.026, 1.872, 0.028),         // 1: horn back-side root
    addSym(0.078, 1.872, -0.008),        // 2: upper crown side
    addSym(0.094, 1.868, -0.056),        // 3: rear-side crown
    addSym(0.074, 1.866, -0.112),        // 4: rear quarter crown
    addSym(0, 1.864, -0.130, true),      // 5: rear crown center
  ];

  // d1: 中段ドーム環（d1[0]は中央ツノ前縁の根元、d1[1]は前側根元）
  const d1: Array<[number, number]> = [
    addSym(0, 1.800, 0.136, true),       // 0: horn front root
    addSym(0.032, 1.824, 0.088),         // 1: horn front-side root
    addSym(0.092, 1.828, 0.042),         // 2: temple dome
    addSym(0.116, 1.816, -0.018),        // 3: side dome
    addSym(0.104, 1.818, -0.110),        // 4: rear-side dome
    addSym(0, 1.820, -0.144, true),      // 5: rear dome center
  ];

  // d0: 額V字ひさし前縁(c=0..3) & 兜スカート上端ライン(c=3..5)
  const d0: Array<[number, number]> = [
    addSym(0, 1.744, 0.146, true),       // 0: V-brow front apex
    addSym(0.038, 1.762, 0.124),         // 1: mid-eye brow
    addSym(0.078, 1.780, 0.082),         // 2: outer-eye brow
    addSym(0.104, 1.770, 0.030),         // 3: temple corner (skirt start)
    addSym(0.110, 1.760, -0.086),        // 4: rear-side skirt top
    addSym(0, 1.758, -0.136, true),      // 5: rear skirt top center
  ];

  // --- 2. 中央白ツノ（6頂点開口 [d1[0], d1[1]L, d2[1]L, d2[0], d2[1]R, d1[1]R] から一体ロフト） ---
  const h1F = addV(0, 1.896, 0.136);
  const h1FL = addV(0.020, 1.898, 0.102);
  const h1BL = addV(0.016, 1.906, 0.076);
  const h1B = addV(0, 1.912, 0.070);
  const h1BR = addV(-0.016, 1.906, 0.076);
  const h1FR = addV(-0.020, 1.898, 0.102);
  const hornApex = addV(0, tipWorldY, 0.136);

  // ツノ先端を完全固定（Subdiv 0/1/2 すべてで maxY === 2.000 を厳密維持）
  vertexCreases.push({ vertex: hornApex, sharpness: Infinity });

  // --- 3. 兜スカート（c = 3..5, 参照図のフレア形状・内縁を頬側面へ密着） ---
  const skStep: Array<[number, number]> = [
    addSym(0.112, 1.766, 0.034),         // c=3
    addSym(0.120, 1.756, -0.094),        // c=4
    addSym(0, 1.754, -0.144, true),      // c=5
  ];
  const skHem: Array<[number, number]> = [
    addSym(0.140, 1.678, 0.032),         // c=3
    addSym(0.150, 1.686, -0.116),        // c=4
    addSym(0, 1.690, -0.168, true),      // c=5
  ];
  const skInner: Array<[number, number]> = [
    addSym(0.086, 1.690, 0.014),         // c=3: tucked into cheek side to close front daylight gap
    addSym(0.116, 1.694, -0.098),        // c=4
    addSym(0, 1.698, -0.146, true),      // c=5
  ];

  // --- 4. 前顔面・4層眼窩・アイリム・頬・口元・V字顎ガード（c = 0..3） ---
  const eyeRimTop: Array<[number, number]> = [
    addSym(0, 1.742, 0.112, true),
    addSym(0.036, 1.758, 0.094),
    addSym(0.072, 1.774, 0.058),
    addSym(0.094, 1.766, 0.022),
  ];
  const socketDeep: Array<[number, number]> = [
    addSym(0, 1.738, 0.082, true),
    addSym(0.034, 1.752, 0.044),
    addSym(0.066, 1.762, 0.032),
    addSym(0.084, 1.756, 0.014),
  ];
  const eyeRimBot: Array<[number, number]> = [
    addSym(0, 1.735, 0.112, true),
    addSym(0.036, 1.740, 0.092),
    addSym(0.072, 1.750, 0.058),
    addSym(0.092, 1.750, 0.022),
  ];
  const cheekTop: Array<[number, number]> = [
    addSym(0, 1.734, 0.130, true),
    addSym(0.038, 1.738, 0.108),
    addSym(0.074, 1.746, 0.070),
    addSym(0.096, 1.748, 0.028),
  ];
  const muzzlePeak: Array<[number, number]> = [
    addSym(0, 1.720, 0.134, true),
    addSym(0.036, 1.722, 0.110),
    addSym(0.068, 1.726, 0.068),
    addSym(0.088, 1.728, 0.024),
  ];
  const mouthRecess: Array<[number, number]> = [
    addSym(0, 1.706, 0.100, true),
    addSym(0.032, 1.702, 0.088),
    addSym(0.060, 1.712, 0.058),
    addSym(0.080, 1.718, 0.022),
  ];
  const chinTop: Array<[number, number]> = [
    addSym(0, 1.696, 0.118, true),
    addSym(0.034, 1.686, 0.102),
    addSym(0.064, 1.712, 0.066),
    addSym(0.084, 1.720, 0.024),
  ];
  const chinBot: Array<[number, number]> = [
    addSym(0, 1.652, 0.124, true),
    addSym(0.036, 1.668, 0.098),
    addSym(0.064, 1.682, 0.058),
    addSym(0.080, 1.690, 0.020),
  ];
  const chinUnder: Array<[number, number]> = [
    addSym(0, 1.672, 0.036, true),
    addSym(0.030, 1.676, 0.028),
    addSym(0.054, 1.682, 0.020),
    addSym(0.072, 1.686, 0.012),
  ];
  // 頬側面をスカート内側へ閉じる補助頂点 (sb)
  const sb: [number, number] = addSym(0.082, 1.698, -0.002);

  // =========================================================================
  // クワッド面構築（すべて純粋四角形・2多様体・左右完全対称）
  // =========================================================================

  // A. クラウンキャップ（6四角形、極三角なし）
  pushMirrorQuad(
    [crTop, d2[0][0], d2[1][0], d2[2][0]],
    [crTop, d2[0][1], d2[1][1], d2[2][1]],
    [0.25, 0.96, 0.0],
  );
  pushMirrorQuad(
    [crTop, d2[2][0], d2[3][0], crBack],
    [crTop, d2[2][1], d2[3][1], crBack],
    [0.45, 0.88, -0.25],
  );
  pushMirrorQuad(
    [crBack, d2[3][0], d2[4][0], d2[5][0]],
    [crBack, d2[3][1], d2[4][1], d2[5][1]],
    [0.35, 0.78, -0.52],
    0,
    [false, false, false, true],
  );

  // B. d2 -> d1 ドーム帯（c=0の左右2四角形のみツノ開口として除外）
  for (let c = 1; c < 5; c += 1) {
    const isBack = c + 1 === 5;
    const th = (c / 5) * Math.PI;
    pushMirrorQuad(
      [d2[c][0], d2[c + 1][0], d1[c + 1][0], d1[c][0]],
      [d2[c][1], d2[c + 1][1], d1[c + 1][1], d1[c][1]],
      [Math.sin(th) * 0.85, 0.45, Math.cos(th) * 0.85],
      0,
      [false, isBack, isBack, false],
    );
  }

  // C. 中央白ツノ（6四角形ロフト + 対称3カイト四角形キャップ）
  const h0Ring: [number, number, number, number, number, number] = [
    d1[0][0], d1[1][0], d2[1][0], d2[0][0], d2[1][1], d1[1][1],
  ];
  const h1Ring: [number, number, number, number, number, number] = [
    h1F, h1FL, h1BL, h1B, h1BR, h1FR,
  ];
  const hornOutDirs: Vec3Tuple[] = [
    [0.65, 0.12, 0.75],
    [0.98, 0.08, 0.05],
    [0.65, 0.16, -0.75],
    [-0.65, 0.16, -0.75],
    [-0.98, 0.08, 0.05],
    [-0.65, 0.12, 0.75],
  ];
  for (let i = 0; i < 6; i += 1) {
    const next = (i + 1) % 6;
    pushOrientedQuad(
      [h0Ring[i], h0Ring[next], h1Ring[next], h1Ring[i]],
      hornOutDirs[i],
      i < 3 ? 1 : -1,
      0,
    );
  }
  // 先端キャップ（左右対称: 前面Q3が自己対称、側面Q1/Q2が鏡映対称）
  pushOrientedQuad([h1F, h1FL, hornApex, h1FR], [0, 0.22, 0.97], 1, 0);
  pushOrientedQuad([h1FL, h1BL, h1B, hornApex], [0.92, 0.22, -0.32], 1, 0);
  pushOrientedQuad([h1FR, hornApex, h1B, h1BR], [-0.92, 0.22, -0.32], -1, 0);

  // D. d1 -> d0 額〜側〜後頭部ドーム帯
  for (let c = 0; c < 5; c += 1) {
    const isBack = c + 1 === 5;
    const th = ((c + 0.5) / 5) * Math.PI;
    pushMirrorQuad(
      [d1[c][0], d1[c + 1][0], d0[c + 1][0], d0[c][0]],
      [d1[c][1], d1[c + 1][1], d0[c + 1][1], d0[c][1]],
      [Math.sin(th) * 0.94, 0.22, Math.cos(th) * 0.94],
      0,
      [false, isBack, isBack, false],
    );
  }

  // E. 兜スカート（c=3..5: ステップ上面・外殻・裾リターン + 前面厚みキャップ）
  for (let i = 0; i < 2; i += 1) {
    const c = i + 3;
    const isBack = c + 1 === 5;
    const th = ((c + 0.5) / 5) * Math.PI;
    pushMirrorQuad(
      [d0[c][0], d0[c + 1][0], skStep[i + 1][0], skStep[i][0]],
      [d0[c][1], d0[c + 1][1], skStep[i + 1][1], skStep[i][1]],
      [Math.sin(th) * 0.35, 0.93, Math.cos(th) * 0.35],
      0,
      [false, isBack, isBack, false],
    );
    pushMirrorQuad(
      [skStep[i][0], skStep[i + 1][0], skHem[i + 1][0], skHem[i][0]],
      [skStep[i][1], skStep[i + 1][1], skHem[i + 1][1], skHem[i][1]],
      [Math.sin(th), 0.14, Math.cos(th)],
      0,
      [false, isBack, isBack, false],
    );
    pushMirrorQuad(
      [skHem[i][0], skHem[i + 1][0], skInner[i + 1][0], skInner[i][0]],
      [skHem[i][1], skHem[i + 1][1], skInner[i + 1][1], skInner[i][1]],
      [Math.sin(th) * 0.2, -0.96, Math.cos(th) * 0.2],
      0,
      [false, isBack, isBack, false],
    );
  }
  // 兜スカート前端(c=3)の厚みキャップ
  pushMirrorQuad(
    [d0[3][0], skStep[0][0], skHem[0][0], skInner[0][0]],
    [d0[3][1], skStep[0][1], skHem[0][1], skInner[0][1]],
    [0.35, -0.05, 0.93],
    0,
  );

  // F. 前顔面バンド群（c = 0..3）
  const faceBands: Array<{
    top: Array<[number, number]>;
    bot: Array<[number, number]>;
    outRef: Vec3Tuple;
    matIdx: number;
  }> = [
    { top: d0, bot: eyeRimTop, outRef: [0.18, -0.92, 0.32], matIdx: 0 },
    { top: eyeRimTop, bot: socketDeep, outRef: [0.12, -0.52, 0.84], matIdx: 1 },
    { top: socketDeep, bot: eyeRimBot, outRef: [0.12, 0.48, 0.86], matIdx: 1 },
    { top: eyeRimBot, bot: cheekTop, outRef: [0.18, 0.94, 0.28], matIdx: 0 },
    { top: cheekTop, bot: muzzlePeak, outRef: [0.42, 0.06, 0.90], matIdx: 0 },
    { top: muzzlePeak, bot: mouthRecess, outRef: [0.22, -0.92, 0.28], matIdx: 0 },
    { top: mouthRecess, bot: chinTop, outRef: [0.20, 0.94, 0.26], matIdx: 0 },
    { top: chinTop, bot: chinBot, outRef: [0.42, -0.18, 0.88], matIdx: 0 },
    { top: chinBot, bot: chinUnder, outRef: [0.22, -0.95, -0.18], matIdx: 0 },
  ];

  for (const band of faceBands) {
    for (let c = 0; c < 3; c += 1) {
      pushMirrorQuad(
        [band.top[c][0], band.top[c + 1][0], band.bot[c + 1][0], band.bot[c][0]],
        [band.top[c][1], band.top[c + 1][1], band.bot[c + 1][1], band.bot[c][1]],
        band.outRef,
        band.matIdx,
      );
    }
  }

  // G. 頬側面(c=3)の完全密閉（5四角形ラダーでスカート内壁へ接続）
  pushMirrorQuad(
    [d0[3][0], eyeRimTop[3][0], socketDeep[3][0], skInner[0][0]],
    [d0[3][1], eyeRimTop[3][1], socketDeep[3][1], skInner[0][1]],
    [0.95, 0.05, 0.25],
    0,
  );
  pushMirrorQuad(
    [skInner[0][0], socketDeep[3][0], eyeRimBot[3][0], sb[0]],
    [skInner[0][1], socketDeep[3][1], eyeRimBot[3][1], sb[1]],
    [0.95, 0.0, 0.22],
    0,
  );
  pushMirrorQuad(
    [sb[0], eyeRimBot[3][0], cheekTop[3][0], chinUnder[3][0]],
    [sb[1], eyeRimBot[3][1], cheekTop[3][1], chinUnder[3][1]],
    [0.95, -0.04, 0.22],
    0,
  );
  pushMirrorQuad(
    [chinUnder[3][0], cheekTop[3][0], muzzlePeak[3][0], chinBot[3][0]],
    [chinUnder[3][1], cheekTop[3][1], muzzlePeak[3][1], chinBot[3][1]],
    [0.95, -0.06, 0.22],
    0,
  );
  pushMirrorQuad(
    [chinBot[3][0], muzzlePeak[3][0], mouthRecess[3][0], chinTop[3][0]],
    [chinBot[3][1], muzzlePeak[3][1], mouthRecess[3][1], chinTop[3][1]],
    [0.95, -0.06, 0.22],
    0,
  );

  // =========================================================================
  // セミシャープ・クリース指定
  // - 0.0: 後頭部ドーム / 側頭部 / 兜スカート外殻（完全スムース）
  // - 1.6〜2.0: 細いベベルハイライトが走る騎士装甲エッジ
  // - Infinity: アイリム境界・スカート内縁・ツノ先端の完全ハードエッジ
  // =========================================================================

  // 中央ツノの4稜線（前・左・後・右）＋額中央峰
  addCrease(d1[0][0], h1F, 2.0);
  addCrease(h1F, hornApex, 2.0);
  addCrease(d1[1][0], h1FL, 2.0);
  addCrease(h1FL, hornApex, 2.0);
  addCrease(d2[0][0], h1B, 1.8);
  addCrease(h1B, hornApex, 1.8);
  addCrease(d1[1][1], h1FR, 2.0);
  addCrease(h1FR, hornApex, 2.0);
  addCrease(d1[0][0], d0[0][0], 2.2); // 額中央峰

  // V字ひさし前縁（d0[0..3]）
  for (let c = 0; c < 3; c += 1) {
    addSymCrease(d0[c], d0[c + 1], 2.2);
  }
  vertexCreases.push({ vertex: d0[0][0], sharpness: 2.0 });

  // 眼窩アイリム境界（完全ハードエッジで白装甲と黒眼窩をシャープに分離）
  for (let c = 0; c < 3; c += 1) {
    addSymCrease(eyeRimTop[c], eyeRimTop[c + 1], Infinity);
    addSymCrease(eyeRimBot[c], eyeRimBot[c + 1], Infinity);
    addSymCrease(cheekTop[c], cheekTop[c + 1], 1.7);
    addSymCrease(muzzlePeak[c], muzzlePeak[c + 1], 2.0);
    addSymCrease(mouthRecess[c], mouthRecess[c + 1], 1.8);
    addSymCrease(chinTop[c], chinTop[c + 1], 2.2);
    addSymCrease(chinBot[c], chinBot[c + 1], 2.2);
  }

  // 顔中央の縦エッジ（鼻梁・口元・顎V字先端）
  addCrease(muzzlePeak[0][0], mouthRecess[0][0], 2.0);
  addCrease(chinTop[0][0], chinBot[0][0], 2.2);
  vertexCreases.push({ vertex: chinBot[0][0], sharpness: 2.0 });

  // 兜スカート段差・裾エッジ・前端縁
  for (let i = 0; i < 2; i += 1) {
    const c = i + 3;
    addSymCrease(d0[c], d0[c + 1], 1.8);
    addSymCrease(skStep[i], skStep[i + 1], 1.8);
    addSymCrease(skHem[i], skHem[i + 1], 2.0);
    addSymCrease(skInner[i], skInner[i + 1], Infinity);
  }
  addSymCrease(d0[3], skStep[0], 1.8);
  addSymCrease(skStep[0], skHem[0], 2.0);
  addSymCrease(skHem[0], skInner[0], 2.0);
  addSymCrease(d0[3], skInner[0], 1.6);

  return {
    cage: { vertices, quads, creases, vertexCreases },
    vertexCount: vertices.length,
    quadCount: quads.length,
  };
}

/**
 * 眼球の第4層：白目・青グラデーション虹彩・瞳孔・ハイライトの高精細 CanvasTexture (512x512)。
 */
function createEyeCanvasTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const cx = size * 0.5;
  const cy = size * 0.5;

  ctx.fillStyle = '#f5f8fc';
  ctx.fillRect(0, 0, size, size);

  const scleraVig = ctx.createRadialGradient(cx, cy, size * 0.16, cx, cy, size * 0.5);
  scleraVig.addColorStop(0, 'rgba(245, 248, 252, 0)');
  scleraVig.addColorStop(0.75, 'rgba(182, 198, 224, 0.28)');
  scleraVig.addColorStop(1, 'rgba(40, 56, 86, 0.72)');
  ctx.fillStyle = scleraVig;
  ctx.fillRect(0, 0, size, size);

  const topShadow = ctx.createLinearGradient(0, size * 0.18, 0, size * 0.44);
  topShadow.addColorStop(0, 'rgba(15, 26, 48, 0.48)');
  topShadow.addColorStop(1, 'rgba(15, 26, 48, 0)');
  ctx.fillStyle = topShadow;
  ctx.fillRect(0, 0, size, size * 0.44);

  const irisR = size * 0.255;
  ctx.beginPath();
  ctx.arc(cx, cy, irisR + 8, 0, Math.PI * 2);
  ctx.fillStyle = '#081529';
  ctx.fill();

  const irisGrad = ctx.createLinearGradient(cx, cy - irisR, cx, cy + irisR);
  irisGrad.addColorStop(0.0, '#0b3582');
  irisGrad.addColorStop(0.45, '#1d7be6');
  irisGrad.addColorStop(0.80, '#54d0ff');
  irisGrad.addColorStop(1.0, '#a8eeff');
  ctx.beginPath();
  ctx.arc(cx, cy, irisR, 0, Math.PI * 2);
  ctx.fillStyle = irisGrad;
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, irisR, 0, Math.PI * 2);
  ctx.clip();
  for (let i = 0; i < 48; i += 1) {
    const a = (i / 48) * Math.PI * 2;
    ctx.strokeStyle =
      i % 2 === 0 ? 'rgba(190, 238, 255, 0.22)' : 'rgba(8, 30, 82, 0.22)';
    ctx.lineWidth = i % 3 === 0 ? 3.2 : 1.8;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * irisR * 0.36, cy + Math.sin(a) * irisR * 0.36);
    ctx.lineTo(cx + Math.cos(a) * irisR * 0.98, cy + Math.sin(a) * irisR * 0.98);
    ctx.stroke();
  }
  ctx.restore();

  const crescentGrad = ctx.createRadialGradient(
    cx,
    cy + irisR * 0.45,
    irisR * 0.05,
    cx,
    cy + irisR * 0.45,
    irisR * 0.65,
  );
  crescentGrad.addColorStop(0, 'rgba(196, 245, 255, 0.72)');
  crescentGrad.addColorStop(1, 'rgba(84, 208, 255, 0)');
  ctx.beginPath();
  ctx.arc(cx, cy, irisR * 0.92, 0, Math.PI * 2);
  ctx.fillStyle = crescentGrad;
  ctx.fill();

  const pupilR = size * 0.11;
  ctx.beginPath();
  ctx.arc(cx, cy, pupilR, 0, Math.PI * 2);
  ctx.fillStyle = '#050810';
  ctx.fill();

  ctx.save();
  ctx.translate(cx - irisR * 0.36, cy - irisR * 0.34);
  ctx.rotate(-0.38);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.ellipse(0, 0, 26, 17, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.beginPath();
  ctx.arc(cx + irisR * 0.34, cy + irisR * 0.28, 9, 0, Math.PI * 2);
  ctx.fill();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function createOvoidEyeballGeometry(rx: number, ry: number, rz: number): THREE.BufferGeometry {
  const geom = new THREE.SphereGeometry(1, 32, 24);
  const pos = geom.getAttribute('position');
  const uv = geom.getAttribute('uv');

  for (let i = 0; i < pos.count; i += 1) {
    const nx = pos.getX(i);
    const ny = pos.getY(i);
    const nz = pos.getZ(i);

    pos.setXYZ(i, nx * rx, ny * ry, nz * rz);

    const theta = Math.acos(THREE.MathUtils.clamp(nz, -1, 1));
    const lenXY = Math.hypot(nx, ny);
    if (lenXY < 1e-6) {
      uv.setXY(i, 0.5, 0.5);
    } else {
      const projR = Math.min(0.49, (theta / (Math.PI * 0.55)) * 0.5);
      uv.setXY(
        i,
        0.5 + (nx / lenXY) * projR,
        0.5 + (ny / lenXY) * projR,
      );
    }
  }

  geom.computeVertexNormals();
  uv.needsUpdate = true;
  return geom;
}

function createSmoothGoldHornGeometry(
  baseWorld: Vec3Tuple,
  tipWorld: Vec3Tuple,
  baseRadius: number,
  anchorY: number,
): THREE.BufferGeometry {
  const from = new THREE.Vector3(baseWorld[0], baseWorld[1] - anchorY, baseWorld[2]);
  const to = new THREE.Vector3(tipWorld[0], tipWorld[1] - anchorY, tipWorld[2]);
  const dir = new THREE.Vector3().subVectors(to, from);
  const length = dir.length();

  const geom = new THREE.ConeGeometry(baseRadius, length, 24, 1);
  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.clone().normalize(),
  );
  geom.applyQuaternion(quat);
  const center = new THREE.Vector3().copy(from).addScaledVector(dir, 0.5);
  geom.translate(center.x, center.y, center.z);
  return geom;
}

function createIntegratedFangGeometry(sign: 1 | -1, anchorY: number): THREE.BufferGeometry {
  const y = (wy: number): number => wy - anchorY;
  const vIn: Vec3Tuple = [sign * 0.029, y(1.720), 0.094];
  const vOut: Vec3Tuple = [sign * 0.042, y(1.722), 0.080];
  const vBIn: Vec3Tuple = [sign * 0.029, y(1.720), 0.080];
  const vBOut: Vec3Tuple = [sign * 0.041, y(1.722), 0.068];
  const vTip: Vec3Tuple = [sign * 0.034, y(1.694), 0.092];

  const positions: number[] = [];
  const uvs: number[] = [];
  const pushTri = (a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple): void => {
    positions.push(...a, ...b, ...c);
    uvs.push(0, 1, 1, 1, 0.5, 0);
  };
  if (sign === 1) {
    pushTri(vIn, vOut, vTip);
    pushTri(vOut, vBOut, vTip);
    pushTri(vBOut, vBIn, vTip);
    pushTri(vBIn, vIn, vTip);
  } else {
    pushTri(vOut, vIn, vTip);
    pushTri(vBOut, vOut, vTip);
    pushTri(vBIn, vBOut, vTip);
    pushTri(vIn, vBIn, vTip);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  return geom;
}

/**
 * オメガモン頭部＋首元（第3段階：純粋四角形制御ケージ＋セミシャープ Catmull-Clark 細分化曲面）。
 * - 制御ケージ（119頂点規模）を本番デフォルト Level 2 で細分化
 * - ビューワから Subdiv 0 (ケージ) / 1 / 2 を即時切替可能、GLB書出しは常に Level 2
 * - +Z 前方、中央ツノ先端 worldY = 2.000 厳密一致、負スケール不使用
 */
export function buildOmegamonHead(
  dims: OmegamonHeadDims,
  materials: OmegamonHeadMaterials,
  initialSubdivLevel: SubdivLevel = DEFAULT_SUBDIV_LEVEL,
): THREE.Group {
  const { head, neck } = dims;
  const anchorY = neck.y;
  const y = (wy: number): number => wy - anchorY;

  const { cage, vertexCount, quadCount } = buildHelmetControlCage(anchorY, head.hornCenterTipY);

  const group = new THREE.Group();
  group.name = 'HeadGroup';
  group.position.set(0, anchorY, 0);
  group.userData = {
    partKey: 'head',
    label: '頭部',
    isSculpted: true,
    isUnifiedMesh: true,
    cageVertexCount: vertexCount,
    cageQuadCount: quadCount,
  };

  // --- 1. 首元（黒ビニールテープ巻き風・5段リング） ---
  const neckCoreGeom = new THREE.CylinderGeometry(
    neck.radius * 0.90,
    neck.radius * 1.02,
    0.122,
    22,
  );
  neckCoreGeom.scale(0.95, 1, 1.02);
  addMesh(
    group,
    'HeadNeckCoreMesh',
    neckCoreGeom,
    materials.armor_black_tape,
    [0, y(1.646), -0.014],
    [0.08, 0, 0],
  );

  const ringY = [1.604, 1.622, 1.640, 1.658, 1.676];
  const ringZ = [-0.018, -0.016, -0.014, -0.012, -0.010];
  const ringRadius = [0.054, 0.0525, 0.051, 0.0495, 0.048];
  const ringTiltZ = [0.032, -0.036, 0.040, -0.028, 0.032];

  for (let i = 0; i < ringY.length; i += 1) {
    const torus = new THREE.TorusGeometry(ringRadius[i], 0.0105, 10, 26);
    torus.rotateX(Math.PI / 2);
    torus.scale(0.98, 1.12, 1.06);
    addMesh(
      group,
      `HeadNeckTapeRing${i + 1}Mesh`,
      torus,
      materials.armor_black_tape,
      [0, y(ringY[i]), ringZ[i]],
      [0.08, 0, ringTiltZ[i]],
    );
  }

  // --- 2. 制御ケージ＋Catmull-Clark 細分化一体ヘルメット ---
  let currentLevel: SubdivLevel = initialSubdivLevel;
  const helmetMesh = addMesh(
    group,
    'HeadUnifiedHelmetMesh',
    buildSubdividedGeometry(cage, currentLevel),
    [materials.armor_white, materials.armor_eye_dark],
  );

  // WeakMap レジストリへ細分化レベル更新関数を登録（GLBシリアライズ対象外）
  registerSubdivUpdater(group, (level: SubdivLevel) => {
    if (level === currentLevel) return;
    currentLevel = level;
    const prevGeom = helmetMesh.geometry;
    helmetMesh.geometry = buildSubdividedGeometry(cage, level);
    prevGeom.dispose();
  });

  // 頭蓋内部の遮光ライナー（下から覗いたときの完全遮光）
  const undercapGeom = new THREE.CylinderGeometry(0.078, 0.060, 0.058, 20);
  undercapGeom.scale(0.98, 1, 1.02);
  addMesh(
    group,
    'HeadSkullUndercapMesh',
    undercapGeom,
    materials.armor_black_tape,
    [0, y(1.706), -0.014],
  );

  // --- 3. 凹型眼窩＋アイリムの内側に収める偏平卵型ドーム眼球＋高精細Canvasテクスチャ ---
  const eyeTexture = createEyeCanvasTexture();
  if (eyeTexture) {
    if (materials.armor_eye_ball.map) {
      materials.armor_eye_ball.map.dispose();
    }
    materials.armor_eye_ball.map = eyeTexture;
    materials.armor_eye_ball.needsUpdate = true;
  }

  const leftEyeGeom = createOvoidEyeballGeometry(0.0225, 0.0185, 0.0095);
  addMesh(
    group,
    'HeadLeftEyeballMesh',
    leftEyeGeom,
    materials.armor_eye_ball,
    [0.036, y(1.756), 0.064],
    [0.03, 0.22, 0],
  );

  const rightEyeGeom = createOvoidEyeballGeometry(0.0225, 0.0185, 0.0095);
  addMesh(
    group,
    'HeadRightEyeballMesh',
    rightEyeGeom,
    materials.armor_eye_ball,
    [-0.036, y(1.756), 0.064],
    [0.03, -0.22, 0],
  );

  // --- 4. 口元の小さな牙 ---
  addMesh(group, 'HeadLeftFangMesh', createIntegratedFangGeometry(1, anchorY), materials.armor_white);
  addMesh(group, 'HeadRightFangMesh', createIntegratedFangGeometry(-1, anchorY), materials.armor_white);

  // --- 5. 左右金ツノ（根元をワイド化したドーム内部へ埋没＋24角滑らか円錐） ---
  addMesh(
    group,
    'HeadLeftHornMesh',
    createSmoothGoldHornGeometry([0.074, 1.800, -0.012], [0.158, 1.916, -0.106], 0.023, anchorY),
    materials.armor_gold,
  );
  addMesh(
    group,
    'HeadRightHornMesh',
    createSmoothGoldHornGeometry([-0.074, 1.800, -0.012], [-0.158, 1.916, -0.106], 0.023, anchorY),
    materials.armor_gold,
  );

  return group;
}
