import * as THREE from 'three';
import {
  HardSurfaceMeshBuilder,
  type TopologyAuditResult,
  type Vec2Tuple,
  type Vec3Tuple,
} from '../geometry/hardSurface';
import {
  loadOmegamonHeadBlueprintData,
  type OmegamonHeadBlueprintData,
} from './omegamonHeadBlueprint';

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

export interface HelmetBuildResult {
  geometry: THREE.BufferGeometry;
  topology: TopologyAuditResult;
  eyeAperture: EyeApertureFrame;
}

interface EyeApertureFrame {
  centerLeft: THREE.Vector3;
  axisX: THREE.Vector3; // inner -> outer (on +X side)
  axisY: THREE.Vector3; // bottom -> top
  axisN: THREE.Vector3; // outward normal of aperture plane
  halfWidth: number;
  halfHeight: number;
}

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

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * 正面(+Z)を中心(u=0.5)、背面シーム(u=0/1)でクリーンに展開する円筒UV。
 * STEP 4 での頬の青い稲妻テクスチャ貼り付け向けに連続性を確保する。
 */
function calcHeadUv(
  p: Vec3Tuple,
  sideSign: 1 | -1,
  isBackSeam: boolean,
  anchorY: number,
): Vec2Tuple {
  const worldY = p[1] + anchorY;
  const v = THREE.MathUtils.clamp((worldY - 1.67) / 0.34, 0.0, 1.0);
  if (isBackSeam) {
    return [sideSign === 1 ? 1.0 : 0.0, v];
  }
  const theta = Math.atan2(p[0], p[2] + 0.02);
  const u = THREE.MathUtils.clamp(0.5 + theta / (Math.PI * 2), 0.0, 1.0);
  return [u, v];
}

function computeEyeApertureFrame(
  data: OmegamonHeadBlueprintData,
  anchorY: number,
): EyeApertureFrame {
  const { eye_socket_inner, eye_socket_outer, eye_socket_top, eye_socket_bottom } =
    data.landmarks;
  const inner = new THREE.Vector3(
    eye_socket_inner.x,
    eye_socket_inner.y - anchorY,
    eye_socket_inner.z,
  );
  const outer = new THREE.Vector3(
    eye_socket_outer.x,
    eye_socket_outer.y - anchorY,
    eye_socket_outer.z,
  );
  const top = new THREE.Vector3(
    eye_socket_top.x,
    eye_socket_top.y - anchorY,
    eye_socket_top.z,
  );
  const bot = new THREE.Vector3(
    eye_socket_bottom.x,
    eye_socket_bottom.y - anchorY,
    eye_socket_bottom.z,
  );

  const axisX = new THREE.Vector3().subVectors(outer, inner);
  const halfWidth = axisX.length() * 0.5;
  axisX.normalize();

  const rawY = new THREE.Vector3().subVectors(top, bot);
  const halfHeight = rawY.length() * 0.5;
  // Orthogonalize axisY against axisX
  const axisY = rawY.clone().addScaledVector(axisX, -rawY.dot(axisX)).normalize();
  const axisN = new THREE.Vector3().crossVectors(axisX, axisY).normalize();
  if (axisN.z < 0) {
    axisN.negate();
  }

  const centerLeft = new THREE.Vector3()
    .add(inner)
    .add(outer)
    .add(top)
    .add(bot)
    .multiplyScalar(0.25);

  return { centerLeft, axisX, axisY, axisN, halfWidth, halfHeight };
}

/**
 * 確定19点ランドマークJSONと実測テーブルJSONを設計図として、
 * 後頭部ドーム〜中央ツノ〜額〜V字ひさし〜深層眼窩・アイリム〜頬・口元・牙〜顎ガード〜兜スカート〜内殻を
 * 隙間・貫通・負スケールなしの単一連続ハードサーフェスメッシュとして構築する。
 *
 * 全体 Catmull-Clark 細分化は不使用。
 * 滑らかなドーム曲面はスムース、鋭利な稜線・縁取りは頂点スプリット＋細ベベル（0.0025m基準）で制御する。
 */
export function buildHelmetUnifiedHardSurface(
  anchorY: number,
  data: OmegamonHeadBlueprintData = loadOmegamonHeadBlueprintData(),
): HelmetBuildResult {
  const b = new HardSurfaceMeshBuilder();
  const lm = data.landmarks;
  const bevel = Math.min(0.003, Math.max(0.0018, data.meshBudget.bevelWidthWorld));

  const y = (wy: number): number => wy - anchorY;
  const addSymW = (wx: number, wy: number, wz: number): [number, number] =>
    b.addSymVertex(wx, y(wy), wz);
  const addCW = (wy: number, wz: number): number => b.addCenterVertex(y(wy), wz);

  const eyeAperture = computeEyeApertureFrame(data, anchorY);
  const nAp = eyeAperture.axisN;

  // Dome geometry helper: returns horizontal (x, z) along column c=0..10 using
  // measured dome half-width and measured side zBack/zFront.
  const domeTopY = lm.dome_top.y;
  const domeTopZ = lm.dome_top.z;

  const sampleDomeRingSide = (wy: number, zFront: number): Array<[number, number]> => {
    const rx = data.sampleDomeHalfX(wy);
    const side = data.sampleHelmetSideZ(wy);
    const zBack = side ? side.zBack : domeTopZ - rx * 0.95;
    const zCenter = (zFront + zBack) * 0.5;
    const rz = Math.max(0.004, (zFront - zBack) * 0.5);

    // Smooth angle distribution across c=0..10 (c=0 front, c=5 brow-corner side ~82°, c=10 back)
    const angles = [0, 18, 36, 52, 67, 82, 102, 122, 142, 161, 180];
    return angles.map((deg, idx) => {
      if (idx === 0) return [0, zFront];
      if (idx === 10) return [0, zBack];
      const th = (deg * Math.PI) / 180;
      const sx = Math.sin(th);
      const cz = Math.cos(th);
      // Slight squared crown fullness on sides for knight helmet silhouette
      const x = rx * Math.sign(sx) * Math.pow(Math.abs(sx), 0.96);
      const z = zCenter + rz * Math.sign(cz) * Math.pow(Math.abs(cz), 0.98);
      return [x, z];
    });
  };

  // =========================================================================
  // ZONE A: Smooth Helmet Dome (domeTop -> d5 -> d4 -> d3 -> d2 -> d1)
  // =========================================================================
  const domeTop = addCW(domeTopY, domeTopZ);

  const d5Y = 1.8942;
  const d4Y = 1.8862;
  const d3Y = lm.center_horn_base_top.y; // 1.8728
  const d2Y = 1.8515;
  const d1Y = lm.center_horn_base_front.y; // 1.8257

  // Front Z anchors along center horn attachment path
  const d5FrontZ = 0.017;
  const d4FrontZ = 0.033;
  const d3FrontZ = lm.center_horn_base_top.z; // 0.0522
  const d2FrontZ = lerp(lm.center_horn_base_top.z, lm.center_horn_base_front.z, 0.56);
  const d1FrontZ = lm.center_horn_base_front.z; // 0.0989

  const makeDomeRing = (
    wy: number,
    zFront: number,
    override?: Partial<Record<number, [number, number, number]>>,
  ): Array<[number, number]> => {
    const pts = sampleDomeRingSide(wy, zFront);
    return pts.map(([px, pz], c) => {
      const ov = override?.[c];
      if (ov) return addSymW(ov[0], ov[1], ov[2]);
      return addSymW(px, wy, pz);
    });
  };

  // Smoothly shape c=1 along the horn opening so the horn emerges cleanly from the dome
  const d5 = makeDomeRing(d5Y, d5FrontZ);
  const d4 = makeDomeRing(d4Y, d4FrontZ);
  const d3 = makeDomeRing(d3Y, d3FrontZ, {
    0: [0, d3Y, d3FrontZ],
    1: [0.0155, d3Y + 0.0012, d3FrontZ - 0.002],
  });
  const d2 = makeDomeRing(d2Y, d2FrontZ, {
    0: [0, d2Y, d2FrontZ],
    1: [0.0185, d2Y, d2FrontZ - 0.008],
  });
  const d1 = makeDomeRing(d1Y, d1FrontZ, {
    0: [0, d1Y, d1FrontZ],
    1: [0.0205, d1Y - 0.0005, d1FrontZ - 0.012],
    2: [0.0365, d1Y + 0.002, 0.072],
    3: [0.0525, d1Y + 0.004, 0.050],
    4: [0.0655, d1Y + 0.004, 0.025],
    5: [0.0745, d1Y + 0.002, -0.001],
  });

  // Ensure d1[6..10] track measured dome halfX and zBack cleanly
  // (sampleDomeRingSide already fills them, keep dome curve continuous)

  // Crown fan (domeTop -> d5)
  for (let c = 0; c < 10; c += 1) {
    const isBack = c + 1 === 10;
    const th = ((c + 0.5) / 10) * Math.PI;
    b.addSymTri(
      [domeTop, d5[c][0], d5[c + 1][0]],
      [domeTop, d5[c][1], d5[c + 1][1]],
      [Math.sin(th) * 0.28, 0.94, Math.cos(th) * 0.28],
      0,
      [false, false, isBack],
    );
  }

  // Dome bands d5 -> d4 -> d3 -> d2 -> d1 (skip c=0 on d3->d2 and d2->d1 for horn opening)
  const addDomeBand = (
    top: Array<[number, number]>,
    bot: Array<[number, number]>,
    startCol: number,
    upBias: number,
  ): void => {
    for (let c = startCol; c < 10; c += 1) {
      const isBack = c + 1 === 10;
      const th = ((c + 0.5) / 10) * Math.PI;
      b.addSymQuad(
        [top[c][0], top[c + 1][0], bot[c + 1][0], bot[c][0]],
        [top[c][1], top[c + 1][1], bot[c + 1][1], bot[c][1]],
        [Math.sin(th), upBias, Math.cos(th)],
        0,
        [false, isBack, isBack, false],
      );
    }
  };

  addDomeBand(d5, d4, 0, 0.72);
  addDomeBand(d4, d3, 0, 0.58);
  addDomeBand(d3, d2, 1, 0.36);
  addDomeBand(d2, d1, 1, 0.16);

  // =========================================================================
  // ZONE B: Integrated Central White Horn (8-vertex octagonal opening -> apex)
  // =========================================================================
  const hornBaseRing: number[] = [
    d1[0][0], // 0: front center
    d1[1][0], // 1: front-left
    d2[1][0], // 2: mid-left
    d3[1][0], // 3: back-left
    d3[0][0], // 4: back center
    d3[1][1], // 5: back-right
    d2[1][1], // 6: mid-right
    d1[1][1], // 7: front-right
  ];

  // Mark crisp horn-to-dome base perimeter
  for (let i = 0; i < 8; i += 1) {
    b.markSharpEdge(hornBaseRing[i], hornBaseRing[(i + 1) % 8]);
  }

  const hornHeights = [1.884, 1.902, 1.926, 1.950, 1.974, 1.990];
  const hornRings: number[][] = [hornBaseRing];

  for (let ri = 0; ri < hornHeights.length; ri += 1) {
    const wy = hornHeights[ri];
    const side = data.sampleHelmetSideZ(wy);
    const frontMeas = data.sampleHelmetFrontHalfX(wy);
    const backMeas = data.sampleHelmetBackHalfX(wy);
    const measHX =
      frontMeas !== null && backMeas !== null
        ? (frontMeas + backMeas) * 0.5
        : (frontMeas ?? backMeas ?? 0.01);
    const zFront = side ? side.zFront : lerp(lm.center_horn_base_front.z, lm.center_horn_tip.z, (wy - d1Y) / (lm.center_horn_tip.y - d1Y));

    // Below y=1.900 the side measurement includes the dome back; blend smoothly from center_horn_base_top
    let zBack: number;
    if (wy >= 1.901 && side) {
      zBack = side.zBack;
    } else {
      const s1902 = data.sampleHelmetSideZ(1.902);
      const z1902 = s1902 ? s1902.zBack : 0.073;
      const t = THREE.MathUtils.clamp((wy - d3Y) / (1.902 - d3Y), 0, 1);
      zBack = lerp(lm.center_horn_base_top.z, z1902, Math.pow(t, 1.35));
    }

    // Above dome (y >= 1.898) halfX directly matches measured horn width
    const halfX = wy >= 1.901
      ? measHX
      : lerp(0.0165, 0.0138, THREE.MathUtils.clamp((wy - 1.8728) / (1.902 - 1.8728), 0, 1));

    const zMid = lerp(zBack, zFront, 0.48);
    const zFrontSide = lerp(zMid, zFront, 0.52);
    const zBackSide = lerp(zBack, zMid, 0.45);
    const xShoulder = halfX * 0.72;

    const frontC = addCW(wy, zFront);
    const [fl, fr] = addSymW(xShoulder, wy, zFrontSide);
    const [ml, mr] = addSymW(halfX, wy, zMid);
    const [bl, br] = addSymW(xShoulder * 0.90, wy, zBackSide);
    const backC = addCW(wy, zBack);

    hornRings.push([frontC, fl, ml, bl, backC, br, mr, fr]);
  }

  const hornApex = addCW(lm.center_horn_tip.y, lm.center_horn_tip.z);
  const hornOutDirs: Vec3Tuple[] = [
    [0.35, 0.08, 0.93],
    [0.86, 0.08, 0.50],
    [0.86, 0.10, -0.50],
    [0.35, 0.12, -0.93],
    [-0.35, 0.12, -0.93],
    [-0.86, 0.10, -0.50],
    [-0.86, 0.08, 0.50],
    [-0.35, 0.08, 0.93],
  ];

  // Connect horn rings with quads (keep mirrored pairs strictly symmetric)
  for (let ri = 0; ri < hornRings.length - 1; ri += 1) {
    const lo = hornRings[ri];
    const hi = hornRings[ri + 1];
    for (let i = 0; i < 4; i += 1) {
      const next = i + 1;
      const mirI = (8 - i) % 8;
      const mirNext = (8 - next) % 8;
      b.addSymQuad(
        [lo[i], lo[next], hi[next], hi[i]],
        [lo[mirI], lo[mirNext], hi[mirNext], hi[mirI]],
        hornOutDirs[i],
        0,
      );
    }
    // Sharp spines: front(0), side(2,6), back(4)
    b.markSharpEdge(lo[0], hi[0]);
    b.markSharpEdge(lo[2], hi[2]);
    b.markSharpEdge(lo[4], hi[4]);
    b.markSharpEdge(lo[6], hi[6]);
  }

  // Cap horn tip cleanly to exact center_horn_tip (worldY === 2.0000)
  const topHornRing = hornRings[hornRings.length - 1];
  for (let i = 0; i < 4; i += 1) {
    const next = i + 1;
    const mirI = (8 - i) % 8;
    const mirNext = (8 - next) % 8;
    b.addSymTri(
      [topHornRing[i], topHornRing[next], hornApex],
      [topHornRing[mirI], topHornRing[mirNext], hornApex],
      hornOutDirs[i],
      0,
    );
  }
  b.markSharpEdge(topHornRing[0], hornApex);
  b.markSharpEdge(topHornRing[2], hornApex);
  b.markSharpEdge(topHornRing[4], hornApex);
  b.markSharpEdge(topHornRing[6], hornApex);

  // =========================================================================
  // Helper: continuous side/back rows (c = 5..10) anchored to helmet_core data
  // =========================================================================
  const makeSideRow = (
    c5: [number, number, number],
    c10: [number, number, number],
    overrides?: Partial<Record<number, [number, number, number]>>,
  ): Array<[number, number]> => {
    const row: Array<[number, number]> = [];
    for (let c = 5; c <= 10; c += 1) {
      const ov = overrides?.[c];
      if (ov) {
        row.push(addSymW(ov[0], ov[1], ov[2]));
        continue;
      }
      const u = (c - 5) / 5;
      const wy = lerp(c5[1], c10[1], u);
      const side = data.sampleHelmetSideZ(wy);
      const fX = data.sampleHelmetFrontHalfX(wy);
      const bX = data.sampleHelmetBackHalfX(wy);
      const zBack = c10[2];
      const maxHalfX =
        fX !== null && bX !== null
          ? (fX + bX) * 0.5
          : (fX ?? bX ?? (side ? 0.095 : 0.095));

      const th = lerp(Math.PI * 0.45, Math.PI, u);
      const sx = Math.sin(th);
      const cz = Math.cos(th);
      const xBase = c === 5 ? c5[0] : c === 10 ? 0 : maxHalfX * Math.pow(sx, 0.72);
      const zSpan = Math.max(0.02, c5[2] - zBack);
      const zBase =
        c === 5
          ? c5[2]
          : c === 10
            ? zBack
            : zBack + zSpan * ((cz + 1) / (Math.cos(Math.PI * 0.45) + 1));

      row.push(addSymW(xBase, wy, zBase));
    }
    return row;
  };

  // =========================================================================
  // ZONE C: Forehead Facet & Beveled V-Brow (d1 -> browBevelTop -> browEdge)
  // =========================================================================
  const browPeak = lm.brow_peak_center; // (0, 1.7964, 0.1134)
  const browCorner = lm.brow_corner_outer; // (0.0669, 1.8216, -0.0005)
  const domeBack = lm.dome_back; // (0, 1.8031, -0.1065)

  // Brow edge follows exact V-visor from brow_peak_center to brow_corner_outer
  const browEdgeFrontPts: Vec3Tuple[] = [
    [0, browPeak.y, browPeak.z],
    [0.0175, lerp(browPeak.y, browCorner.y, 0.24), lerp(browPeak.z, browCorner.z, 0.20) + 0.003],
    [0.032, lerp(browPeak.y, browCorner.y, 0.46), lerp(browPeak.z, browCorner.z, 0.40) + 0.004],
    [0.045, lerp(browPeak.y, browCorner.y, 0.65), lerp(browPeak.z, browCorner.z, 0.58) + 0.003],
    [0.0585, lerp(browPeak.y, browCorner.y, 0.84), lerp(browPeak.z, browCorner.z, 0.80) + 0.002],
    [browCorner.x, browCorner.y, browCorner.z],
  ];

  // Bevel top sits bevel (~2.5mm) above and slightly back along forehead plane
  const browBevelTopFront = browEdgeFrontPts.map((pt, c) =>
    addSymW(
      c === 0 ? 0 : pt[0] + bevel * 0.22,
      pt[1] + bevel * 0.95,
      pt[2] - bevel * 0.42,
    ),
  );
  const browEdgeFront = browEdgeFrontPts.map((pt) => addSymW(pt[0], pt[1], pt[2]));

  // Side/back continuations matching d1[5..10] -> browBevelTop[5..10] -> browEdge[5..10]
  const browBevelTopSide = makeSideRow(
    [browCorner.x + bevel * 0.35, browCorner.y + bevel * 0.95, browCorner.z - bevel * 0.5],
    [0, 1.8145, data.sampleHelmetSideZ(1.8145)?.zBack ?? -0.105],
    {
      5: [browCorner.x + bevel * 0.35, browCorner.y + bevel * 0.95, browCorner.z - bevel * 0.5],
      6: [0.0835, 1.8195, -0.029],
      7: [0.0842, 1.8175, -0.062],
      8: [0.0675, 1.8160, -0.087],
      9: [0.0370, 1.8150, -0.100],
      10: [0, 1.8145, data.sampleHelmetSideZ(1.8145)?.zBack ?? -0.105],
    },
  );
  const browEdgeSide = makeSideRow(
    [browCorner.x, browCorner.y, browCorner.z],
    [0, domeBack.y, domeBack.z],
    {
      5: [browCorner.x, browCorner.y, browCorner.z],
      6: [0.0858, 1.8075, -0.029],
      7: [0.0865, 1.8065, -0.063],
      8: [0.0695, 1.8050, -0.088],
      9: [0.0385, 1.8038, -0.101],
      10: [0, domeBack.y, domeBack.z],
    },
  );

  // Merge c=0..5 and c=6..10 cleanly
  const browBevelTop: Array<[number, number]> = [
    ...browBevelTopFront,
    ...browBevelTopSide.slice(1),
  ];
  const browEdge: Array<[number, number]> = [
    ...browEdgeFront,
    ...browEdgeSide.slice(1),
  ];

  // Forehead d1 -> browBevelTop -> browEdge
  for (let c = 0; c < 10; c += 1) {
    const isBack = c + 1 === 10;
    const th = ((c + 0.5) / 10) * Math.PI;
    b.addSymQuad(
      [d1[c][0], d1[c + 1][0], browBevelTop[c + 1][0], browBevelTop[c][0]],
      [d1[c][1], d1[c + 1][1], browBevelTop[c + 1][1], browBevelTop[c][1]],
      [Math.sin(th), 0.14, Math.cos(th)],
      0,
      [false, isBack, isBack, false],
    );
    b.addSymQuad(
      [browBevelTop[c][0], browBevelTop[c + 1][0], browEdge[c + 1][0], browEdge[c][0]],
      [browBevelTop[c][1], browBevelTop[c + 1][1], browEdge[c + 1][1], browEdge[c][1]],
      [Math.sin(th), 0.05, Math.cos(th)],
      0,
      [false, isBack, isBack, false],
    );
  }

  // Sharp forehead prow & V-brow bevel edges
  b.markSharpEdge(d1[0][0], browBevelTop[0][0]);
  b.markSharpEdge(browBevelTop[0][0], browEdge[0][0]);
  b.markSharpChain(browBevelTop.slice(0, 6));
  b.markSharpChain(browEdge.slice(0, 6));

  // =========================================================================
  // ZONE D: Deep 4-Layer Eye Socket & Eyelid Rim + Upper Skirt (c=5..10)
  // =========================================================================
  const eyeIn = lm.eye_socket_inner; // (0.0143, 1.7883, 0.0763)
  const eyeOut = lm.eye_socket_outer; // (0.0617, 1.8157, 0.0055)
  const eyeTop = lm.eye_socket_top; // (0.0373, 1.8061, 0.0392)
  const eyeBot = lm.eye_socket_bottom; // (0.0365, 1.7823, 0.0392)

  const eyeRimTopFrontPts: Vec3Tuple[] = [
    [0, eyeIn.y + 0.0022, eyeIn.z + 0.006],
    [eyeIn.x, eyeIn.y + 0.0024, eyeIn.z],
    [lerp(eyeIn.x, eyeTop.x, 0.52), lerp(eyeIn.y + 0.0024, eyeTop.y, 0.58), lerp(eyeIn.z, eyeTop.z, 0.52) + 0.002],
    [eyeTop.x, eyeTop.y, eyeTop.z],
    [eyeOut.x, eyeOut.y + 0.0020, eyeOut.z],
    [browCorner.x + 0.003, eyeOut.y - 0.004, browCorner.z - 0.003],
  ];
  const eyeRimBotFrontPts: Vec3Tuple[] = [
    [0, eyeIn.y - 0.0032, eyeIn.z + 0.005],
    [eyeIn.x, eyeIn.y - 0.0026, eyeIn.z - 0.001],
    [lerp(eyeIn.x, eyeBot.x, 0.52), lerp(eyeIn.y - 0.0026, eyeBot.y, 0.65), lerp(eyeIn.z, eyeBot.z, 0.52) + 0.001],
    [eyeBot.x, eyeBot.y, eyeBot.z],
    [eyeOut.x - 0.0005, eyeOut.y - 0.0048, eyeOut.z + 0.001],
    [0.0725, 1.7975, -0.006],
  ];

  const eyeRimTopFront = eyeRimTopFrontPts.map((pt) => addSymW(pt[0], pt[1], pt[2]));
  const eyeRimBotFront = eyeRimBotFrontPts.map((pt) => addSymW(pt[0], pt[1], pt[2]));

  // Recessed socket vertices (c=0..4 only; c=4 outer corner closes smoothly onto white armor)
  const recessAlongEyeNormal = (pt: Vec3Tuple, depth: number, isCenter: boolean): [number, number] => {
    const rx = isCenter ? 0 : Math.max(0.001, pt[0] - nAp.x * depth);
    const ry = pt[1] - nAp.y * depth;
    const rz = pt[2] - nAp.z * depth;
    return addSymW(rx, ry, rz);
  };

  const bevelDepth = 0.0045;
  const cavityDepth = 0.025;
  const socketBevelTop = eyeRimTopFrontPts.slice(0, 5).map((pt, c) =>
    recessAlongEyeNormal(pt, c === 0 ? 0.003 : bevelDepth, c === 0),
  );
  const socketBevelBot = eyeRimBotFrontPts.slice(0, 5).map((pt, c) =>
    recessAlongEyeNormal(pt, c === 0 ? 0.003 : bevelDepth, c === 0),
  );
  const socketDeep: Array<[number, number]> = [];
  for (let c = 0; c <= 4; c += 1) {
    const topP = eyeRimTopFrontPts[c];
    const botP = eyeRimBotFrontPts[c];
    const midP: Vec3Tuple = [
      (topP[0] + botP[0]) * 0.5,
      (topP[1] + botP[1]) * 0.5,
      (topP[2] + botP[2]) * 0.5,
    ];
    // Narrow shallow dark recess at c=0 (nose mask bridge), deep cavity behind eyeball at c=1..3
    const d = c === 0 ? 0.0085 : c === 4 ? 0.011 : cavityDepth;
    socketDeep.push(recessAlongEyeNormal(midP, d, c === 0));
  }

  // Side/back continuation of eyeRimTop & eyeRimBot (upper helmet skirt curve)
  const eyeRimTopSide = makeSideRow(
    eyeRimTopFrontPts[5],
    [0, 1.792, data.sampleHelmetSideZ(1.792)?.zBack ?? -0.115],
    {
      5: eyeRimTopFrontPts[5],
      6: [0.090, 1.798, -0.032],
      7: [0.0905, 1.796, -0.068],
      8: [0.074, 1.794, -0.095],
      9: [0.041, 1.793, -0.110],
      10: [0, 1.792, data.sampleHelmetSideZ(1.792)?.zBack ?? -0.115],
    },
  );
  const eyeRimBotSide = makeSideRow(
    eyeRimBotFrontPts[5],
    [0, 1.780, data.sampleHelmetSideZ(1.780)?.zBack ?? -0.124],
    {
      5: eyeRimBotFrontPts[5],
      6: [0.096, 1.786, -0.036],
      7: [0.0975, 1.784, -0.072],
      8: [0.080, 1.782, -0.102],
      9: [0.045, 1.781, -0.118],
      10: [0, 1.780, data.sampleHelmetSideZ(1.780)?.zBack ?? -0.124],
    },
  );

  const eyeRimTop: Array<[number, number]> = [
    ...eyeRimTopFront,
    ...eyeRimTopSide.slice(1),
  ];
  const eyeRimBot: Array<[number, number]> = [
    ...eyeRimBotFront,
    ...eyeRimBotSide.slice(1),
  ];

  // Brow underside (browEdge -> eyeRimTop, c=0..5 white) & upper skirt (c=5..10 white)
  for (let c = 0; c < 10; c += 1) {
    const isBack = c + 1 === 10;
    const th = ((c + 0.5) / 10) * Math.PI;
    const outRef: Vec3Tuple =
      c < 5 ? [0.18, -0.88, 0.44] : [Math.sin(th) * 0.96, 0.16, Math.cos(th) * 0.96];
    b.addSymQuad(
      [browEdge[c][0], browEdge[c + 1][0], eyeRimTop[c + 1][0], eyeRimTop[c][0]],
      [browEdge[c][1], browEdge[c + 1][1], eyeRimTop[c + 1][1], eyeRimTop[c][1]],
      outRef,
      0,
      [false, isBack, isBack, false],
    );
  }

  // Deep dark eye cavity (c=0..4, matIdx=1 armor_eye_dark)
  for (let c = 0; c < 4; c += 1) {
    b.addSymQuad(
      [eyeRimTop[c][0], eyeRimTop[c + 1][0], socketBevelTop[c + 1][0], socketBevelTop[c][0]],
      [eyeRimTop[c][1], eyeRimTop[c + 1][1], socketBevelTop[c + 1][1], socketBevelTop[c][1]],
      [nAp.x * 0.5, -0.78, nAp.z * 0.5],
      1,
    );
    b.addSymQuad(
      [socketBevelTop[c][0], socketBevelTop[c + 1][0], socketDeep[c + 1][0], socketDeep[c][0]],
      [socketBevelTop[c][1], socketBevelTop[c + 1][1], socketDeep[c + 1][1], socketDeep[c][1]],
      [nAp.x * 0.92, -0.25, nAp.z * 0.92],
      1,
    );
    b.addSymQuad(
      [socketDeep[c][0], socketDeep[c + 1][0], socketBevelBot[c + 1][0], socketBevelBot[c][0]],
      [socketDeep[c][1], socketDeep[c + 1][1], socketBevelBot[c + 1][1], socketBevelBot[c][1]],
      [nAp.x * 0.92, 0.25, nAp.z * 0.92],
      1,
    );
    b.addSymQuad(
      [socketBevelBot[c][0], socketBevelBot[c + 1][0], eyeRimBot[c + 1][0], eyeRimBot[c][0]],
      [socketBevelBot[c][1], socketBevelBot[c + 1][1], eyeRimBot[c + 1][1], eyeRimBot[c][1]],
      [nAp.x * 0.5, 0.78, nAp.z * 0.5],
      1,
    );
  }

  // Close outer eye corner (c=4) cleanly onto edge (eyeRimTop[4], eyeRimBot[4])
  b.addSymTri(
    [eyeRimTop[4][0], socketBevelTop[4][0], socketDeep[4][0]],
    [eyeRimTop[4][1], socketBevelTop[4][1], socketDeep[4][1]],
    [-nAp.z * 0.5, -0.25, nAp.x * 0.5],
    1,
  );
  b.addSymTri(
    [eyeRimTop[4][0], socketDeep[4][0], socketBevelBot[4][0]],
    [eyeRimTop[4][1], socketDeep[4][1], socketBevelBot[4][1]],
    [nAp.x * 0.85, 0.0, nAp.z * 0.85],
    1,
  );
  b.addSymTri(
    [eyeRimTop[4][0], socketBevelBot[4][0], eyeRimBot[4][0]],
    [eyeRimTop[4][1], socketBevelBot[4][1], eyeRimBot[4][1]],
    [-nAp.z * 0.5, 0.25, nAp.x * 0.5],
    1,
  );

  // Outer temple wall (c=4..5, white) and skirt upper band (c=5..10, white)
  for (let c = 4; c < 10; c += 1) {
    const isBack = c + 1 === 10;
    const th = ((c + 0.5) / 10) * Math.PI;
    b.addSymQuad(
      [eyeRimTop[c][0], eyeRimTop[c + 1][0], eyeRimBot[c + 1][0], eyeRimBot[c][0]],
      [eyeRimTop[c][1], eyeRimTop[c + 1][1], eyeRimBot[c + 1][1], eyeRimBot[c][1]],
      [Math.sin(th) * 0.96, 0.14, Math.cos(th) * 0.96],
      0,
      [false, isBack, isBack, false],
    );
  }

  // Sharp eyelid rim & inner socket bevel creases
  b.markSharpChain(eyeRimTop.slice(0, 6));
  b.markSharpChain(eyeRimBot.slice(0, 6));
  b.markSharpChain(socketBevelTop);
  b.markSharpChain(socketBevelBot);
  b.markSharpEdge(eyeRimTop[4][0], eyeRimBot[4][0]);
  b.markSharpEdge(eyeRimTop[4][1], eyeRimBot[4][1]);
  b.markSymSharpEdge(eyeRimTop[4], socketBevelTop[4]);
  b.markSymSharpEdge(eyeRimTop[4], socketDeep[4]);
  b.markSymSharpEdge(eyeRimTop[4], socketBevelBot[4]);
  b.markSymSharpEdge(browEdge[4], eyeRimTop[4]);
  b.markSymSharpEdge(browEdge[5], eyeRimTop[5]);
  b.markSymSharpEdge(browEdge[4], eyeRimTop[5]);

  // =========================================================================
  // ZONE E: Cheek Guard, Muzzle Peak, Mouth Recess + Integrated Fangs,
  //         Inner Jaw Plate & Beveled V-Chin Guard (c=0..4)
  //         + Mid Helmet Skirt Flare (c=5..10)
  // =========================================================================
  const cheek = lm.cheek_corner; // (0.0588, 1.7675, 0.0155)
  const jawTip = lm.jaw_tip; // (0, 1.6800, 0.0841)
  const jawCorner = lm.jaw_guard_corner; // (0.0465, 1.7086, 0.0092)
  const skirtFront = lm.skirt_front_corner; // (0.0818, 1.7252, -0.0138)
  const skirtBack = lm.skirt_back_edge; // (0, 1.7649, -0.1354)
  // Split front (0.0974) vs back (0.1116) 2D skirt width discrepancy smoothly around 0.1005
  const skirtSideX = 0.1005;
  const skirtSideY = lm.skirt_side_outer.y; // 1.7375
  const skirtSideZ = lm.skirt_side_outer.z; // -0.0796

  // Under-eye cheek rim pulling gently in at c=0 (matches HC_S_zF(1.7824) = 0.0793)
  const cheekRimFrontPts: Vec3Tuple[] = [
    [0, 1.7795, 0.0805],
    [0.0145, 1.7805, 0.073],
    [0.0265, 1.779, 0.057],
    [0.0385, 1.779, 0.042],
    [0.056, 1.781, 0.012],
    [0.079, 1.778, -0.008],
  ];
  // Muzzle prow peaking at c=0 (HC_S_zF(1.760) = 0.0941) and meeting cheek_corner at c=4
  const muzzlePeakFrontPts: Vec3Tuple[] = [
    [0, 1.7595, 0.0942],
    [0.0175, 1.7605, 0.086],
    [0.0305, 1.7615, 0.070],
    [0.0445, 1.7635, 0.047],
    [cheek.x, cheek.y, cheek.z], // exact cheek_corner landmark!
    [0.0885, 1.758, -0.012], // skirt front flank aligned to front/back
  ];

  const cheekRimSide = makeSideRow(
    cheekRimFrontPts[5],
    [0, 1.772, data.sampleHelmetSideZ(1.772)?.zBack ?? -0.130],
    {
      5: cheekRimFrontPts[5],
      6: [0.096, 1.776, -0.040],
      7: [0.0985, 1.774, -0.076],
      8: [0.083, 1.773, -0.109],
      9: [0.047, 1.7725, -0.125],
      10: [0, 1.772, data.sampleHelmetSideZ(1.772)?.zBack ?? -0.130],
    },
  );
  const muzzlePeakSide = makeSideRow(
    muzzlePeakFrontPts[5],
    [0, skirtBack.y + 0.006, skirtBack.z + 0.003],
    {
      5: muzzlePeakFrontPts[5],
      6: [0.0995, 1.759, -0.044],
      7: [0.1025, 1.758, -0.079],
      8: [0.0865, 1.760, -0.114],
      9: [0.049, 1.765, -0.128],
      10: [0, skirtBack.y + 0.006, skirtBack.z + 0.003],
    },
  );

  const cheekRim: Array<[number, number]> = [
    ...cheekRimFrontPts.map((pt) => addSymW(pt[0], pt[1], pt[2])),
    ...cheekRimSide.slice(1),
  ];
  const muzzlePeak: Array<[number, number]> = [
    ...muzzlePeakFrontPts.map((pt) => addSymW(pt[0], pt[1], pt[2])),
    ...muzzlePeakSide.slice(1),
  ];

  // Connect eyeRimBot -> cheekRim -> muzzlePeak continuously across c=0..10
  for (let c = 0; c < 10; c += 1) {
    const isBack = c + 1 === 10;
    const th = ((c + 0.5) / 10) * Math.PI;
    const outRefUpper: Vec3Tuple =
      c < 5 ? [0.22, 0.88, 0.42] : [Math.sin(th) * 0.96, 0.14, Math.cos(th) * 0.96];
    const outRefLower: Vec3Tuple =
      c < 5 ? [Math.sin(th) * 0.48, 0.10, 0.86] : [Math.sin(th) * 0.96, 0.10, Math.cos(th) * 0.96];

    b.addSymQuad(
      [eyeRimBot[c][0], eyeRimBot[c + 1][0], cheekRim[c + 1][0], cheekRim[c][0]],
      [eyeRimBot[c][1], eyeRimBot[c + 1][1], cheekRim[c + 1][1], cheekRim[c][1]],
      outRefUpper,
      0,
      [false, isBack, isBack, false],
    );
    b.addSymQuad(
      [cheekRim[c][0], cheekRim[c + 1][0], muzzlePeak[c + 1][0], muzzlePeak[c][0]],
      [cheekRim[c][1], cheekRim[c + 1][1], muzzlePeak[c + 1][1], muzzlePeak[c][1]],
      outRefLower,
      0,
      [false, isBack, isBack, false],
    );
  }

  b.markSharpChain(cheekRim.slice(0, 6));
  b.markSharpChain(muzzlePeak.slice(0, 6));
  // Crisp crease along cheek-to-skirt vertical junction (c=4 -> c=5)
  b.markSymSharpEdge(eyeRimBot[4], cheekRim[4]);
  b.markSymSharpEdge(cheekRim[4], muzzlePeak[4]);
  b.markSymSharpEdge(eyeRimBot[5], cheekRim[5]);
  b.markSymSharpEdge(cheekRim[5], muzzlePeak[5]);
  b.markSymSharpEdge(muzzlePeak[4], muzzlePeak[5]);

  // --- ZONE E1: Skirt lower flare & hem (c=5..10 ONLY) ---
  const skirtMid = makeSideRow(
    [0.085, 1.741, -0.013],
    [0, skirtBack.y + 0.0025, skirtBack.z + 0.001],
    {
      5: [0.085, 1.741, -0.013],
      6: [0.0975, 1.745, -0.046],
      7: [0.102, 1.747, -0.0795],
      8: [0.086, 1.753, -0.115],
      9: [0.048, 1.762, -0.130],
      10: [0, skirtBack.y + 0.0025, skirtBack.z + 0.001],
    },
  );
  const skirtHem = makeSideRow(
    [skirtFront.x, skirtFront.y, skirtFront.z],
    [0, skirtBack.y, skirtBack.z],
    {
      5: [skirtFront.x, skirtFront.y, skirtFront.z], // exact skirt_front_corner
      6: [0.092, 1.732, -0.047],
      7: [skirtSideX, skirtSideY, skirtSideZ], // skirt_side_outer (balanced front/back)
      8: [0.084, 1.748, -0.114],
      9: [0.0455, 1.759, -0.129],
      10: [0, skirtBack.y, skirtBack.z], // exact skirt_back_edge
    },
  );

  for (let i = 0; i < 5; i += 1) {
    const c = i + 5;
    const isBack = c + 1 === 10;
    const th = ((c + 0.5) / 10) * Math.PI;
    b.addSymQuad(
      [muzzlePeak[c][0], muzzlePeak[c + 1][0], skirtMid[i + 1][0], skirtMid[i][0]],
      [muzzlePeak[c][1], muzzlePeak[c + 1][1], skirtMid[i + 1][1], skirtMid[i][1]],
      [Math.sin(th) * 0.96, 0.08, Math.cos(th) * 0.96],
      0,
      [false, isBack, isBack, false],
    );
    b.addSymQuad(
      [skirtMid[i][0], skirtMid[i + 1][0], skirtHem[i + 1][0], skirtHem[i][0]],
      [skirtMid[i][1], skirtMid[i + 1][1], skirtHem[i + 1][1], skirtHem[i][1]],
      [Math.sin(th) * 0.96, 0.02, Math.cos(th) * 0.96],
      0,
      [false, isBack, isBack, false],
    );
  }

  // Sharp skirt hem & front leading edge
  b.markSharpChain(skirtHem);
  b.markSymSharpEdge(muzzlePeak[5], skirtMid[0]);
  b.markSymSharpEdge(skirtMid[0], skirtHem[0]);

  // --- ZONE E2: Lower face, mouth recess + integrated fangs, V-chin guard (c=0..4 ONLY) ---
  const muzzleBevel = [
    addSymW(0, 1.7565, 0.0928),
    addSymW(0.017, 1.7575, 0.0842),
    addSymW(0.0298, 1.7585, 0.0685),
    addSymW(0.0432, 1.7605, 0.0455),
    addSymW(cheek.x - 0.001, cheek.y - 0.0035, cheek.z - 0.002),
  ];

  // Upper-lip underside curving back into mouth cavity (c=2 slightly proud for twin fangs)
  const muzzleUnder = [
    addSymW(0, 1.7475, 0.0815),
    addSymW(0.016, 1.748, 0.075),
    addSymW(0.0285, 1.7495, 0.0715), // fang root
    addSymW(0.0415, 1.7515, 0.044),
    addSymW(0.056, 1.7525, 0.0135),
  ];

  // Mouth recess (c=2 pulls DOWN & PROUD to sculpt iconic white knight fangs!)
  const mouthRecess = [
    addSymW(0, 1.741, 0.0735),
    addSymW(0.0155, 1.7415, 0.0685),
    addSymW(0.0265, 1.7295, 0.0695), // integrated armor fang tip!
    addSymW(0.0395, 1.743, 0.0425),
    addSymW(0.0535, 1.7425, 0.0125),
  ];

  // Inner jaw plate recessed slightly behind the fangs & outer cheek bars
  const innerJaw = [
    addSymW(0, 1.7285, 0.0685),
    addSymW(0.015, 1.727, 0.063),
    addSymW(0.0265, 1.7255, 0.056),
    addSymW(0.0385, 1.732, 0.041),
    addSymW(0.052, 1.7305, 0.0115),
  ];

  // Chin upper ridge: slight crisp center peak at c=0 matching head-3view V-mouth
  const chinTop = [
    addSymW(0, 1.7245, 0.0715),
    addSymW(0.0145, 1.7165, 0.069),
    addSymW(0.0275, 1.7255, 0.0605),
    addSymW(0.0405, 1.727, 0.0415),
    addSymW(0.0505, 1.7235, 0.0108),
  ];

  // Chin mid-face (follows HC_S_zF and HC_F width cleanly)
  const chinMid = [
    addSymW(0, 1.703, 0.0785),
    addSymW(0.015, 1.7055, 0.0715),
    addSymW(0.027, 1.7095, 0.0575),
    addSymW(0.0385, 1.713, 0.0365),
    addSymW(0.0485, 1.716, 0.010),
  ];

  // Chin bottom bevel strip (~2.5mm above bottom V-chin edge)
  const chinBotPts: Vec3Tuple[] = [
    [0, jawTip.y, jawTip.z], // exact jaw_tip (0, 1.6800, 0.0841)
    [0.0135, lerp(jawTip.y, jawCorner.y, 0.28), lerp(jawTip.z, jawCorner.z, 0.28)],
    [0.0265, lerp(jawTip.y, jawCorner.y, 0.56), lerp(jawTip.z, jawCorner.z, 0.56)],
    [0.0375, lerp(jawTip.y, jawCorner.y, 0.80), lerp(jawTip.z, jawCorner.z, 0.80)],
    [jawCorner.x, jawCorner.y, jawCorner.z], // exact jaw_guard_corner (0.0465, 1.7086, 0.0092)
  ];

  const chinBotBevel = chinBotPts.map((pt, c) =>
    addSymW(
      c === 0 ? 0 : pt[0] + bevel * 0.2,
      pt[1] + bevel * 0.9,
      pt[2] - bevel * 0.2,
    ),
  );
  const chinBot = chinBotPts.map((pt) => addSymW(pt[0], pt[1], pt[2]));

  const faceRows: Array<{
    top: Array<[number, number]>;
    bot: Array<[number, number]>;
    outRef: Vec3Tuple;
  }> = [
    { top: muzzlePeak.slice(0, 5), bot: muzzleBevel, outRef: [0.30, -0.35, 0.88] },
    { top: muzzleBevel, bot: muzzleUnder, outRef: [0.22, -0.90, 0.36] },
    { top: muzzleUnder, bot: mouthRecess, outRef: [0.25, -0.45, 0.86] },
    { top: mouthRecess, bot: innerJaw, outRef: [0.25, 0.35, 0.90] },
    { top: innerJaw, bot: chinTop, outRef: [0.25, 0.82, 0.52] },
    { top: chinTop, bot: chinMid, outRef: [0.38, -0.05, 0.92] },
    { top: chinMid, bot: chinBotBevel, outRef: [0.40, -0.10, 0.91] },
    { top: chinBotBevel, bot: chinBot, outRef: [0.35, -0.50, 0.78] },
  ];

  for (const band of faceRows) {
    for (let c = 0; c < 4; c += 1) {
      b.addSymQuad(
        [band.top[c][0], band.top[c + 1][0], band.bot[c + 1][0], band.bot[c][0]],
        [band.top[c][1], band.top[c + 1][1], band.bot[c + 1][1], band.bot[c][1]],
        band.outRef,
        0,
      );
    }
  }

  // Sharp hard-surface creases on lower face, fangs & V-chin guard
  b.markSharpChain(muzzleBevel);
  b.markSharpChain(muzzleUnder);
  b.markSharpChain(mouthRecess);
  b.markSharpChain(chinTop);
  b.markSharpChain(chinBotBevel);
  b.markSharpChain(chinBot);
  // Crisp fang side ridge & vertical center chin prow
  b.markSymSharpEdge(muzzleUnder[2], mouthRecess[2]);
  b.markSymSharpEdge(mouthRecess[2], innerJaw[2]);
  b.markSharpEdge(muzzlePeak[0][0], muzzleBevel[0][0]);
  b.markSharpEdge(chinTop[0][0], chinMid[0][0]);
  b.markSharpEdge(chinMid[0][0], chinBotBevel[0][0]);
  b.markSharpEdge(chinBotBevel[0][0], chinBot[0][0]);
  // Outer jaw wall ridge (c=4)
  b.markSymSharpEdge(muzzlePeak[4], muzzleBevel[4]);
  b.markSymSharpEdge(muzzleBevel[4], muzzleUnder[4]);
  b.markSymSharpEdge(muzzleUnder[4], mouthRecess[4]);
  b.markSymSharpEdge(mouthRecess[4], innerJaw[4]);
  b.markSymSharpEdge(innerJaw[4], chinTop[4]);
  b.markSymSharpEdge(chinTop[4], chinMid[4]);
  b.markSymSharpEdge(chinMid[4], chinBotBevel[4]);
  b.markSymSharpEdge(chinBotBevel[4], chinBot[4]);

  // =========================================================================
  // ZONE G: Single Continuous Perimeter Beveled Rim & Inner Vault Closure
  // =========================================================================
  // Trace exact single open boundary loop from front center (jaw_tip) to back center (skirt_back_edge)
  const outerLoop: Array<[number, number]> = [
    chinBot[0],
    chinBot[1],
    chinBot[2],
    chinBot[3],
    chinBot[4], // jaw_guard_corner
    chinBotBevel[4],
    chinMid[4],
    chinTop[4],
    innerJaw[4],
    mouthRecess[4],
    muzzleUnder[4],
    muzzleBevel[4],
    muzzlePeak[4], // cheek_corner
    muzzlePeak[5], // skirt upper front leading edge
    skirtMid[0],
    skirtHem[0], // skirt_front_corner
    skirtHem[1],
    skirtHem[2], // skirt_side_outer
    skirtHem[3],
    skirtHem[4],
    skirtHem[5], // skirt_back_edge
  ];

  // Beveled thickness return & inner shell ring safely BELOW socketDeep and INSIDE outer shell
  const vaultTargetY = 1.756;
  const vaultCenterZ = -0.025;
  const vaultCenter = addCW(vaultTargetY, vaultCenterZ);

  const rimBevel: Array<[number, number]> = [];
  const rimInner: Array<[number, number]> = [];
  const vaultRing: Array<[number, number]> = [];

  // Place vaultRing along a strictly monotonic semicircular arc around vaultCenter
  // (theta: 0 -> PI) so zero self-overlap or winding reversal occurs on the inner vault cap.
  const vaultRadiusX = 0.030;
  const vaultRadiusZ = 0.036;
  for (let i = 0; i < outerLoop.length; i += 1) {
    const isStart = i === 0;
    const isEnd = i === outerLoop.length - 1;
    const thArc = (i / (outerLoop.length - 1)) * Math.PI;
    vaultRing.push(
      addSymW(
        isStart || isEnd ? 0 : Math.sin(thArc) * vaultRadiusX,
        vaultTargetY,
        vaultCenterZ + Math.cos(thArc) * vaultRadiusZ,
      ),
    );
  }

  for (let i = 0; i < outerLoop.length; i += 1) {
    const isStart = i === 0;
    const isEnd = i === outerLoop.length - 1;
    const lp = b.getVertex(outerLoop[i][0]);
    const wy = lp[1] + anchorY;
    const wx = lp[0];
    const wz = lp[2];

    if (i <= 4) {
      // Jaw bottom rim bevel & return upward behind chin
      rimBevel.push(
        addSymW(
          isStart ? 0 : Math.max(0.001, wx - bevel * 0.45),
          wy + bevel * 0.75,
          wz - bevel * 0.9,
        ),
      );
      rimInner.push(
        addSymW(
          isStart ? 0 : Math.max(0.001, wx - 0.009),
          wy + 0.0035,
          wz - 0.014,
        ),
      );
    } else if (i <= 12) {
      // Jaw outer side wall tucking inward to meet inner cheek-to-skirt cavity
      rimBevel.push(
        addSymW(
          Math.max(0.002, wx - bevel * 0.75),
          wy + bevel * 0.25,
          wz - bevel * 0.70,
        ),
      );
      rimInner.push(
        addSymW(
          Math.max(0.002, wx - 0.009),
          wy + 0.002,
          wz - 0.013,
        ),
      );
    } else if (i <= 15) {
      // Skirt front leading edge thickness bevel returning inside cheek cavity
      rimBevel.push(
        addSymW(
          Math.max(0.002, wx - bevel * 0.95),
          wy + bevel * 0.60,
          wz + bevel * 0.45,
        ),
      );
      rimInner.push(
        addSymW(
          Math.max(0.002, wx - 0.012),
          wy + 0.009,
          wz + 0.010,
        ),
      );
    } else {
      // Skirt lower hem bevel & upward return under kabuto flare
      const lenXZ = Math.hypot(wx, wz - vaultCenterZ) || 1;
      const inX = -wx / lenXZ;
      const inZ = -(wz - vaultCenterZ) / lenXZ;
      rimBevel.push(
        addSymW(
          isEnd ? 0 : Math.max(0.002, wx + inX * bevel * 0.85),
          wy + bevel * 0.80,
          wz + inZ * bevel * 0.85,
        ),
      );
      rimInner.push(
        addSymW(
          isEnd ? 0 : Math.max(0.002, wx + inX * 0.014),
          wy + 0.011,
          wz + inZ * 0.014,
        ),
      );
    }
  }

  // Single uniform topological winding across the entire perimeter strip & inner vault cap
  // (outer edge chinBot[0]->chinBot[1] is traversed forward on chin outer face, so rim strip uses flip=true).
  for (let i = 0; i < outerLoop.length - 1; i += 1) {
    const isBack = i + 1 === outerLoop.length - 1;
    b.addSymQuadStrictWinding(
      [outerLoop[i][0], outerLoop[i + 1][0], rimBevel[i + 1][0], rimBevel[i][0]],
      [outerLoop[i][1], outerLoop[i + 1][1], rimBevel[i + 1][1], rimBevel[i][1]],
      true,
      0,
      [false, isBack, isBack, false],
    );
    b.addSymQuadStrictWinding(
      [rimBevel[i][0], rimBevel[i + 1][0], rimInner[i + 1][0], rimInner[i][0]],
      [rimBevel[i][1], rimBevel[i + 1][1], rimInner[i + 1][1], rimInner[i][1]],
      true,
      0,
      [false, isBack, isBack, false],
    );
    b.addSymQuadStrictWinding(
      [rimInner[i][0], rimInner[i + 1][0], vaultRing[i + 1][0], vaultRing[i][0]],
      [rimInner[i][1], rimInner[i + 1][1], vaultRing[i + 1][1], vaultRing[i][1]],
      true,
      0,
      [false, isBack, isBack, false],
    );
    // Match vaultRing[i]->vaultRing[i+1] direction with opposite half-edge on cap triangles
    b.addSymTri(
      [vaultRing[i][0], vaultCenter, vaultRing[i + 1][0]],
      [vaultRing[i][1], vaultCenter, vaultRing[i + 1][1]],
      [0, -1, 0],
      0,
      [false, false, isBack],
    );
  }

  // Mark crisp rim & inner vault creases
  b.markSharpChain(outerLoop);
  b.markSharpChain(rimBevel);
  b.markSharpChain(rimInner);
  b.markSharpChain(vaultRing);
  // Isolate sharp architectural turns at jaw_guard_corner (i=4), cheek_corner (i=12), skirt top front (i=13), and skirt_front_corner (i=15)
  for (const idx of [4, 12, 13, 15]) {
    b.markSymSharpEdge(outerLoop[idx], rimBevel[idx]);
    b.markSymSharpEdge(rimBevel[idx], rimInner[idx]);
    b.markSymSharpEdge(rimInner[idx], vaultRing[idx]);
  }
  b.markSymSharpEdge(outerLoop[12], rimBevel[13]);
  b.markSymSharpEdge(rimBevel[12], rimInner[13]);
  b.markSymSharpEdge(cheekRim[4], muzzlePeak[5]);

  // Verify watertight 2-manifold orientation
  let topology = b.auditTopology();
  if (topology.signedVolume < 0) {
    b.flipAllWinding();
    topology = b.auditTopology();
  }

  const geometry = b.buildGeometry((pos, sideSign, isBackSeam) =>
    calcHeadUv(pos, sideSign, isBackSeam, anchorY),
  );

  return { geometry, topology, eyeAperture };
}

/**
 * 眼球の第4層：白目・青グラデーション虹彩・瞳孔・ハイライトの高精細 CanvasTexture (512x512)。
 * STEP 4 のテクスチャ仕上げ向け仮マテリアルとして UV 展開済みのドーム眼球に割り当てる。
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

/**
 * 確定眼窩フレームへ収まる偏平・卵型ドーム眼球（正スケール・左右対称頂点生成・UV展開済み）。
 * 視線中心を正面(+Z)寄りへ補正し、正面・斜め45°・側面の全視点で自然な瞳位置にする。
 */
function createOvoidEyeballGeometry(
  frame: EyeApertureFrame,
  sideSign: 1 | -1,
): THREE.BufferGeometry {
  const rx = frame.halfWidth * 0.84;
  const ry = Math.max(frame.halfHeight * 1.18, 0.0145);
  const rz = 0.011;

  // Slightly recessed behind the eye aperture plane so the dome sits inside the dark cavity
  const center = frame.centerLeft.clone().addScaledVector(frame.axisN, -0.013);
  const axX = frame.axisX.clone();
  const axY = frame.axisY.clone();
  const axN = frame.axisN.clone();

  // Mirror across X plane for right eye (-X) without using negative scale
  if (sideSign === -1) {
    center.x = -center.x;
    axX.x = -axX.x;
    axY.x = -axY.x;
    axN.x = -axN.x;
  }

  const radialSegs = 16;
  const rings = 10;
  const b = new HardSurfaceMeshBuilder();
  const posFor = (lx: number, ly: number, lz: number): Vec3Tuple => [
    center.x + axX.x * lx + axY.x * ly + axN.x * lz,
    center.y + axX.y * lx + axY.y * ly + axN.y * lz,
    center.z + axX.z * lx + axY.z * ly + axN.z * lz,
  ];

  // Build watertight UV-sphere-like topology manually so X-mirror winding is guaranteed outward
  const topPole = b.addRawVertex(...posFor(0, ry, 0));
  const botPole = b.addRawVertex(...posFor(0, -ry, 0));
  const grid: number[][] = [];

  for (let r = 1; r < rings; r += 1) {
    const phi = (r / rings) * Math.PI; // 0 (top) -> PI (bottom)
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    const ring: number[] = [];
    for (let s = 0; s < radialSegs; s += 1) {
      const th = (s / radialSegs) * Math.PI * 2;
      const lx = sinP * Math.cos(th) * rx;
      const ly = cosP * ry;
      const lz = sinP * Math.sin(th) * rz;
      ring.push(b.addRawVertex(...posFor(lx, ly, lz)));
    }
    grid.push(ring);
  }

  const cTuple: Vec3Tuple = [center.x, center.y, center.z];
  const outFromCenter = (ids: number[]): Vec3Tuple => {
    let mx = 0;
    let my = 0;
    let mz = 0;
    for (const id of ids) {
      const v = b.getVertex(id);
      mx += v[0];
      my += v[1];
      mz += v[2];
    }
    const inv = 1 / ids.length;
    return [mx * inv - cTuple[0], my * inv - cTuple[1], mz * inv - cTuple[2]];
  };

  // Top cap
  for (let s = 0; s < radialSegs; s += 1) {
    const sn = (s + 1) % radialSegs;
    const tri: [number, number, number] = [topPole, grid[0][s], grid[0][sn]];
    b.addTri(tri, outFromCenter(tri), sideSign, 0);
  }
  // Middle quads
  for (let r = 0; r < grid.length - 1; r += 1) {
    for (let s = 0; s < radialSegs; s += 1) {
      const sn = (s + 1) % radialSegs;
      const quad: [number, number, number, number] = [
        grid[r][s],
        grid[r + 1][s],
        grid[r + 1][sn],
        grid[r][sn],
      ];
      b.addQuad(quad, outFromCenter(quad), sideSign, 0);
    }
  }
  // Bottom cap
  const lastRing = grid[grid.length - 1];
  for (let s = 0; s < radialSegs; s += 1) {
    const sn = (s + 1) % radialSegs;
    const tri: [number, number, number] = [botPole, lastRing[sn], lastRing[s]];
    b.addTri(tri, outFromCenter(tri), sideSign, 0);
  }

  let topo = b.auditTopology();
  if (topo.signedVolume < 0) {
    b.flipAllWinding();
    topo = b.auditTopology();
  }

  // Forward-gaze UV projection aligned so iris looks cleanly straight forward (+Z)
  const localInvX = axX;
  const localInvY = axY;
  const localInvN = axN;

  return b.buildGeometry((pos) => {
    const dx = pos[0] - center.x;
    const dy = pos[1] - center.y;
    const dz = pos[2] - center.z;
    const lx = (dx * localInvX.x + dy * localInvX.y + dz * localInvX.z) / rx;
    const ly = (dx * localInvY.x + dy * localInvY.y + dz * localInvY.z) / ry;
    const lz = (dx * localInvN.x + dy * localInvN.y + dz * localInvN.z) / rz;

    if (lz < -0.15) {
      return [0.04, 0.04]; // sclera edge on back hemisphere
    }
    // Slight inward horizontal gaze bias so iris faces +Z across front & 3/4 views
    const u = THREE.MathUtils.clamp(0.5 + (lx + 0.16) * 0.44, 0.02, 0.98);
    const v = THREE.MathUtils.clamp(0.5 + ly * 0.46, 0.02, 0.98);
    return [u, v];
  });
}

/**
 * gold_horn_base 〜 gold_horn_tip の確定3D座標に基づくファセット金属金ツノ。
 * 付け根をヘルメット本体内へ埋没させ、負スケール不使用で左右独立に正スケール生成する。
 */
function createFacetedGoldHornGeometry(
  data: OmegamonHeadBlueprintData,
  sideSign: 1 | -1,
  anchorY: number,
): THREE.BufferGeometry {
  const baseLm = data.landmarks.gold_horn_base;
  const tipLm = data.landmarks.gold_horn_tip;

  const base = new THREE.Vector3(
    sideSign * baseLm.x,
    baseLm.y - anchorY,
    baseLm.z,
  );
  const tip = new THREE.Vector3(
    sideSign * tipLm.x,
    tipLm.y - anchorY,
    tipLm.z,
  );

  const axis = new THREE.Vector3().subVectors(tip, base);
  const visibleLen = axis.length();
  const dir = axis.clone().normalize();

  // Embed horn root into dome interior so zero gap is visible from any angle
  const embedDepth = 0.024;
  const rootStart = base.clone().addScaledVector(dir, -embedDepth);
  const totalLen = visibleLen + embedDepth;

  // Orthonormal cross-section basis (upward blade profile + lateral thickness)
  const worldUp = new THREE.Vector3(0, 1, 0);
  const uLat = new THREE.Vector3().crossVectors(dir, worldUp).normalize();
  const uUp = new THREE.Vector3().crossVectors(uLat, dir).normalize();
  if (uUp.y < 0) {
    uUp.negate();
    uLat.negate();
  }

  // Faceted octagonal beveled-diamond cross section (8 radial points)
  const angles = [0, 22, 90, 158, 180, 202, 270, 338];
  const rUpBase = 0.0215;
  const rLatBase = 0.0135;

  const stations = [0, 0.22, 0.42, 0.62, 0.80, 0.92];
  const b = new HardSurfaceMeshBuilder();
  const rings: number[][] = [];

  for (let si = 0; si < stations.length; si += 1) {
    const f = stations[si];
    const center = rootStart.clone().addScaledVector(dir, totalLen * f);
    // Slight convex taper matched to measured gold-horn silhouette
    const sVis = Math.max(0, (f * totalLen - embedDepth) / visibleLen);
    const scale = f * totalLen < embedDepth ? 1.06 - f * 0.2 : Math.pow(Math.max(0.01, 1 - sVis), 0.88);
    const rU = rUpBase * scale;
    const rL = rLatBase * scale;

    const ring: number[] = [];
    for (let ai = 0; ai < angles.length; ai += 1) {
      const th = (angles[ai] * Math.PI) / 180;
      // Diamond bevel shaping (slightly pinched at top/bottom ridges 90°/270°)
      const cu = Math.sin(th);
      const cl = Math.cos(th);
      const bevelFactor = ai === 2 || ai === 6 ? 1.08 : 0.96;
      const vx = center.x + (uUp.x * cu * rU + uLat.x * cl * rL) * bevelFactor;
      const vy = center.y + (uUp.y * cu * rU + uLat.y * cl * rL) * bevelFactor;
      const vz = center.z + (uUp.z * cu * rU + uLat.z * cl * rL) * bevelFactor;
      ring.push(b.addRawVertex(vx, vy, vz));
    }
    rings.push(ring);
  }

  const rootCenter = b.addRawVertex(rootStart.x, rootStart.y, rootStart.z);
  const tipVertex = b.addRawVertex(tip.x, tip.y, tip.z);

  const ringCenter = (f: number): Vec3Tuple => {
    const c = rootStart.clone().addScaledVector(dir, totalLen * f);
    return [c.x, c.y, c.z];
  };

  // Root cap (closed watertight base)
  const negDir: Vec3Tuple = [-dir.x, -dir.y, -dir.z];
  for (let i = 0; i < 8; i += 1) {
    const next = (i + 1) % 8;
    b.addTri([rootCenter, rings[0][next], rings[0][i]], negDir, sideSign, 0);
  }
  // Sharp bevel edge at root
  for (let i = 0; i < 8; i += 1) {
    b.markSharpEdge(rings[0][i], rings[0][(i + 1) % 8]);
  }

  // Loft bands + sharp leading/trailing diamond blade ridges (0, 2, 4, 6)
  for (let si = 0; si < rings.length - 1; si += 1) {
    const cMid = ringCenter((stations[si] + stations[si + 1]) * 0.5);
    for (let i = 0; i < 8; i += 1) {
      const next = (i + 1) % 8;
      b.addQuadAutoNormal(
        [rings[si][i], rings[si][next], rings[si + 1][next], rings[si + 1][i]],
        cMid,
        sideSign,
        0,
      );
    }
    b.markSharpEdge(rings[si][0], rings[si + 1][0]);
    b.markSharpEdge(rings[si][2], rings[si + 1][2]);
    b.markSharpEdge(rings[si][4], rings[si + 1][4]);
    b.markSharpEdge(rings[si][6], rings[si + 1][6]);
  }

  // Tip cap converging strictly to gold_horn_tip
  const lastRing = rings[rings.length - 1];
  const lastCenter = ringCenter(stations[stations.length - 1]);
  for (let i = 0; i < 8; i += 1) {
    const next = (i + 1) % 8;
    const pA = b.getVertex(lastRing[i]);
    const pB = b.getVertex(lastRing[next]);
    const out: Vec3Tuple = [
      (pA[0] + pB[0]) * 0.5 - lastCenter[0],
      (pA[1] + pB[1]) * 0.5 - lastCenter[1],
      (pA[2] + pB[2]) * 0.5 - lastCenter[2],
    ];
    b.addTri([lastRing[i], lastRing[next], tipVertex], out, sideSign, 0);
  }
  b.markSharpEdge(lastRing[0], tipVertex);
  b.markSharpEdge(lastRing[2], tipVertex);
  b.markSharpEdge(lastRing[4], tipVertex);
  b.markSharpEdge(lastRing[6], tipVertex);

  if (b.auditTopology().signedVolume < 0) {
    b.flipAllWinding();
  }

  return b.buildGeometry((pos) => {
    const p = new THREE.Vector3(pos[0], pos[1], pos[2]).sub(rootStart);
    const v = THREE.MathUtils.clamp(p.dot(dir) / totalLen, 0, 1);
    const u = THREE.MathUtils.clamp(0.5 + Math.atan2(p.dot(uUp), p.dot(uLat)) / (Math.PI * 2), 0, 1);
    return [u, v];
  });
}

/**
 * 顎ガード〜兜スカートの内側に収まる、横リブ／段差感のある黒テープ首元（低光沢マット）。
 * 実測テーブルの首幅・Z奥行きを参照し、単一連続の水密メッシュとして生成する。
 */
function createRibbedNeckTapeGeometry(
  data: OmegamonHeadBlueprintData,
  anchorY: number,
): THREE.BufferGeometry {
  const y = (wy: number): number => wy - anchorY;
  const radialSegs = 16;

  // Data-driven radii anchored cleanly inside TorsoCollar (y=1.600) and helmet inner vault (y=1.755)
  const sampleLow = data.sampleOverallFrontHalfX(1.706);
  const sampleSideLow = data.sampleOverallSideZ(1.706);
  const baseRX = sampleLow ? Math.min(0.0645, sampleLow * 0.995) : 0.0642;
  const zBackRef = sampleSideLow ? sampleSideLow.zBack : -0.077;

  // 14 vertical stations with 6 crisp horizontal vinyl-tape wrap ridges
  const yBottom = 1.600;
  const yTop = 1.755;
  const ringSpecs: Array<{ wy: number; scale: number; centerZ: number; sharp: boolean }> = [
    { wy: yBottom, scale: 1.05, centerZ: -0.020, sharp: true },
    { wy: 1.616, scale: 1.07, centerZ: -0.021, sharp: false },
    { wy: 1.628, scale: 1.00, centerZ: -0.022, sharp: true },
    { wy: 1.641, scale: 1.06, centerZ: -0.023, sharp: false },
    { wy: 1.653, scale: 0.99, centerZ: -0.024, sharp: true },
    { wy: 1.666, scale: 1.05, centerZ: -0.025, sharp: false },
    { wy: 1.678, scale: 0.99, centerZ: -0.026, sharp: true },
    { wy: 1.691, scale: 1.04, centerZ: -0.027, sharp: false },
    { wy: 1.703, scale: 0.98, centerZ: -0.028, sharp: true },
    { wy: 1.716, scale: 1.01, centerZ: Math.max(-0.029, zBackRef + 0.062), sharp: false },
    { wy: 1.727, scale: 0.95, centerZ: -0.029, sharp: true },
    { wy: 1.739, scale: 0.97, centerZ: -0.028, sharp: false },
    { wy: 1.749, scale: 0.92, centerZ: -0.027, sharp: true },
    { wy: yTop, scale: 0.87, centerZ: -0.026, sharp: true },
  ];

  const baseRZ = 0.066;
  const b = new HardSurfaceMeshBuilder();
  const rings: number[][] = [];

  for (let ri = 0; ri < ringSpecs.length; ri += 1) {
    const spec = ringSpecs[ri];
    const rx = baseRX * spec.scale;
    const rz = baseRZ * spec.scale;
    const ring: number[] = [];
    for (let s = 0; s < radialSegs; s += 1) {
      const th = (s / radialSegs) * Math.PI * 2;
      const vx = Math.sin(th) * rx;
      const vz = spec.centerZ + Math.cos(th) * rz;
      ring.push(b.addRawVertex(vx, y(spec.wy), vz));
    }
    rings.push(ring);
  }

  const botCenter = b.addRawVertex(0, y(yBottom), ringSpecs[0].centerZ);
  const topCenter = b.addRawVertex(0, y(yTop), ringSpecs[ringSpecs.length - 1].centerZ);

  // Bottom & top caps (watertight)
  for (let s = 0; s < radialSegs; s += 1) {
    const sn = (s + 1) % radialSegs;
    b.addTri([botCenter, rings[0][sn], rings[0][s]], [0, -1, 0], 1, 0);
    b.addTri(
      [topCenter, rings[rings.length - 1][s], rings[rings.length - 1][sn]],
      [0, 1, 0],
      1,
      0,
    );
  }

  // Loft horizontal tape wraps
  for (let ri = 0; ri < rings.length - 1; ri += 1) {
    const cMid: Vec3Tuple = [
      0,
      y((ringSpecs[ri].wy + ringSpecs[ri + 1].wy) * 0.5),
      (ringSpecs[ri].centerZ + ringSpecs[ri + 1].centerZ) * 0.5,
    ];
    for (let s = 0; s < radialSegs; s += 1) {
      const sn = (s + 1) % radialSegs;
      b.addQuadAutoNormal(
        [rings[ri][s], rings[ri][sn], rings[ri + 1][sn], rings[ri + 1][s]],
        cMid,
        1,
        0,
      );
    }
  }

  // Mark crisp horizontal wrap seam lines for matte tape silhouette & specular breaks
  for (let ri = 0; ri < ringSpecs.length; ri += 1) {
    if (!ringSpecs[ri].sharp) continue;
    for (let s = 0; s < radialSegs; s += 1) {
      b.markSharpEdge(rings[ri][s], rings[ri][(s + 1) % radialSegs]);
    }
  }

  if (b.auditTopology().signedVolume < 0) {
    b.flipAllWinding();
  }

  return b.buildGeometry((pos) => {
    const worldY = pos[1] + anchorY;
    const v = THREE.MathUtils.clamp((worldY - yBottom) / (yTop - yBottom), 0, 1);
    const u = THREE.MathUtils.clamp(0.5 + Math.atan2(pos[0], pos[2] + 0.022) / (Math.PI * 2), 0, 1);
    return [u, v];
  });
}

/**
 * オメガモン頭部＋首元（STEP 2: データ駆動・連続一体ハードサーフェスメッシュ）。
 * - 確定19点ランドマークJSON & 実測テーブルJSONを直接参照
 * - 全体 Catmull-Clark 細分化不使用（滑曲面はスムース、稜線は頂点スプリット＆細ベベル）
 * - 英語命名分離: helmet_core / eye_left / eye_right / gold_horn_left / gold_horn_right / neck_tape
 * - +Z 前方、中央ツノ先端 worldY = 2.000 厳密一致、負スケール不使用
 */
export function buildOmegamonHead(
  dims: OmegamonHeadDims,
  materials: OmegamonHeadMaterials,
): THREE.Group {
  const data = loadOmegamonHeadBlueprintData();
  const anchorY = dims.neck.y;

  const { geometry: helmetGeom, topology, eyeAperture } = buildHelmetUnifiedHardSurface(
    anchorY,
    data,
  );

  const group = new THREE.Group();
  group.name = 'HeadGroup';
  group.position.set(0, anchorY, 0);

  // 1. 白装甲ヘルメット本体（連続一体メッシュ + 眼窩深層 armor_eye_dark）
  addMesh(group, 'helmet_core', helmetGeom, [
    materials.armor_white,
    materials.armor_eye_dark,
  ]);

  // 2. 目元4層構造：偏平・卵型ドーム眼球（低 roughness + UV展開済み仮テクスチャ）
  const eyeTexture = createEyeCanvasTexture();
  if (eyeTexture) {
    if (materials.armor_eye_ball.map) {
      materials.armor_eye_ball.map.dispose();
    }
    materials.armor_eye_ball.map = eyeTexture;
    materials.armor_eye_ball.needsUpdate = true;
  }

  addMesh(
    group,
    'eye_left',
    createOvoidEyeballGeometry(eyeAperture, 1),
    materials.armor_eye_ball,
  );
  addMesh(
    group,
    'eye_right',
    createOvoidEyeballGeometry(eyeAperture, -1),
    materials.armor_eye_ball,
  );

  // 3. 左右金ツノ（付け根をヘルメット内部へ埋没・正スケールで左右独立生成）
  addMesh(
    group,
    'gold_horn_left',
    createFacetedGoldHornGeometry(data, 1, anchorY),
    materials.armor_gold,
  );
  addMesh(
    group,
    'gold_horn_right',
    createFacetedGoldHornGeometry(data, -1, anchorY),
    materials.armor_gold,
  );

  // 4. 黒テープ首元（低光沢マット・横リブ段差・単一水密メッシュ）
  addMesh(
    group,
    'neck_tape',
    createRibbedNeckTapeGeometry(data, anchorY),
    materials.armor_black_tape,
  );

  let totalHeadTriangles = 0;
  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const g = obj.geometry;
    const tri = g.index
      ? Math.floor(g.index.count / 3)
      : Math.floor((g.getAttribute('position')?.count ?? 0) / 3);
    totalHeadTriangles += tri;
  });

  group.userData = {
    partKey: 'head',
    label: '頭部',
    isSculpted: true,
    isUnifiedMesh: true,
    isHardSurface: true,
    maxTrianglesBudget: data.meshBudget.maxTriangles,
    headTriangleCount: totalHeadTriangles,
    helmetWatertight: topology.isWatertight,
    helmetBoundaryEdges: topology.boundaryEdges,
    helmetNonManifoldEdges: topology.nonManifoldEdges,
    helmetWindingMismatches: topology.windingMismatches,
    helmetSignedVolume: Number(topology.signedVolume.toFixed(6)),
    helmetMaxSymmetryError: Number(topology.maxSymmetryError.toFixed(6)),
  };

  return group;
}
