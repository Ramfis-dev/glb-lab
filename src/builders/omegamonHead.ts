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
 * X符号に応じて頂点座標を対称にミラーする。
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
 * 後頭部ドームから頭に沿う自然な傾斜を持ち、頬側を厚み付きで包み込む兜スカートを生成する。
 * （過度なランプシェード広がり・正面から耳のように飛び出す細いシルエットを抑える）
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
  const maxTheta = THREE.MathUtils.degToRad(108);

  const outerTop: Vec3Tuple[] = [];
  const outerMid: Vec3Tuple[] = [];
  const outerHem: Vec3Tuple[] = [];
  const innerHem: Vec3Tuple[] = [];
  const innerTop: Vec3Tuple[] = [];

  for (let i = 0; i <= segments; i += 1) {
    const u = i / segments;
    const theta = THREE.MathUtils.lerp(-maxTheta, maxTheta, u);
    const absNorm = Math.abs(theta) / maxTheta; // 0 = rear (-Z), 1 = side-front cheek
    const sideCurve = Math.pow(absNorm, 1.35);

    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    // 上端：ドーム表面から控えめに一段（+0.0045）張り出す
    const topWorldY = THREE.MathUtils.lerp(1.746, 1.750, sideCurve);
    const topDy = (topWorldY - domeCenterY) / domeRy;
    const domeRingScale = Math.sqrt(Math.max(0.05, 1 - topDy * topDy));
    const rxTop = domeRx * domeRingScale + 0.0045;
    const rzTop = domeRz * domeRingScale + 0.004;

    // 中間・裾：頭に沿う自然な傾斜、頬側はやや内側へ寄せて厚みを持たせる
    const midWorldY = THREE.MathUtils.lerp(1.724, 1.716, sideCurve);
    const hemWorldY = THREE.MathUtils.lerp(1.706, 1.686, sideCurve);

    const rxMid = rxTop + THREE.MathUtils.lerp(0.008, 0.004, sideCurve);
    const rzMid = rzTop + THREE.MathUtils.lerp(0.008, 0.005, sideCurve);

    const rxHem = rxTop + THREE.MathUtils.lerp(0.013, 0.004, sideCurve);
    const rzHem = rzTop + THREE.MathUtils.lerp(0.014, 0.006, sideCurve);

    const thickness = 0.014;
    const rxInnerHem = rxHem - thickness;
    const rzInnerHem = rzHem - thickness * 0.85;
    const rxInnerTop = rxTop - 0.008;
    const rzInnerTop = rzTop - 0.008;

    const topY = topWorldY - anchorY;
    const midY = midWorldY - anchorY;
    const hemY = hemWorldY - anchorY;

    outerTop.push([sinT * rxTop, topY, domeCenterZ - cosT * rzTop]);
    outerMid.push([sinT * rxMid, midY, domeCenterZ - cosT * rzMid]);
    outerHem.push([sinT * rxHem, hemY, domeCenterZ - cosT * rzHem]);
    innerHem.push([sinT * rxInnerHem, hemY + 0.003, domeCenterZ - cosT * rzInnerHem]);
    innerTop.push([sinT * rxInnerTop, topY - 0.003, domeCenterZ - cosT * rzInnerTop]);
  }

  const smoothPos: number[] = [];
  const smoothNor: number[] = [];
  const flatPos: number[] = [];

  for (let i = 0; i < segments; i += 1) {
    const t0 = THREE.MathUtils.lerp(-maxTheta, maxTheta, i / segments);
    const t1 = THREE.MathUtils.lerp(-maxTheta, maxTheta, (i + 1) / segments);
    const tm = (t0 + t1) * 0.5;
    const n0 = new THREE.Vector3(Math.sin(t0), 0.16, -Math.cos(t0)).normalize();
    const n1 = new THREE.Vector3(Math.sin(t1), 0.16, -Math.cos(t1)).normalize();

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

    pushSmoothTri(outerTop[i], n0, outerTop[i + 1], n1, outerMid[i + 1], n1);
    pushSmoothTri(outerTop[i], n0, outerMid[i + 1], n1, outerMid[i], n0);
    pushSmoothTri(outerMid[i], n0, outerMid[i + 1], n1, outerHem[i + 1], n1);
    pushSmoothTri(outerMid[i], n0, outerHem[i + 1], n1, outerHem[i], n0);

    const inDir: Vec3Tuple = [-Math.sin(tm), -0.15, Math.cos(tm)];
    const upRim: Vec3Tuple = [Math.sin(tm) * 0.4, 0.9, -Math.cos(tm) * 0.4];
    const downRim: Vec3Tuple = [Math.sin(tm) * 0.25, -0.95, -Math.cos(tm) * 0.25];
    pushOutwardQuad(flatPos, innerTop[i], innerTop[i + 1], outerTop[i + 1], outerTop[i], upRim);
    pushOutwardQuad(flatPos, outerHem[i], outerHem[i + 1], innerHem[i + 1], innerHem[i], downRim);
    pushOutwardQuad(flatPos, innerHem[i], innerHem[i + 1], innerTop[i + 1], innerTop[i], inDir);
  }

  // 左右の厚みある頬端面キャップ
  const capEnds: Array<{ idx: number; out: Vec3Tuple }> = [
    { idx: 0, out: [-0.28, -0.08, 0.95] },
    { idx: segments, out: [0.28, -0.08, 0.95] },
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
 * 額の中央峰（バッジ凹凸なし・ツノ根元から一直線）と V 字ひさしを少ない大面で構築する。
 */
function createBrowVisorGeometry(anchorY: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const y = (wy: number): number => wy - anchorY;

  // 額上部（ドームとツノ根元へ滑らかに繋がる）
  const topC: Vec3Tuple = [0, y(1.818), 0.084];
  const topO: Vec3Tuple = [0.068, y(1.800), 0.036];
  const templeBack: Vec3Tuple = [0.075, y(1.766), 0.018];

  // V字ひさし前縁（中央が下がり目に被さる鋭い騎士フェイス）
  const browC: Vec3Tuple = [0, y(1.744), 0.124];
  const browO: Vec3Tuple = [0.072, y(1.778), 0.056];

  // ひさし裏面リターン（目元アイソケットへ深い影を落とす）
  const underC: Vec3Tuple = [0, y(1.742), 0.098];
  const underO: Vec3Tuple = [0.068, y(1.772), 0.044];
  const underT: Vec3Tuple = [0.072, y(1.762), 0.014];

  for (const sign of [1, -1] as const) {
    const tC = topC;
    const tO = mirrorX(topO, sign);
    const tB = mirrorX(templeBack, sign);
    const bC = browC;
    const bO = mirrorX(browO, sign);
    const uC = underC;
    const uO = mirrorX(underO, sign);
    const uT = mirrorX(underT, sign);

    // 大面構成の前面（中央稜線から左右へスパッと落ちる2面）
    pushOutwardQuad(positions, tC, tO, bO, bC, [sign * 0.45, 0.35, 0.82]);
    // 側頭部つなぎ面
    pushOutwardTriangle(positions, tO, tB, bO, [sign * 0.92, 0.25, 0.3]);

    // ひさし裏面
    pushOutwardQuad(positions, bC, bO, uO, uC, [sign * 0.28, -0.92, -0.25]);
    pushOutwardQuad(positions, bO, tB, uT, uO, [sign * 0.55, -0.80, -0.20]);

    // 側端クローズ
    pushOutwardTriangle(positions, tO, tB, uT, [sign * 0.95, 0.0, -0.2]);
    pushOutwardTriangle(positions, tO, uT, uO, [sign * 0.90, 0.05, 0.3]);
  }

  return finalizeFacetedGeometry(positions);
}

/**
 * 太めの艶消し黒アイソケットを、顔の前後曲面へ沿う湾曲バイザーとして構築する。
 * 白いV字ひさし・頬骨に収まり、目元の上下左右をぐるっと囲む。
 */
function createEyeSocketBandGeometry(anchorY: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const y = (wy: number): number => wy - anchorY;
  const cols = 12;
  const halfW = 0.068;

  const frontTop: Vec3Tuple[] = [];
  const frontBot: Vec3Tuple[] = [];
  const backTop: Vec3Tuple[] = [];
  const backBot: Vec3Tuple[] = [];

  for (let i = 0; i <= cols; i += 1) {
    const t = i / cols;
    const x = THREE.MathUtils.lerp(-halfW, halfW, t);
    const a = Math.abs(x) / halfW; // 0 = nose bridge, 1 = outer temple

    const zFront = THREE.MathUtils.lerp(0.095, 0.048, a * a * 0.85 + a * 0.15);
    const zBack = 0.022;
    const yTop = THREE.MathUtils.lerp(1.756, 1.784, a);
    const yBot = THREE.MathUtils.lerp(1.730, 1.744, a);

    frontTop.push([x, y(yTop), zFront]);
    frontBot.push([x, y(yBot), zFront - 0.004]);
    backTop.push([x, y(yTop), zBack]);
    backBot.push([x, y(yBot), zBack]);
  }

  for (let i = 0; i < cols; i += 1) {
    const xm = (frontTop[i][0] + frontTop[i + 1][0]) * 0.5;
    const outFront: Vec3Tuple = [xm * 6, 0, 1];
    pushOutwardQuad(positions, frontTop[i], frontTop[i + 1], frontBot[i + 1], frontBot[i], outFront);
    pushOutwardQuad(positions, backTop[i], backTop[i + 1], frontTop[i + 1], frontTop[i], [0, 1, 0]);
    pushOutwardQuad(positions, frontBot[i], frontBot[i + 1], backBot[i + 1], backBot[i], [0, -1, 0]);
  }

  pushOutwardQuad(positions, backTop[0], frontTop[0], frontBot[0], backBot[0], [-1, 0, 0]);
  pushOutwardQuad(positions, frontTop[cols], backTop[cols], backBot[cols], frontBot[cols], [1, 0, 0]);

  return finalizeFacetedGeometry(positions);
}

/**
 * 頬骨ライン〜鼻梁にかけての大面構成上部マスク装甲を生成する。
 */
function createUpperMuzzleGeometry(anchorY: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const y = (wy: number): number => wy - anchorY;

  const noseTop: Vec3Tuple = [0, y(1.736), 0.112];
  const nosePeak: Vec3Tuple = [0, y(1.720), 0.116];
  const noseBack: Vec3Tuple = [0, y(1.714), 0.092];

  const cheekTop: Vec3Tuple = [0.068, y(1.744), 0.056];
  const cheekLow: Vec3Tuple = [0.066, y(1.718), 0.052];
  const cheekBack: Vec3Tuple = [0.072, y(1.736), 0.022];

  for (const sign of [1, -1] as const) {
    const nT = noseTop;
    const nP = nosePeak;
    const nB = noseBack;
    const cT = mirrorX(cheekTop, sign);
    const cL = mirrorX(cheekLow, sign);
    const cB = mirrorX(cheekBack, sign);

    // 目の下をシャープに切る大面
    pushOutwardQuad(positions, nT, cT, cL, nP, [sign * 0.42, 0.05, 0.90]);
    pushOutwardTriangle(positions, cT, cB, cL, [sign * 0.94, 0.0, 0.34]);

    // 下面（口元が一段奥へ引っ込む段差）
    pushOutwardQuad(positions, nP, cL, cB, nB, [sign * 0.25, -0.94, 0.12]);
    // 上面（黒いアイソケット側へ折り返す）
    pushOutwardQuad(positions, nB, cB, cT, nT, [sign * 0.15, 0.92, -0.25]);
  }

  return finalizeFacetedGeometry(positions);
}

/**
 * 顎ガード上側で一段奥へ引っ込む口元プレート（2層構造の下層）を生成する。
 */
function createMouthRecessGeometry(anchorY: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const y = (wy: number): number => wy - anchorY;

  const topC: Vec3Tuple = [0, y(1.720), 0.096];
  const botC: Vec3Tuple = [0, y(1.690), 0.094];
  const topO: Vec3Tuple = [0.058, y(1.724), 0.048];
  const botO: Vec3Tuple = [0.056, y(1.694), 0.044];
  const backO: Vec3Tuple = [0.062, y(1.706), 0.018];

  for (const sign of [1, -1] as const) {
    const tC = topC;
    const bC = botC;
    const tO = mirrorX(topO, sign);
    const bO = mirrorX(botO, sign);
    const kO = mirrorX(backO, sign);

    pushOutwardQuad(positions, tC, tO, bO, bC, [sign * 0.45, 0.05, 0.89]);
    pushOutwardTriangle(positions, tO, kO, bO, [sign * 0.94, 0.0, 0.34]);
  }

  return finalizeFacetedGeometry(positions);
}

/**
 * マスク上段から垂れる小さな白い牙プレートを生成する。
 */
function createFangGeometry(sign: 1 | -1, anchorY: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const y = (wy: number): number => wy - anchorY;

  const innerTop: Vec3Tuple = mirrorX([0.024, y(1.722), 0.097], sign);
  const outerTop: Vec3Tuple = mirrorX([0.038, y(1.726), 0.088], sign);
  const backInner: Vec3Tuple = mirrorX([0.025, y(1.722), 0.082], sign);
  const backOuter: Vec3Tuple = mirrorX([0.037, y(1.726), 0.075], sign);
  const tip: Vec3Tuple = mirrorX([0.032, y(1.700), 0.095], sign);

  pushOutwardTriangle(positions, innerTop, outerTop, tip, [sign * 0.35, -0.1, 0.93]);
  pushOutwardTriangle(positions, outerTop, backOuter, tip, [sign * 0.94, -0.12, 0.32]);
  pushOutwardTriangle(positions, backOuter, backInner, tip, [sign * -0.1, -0.1, -0.98]);
  pushOutwardTriangle(positions, backInner, innerTop, tip, [sign * -0.92, -0.1, 0.36]);
  pushOutwardQuad(positions, innerTop, backInner, backOuter, outerTop, [0, 1, 0]);

  return finalizeFacetedGeometry(positions);
}

/**
 * 中央縦スリットを完全に廃止し、中央稜線のみでシャープにすぼむ一体型V字顎ガードを生成する。
 */
function createUnifiedChinGuardGeometry(
  anchorY: number,
  chinTipY: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const y = (wy: number): number => wy - anchorY;

  // 中央稜線（左右共通の単一頂点列：スリットなし）
  const cTop: Vec3Tuple = [0, y(1.696), 0.104];
  const cMid: Vec3Tuple = [0, y(1.674), 0.110];
  const cTip: Vec3Tuple = [0, y(chinTipY), 0.102];

  // 内側リップ（口元凹面との段差）
  const inTopC: Vec3Tuple = [0, y(1.693), 0.088];
  const inBotC: Vec3Tuple = [0, y(chinTipY + 0.008), 0.068];

  // 側面の顎ライン（スッと縦に伸びた騎士フェイス）
  const sideTop: Vec3Tuple = [0.060, y(1.716), 0.052];
  const sideMid: Vec3Tuple = [0.056, y(1.692), 0.046];
  const rearTop: Vec3Tuple = [0.070, y(1.724), 0.020];
  const rearLow: Vec3Tuple = [0.062, y(1.688), 0.018];
  const inSide: Vec3Tuple = [0.052, y(1.712), 0.042];
  const inRear: Vec3Tuple = [0.056, y(1.696), 0.016];

  for (const sign of [1, -1] as const) {
    const sT = mirrorX(sideTop, sign);
    const sM = mirrorX(sideMid, sign);
    const rT = mirrorX(rearTop, sign);
    const rL = mirrorX(rearLow, sign);
    const iS = mirrorX(inSide, sign);
    const iR = mirrorX(inRear, sign);

    // 前面の大面（中央稜線から左右の頬へ鋭く流れる）
    pushOutwardQuad(positions, cTop, sT, sM, cMid, [sign * 0.45, -0.05, 0.89]);
    pushOutwardTriangle(positions, cMid, sM, cTip, [sign * 0.42, -0.45, 0.78]);
    // 側面
    pushOutwardQuad(positions, sT, rT, rL, sM, [sign * 0.96, -0.05, 0.25]);

    // 上端段差リップ（口元からの立ち上がり）
    pushOutwardQuad(positions, inTopC, iS, sT, cTop, [sign * 0.2, 0.96, 0.18]);
    pushOutwardQuad(positions, iS, iR, rT, sT, [sign * 0.65, 0.75, 0.12]);

    // 顎裏面
    pushOutwardQuad(positions, cTip, sM, iR, inBotC, [sign * 0.3, -0.92, -0.22]);
    pushOutwardTriangle(positions, sM, rL, iR, [sign * 0.62, -0.76, -0.18]);
    pushOutwardTriangle(positions, rT, iR, rL, [sign * 0.15, -0.1, -0.98]);
  }

  return finalizeFacetedGeometry(positions);
}

/**
 * 金ツノの下・兜スカートのすぐ上に配置する、太さのあるくっきりしたZ字の青い稲妻マークを生成する。
 * 先端は正面アングルからもわずかに覗く位置まで前方へ伸ばし、ドーム〜側頭部の表面へ密着させる。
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
  // 2D座標系: x = +Z方向（前方が正）, y = worldY
  // 兜スカート(y~1.748)のすぐ上・金ツノ(y~1.814)の下にくっきり収まる太めのZ字稲妻
  const shape = new THREE.Shape();
  shape.moveTo(0.056, 1.785); // 前側上端（正面からもわずかに覗く）
  shape.lineTo(0.002, 1.778); // 上段折り返し内側
  shape.lineTo(0.020, 1.770); // 中段前角（しっかりした太さ）
  shape.lineTo(-0.044, 1.756); // 後方下先端
  shape.lineTo(0.008, 1.766); // 下段折り返し内側
  shape.lineTo(-0.012, 1.775); // 中段後角（しっかりした太さ）
  shape.closePath();

  const extrudeDepth = 0.0052;
  const bevelThickness = 0.0009;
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
    const layerOffset = pos.getZ(i);

    const ny = (yWorld - domeCenterY) / domeRy;
    const nz = (zWorld - domeCenterZ) / domeRz;
    const radSq = Math.max(0.10, 1 - ny * ny - nz * nz);
    const domeSurfaceX = domeRx * Math.sqrt(radSq);

    // 側頭部〜眉尻付近(z > 0.018)では額プレート外縁より確実に外側へ出し、破断・埋没を防ぐ
    let surfaceX = domeSurfaceX;
    if (zWorld > 0.018) {
      const frontT = THREE.MathUtils.clamp((zWorld - 0.018) / 0.038, 0, 1);
      const templeX = THREE.MathUtils.lerp(0.075, 0.073, frontT);
      surfaceX = Math.max(domeSurfaceX, templeX);
    }

    const xLocal = sign * (surfaceX - 0.001 + layerOffset);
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
 * 鋭い多角形アイプレート（黒フチ・白目・虹彩・瞳・ハイライト）を生成する。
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
    bevelThickness: bevel ? 0.0007 : 0,
    bevelSize: bevel ? 0.0006 : 0,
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
  eyeGroup.position.set(sign * 0.032, 1.752 - anchorY, 0.085);
  eyeGroup.rotation.set(0.04, sign * 0.42, 0);

  // 太めの黒いアイソケット縁（上下左右をぐるっと囲む艶消し黒フレーム）
  const framePts: Array<[number, number]> =
    sign === 1
      ? [
          [-0.025, -0.007],
          [-0.020, 0.011],
          [0.026, 0.019],
          [0.028, 0.005],
          [0.005, -0.015],
        ]
      : [
          [0.025, -0.007],
          [0.020, 0.011],
          [-0.026, 0.019],
          [-0.028, 0.005],
          [-0.005, -0.015],
        ];
  addMesh(
    eyeGroup,
    `Head${side}EyeFrameMesh`,
    createEyePlateGeometry(framePts, 0.0045, false),
    materials.armor_eye_dark,
    [0, 0, -0.0045],
  );

  // 白目（やや大きめ、鋭角5角形）
  const scleraPts: Array<[number, number]> =
    sign === 1
      ? [
          [-0.0185, -0.005],
          [-0.014, 0.0065],
          [0.018, 0.0135],
          [0.020, 0.0035],
          [0.0035, -0.010],
        ]
      : [
          [0.0185, -0.005],
          [0.014, 0.0065],
          [-0.018, 0.0135],
          [-0.020, 0.0035],
          [-0.0035, -0.010],
        ];
  addMesh(
    eyeGroup,
    `Head${side}EyeWhiteMesh`,
    createEyePlateGeometry(scleraPts, 0.0036, true),
    materials.armor_eye_white,
    [0, 0, -0.0012],
  );

  // 虹彩（大きめの鋭角ブルー）
  const irisX = -sign * 0.001;
  const irisPts: Array<[number, number]> = [
    [irisX - 0.0095, 0.001],
    [irisX - 0.0065, 0.0085],
    [irisX + 0.0065, 0.0085],
    [irisX + 0.0095, 0.001],
    [irisX + 0.0065, -0.0072],
    [irisX - 0.0065, -0.0072],
  ];
  addMesh(
    eyeGroup,
    `Head${side}EyeIrisMesh`,
    createEyePlateGeometry(irisPts, 0.0014, false),
    materials.armor_eye_iris,
    [0, -0.0005, 0.0028],
  );

  // 瞳（艶消し黒の縦ひし形）
  const pupilPts: Array<[number, number]> = [
    [irisX, 0.0060],
    [irisX + 0.0044, 0.0004],
    [irisX, -0.0050],
    [irisX - 0.0044, 0.0004],
  ];
  addMesh(
    eyeGroup,
    `Head${side}EyePupilMesh`,
    createEyePlateGeometry(pupilPts, 0.001, false),
    materials.armor_eye_dark,
    [0, -0.0005, 0.004],
  );

  // 小さなハイライト
  const hlGeom = new THREE.BoxGeometry(0.0036, 0.0032, 0.0009);
  addMesh(
    eyeGroup,
    `Head${side}EyeHighlightMesh`,
    hlGeom,
    materials.armor_eye_white,
    [irisX + sign * 0.0034, 0.0038, 0.0049],
  );

  return eyeGroup;
}

/**
 * 3面図準拠のオメガモン頭部＋首元（第2段-1b リファイン版）。
 * - +Z 前方
 * - 縦にスッと伸びた騎士顔（全高 y=1.652..1.846、中央ツノ先端 worldY = 2.000 厳密一致）
 * - 負スケール不使用、armor_* マテリアル命名規則維持
 */
export function buildOmegamonHead(
  dims: OmegamonHeadDims,
  materials: OmegamonHeadMaterials,
): THREE.Group {
  const { head, neck } = dims;
  const anchorY = neck.y;
  const y = (wy: number): number => wy - anchorY;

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
    neck.radius * 0.80,
    neck.radius * 0.90,
    0.118,
    20,
  );
  neckCoreGeom.scale(0.90, 1, 1.02);
  addMesh(
    group,
    'HeadNeckCoreMesh',
    neckCoreGeom,
    materials.armor_black_tape,
    [0, y(1.646), -0.012],
    [0.08, 0, 0],
  );

  const ringY = [1.604, 1.622, 1.640, 1.658, 1.676];
  const ringZ = [-0.016, -0.014, -0.012, -0.010, -0.008];
  const ringRadius = [0.047, 0.0455, 0.044, 0.0425, 0.041];
  const ringTiltZ = [0.035, -0.04, 0.045, -0.032, 0.036];

  for (let i = 0; i < ringY.length; i += 1) {
    const torus = new THREE.TorusGeometry(ringRadius[i], 0.010, 10, 24);
    torus.rotateX(Math.PI / 2);
    torus.scale(0.95, 1.12, 1.05);
    addMesh(
      group,
      `HeadNeckTapeRing${i + 1}Mesh`,
      torus,
      materials.armor_black_tape,
      [0, y(ringY[i]), ringZ[i]],
      [0.08, 0, ringTiltZ[i]],
    );
  }

  // --- 2. 細身で縦に伸びた後頭部ドーム＆頭に沿う兜スカート ---
  const domeRx = 0.076;
  const domeRy = 0.096;
  const domeRz = 0.096;
  const domeCenterWorldY = 1.750; // top = 1.846
  const domeCenterZ = -0.008;

  const craniumGeom = new THREE.SphereGeometry(
    1,
    30,
    22,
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
    [0, y(domeCenterWorldY), domeCenterZ],
  );

  // 下部遮光ライナー
  const undercapGeom = new THREE.CylinderGeometry(0.068, 0.056, 0.054, 20);
  undercapGeom.scale(0.94, 1, 1.02);
  addMesh(
    group,
    'HeadSkullUndercapMesh',
    undercapGeom,
    materials.armor_black_tape,
    [0, y(1.706), -0.012],
  );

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

  // --- 3. 一直線リッジの額＆鋭いV字ひさし ---
  addMesh(
    group,
    'HeadBrowVisorMesh',
    createBrowVisorGeometry(anchorY),
    materials.armor_white,
  );

  // --- 4. 太めの艶消し黒アイソケット＆大きめの鋭い目 ---
  addMesh(
    group,
    'HeadEyeSocketMesh',
    createEyeSocketBandGeometry(anchorY),
    materials.armor_eye_dark,
  );
  group.add(buildEyeAssembly('Left', 1, anchorY, materials));
  group.add(buildEyeAssembly('Right', -1, anchorY, materials));

  // --- 5. 大面マスク・2層口元＆小さな牙・スリットなしV字顎ガード・太い青い稲妻 ---
  addMesh(
    group,
    'HeadUpperMuzzleMesh',
    createUpperMuzzleGeometry(anchorY),
    materials.armor_white,
  );
  addMesh(
    group,
    'HeadMouthRecessMesh',
    createMouthRecessGeometry(anchorY),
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

  // 顎奥のダークコア（前面には出さず口元下〜首元接続の遮光のみ）
  const innerJawGeom = new THREE.CylinderGeometry(0.056, 0.044, 0.058, 16);
  innerJawGeom.scale(0.98, 1, 0.96);
  addMesh(
    group,
    'HeadInnerJawDarkMesh',
    innerJawGeom,
    materials.armor_black_tape,
    [0, y(1.696), 0.008],
  );

  // スリットなしの鋭いV字顎ガード（中央は稜線のみ）
  addMesh(
    group,
    'HeadChinGuardMesh',
    createUnifiedChinGuardGeometry(anchorY, 1.652),
    materials.armor_white,
  );

  // 太めのZ字の青い稲妻マーク（金ツノ下・兜スカートすぐ上、正面からも先端が覗く）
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

  // --- 6. 3本のツノ（ひし形バッジ廃止） ---
  // 中央ツノ（白・側面から見て緩やかに後ろへ反るブレード形状・先端 worldY = 2.000 厳密一致）
  const centerHornGeom = createLoftedDiamondHornGeometry(
    [
      [
        [0, y(1.806), 0.092],
        [0.017, y(1.808), 0.056],
        [0, y(1.810), 0.024],
        [-0.017, y(1.808), 0.056],
      ],
      [
        [0, y(1.844), 0.096],
        [0.014, y(1.846), 0.064],
        [0, y(1.848), 0.032],
        [-0.014, y(1.846), 0.064],
      ],
      [
        [0, y(1.884), 0.092],
        [0.011, y(1.886), 0.066],
        [0, y(1.887), 0.041],
        [-0.011, y(1.886), 0.066],
      ],
      [
        [0, y(1.924), 0.082],
        [0.008, y(1.926), 0.064],
        [0, y(1.926), 0.046],
        [-0.008, y(1.926), 0.064],
      ],
      [
        [0, y(1.964), 0.066],
        [0.0045, y(1.965), 0.056],
        [0, y(1.966), 0.046],
        [-0.0045, y(1.965), 0.056],
      ],
    ],
    [0, y(head.hornCenterTipY), 0.044],
  );
  addMesh(group, 'HeadCenterHornMesh', centerHornGeom, materials.armor_white);

  // 左右サイドツノ（金・細身＆やや短め・側面から約42.4°後ろへ寝かせる）
  for (const { side, sign } of [
    { side: 'Left', sign: 1 as const },
    { side: 'Right', sign: -1 as const },
  ]) {
    const p0: Vec3Tuple = [sign * 0.062, y(1.814), -0.004];
    const p1: Vec3Tuple = [sign * 0.086, y(1.854), -0.040];
    const p2: Vec3Tuple = [sign * 0.110, y(1.892), -0.075];
    const apex: Vec3Tuple = [sign * 0.132, y(1.928), -0.108];

    // 軸ベクトル (dy=+0.739, dz=-0.674) に直交する前後方向ベクトル (+0.674, +0.739) を使い、側面から見ても痩せない立体断面にする
    const ringFromCenter = (
      c: Vec3Tuple,
      rSide: number,
      rFB: number,
    ): [Vec3Tuple, Vec3Tuple, Vec3Tuple, Vec3Tuple] => [
      [c[0], c[1] + rFB * 0.674, c[2] + rFB * 0.739],
      [c[0] + sign * rSide, c[1] - rSide * 0.35, c[2]],
      [c[0], c[1] - rFB * 0.674, c[2] - rFB * 0.739],
      [c[0] - sign * rSide, c[1] + rSide * 0.35, c[2]],
    ];

    const sideHornGeom = createLoftedDiamondHornGeometry(
      [
        ringFromCenter(p0, 0.014, 0.0155),
        ringFromCenter(p1, 0.010, 0.0112),
        ringFromCenter(p2, 0.0058, 0.0066),
      ],
      apex,
    );
    addMesh(group, `Head${side}HornMesh`, sideHornGeom, materials.armor_gold);
  }

  return group;
}
