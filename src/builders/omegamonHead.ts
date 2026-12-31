import * as THREE from 'three';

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
  armor_eye_white: THREE.MeshStandardMaterial;
  armor_eye_iris: THREE.MeshStandardMaterial;
}

type Vec3Tuple = [number, number, number];

const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _ref = new THREE.Vector3();

/**
 * 頂点配列へ外側向き法線チェック付きの三角形を追加する（負スケール不使用で GLB 面反転を防ぐ）。
 */
function pushOutwardTriangle(
  positions: number[],
  a: Vec3Tuple,
  b: Vec3Tuple,
  c: Vec3Tuple,
  outwardRef: Vec3Tuple,
): void {
  _v0.set(a[0], a[1], a[2]);
  _v1.set(b[0], b[1], b[2]);
  _v2.set(c[0], c[1], c[2]);
  _e1.subVectors(_v1, _v0);
  _e2.subVectors(_v2, _v0);
  _n.crossVectors(_e1, _e2);
  _ref.set(outwardRef[0], outwardRef[1], outwardRef[2]);

  if (_n.dot(_ref) >= 0) {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  } else {
    positions.push(a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2]);
  }
}

function pushOutwardQuad(
  positions: number[],
  a: Vec3Tuple,
  b: Vec3Tuple,
  c: Vec3Tuple,
  d: Vec3Tuple,
  outwardRef: Vec3Tuple,
): void {
  pushOutwardTriangle(positions, a, b, c, outwardRef);
  pushOutwardTriangle(positions, a, c, d, outwardRef);
}

/**
 * X符号に応じて頂点座標を対称にミラーし、三角形巻き順を正方向に保つ。
 */
function mirrorX(p: Vec3Tuple, sign: 1 | -1): Vec3Tuple {
  return [p[0] * sign, p[1], p[2]];
}

function finalizeFacetedGeometry(positions: number[]): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.computeVertexNormals();
  return geom;
}

function addMesh(
  parent: THREE.Object3D,
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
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
 * 4面断面（ひし形）の多段ロフトから鋭角な角（ツノ）ジオメトリを生成する。
 * 各ステーションは [front, outer/right, back, inner/left] の4頂点で構成し、先端は単一頂点へ収束させる。
 */
function createLoftedDiamondHornGeometry(
  stations: Array<[Vec3Tuple, Vec3Tuple, Vec3Tuple, Vec3Tuple]>,
  apex: Vec3Tuple,
): THREE.BufferGeometry {
  const positions: number[] = [];

  // 根元の底面キャップ
  const base = stations[0];
  const baseCenter: Vec3Tuple = [
    (base[0][0] + base[1][0] + base[2][0] + base[3][0]) * 0.25,
    (base[0][1] + base[1][1] + base[2][1] + base[3][1]) * 0.25,
    (base[0][2] + base[1][2] + base[2][2] + base[3][2]) * 0.25,
  ];
  const downDir: Vec3Tuple = [
    baseCenter[0] - apex[0],
    baseCenter[1] - apex[1],
    baseCenter[2] - apex[2],
  ];
  for (let i = 0; i < 4; i += 1) {
    const next = (i + 1) % 4;
    pushOutwardTriangle(positions, baseCenter, base[i], base[next], downDir);
  }

  // 側面パネル
  for (let s = 0; s < stations.length - 1; s += 1) {
    const ringA = stations[s];
    const ringB = stations[s + 1];
    const centerA: Vec3Tuple = [
      (ringA[0][0] + ringA[1][0] + ringA[2][0] + ringA[3][0]) * 0.25,
      (ringA[0][1] + ringA[1][1] + ringA[2][1] + ringA[3][1]) * 0.25,
      (ringA[0][2] + ringA[1][2] + ringA[2][2] + ringA[3][2]) * 0.25,
    ];
    for (let i = 0; i < 4; i += 1) {
      const next = (i + 1) % 4;
      const midX = (ringA[i][0] + ringA[next][0]) * 0.5 - centerA[0];
      const midY = (ringA[i][1] + ringA[next][1]) * 0.5 - centerA[1];
      const midZ = (ringA[i][2] + ringA[next][2]) * 0.5 - centerA[2];
      pushOutwardQuad(
        positions,
        ringA[i],
        ringA[next],
        ringB[next],
        ringB[i],
        [midX, midY, midZ],
      );
    }
  }

  // 先端ピラミッド収束
  const topRing = stations[stations.length - 1];
  const topCenter: Vec3Tuple = [
    (topRing[0][0] + topRing[1][0] + topRing[2][0] + topRing[3][0]) * 0.25,
    (topRing[0][1] + topRing[1][1] + topRing[2][1] + topRing[3][1]) * 0.25,
    (topRing[0][2] + topRing[1][2] + topRing[2][2] + topRing[3][2]) * 0.25,
  ];
  for (let i = 0; i < 4; i += 1) {
    const next = (i + 1) % 4;
    const outX = (topRing[i][0] + topRing[next][0] + apex[0]) / 3 - topCenter[0];
    const outY = (topRing[i][1] + topRing[next][1] + apex[1]) / 3 - topCenter[1];
    const outZ = (topRing[i][2] + topRing[next][2] + apex[2]) / 3 - topCenter[2];
    pushOutwardTriangle(positions, topRing[i], topRing[next], apex, [outX, outY, outZ]);
  }

  return finalizeFacetedGeometry(positions);
}

/**
 * 兜の側面〜頬にかけて段差付きで広がる後頭部スカート（兜の錣）を生成する。
 */
function createKabutoSkirtGeometry(
  anchorY: number,
  domeCenterY: number,
  domeCenterZ: number,
  domeRx: number,
  domeRy: number,
  domeRz: number,
): THREE.BufferGeometry {
  const segments = 32;
  const maxTheta = THREE.MathUtils.degToRad(116);

  const outerTop: Vec3Tuple[] = [];
  const outerMid: Vec3Tuple[] = [];
  const outerHem: Vec3Tuple[] = [];
  const innerHem: Vec3Tuple[] = [];
  const innerTop: Vec3Tuple[] = [];

  for (let i = 0; i <= segments; i += 1) {
    const u = i / segments;
    const theta = THREE.MathUtils.lerp(-maxTheta, maxTheta, u);
    const absNorm = Math.abs(theta) / maxTheta; // 0 = rear (-Z), 1 = side-front cheek
    const sideCurve = Math.pow(absNorm, 1.3);

    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    // 上端：ドーム表面から一段（+0.005）張り出して段差をつける
    const topWorldY = THREE.MathUtils.lerp(1.756, 1.762, sideCurve);
    const topDy = (topWorldY - domeCenterY) / domeRy;
    const domeRingScale = Math.sqrt(Math.max(0.05, 1 - topDy * topDy));
    const rxTop = domeRx * domeRingScale + 0.005;
    const rzTop = domeRz * domeRingScale + 0.004;

    // 中間・裾：外側へシャープにフレア（正面・側面・背面図の兜ライン）
    const midWorldY = THREE.MathUtils.lerp(1.728, 1.724, sideCurve);
    const hemWorldY = THREE.MathUtils.lerp(1.704, 1.692, sideCurve);

    const rxMid = rxTop + THREE.MathUtils.lerp(0.015, 0.018, sideCurve);
    const rzMid = rzTop + THREE.MathUtils.lerp(0.016, 0.012, sideCurve);

    const rxHem = rxTop + THREE.MathUtils.lerp(0.028, 0.032, sideCurve);
    const rzHem = rzTop + THREE.MathUtils.lerp(0.030, 0.016, sideCurve);

    const thickness = 0.010;
    const rxInnerHem = rxHem - thickness;
    const rzInnerHem = rzHem - thickness;
    const rxInnerTop = rxTop - 0.006;
    const rzInnerTop = rzTop - 0.006;

    const topY = topWorldY - anchorY;
    const midY = midWorldY - anchorY;
    const hemY = hemWorldY - anchorY;

    outerTop.push([sinT * rxTop, topY, domeCenterZ - cosT * rzTop]);
    outerMid.push([sinT * rxMid, midY, domeCenterZ - cosT * rzMid]);
    outerHem.push([sinT * rxHem, hemY, domeCenterZ - cosT * rzHem]);
    innerHem.push([sinT * rxInnerHem, hemY + 0.003, domeCenterZ - cosT * rzInnerHem]);
    innerTop.push([sinT * rxInnerTop, topY - 0.003, domeCenterZ - cosT * rzInnerTop]);
  }

  // 外殻シェルは滑らかな曲面法線、上下リム・前端面は鋭いハードエッジ法線に分離して結合する
  const smoothPos: number[] = [];
  const smoothNor: number[] = [];
  const flatPos: number[] = [];

  for (let i = 0; i < segments; i += 1) {
    const t0 = THREE.MathUtils.lerp(-maxTheta, maxTheta, i / segments);
    const t1 = THREE.MathUtils.lerp(-maxTheta, maxTheta, (i + 1) / segments);
    const tm = (t0 + t1) * 0.5;
    const n0 = new THREE.Vector3(Math.sin(t0), 0.18, -Math.cos(t0)).normalize();
    const n1 = new THREE.Vector3(Math.sin(t1), 0.18, -Math.cos(t1)).normalize();

    const pushSmoothTri = (
      a: Vec3Tuple,
      na: THREE.Vector3,
      b: Vec3Tuple,
      nb: THREE.Vector3,
      c: Vec3Tuple,
      nc: THREE.Vector3,
    ): void => {
      _v0.set(a[0], a[1], a[2]);
      _v1.set(b[0], b[1], b[2]);
      _v2.set(c[0], c[1], c[2]);
      _e1.subVectors(_v1, _v0);
      _e2.subVectors(_v2, _v0);
      _n.crossVectors(_e1, _e2);
      if (_n.dot(na) >= 0) {
        smoothPos.push(...a, ...b, ...c);
        smoothNor.push(na.x, na.y, na.z, nb.x, nb.y, nb.z, nc.x, nc.y, nc.z);
      } else {
        smoothPos.push(...a, ...c, ...b);
        smoothNor.push(na.x, na.y, na.z, nc.x, nc.y, nc.z, nb.x, nb.y, nb.z);
      }
    };

    // 外面（滑らか法線）
    pushSmoothTri(outerTop[i], n0, outerTop[i + 1], n1, outerMid[i + 1], n1);
    pushSmoothTri(outerTop[i], n0, outerMid[i + 1], n1, outerMid[i], n0);
    pushSmoothTri(outerMid[i], n0, outerMid[i + 1], n1, outerHem[i + 1], n1);
    pushSmoothTri(outerMid[i], n0, outerHem[i + 1], n1, outerHem[i], n0);

    // 内面・上下ステップ・ベベルリップ（ハードエッジ）
    const inDir: Vec3Tuple = [-Math.sin(tm), -0.15, Math.cos(tm)];
    const upRim: Vec3Tuple = [Math.sin(tm) * 0.4, 0.9, -Math.cos(tm) * 0.4];
    const downRim: Vec3Tuple = [Math.sin(tm) * 0.25, -0.95, -Math.cos(tm) * 0.25];
    pushOutwardQuad(flatPos, innerTop[i], innerTop[i + 1], outerTop[i + 1], outerTop[i], upRim);
    pushOutwardQuad(flatPos, outerHem[i], outerHem[i + 1], innerHem[i + 1], innerHem[i], downRim);
    pushOutwardQuad(flatPos, innerHem[i], innerHem[i + 1], innerTop[i + 1], innerTop[i], inDir);
  }

  // 左右の前方端面キャップ
  const capEnds: Array<{ idx: number; out: Vec3Tuple }> = [
    { idx: 0, out: [-0.25, -0.1, 0.96] },
    { idx: segments, out: [0.25, -0.1, 0.96] },
  ];
  for (const { idx, out } of capEnds) {
    pushOutwardQuad(flatPos, outerTop[idx], outerMid[idx], innerHem[idx], innerTop[idx], out);
    pushOutwardTriangle(flatPos, outerMid[idx], outerHem[idx], innerHem[idx], out);
  }

  const flatGeom = finalizeFacetedGeometry(flatPos);
  const flatNorArr = flatGeom.getAttribute('normal').array;

  const combinedPos = new Float32Array(smoothPos.length + flatPos.length);
  combinedPos.set(smoothPos, 0);
  combinedPos.set(flatPos, smoothPos.length);

  const combinedNor = new Float32Array(smoothNor.length + flatNorArr.length);
  combinedNor.set(smoothNor, 0);
  combinedNor.set(flatNorArr, smoothNor.length);
  flatGeom.dispose();

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(combinedPos, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(combinedNor, 3));
  return geom;
}

/**
 * 額の中央リッジから V 字ひさし（眉間〜目尻）までを鋭角な面構成で生成する。
 */
function createBrowVisorGeometry(anchorY: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const y = (wy: number): number => wy - anchorY;

  const crownC: Vec3Tuple = [0, y(1.826), 0.066];
  const crownM: Vec3Tuple = [0.046, y(1.816), 0.056];
  const crownO: Vec3Tuple = [0.078, y(1.800), 0.040];
  const temple: Vec3Tuple = [0.090, y(1.776), 0.032];

  const ridgeC: Vec3Tuple = [0, y(1.786), 0.106];
  const ridgeM: Vec3Tuple = [0.044, y(1.792), 0.086];
  const ridgeO: Vec3Tuple = [0.078, y(1.794), 0.058];

  const browC: Vec3Tuple = [0, y(1.750), 0.130];
  const browM: Vec3Tuple = [0.044, y(1.768), 0.106];
  const browO: Vec3Tuple = [0.076, y(1.786), 0.074];

  // 裏側の物理的な厚み（目元に深い影を作るリターン面）
  const underC: Vec3Tuple = [0, y(1.747), 0.104];
  const underM: Vec3Tuple = [0.042, y(1.763), 0.082];
  const underO: Vec3Tuple = [0.070, y(1.776), 0.054];
  const underT: Vec3Tuple = [0.082, y(1.768), 0.026];

  for (const sign of [1, -1] as const) {
    const cC = crownC;
    const cM = mirrorX(crownM, sign);
    const cO = mirrorX(crownO, sign);
    const tP = mirrorX(temple, sign);

    const rC = ridgeC;
    const rM = mirrorX(ridgeM, sign);
    const rO = mirrorX(ridgeO, sign);

    const bC = browC;
    const bM = mirrorX(browM, sign);
    const bO = mirrorX(browO, sign);

    const uC = underC;
    const uM = mirrorX(underM, sign);
    const uO = mirrorX(underO, sign);
    const uT = mirrorX(underT, sign);

    // 額の上面
    pushOutwardQuad(positions, cC, cM, rM, rC, [sign * 0.25, 0.72, 0.65]);
    pushOutwardQuad(positions, cM, cO, rO, rM, [sign * 0.62, 0.56, 0.55]);
    pushOutwardTriangle(positions, cO, tP, rO, [sign * 0.85, 0.4, 0.35]);

    // 額の下段（中央峰から V 字ひさし先端へ鋭くせり出す）
    pushOutwardQuad(positions, rC, rM, bM, bC, [sign * 0.22, 0.28, 0.93]);
    pushOutwardQuad(positions, rM, rO, bO, bM, [sign * 0.62, 0.25, 0.74]);
    pushOutwardTriangle(positions, rO, tP, bO, [sign * 0.85, 0.22, 0.48]);

    // 目の上へ落ちるひさし裏面
    pushOutwardQuad(positions, bC, bM, uM, uC, [sign * 0.15, -0.92, -0.35]);
    pushOutwardQuad(positions, bM, bO, uO, uM, [sign * 0.35, -0.88, -0.28]);
    pushOutwardQuad(positions, bO, tP, uT, uO, [sign * 0.58, -0.78, -0.22]);

    // こめかみ側の端面シール
    pushOutwardTriangle(positions, cO, tP, uT, [sign * 0.95, 0.1, 0.2]);
    pushOutwardTriangle(positions, uT, uO, cO, [sign * 0.9, 0.0, -0.4]);
  }

  return finalizeFacetedGeometry(positions);
}

/**
 * 頬骨ライン〜鼻梁にかけての鋭角な上部マスク装甲を生成する。
 */
function createUpperMuzzleGeometry(anchorY: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const y = (wy: number): number => wy - anchorY;

  const noseTop: Vec3Tuple = [0, y(1.745), 0.106];
  const nosePeak: Vec3Tuple = [0, y(1.729), 0.123];
  const noseLow: Vec3Tuple = [0, y(1.718), 0.108];

  const cheekTopM: Vec3Tuple = [0.044, y(1.740), 0.090];
  const cheekPeakM: Vec3Tuple = [0.046, y(1.736), 0.104];
  const cheekLowM: Vec3Tuple = [0.046, y(1.722), 0.096];

  const cheekTopO: Vec3Tuple = [0.072, y(1.748), 0.068];
  const cheekPeakO: Vec3Tuple = [0.074, y(1.740), 0.076];
  const cheekLowO: Vec3Tuple = [0.072, y(1.718), 0.068];

  const sideTop: Vec3Tuple = [0.088, y(1.748), 0.036];
  const sideLow: Vec3Tuple = [0.084, y(1.714), 0.032];

  const backLowM: Vec3Tuple = [0.042, y(1.716), 0.072];

  for (const sign of [1, -1] as const) {
    const nT = noseTop;
    const nP = nosePeak;
    const nL = noseLow;
    const cTM = mirrorX(cheekTopM, sign);
    const cPM = mirrorX(cheekPeakM, sign);
    const cLM = mirrorX(cheekLowM, sign);
    const cTO = mirrorX(cheekTopO, sign);
    const cPO = mirrorX(cheekPeakO, sign);
    const cLO = mirrorX(cheekLowO, sign);
    const sT = mirrorX(sideTop, sign);
    const sL = mirrorX(sideLow, sign);
    const bLM = mirrorX(backLowM, sign);

    // 目の下を囲む斜面
    pushOutwardQuad(positions, nT, cTM, cPM, nP, [sign * 0.25, 0.55, 0.78]);
    pushOutwardQuad(positions, cTM, cTO, cPO, cPM, [sign * 0.62, 0.5, 0.6]);
    pushOutwardTriangle(positions, cTO, sT, cPO, [sign * 0.88, 0.4, 0.25]);

    // 頬骨から顎側へのシャープな下向き斜面
    pushOutwardQuad(positions, nP, cPM, cLM, nL, [sign * 0.28, -0.35, 0.88]);
    pushOutwardQuad(positions, cPM, cPO, cLO, cLM, [sign * 0.68, -0.32, 0.66]);
    pushOutwardQuad(positions, cPO, sT, sL, cLO, [sign * 0.92, -0.25, 0.3]);

    // 下面リターン
    pushOutwardQuad(positions, nL, cLM, bLM, nT, [sign * 0.12, -0.95, 0.1]);
  }

  return finalizeFacetedGeometry(positions);
}

/**
 * マスク上段から垂れる左右の牙プレートを生成する。
 */
function createFangGeometry(sign: 1 | -1, anchorY: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const y = (wy: number): number => wy - anchorY;

  const innerTop: Vec3Tuple = mirrorX([0.028, y(1.730), 0.101], sign);
  const outerTop: Vec3Tuple = mirrorX([0.044, y(1.732), 0.092], sign);
  const backInner: Vec3Tuple = mirrorX([0.029, y(1.730), 0.085], sign);
  const backOuter: Vec3Tuple = mirrorX([0.043, y(1.732), 0.078], sign);
  const tip: Vec3Tuple = mirrorX([0.037, y(1.706), 0.099], sign);

  pushOutwardTriangle(positions, innerTop, outerTop, tip, [sign * 0.35, -0.1, 0.93]);
  pushOutwardTriangle(positions, outerTop, backOuter, tip, [sign * 0.94, -0.12, 0.32]);
  pushOutwardTriangle(positions, backOuter, backInner, tip, [sign * -0.1, -0.1, -0.98]);
  pushOutwardTriangle(positions, backInner, innerTop, tip, [sign * -0.92, -0.1, 0.36]);
  pushOutwardQuad(positions, innerTop, backInner, backOuter, outerTop, [0, 1, 0]);

  return finalizeFacetedGeometry(positions);
}

/**
 * 中央に細い縦スリットを設けた顎ガード（チンガード）の片側パーツを生成する。
 */
function createChinGuardHalfGeometry(
  sign: 1 | -1,
  anchorY: number,
  chinY: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const y = (wy: number): number => wy - anchorY;

  const slitX = 0.0022;

  // 外側前面（顎先 chinY = 1.680 へすぼむシャープな面）
  const slitTop: Vec3Tuple = mirrorX([slitX, y(1.718), 0.104], sign);
  const slitMid: Vec3Tuple = mirrorX([slitX, y(1.698), 0.114], sign);
  const slitBot: Vec3Tuple = mirrorX([slitX, y(chinY), 0.108], sign);

  const cheekFront: Vec3Tuple = mirrorX([0.044, y(1.722), 0.090], sign);
  const jawCorner: Vec3Tuple = mirrorX([0.048, y(1.698), 0.086], sign);
  const cheekSideTop: Vec3Tuple = mirrorX([0.074, y(1.732), 0.056], sign);
  const cheekSideLow: Vec3Tuple = mirrorX([0.070, y(1.704), 0.046], sign);
  const earRearTop: Vec3Tuple = mirrorX([0.084, y(1.738), 0.028], sign);
  const earRearLow: Vec3Tuple = mirrorX([0.078, y(1.710), 0.022], sign);

  // 内側バック厚み（スリットに奥行きを出す）
  const inSlitTop: Vec3Tuple = mirrorX([slitX, y(1.716), 0.088], sign);
  const inSlitBot: Vec3Tuple = mirrorX([slitX, y(chinY + 0.003), 0.086], sign);
  const inCheek: Vec3Tuple = mirrorX([0.062, y(1.724), 0.044], sign);
  const inEar: Vec3Tuple = mirrorX([0.070, y(1.712), 0.018], sign);

  // 前面・側面
  pushOutwardQuad(positions, slitTop, cheekFront, jawCorner, slitMid, [sign * 0.25, 0.05, 0.96]);
  pushOutwardTriangle(positions, slitMid, jawCorner, slitBot, [sign * 0.3, -0.35, 0.88]);
  pushOutwardQuad(positions, cheekFront, cheekSideTop, cheekSideLow, jawCorner, [sign * 0.78, -0.1, 0.62]);
  pushOutwardTriangle(positions, jawCorner, cheekSideLow, slitBot, [sign * 0.55, -0.62, 0.56]);
  pushOutwardQuad(positions, cheekSideTop, earRearTop, earRearLow, cheekSideLow, [sign * 0.96, -0.08, 0.26]);

  // 上端リップ（口元スリット）
  pushOutwardQuad(positions, inSlitTop, inCheek, cheekSideTop, cheekFront, [sign * 0.2, 0.95, 0.2]);
  pushOutwardTriangle(positions, inSlitTop, cheekFront, slitTop, [sign * 0.1, 0.96, 0.25]);
  pushOutwardQuad(positions, inCheek, inEar, earRearTop, cheekSideTop, [sign * 0.55, 0.82, 0.1]);

  // 中央縦スリット断面（内側へ向く面）
  pushOutwardQuad(positions, slitTop, slitMid, inSlitBot, inSlitTop, [-sign, 0, 0.15]);
  pushOutwardTriangle(positions, slitMid, slitBot, inSlitBot, [-sign, -0.1, 0.15]);

  // 下部顎裏
  pushOutwardQuad(positions, slitBot, cheekSideLow, inCheek, inSlitBot, [sign * 0.35, -0.92, -0.18]);
  pushOutwardQuad(positions, cheekSideLow, earRearLow, inEar, inCheek, [sign * 0.65, -0.74, -0.15]);
  pushOutwardTriangle(positions, earRearTop, inEar, earRearLow, [sign * 0.15, -0.1, -0.98]);

  return finalizeFacetedGeometry(positions);
}

/**
 * 4面図準拠の青い稲妻マークを、ヘルメット側頭部の滑らかなドーム面へ密着するよう ExtrudeGeometry で生成する。
 */
function createConformedLightningGeometry(
  sign: 1 | -1,
  anchorY: number,
  domeCenterY: number,
  domeCenterZ: number,
  domeRx: number,
  domeRy: number,
  domeRz: number,
): THREE.BufferGeometry {
  // 2D座標系: x = +Z方向（前方が正）, y = worldY（兜スカート段差の上側に収め、破断を防ぐ）
  const shape = new THREE.Shape();
  shape.moveTo(0.056, 1.787); // 前側上端（眉尻〜こめかみ寄り）
  shape.lineTo(0.012, 1.778); // 上側折り返し
  shape.lineTo(0.025, 1.773); // 中段前角
  shape.lineTo(-0.044, 1.763); // 後方下先端（シャープに尖る）
  shape.lineTo(-0.002, 1.773); // 下側折り返し
  shape.lineTo(-0.018, 1.779); // 中段後角
  shape.closePath();

  const extrudeDepth = 0.004;
  const bevelThickness = 0.0008;
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeDepth,
    bevelEnabled: true,
    bevelThickness,
    bevelSize: 0.0007,
    bevelSegments: 1,
    curveSegments: 1,
  });

  const pos = geom.getAttribute('position');
  for (let i = 0; i < pos.count; i += 1) {
    const zWorld = pos.getX(i);
    const yWorld = pos.getY(i);
    const layerOffset = pos.getZ(i); // [-bevelThickness, extrudeDepth + bevelThickness]

    // ヘルメット側面の楕円面 X 座標を計算
    const ny = (yWorld - domeCenterY) / domeRy;
    const nz = (zWorld - domeCenterZ) / domeRz;
    const radSq = Math.max(0.08, 1 - ny * ny - nz * nz);
    const domeSurfaceX = domeRx * Math.sqrt(radSq);

    // 装甲へ少し埋め込み（-0.0012）、外側へ薄く張り出させる
    const xLocal = sign * (domeSurfaceX - 0.0012 + layerOffset);
    pos.setXYZ(i, xLocal, yWorld - anchorY, zWorld);
  }

  // 変換 (x_s, y_s, z_s) -> (z_s, y_s, x_s) の行列式は -sign なので +X 側を反転する
  let finalGeom: THREE.BufferGeometry = geom;
  if (sign === 1) {
    finalGeom = geom.index ? geom.toNonIndexed() : geom;
    const p = finalGeom.getAttribute('position');
    for (let i = 0; i < p.count; i += 3) {
      const x1 = p.getX(i + 1);
      const y1 = p.getY(i + 1);
      const z1 = p.getZ(i + 1);
      p.setXYZ(i + 1, p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2));
      p.setXYZ(i + 2, x1, y1, z1);
    }
    if (geom !== finalGeom) geom.dispose();
  }

  finalGeom.computeVertexNormals();
  return finalGeom;
}

/**
 * 5点尖り形状の鋭いアイプレート（白目・虹彩・瞳・ハイライト）を生成する。
 */
function createEyePlateGeometry(
  points: Array<[number, number]>,
  depth: number,
  bevel = false,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  return new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel,
    bevelThickness: bevel ? 0.0008 : 0,
    bevelSize: bevel ? 0.0007 : 0,
    bevelSegments: bevel ? 1 : 0,
  });
}

function buildEyeAssembly(
  side: 'Left' | 'Right',
  sign: 1 | -1,
  anchorY: number,
  materials: OmegamonHeadMaterials,
): THREE.Group {
  const eyeGroup = new THREE.Group();
  eyeGroup.name = `Head${side}EyeGroup`;
  eyeGroup.position.set(sign * 0.036, 1.753 - anchorY, 0.088);
  eyeGroup.rotation.set(0.05, sign * 0.42, 0);

  // 白目（5角形の鋭い目元、眉間側は下へ・目尻側は斜め上へ吊り上がる）
  const scleraPts: Array<[number, number]> =
    sign === 1
      ? [
          [-0.021, -0.006],
          [-0.015, 0.007],
          [0.020, 0.014],
          [0.023, 0.004],
          [0.003, -0.011],
        ]
      : [
          [0.021, -0.006],
          [0.015, 0.007],
          [-0.020, 0.014],
          [-0.023, 0.004],
          [-0.003, -0.011],
        ];
  addMesh(
    eyeGroup,
    `Head${side}EyeWhiteMesh`,
    createEyePlateGeometry(scleraPts, 0.0038, true),
    materials.armor_eye_white,
    [0, 0, -0.002],
  );

  // 虹彩（鋭角多角形ブルー）
  const irisX = -sign * 0.001;
  const irisPts: Array<[number, number]> = [
    [irisX - 0.009, 0.0015],
    [irisX - 0.006, 0.0085],
    [irisX + 0.006, 0.0085],
    [irisX + 0.009, 0.0015],
    [irisX + 0.0062, -0.007],
    [irisX - 0.0062, -0.007],
  ];
  addMesh(
    eyeGroup,
    `Head${side}EyeIrisMesh`,
    createEyePlateGeometry(irisPts, 0.0014, false),
    materials.armor_eye_iris,
    [0, -0.0005, 0.0024],
  );

  // 瞳（艶消し黒の縦ひし形）
  const pupilPts: Array<[number, number]> = [
    [irisX, 0.0058],
    [irisX + 0.004, 0.0005],
    [irisX, -0.0048],
    [irisX - 0.004, 0.0005],
  ];
  addMesh(
    eyeGroup,
    `Head${side}EyePupilMesh`,
    createEyePlateGeometry(pupilPts, 0.0010, false),
    materials.armor_eye_dark,
    [0, -0.0005, 0.0036],
  );

  // 小さなハイライト
  const hlGeom = new THREE.BoxGeometry(0.0034, 0.0030, 0.0009);
  addMesh(
    eyeGroup,
    `Head${side}EyeHighlightMesh`,
    hlGeom,
    materials.armor_eye_white,
    [irisX + sign * 0.0032, 0.0038, 0.0045],
  );

  return eyeGroup;
}

/**
 * 4面図準拠のオメガモン頭部＋首元（黒ビニールテープ巻き風）を構築する。
 * - +Z 前方
 * - 中央ツノ先端 worldY = dims.head.hornCenterTipY (2.000)
 * - 左右ツノ先端 worldY = dims.head.hornSideTipY (1.950), 先端間隔 = dims.head.hornSideSpanX (0.300)
 */
export function buildOmegamonHead(
  dims: OmegamonHeadDims,
  materials: OmegamonHeadMaterials,
): THREE.Group {
  const { head, neck } = dims;
  const anchorY = neck.y;

  const group = new THREE.Group();
  group.name = 'HeadGroup';
  group.position.set(0, anchorY, 0);
  group.userData = {
    partKey: 'head',
    label: '頭部',
    isSculpted: true,
  };

  // --- 1. 首元（黒ビニールテープ巻き風・5段リング） ---
  const neckCoreGeom = new THREE.CylinderGeometry(
    neck.radius * 0.84,
    neck.radius * 0.94,
    0.118,
    20,
  );
  neckCoreGeom.scale(0.92, 1, 1.04);
  addMesh(
    group,
    'HeadNeckCoreMesh',
    neckCoreGeom,
    materials.armor_black_tape,
    [0, 1.650 - anchorY, -0.010],
    [0.08, 0, 0],
  );

  const ringY = [1.606, 1.625, 1.644, 1.663, 1.682];
  const ringZ = [-0.014, -0.012, -0.010, -0.008, -0.006];
  const ringRadius = [0.049, 0.0475, 0.0458, 0.0442, 0.0428];
  const ringTiltZ = [0.035, -0.04, 0.045, -0.032, 0.036];

  for (let i = 0; i < ringY.length; i += 1) {
    const torus = new THREE.TorusGeometry(ringRadius[i], 0.0105, 10, 24);
    torus.rotateX(Math.PI / 2);
    torus.scale(0.96, 1.12, 1.06);
    addMesh(
      group,
      `HeadNeckTapeRing${i + 1}Mesh`,
      torus,
      materials.armor_black_tape,
      [0, ringY[i] - anchorY, ringZ[i]],
      [0.08, 0, ringTiltZ[i]],
    );
  }

  // --- 2. 後頭部ドーム＆段差付き兜スカート ---
  const domeRx = head.width * 0.48; // 0.0864
  const domeRy = 0.092;
  const domeRz = 0.102;
  const domeCenterWorldY = head.topY - domeRy; // 1.748 -> topY = 1.840 exact
  const domeCenterZ = -0.010;

  const craniumGeom = new THREE.SphereGeometry(
    1,
    28,
    20,
    0,
    Math.PI * 2,
    0,
    Math.PI * 0.68,
  );
  craniumGeom.scale(domeRx, domeRy, domeRz);
  addMesh(
    group,
    'HeadCraniumDomeMesh',
    craniumGeom,
    materials.armor_white,
    [0, domeCenterWorldY - anchorY, domeCenterZ],
  );

  // ヘルメット内部の遮光ライナー（下から覗いても空洞が見えないようにする）
  const undercapGeom = new THREE.CylinderGeometry(0.080, 0.068, 0.046, 20);
  undercapGeom.scale(0.95, 1, 1.02);
  addMesh(
    group,
    'HeadSkullUndercapMesh',
    undercapGeom,
    materials.armor_black_tape,
    [0, 1.718 - anchorY, -0.010],
  );

  // 後頭部・側頭部の段差スカート（兜の錣）
  addMesh(
    group,
    'HeadRearSkirtMesh',
    createKabutoSkirtGeometry(
      anchorY,
      domeCenterWorldY,
      domeCenterZ,
      domeRx,
      domeRy,
      domeRz,
    ),
    materials.armor_white,
  );

  // --- 3. 鋭角な額・中央峰・V字ひさし ---
  addMesh(
    group,
    'HeadBrowVisorMesh',
    createBrowVisorGeometry(anchorY),
    materials.armor_white,
  );

  // --- 4. 艶消し黒アイソケット（曲面シリンダーで頬からはみ出さない奥まった影）＆立体的な鋭い目 ---
  const socketGeom = new THREE.CylinderGeometry(0.070, 0.068, 0.046, 20);
  socketGeom.scale(1.06, 1, 0.96);
  addMesh(
    group,
    'HeadEyeSocketMesh',
    socketGeom,
    materials.armor_eye_dark,
    [0, 1.756 - anchorY, 0.021],
  );
  group.add(buildEyeAssembly('Left', 1, anchorY, materials));
  group.add(buildEyeAssembly('Right', -1, anchorY, materials));

  // --- 5. マスク・牙・縦スリット入りチンガード・頬の青い稲妻 ---
  addMesh(
    group,
    'HeadUpperMuzzleMesh',
    createUpperMuzzleGeometry(anchorY),
    materials.armor_white,
  );
  addMesh(
    group,
    'HeadLeftFangMesh',
    createFangGeometry(1, anchorY),
    materials.armor_white,
  );
  addMesh(
    group,
    'HeadRightFangMesh',
    createFangGeometry(-1, anchorY),
    materials.armor_white,
  );

  // 顎内側の黒バッキング（曲面コアで牙の周囲・中央スリットの奥に影を作る）
  const innerJawGeom = new THREE.CylinderGeometry(0.066, 0.052, 0.056, 18);
  innerJawGeom.scale(1.02, 1, 1.08);
  addMesh(
    group,
    'HeadInnerJawDarkMesh',
    innerJawGeom,
    materials.armor_black_tape,
    [0, 1.706 - anchorY, 0.026],
  );
  const chinSlitBackGeom = new THREE.BoxGeometry(0.026, 0.044, 0.018);
  addMesh(
    group,
    'HeadInnerJawFrontMesh',
    chinSlitBackGeom,
    materials.armor_black_tape,
    [0, 1.700 - anchorY, 0.088],
  );

  // 縦スリットで左右に分かれた顎ガード
  addMesh(
    group,
    'HeadLeftChinGuardMesh',
    createChinGuardHalfGeometry(1, anchorY, head.chinY),
    materials.armor_white,
  );
  addMesh(
    group,
    'HeadRightChinGuardMesh',
    createChinGuardHalfGeometry(-1, anchorY, head.chinY),
    materials.armor_white,
  );

  // 頬〜側頭部の青い稲妻マーク（曲面追従 ExtrudeGeometry）
  addMesh(
    group,
    'HeadLeftLightningMesh',
    createConformedLightningGeometry(
      1,
      anchorY,
      domeCenterWorldY,
      domeCenterZ,
      domeRx,
      domeRy,
      domeRz,
    ),
    materials.armor_blue,
  );
  addMesh(
    group,
    'HeadRightLightningMesh',
    createConformedLightningGeometry(
      -1,
      anchorY,
      domeCenterWorldY,
      domeCenterZ,
      domeRx,
      domeRy,
      domeRz,
    ),
    materials.armor_blue,
  );

  // --- 6. 3本の鋭角多角錐ツノ ---
  // 中央ツノ台座（面取りダイヤモンドクレスト）
  const crestShape = new THREE.Shape();
  crestShape.moveTo(0, 1.842);
  crestShape.lineTo(0.022, 1.812);
  crestShape.lineTo(0, 1.778);
  crestShape.lineTo(-0.022, 1.812);
  crestShape.closePath();
  const crestGeom = new THREE.ExtrudeGeometry(crestShape, {
    depth: 0.042,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.003,
    bevelSegments: 1,
  });
  crestGeom.translate(0, -anchorY, 0.064);
  addMesh(
    group,
    'HeadCenterHornCollarMesh',
    crestGeom,
    materials.armor_white,
  );

  // 中央ツノ（白・ひし形断面6段ロフト・先端 worldY = 2.000 厳密一致）
  const y = (wy: number): number => wy - anchorY;
  const centerHornGeom = createLoftedDiamondHornGeometry(
    [
      [
        [0, y(1.800), 0.114],
        [0.020, y(1.804), 0.072],
        [0, y(1.806), 0.032],
        [-0.020, y(1.804), 0.072],
      ],
      [
        [0, y(1.838), 0.109],
        [0.017, y(1.842), 0.074],
        [0, y(1.844), 0.043],
        [-0.017, y(1.842), 0.074],
      ],
      [
        [0, y(1.880), 0.101],
        [0.013, y(1.883), 0.076],
        [0, y(1.885), 0.054],
        [-0.013, y(1.883), 0.076],
      ],
      [
        [0, y(1.922), 0.093],
        [0.009, y(1.924), 0.077],
        [0, y(1.925), 0.063],
        [-0.009, y(1.924), 0.077],
      ],
      [
        [0, y(1.964), 0.084],
        [0.005, y(1.965), 0.077],
        [0, y(1.966), 0.070],
        [-0.005, y(1.965), 0.077],
      ],
    ],
    [0, y(head.hornCenterTipY), 0.076],
  );
  addMesh(group, 'HeadCenterHornMesh', centerHornGeom, materials.armor_white);

  // 左右サイドツノ（金・先端 worldY = 1.950、先端間隔 = 0.300）
  const sideHalfSpanX = head.hornSideSpanX * 0.5;
  for (const { side, sign } of [
    { side: 'Left', sign: 1 as const },
    { side: 'Right', sign: -1 as const },
  ]) {
    // 根元ソケット
    const collarGeom = new THREE.CylinderGeometry(0.018, 0.024, 0.024, 6);
    collarGeom.rotateZ(-sign * 0.52);
    collarGeom.rotateX(-0.36);
    addMesh(
      group,
      `Head${side}HornCollarMesh`,
      collarGeom,
      materials.armor_gold,
      [sign * 0.072, y(1.805), 0.000],
    );

    const p0: Vec3Tuple = [sign * 0.070, y(1.804), 0.002];
    const p1: Vec3Tuple = [sign * 0.098, y(1.856), -0.020];
    const p2: Vec3Tuple = [sign * 0.125, y(1.906), -0.041];
    const apex: Vec3Tuple = [sign * sideHalfSpanX, y(head.hornSideTipY), -0.060];

    const ringFromCenter = (
      c: Vec3Tuple,
      rSide: number,
      rFB: number,
    ): [Vec3Tuple, Vec3Tuple, Vec3Tuple, Vec3Tuple] => [
      [c[0], c[1] - rFB * 0.32, c[2] + rFB],
      [c[0] + sign * rSide, c[1] - rSide * 0.35, c[2]],
      [c[0], c[1] + rFB * 0.32, c[2] - rFB],
      [c[0] - sign * rSide, c[1] + rSide * 0.35, c[2]],
    ];

    const sideHornGeom = createLoftedDiamondHornGeometry(
      [
        ringFromCenter(p0, 0.018, 0.020),
        ringFromCenter(p1, 0.013, 0.0145),
        ringFromCenter(p2, 0.0075, 0.0085),
      ],
      apex,
    );
    addMesh(group, `Head${side}HornMesh`, sideHornGeom, materials.armor_gold);
  }

  return group;
}
