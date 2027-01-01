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
  armor_eye_ball: THREE.MeshStandardMaterial;
}

type Vec3Tuple = [number, number, number];
type Vec2Tuple = [number, number];

interface TopoFace {
  indices: number[];
  matIdx: number; // 0 = armor_white, 1 = armor_eye_dark
  outwardRef: Vec3Tuple;
  uvs: Vec2Tuple[];
}

const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _ref = new THREE.Vector3();

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

/**
 * 共有頂点＋ハードエッジ指定による法線制御・UV付き一体メッシュビルダー。
 * スムースな曲面と騎士装甲の鋭い稜線を1つの BufferGeometry 内に混在させる。
 */
class IndexedMeshBuilder {
  public readonly verts: Vec3Tuple[] = [];
  public readonly faces: TopoFace[] = [];
  public readonly hardEdges = new Set<string>();

  public addVertex(p: Vec3Tuple): number {
    this.verts.push(p);
    return this.verts.length - 1;
  }

  public markHardEdge(a: number, b: number): void {
    if (a === b) return;
    this.hardEdges.add(edgeKey(a, b));
  }

  public addTri(
    a: number,
    b: number,
    c: number,
    matIdx: number,
    outwardRef: Vec3Tuple,
    uvs: [Vec2Tuple, Vec2Tuple, Vec2Tuple],
  ): void {
    if (a === b || b === c || c === a) return;
    const pa = this.verts[a];
    const pb = this.verts[b];
    const pc = this.verts[c];
    _v0.set(pa[0], pa[1], pa[2]);
    _v1.set(pb[0], pb[1], pb[2]);
    _v2.set(pc[0], pc[1], pc[2]);
    _e1.subVectors(_v1, _v0);
    _e2.subVectors(_v2, _v0);
    _n.crossVectors(_e1, _e2);
    if (_n.lengthSq() < 1e-12) return;
    _ref.set(outwardRef[0], outwardRef[1], outwardRef[2]);

    if (_n.dot(_ref) >= 0) {
      this.faces.push({ indices: [a, b, c], matIdx, outwardRef, uvs });
    } else {
      this.faces.push({
        indices: [a, c, b],
        matIdx,
        outwardRef,
        uvs: [uvs[0], uvs[2], uvs[1]],
      });
    }
  }

  public addQuad(
    a: number,
    b: number,
    c: number,
    d: number,
    matIdx: number,
    outwardRef: Vec3Tuple,
    uvs: [Vec2Tuple, Vec2Tuple, Vec2Tuple, Vec2Tuple],
  ): void {
    this.addTri(a, b, c, matIdx, outwardRef, [uvs[0], uvs[1], uvs[2]]);
    this.addTri(a, c, d, matIdx, outwardRef, [uvs[0], uvs[2], uvs[3]]);
  }

  public buildBufferGeometry(): THREE.BufferGeometry {
    const faceNormals: THREE.Vector3[] = [];
    const vertFaces = new Map<number, number[]>();

    for (let fi = 0; fi < this.faces.length; fi += 1) {
      const f = this.faces[fi];
      const pa = this.verts[f.indices[0]];
      const pb = this.verts[f.indices[1]];
      const pc = this.verts[f.indices[2]];
      const e1 = new THREE.Vector3(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]);
      const e2 = new THREE.Vector3(pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]);
      faceNormals.push(e1.cross(e2));

      for (const vi of f.indices) {
        let list = vertFaces.get(vi);
        if (!list) {
          list = [];
          vertFaces.set(vi, list);
        }
        list.push(fi);
      }
    }

    const cornerNormals = new Map<string, THREE.Vector3>();

    for (const [vi, incident] of vertFaces.entries()) {
      const visited = new Set<number>();

      for (const startFi of incident) {
        if (visited.has(startFi)) continue;
        const cluster: number[] = [];
        const queue: number[] = [startFi];
        visited.add(startFi);
        const targetMat = this.faces[startFi].matIdx;

        while (queue.length > 0) {
          const curFi = queue.shift()!;
          cluster.push(curFi);
          const curFace = this.faces[curFi];

          for (const nextFi of incident) {
            if (visited.has(nextFi)) continue;
            const nextFace = this.faces[nextFi];
            if (nextFace.matIdx !== targetMat) continue;

            let sharedOther = -1;
            for (const cv of curFace.indices) {
              if (cv === vi) continue;
              if (nextFace.indices.includes(cv)) {
                sharedOther = cv;
                break;
              }
            }
            if (sharedOther !== -1 && !this.hardEdges.has(edgeKey(vi, sharedOther))) {
              visited.add(nextFi);
              queue.push(nextFi);
            }
          }
        }

        const avg = new THREE.Vector3();
        for (const fi of cluster) {
          avg.add(faceNormals[fi]);
        }
        if (avg.lengthSq() > 1e-14) {
          avg.normalize();
        } else {
          avg.set(0, 1, 0);
        }
        for (const fi of cluster) {
          cornerNormals.set(`${fi}_${vi}`, avg);
        }
      }
    }

    const matIds = Array.from(new Set(this.faces.map((f) => f.matIdx))).sort((a, b) => a - b);
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const groups: Array<{ start: number; count: number; matIdx: number }> = [];

    for (const matIdx of matIds) {
      const start = positions.length / 3;
      for (let fi = 0; fi < this.faces.length; fi += 1) {
        const f = this.faces[fi];
        if (f.matIdx !== matIdx) continue;
        for (let k = 0; k < 3; k += 1) {
          const vi = f.indices[k];
          const p = this.verts[vi];
          const n = cornerNormals.get(`${fi}_${vi}`) ?? new THREE.Vector3(0, 1, 0);
          const uv = f.uvs[k];
          positions.push(p[0], p[1], p[2]);
          normals.push(n.x, n.y, n.z);
          uvs.push(uv[0], uv[1]);
        }
      }
      const count = positions.length / 3 - start;
      groups.push({ start, count, matIdx });
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    for (const g of groups) {
      geom.addGroup(g.start, g.count, g.matIdx);
    }
    return geom;
  }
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

/**
 * 正面(+Z)を中心(u=0.5)とし、背面シーム(u=0/1)でクリーンに展開する円筒UVを計算する。
 * 頬の青い稲妻など将来のテクスチャ貼付向けに連続性を保つ。
 */
function calcHeadUv(p: Vec3Tuple, sign: 1 | -1, isBackSeam: boolean, anchorY: number): Vec2Tuple {
  const worldY = p[1] + anchorY;
  const v = THREE.MathUtils.clamp((worldY - 1.64) / 0.36, 0.0, 1.0);
  if (isBackSeam) {
    return [sign === 1 ? 1.0 : 0.0, v];
  }
  const theta = Math.atan2(p[0], p[2] + 0.008);
  const u = THREE.MathUtils.clamp(0.5 + theta / (Math.PI * 2), 0.0, 1.0);
  return [u, v];
}

function pushMirrorQuad(
  builder: IndexedMeshBuilder,
  leftIds: [number, number, number, number],
  rightIds: [number, number, number, number],
  matIdx: number,
  leftOutRef: Vec3Tuple,
  anchorY: number,
  isBackColRightEdge = false,
): void {
  const leftUvs: [Vec2Tuple, Vec2Tuple, Vec2Tuple, Vec2Tuple] = [
    calcHeadUv(builder.verts[leftIds[0]], 1, false, anchorY),
    calcHeadUv(builder.verts[leftIds[1]], 1, isBackColRightEdge, anchorY),
    calcHeadUv(builder.verts[leftIds[2]], 1, isBackColRightEdge, anchorY),
    calcHeadUv(builder.verts[leftIds[3]], 1, false, anchorY),
  ];
  builder.addQuad(leftIds[0], leftIds[1], leftIds[2], leftIds[3], matIdx, leftOutRef, leftUvs);

  const rightOutRef: Vec3Tuple = [-leftOutRef[0], leftOutRef[1], leftOutRef[2]];
  const rightUvs: [Vec2Tuple, Vec2Tuple, Vec2Tuple, Vec2Tuple] = [
    calcHeadUv(builder.verts[rightIds[0]], -1, false, anchorY),
    calcHeadUv(builder.verts[rightIds[1]], -1, isBackColRightEdge, anchorY),
    calcHeadUv(builder.verts[rightIds[2]], -1, isBackColRightEdge, anchorY),
    calcHeadUv(builder.verts[rightIds[3]], -1, false, anchorY),
  ];
  builder.addQuad(rightIds[0], rightIds[1], rightIds[2], rightIds[3], matIdx, rightOutRef, rightUvs);
}

/**
 * ヘルメット〜中央白ツノ〜顔〜凹型3D眼窩〜ベベル付きアイリム〜兜スカートを
 * 頂点共有の連続一体メッシュとして生成する。
 * - matIdx 0: armor_white
 * - matIdx 1: armor_eye_dark
 */
function buildUnifiedHelmetGeometry(anchorY: number, tipWorldY: number): THREE.BufferGeometry {
  const b = new IndexedMeshBuilder();
  const y = (wy: number): number => wy - anchorY;

  const domeRx = 0.076;
  const domeRy = 0.094;
  const domeRz = 0.096;
  const domeCY = 1.750;
  const domeCZ = -0.008;

  // 後頭部ドーム〜兜スカートのカクつきを抑えるため周方向26分割
  const COLS = 26;
  const colAngles: number[] = [
    0,
    THREE.MathUtils.degToRad(11),
    THREE.MathUtils.degToRad(22),
    THREE.MathUtils.degToRad(33),
    THREE.MathUtils.degToRad(44),
    THREE.MathUtils.degToRad(55),
    THREE.MathUtils.degToRad(66),
    THREE.MathUtils.degToRad(74),
  ];
  for (let c = 8; c <= COLS; c += 1) {
    colAngles.push(THREE.MathUtils.lerp(THREE.MathUtils.degToRad(74), Math.PI, (c - 7) / (COLS - 7)));
  }

  const addSym = (p: Vec3Tuple, c: number): [number, number] => {
    if (c === 0 || c === COLS) {
      const id = b.addVertex([0, p[1], p[2]]);
      return [id, id];
    }
    return [b.addVertex([p[0], p[1], p[2]]), b.addVertex([-p[0], p[1], p[2]])];
  };

  const domePt = (phiDeg: number, theta: number, radScale = 1): Vec3Tuple => {
    const phi = THREE.MathUtils.degToRad(phiDeg);
    const sp = Math.sin(phi);
    const cp = Math.cos(phi);
    return [
      Math.sin(theta) * domeRx * sp * radScale,
      y(domeCY + domeRy * cp),
      domeCZ + Math.cos(theta) * domeRz * sp * radScale,
    ];
  };

  // --- 1. 上部ドーム（rows 0..4, 5段緯度で滑らかに丸み出し） ---
  const poleId = b.addVertex([0, y(domeCY + domeRy), domeCZ]);
  const domeRows: Array<Array<[number, number]>> = [];
  const phiList = [16, 32, 48, 62, 74];

  for (let r = 0; r < phiList.length; r += 1) {
    const row: Array<[number, number]> = [];
    for (let c = 0; c <= COLS; c += 1) {
      let pt = domePt(phiList[r], colAngles[c]);

      // 中央ツノ根元(r=1,c=0 / r=2,c=1 / r=3,c=0)と額リッジをドームへ滑らかに連続整形
      if (r === 1 && c === 0) {
        pt = [0, y(1.833), 0.036];
      } else if (r === 2 && c === 1) {
        pt = [0.020, y(1.805), 0.068];
      } else if (r === 3 && c <= 6) {
        const f = 1 - c / 6;
        if (c === 0) {
          pt = [0, y(1.778), 0.110];
        } else {
          pt = [pt[0], pt[1] + f * 0.002, pt[2] + f * 0.015];
        }
      } else if (r === 4 && c <= 6) {
        const f = 1 - c / 6;
        pt = [pt[0], pt[1] + f * 0.002, pt[2] + f * 0.021];
      }

      row.push(addSym(pt, c));
    }
    domeRows.push(row);
  }

  // 天頂ファン
  for (let c = 0; c < COLS; c += 1) {
    const [l0, r0] = domeRows[0][c];
    const [l1, r1] = domeRows[0][c + 1];
    const isBack = c + 1 === COLS;
    const midTh = (colAngles[c] + colAngles[c + 1]) * 0.5;
    b.addTri(
      poleId,
      l0,
      l1,
      0,
      [Math.sin(midTh) * 0.3, 0.95, Math.cos(midTh) * 0.3],
      [
        [calcHeadUv(b.verts[poleId], 1, false, anchorY)[0], 1.0],
        calcHeadUv(b.verts[l0], 1, false, anchorY),
        calcHeadUv(b.verts[l1], 1, isBack, anchorY),
      ],
    );
    b.addTri(
      poleId,
      r1,
      r0,
      0,
      [-Math.sin(midTh) * 0.3, 0.95, Math.cos(midTh) * 0.3],
      [
        [calcHeadUv(b.verts[poleId], -1, false, anchorY)[0], 1.0],
        calcHeadUv(b.verts[r1], -1, isBack, anchorY),
        calcHeadUv(b.verts[r0], -1, false, anchorY),
      ],
    );
  }

  // ドーム帯（(r=1,c=0) と (r=2,c=0) の内側ひし形をツノ根元へシームレス開口）
  for (let r = 0; r < domeRows.length - 1; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      const midTh = (colAngles[c] + colAngles[c + 1]) * 0.5;
      const midPhi = THREE.MathUtils.degToRad((phiList[r] + phiList[r + 1]) * 0.5);
      const outRef: Vec3Tuple = [
        Math.sin(midTh) * Math.sin(midPhi),
        Math.cos(midPhi),
        Math.cos(midTh) * Math.sin(midPhi),
      ];

      if (c === 0 && r === 1) {
        const vTop = domeRows[1][0][0];
        const l1 = domeRows[1][1][0];
        const l2 = domeRows[2][1][0];
        const r1 = domeRows[1][1][1];
        const r2 = domeRows[2][1][1];
        b.addTri(vTop, l1, l2, 0, outRef, [
          calcHeadUv(b.verts[vTop], 1, false, anchorY),
          calcHeadUv(b.verts[l1], 1, false, anchorY),
          calcHeadUv(b.verts[l2], 1, false, anchorY),
        ]);
        b.addTri(vTop, r2, r1, 0, [-outRef[0], outRef[1], outRef[2]], [
          calcHeadUv(b.verts[vTop], -1, false, anchorY),
          calcHeadUv(b.verts[r2], -1, false, anchorY),
          calcHeadUv(b.verts[r1], -1, false, anchorY),
        ]);
        continue;
      }

      if (c === 0 && r === 2) {
        const vFront = domeRows[3][0][0];
        const l2 = domeRows[2][1][0];
        const l3 = domeRows[3][1][0];
        const r2 = domeRows[2][1][1];
        const r3 = domeRows[3][1][1];
        b.addTri(l2, l3, vFront, 0, outRef, [
          calcHeadUv(b.verts[l2], 1, false, anchorY),
          calcHeadUv(b.verts[l3], 1, false, anchorY),
          calcHeadUv(b.verts[vFront], 1, false, anchorY),
        ]);
        b.addTri(r2, vFront, r3, 0, [-outRef[0], outRef[1], outRef[2]], [
          calcHeadUv(b.verts[r2], -1, false, anchorY),
          calcHeadUv(b.verts[vFront], -1, false, anchorY),
          calcHeadUv(b.verts[r3], -1, false, anchorY),
        ]);
        continue;
      }

      pushMirrorQuad(
        b,
        [domeRows[r][c][0], domeRows[r][c + 1][0], domeRows[r + 1][c + 1][0], domeRows[r + 1][c][0]],
        [domeRows[r][c][1], domeRows[r][c + 1][1], domeRows[r + 1][c + 1][1], domeRows[r + 1][c][1]],
        0,
        outRef,
        anchorY,
        c + 1 === COLS,
      );
    }
  }

  // --- 1b. 中央ツノをドーム開口4頂点 [vFront, vSideL, vBack, vSideR] から一体ロフト ---
  const hornRootRing: [number, number, number, number] = [
    domeRows[3][0][0], // Front (+Z)
    domeRows[2][1][0], // Left (+X)
    domeRows[1][0][0], // Back (-Z)
    domeRows[2][1][1], // Right (-X)
  ];

  // 前縁が穏やかに凸、後縁が滑らかに反り上がるサーベル曲線（head-3view.jpg SIDE VIEW 準拠）
  const hornStations: Array<[Vec3Tuple, Vec3Tuple, Vec3Tuple, Vec3Tuple]> = [
    [
      [0, y(1.840), 0.114],
      [0.017, y(1.846), 0.076],
      [0, y(1.854), 0.048],
      [-0.017, y(1.846), 0.076],
    ],
    [
      [0, y(1.886), 0.112],
      [0.014, y(1.888), 0.082],
      [0, y(1.894), 0.060],
      [-0.014, y(1.888), 0.082],
    ],
    [
      [0, y(1.928), 0.106],
      [0.010, y(1.930), 0.084],
      [0, y(1.934), 0.071],
      [-0.010, y(1.930), 0.084],
    ],
    [
      [0, y(1.966), 0.097],
      [0.0055, y(1.967), 0.086],
      [0, y(1.969), 0.078],
      [-0.0055, y(1.967), 0.086],
    ],
  ];

  const hornRings: Array<[number, number, number, number]> = [
    hornRootRing,
    ...hornStations.map(
      (st) => st.map((p) => b.addVertex(p)) as [number, number, number, number],
    ),
  ];
  const hornApexId = b.addVertex([0, y(tipWorldY), 0.086]);

  for (let s = 0; s < hornRings.length; s += 1) {
    for (let i = 0; i < 4; i += 1) {
      const next = (i + 1) % 4;
      const nextVert = s < hornRings.length - 1 ? hornRings[s + 1][i] : hornApexId;
      b.markHardEdge(hornRings[s][i], nextVert);

      const outDir: Vec3Tuple = [
        i === 0 || i === 1 ? 0.68 : -0.68,
        s === hornRings.length - 1 ? 0.25 : 0.08,
        i === 0 || i === 3 ? 0.72 : -0.72,
      ];

      if (s < hornRings.length - 1) {
        const a = hornRings[s][i];
        const bId = hornRings[s][next];
        const cId = hornRings[s + 1][next];
        const dId = hornRings[s + 1][i];
        b.addQuad(a, bId, cId, dId, 0, outDir, [
          calcHeadUv(b.verts[a], i < 2 ? 1 : -1, false, anchorY),
          calcHeadUv(b.verts[bId], next < 2 ? 1 : -1, false, anchorY),
          calcHeadUv(b.verts[cId], next < 2 ? 1 : -1, false, anchorY),
          calcHeadUv(b.verts[dId], i < 2 ? 1 : -1, false, anchorY),
        ]);
      } else {
        const a = hornRings[s][i];
        const bId = hornRings[s][next];
        b.addTri(a, bId, hornApexId, 0, outDir, [
          calcHeadUv(b.verts[a], i < 2 ? 1 : -1, false, anchorY),
          calcHeadUv(b.verts[bId], next < 2 ? 1 : -1, false, anchorY),
          [0.5, 1.0],
        ]);
      }
    }
  }

  // --- 2. 額のV字ひさし前縁（rowBrow: cols 0..6）と側〜後頭部の兜スカート上端（cols 7..26） ---
  const browPts: Vec3Tuple[] = [
    [0, y(1.743), 0.125],
    [0.014, y(1.746), 0.118],
    [0.027, y(1.752), 0.108],
    [0.040, y(1.757), 0.096],
    [0.052, y(1.762), 0.084],
    [0.063, y(1.767), 0.070],
    [0.071, y(1.770), 0.052],
  ];
  const rowBrow: Array<[number, number]> = [];
  for (let c = 0; c <= 6; c += 1) {
    rowBrow.push(addSym(browPts[c], c));
  }
  for (let c = 7; c <= COLS; c += 1) {
    const rawT = (c - 7) / (COLS - 7);
    const smoothT = Math.sin(rawT * Math.PI * 0.5);
    const wy = THREE.MathUtils.lerp(1.754, 1.748, smoothT);
    const dy = (wy - domeCY) / domeRy;
    const sc = Math.sqrt(Math.max(0.05, 1 - dy * dy));
    const th = colAngles[c];
    rowBrow.push(
      addSym([Math.sin(th) * domeRx * sc, y(wy), domeCZ + Math.cos(th) * domeRz * sc], c),
    );
  }

  b.markHardEdge(domeRows[3][0][0], domeRows[4][0][0]);
  b.markHardEdge(domeRows[4][0][0], rowBrow[0][0]);

  for (let c = 0; c < COLS; c += 1) {
    const midTh = (colAngles[c] + colAngles[c + 1]) * 0.5;
    const outRef: Vec3Tuple = [Math.sin(midTh) * 0.9, 0.25, Math.cos(midTh) * 0.9];
    pushMirrorQuad(
      b,
      [domeRows[4][c][0], domeRows[4][c + 1][0], rowBrow[c + 1][0], rowBrow[c][0]],
      [domeRows[4][c][1], domeRows[4][c + 1][1], rowBrow[c + 1][1], rowBrow[c][1]],
      0,
      outRef,
      anchorY,
      c + 1 === COLS,
    );
  }

  // --- 3. 兜スカート（cols 7..26, 適度にフレアさせて3面図シルエットへ近づける） ---
  const skStep: Array<[number, number]> = [];
  const skMid: Array<[number, number]> = [];
  const skHem: Array<[number, number]> = [];
  const skHemIn: Array<[number, number]> = [];
  const skTopIn: Array<[number, number]> = [];

  for (let c = 7; c <= COLS; c += 1) {
    const idx = c - 7;
    const rawRearT = idx / (COLS - 7);
    const rearT = Math.sin(rawRearT * Math.PI * 0.5);
    const th = colAngles[c];
    const sinT = Math.sin(th);
    const cosT = Math.cos(th);

    const basePt = b.verts[rowBrow[c][0]];
    const stepOut = THREE.MathUtils.lerp(0.0045, 0.0052, rearT);
    const midOut = stepOut + THREE.MathUtils.lerp(0.006, 0.011, rearT);
    const hemOut = stepOut + THREE.MathUtils.lerp(0.0095, 0.0185, rearT);

    const midY = y(THREE.MathUtils.lerp(1.716, 1.724, rearT));
    const hemY = y(THREE.MathUtils.lerp(1.686, 1.706, rearT));
    const thick = THREE.MathUtils.lerp(0.013, 0.012, rearT);

    skStep.push(addSym([basePt[0] + sinT * stepOut, basePt[1], basePt[2] + cosT * stepOut], c));
    skMid.push(addSym([basePt[0] + sinT * midOut, midY, basePt[2] + cosT * midOut], c));
    skHem.push(addSym([basePt[0] + sinT * hemOut, hemY, basePt[2] + cosT * hemOut], c));
    skHemIn.push(
      addSym([basePt[0] + sinT * (hemOut - thick), hemY + 0.003, basePt[2] + cosT * (hemOut - thick * 0.85)], c),
    );
    skTopIn.push(
      addSym([basePt[0] - sinT * 0.008, basePt[1] - 0.002, basePt[2] - cosT * 0.008], c),
    );
  }

  for (let i = 0; i < skStep.length - 1; i += 1) {
    const c = i + 7;
    const midTh = (colAngles[c] + colAngles[c + 1]) * 0.5;
    const isBack = c + 1 === COLS;
    const outXZ: Vec3Tuple = [Math.sin(midTh), 0.14, Math.cos(midTh)];
    const inXZ: Vec3Tuple = [-Math.sin(midTh), -0.14, -Math.cos(midTh)];

    b.markHardEdge(rowBrow[c][0], rowBrow[c + 1][0]);
    b.markHardEdge(rowBrow[c][1], rowBrow[c + 1][1]);
    b.markHardEdge(skStep[i][0], skStep[i + 1][0]);
    b.markHardEdge(skStep[i][1], skStep[i + 1][1]);
    b.markHardEdge(skHem[i][0], skHem[i + 1][0]);
    b.markHardEdge(skHem[i][1], skHem[i + 1][1]);
    b.markHardEdge(skHemIn[i][0], skHemIn[i + 1][0]);
    b.markHardEdge(skHemIn[i][1], skHemIn[i + 1][1]);

    pushMirrorQuad(
      b,
      [rowBrow[c][0], rowBrow[c + 1][0], skStep[i + 1][0], skStep[i][0]],
      [rowBrow[c][1], rowBrow[c + 1][1], skStep[i + 1][1], skStep[i][1]],
      0,
      [Math.sin(midTh) * 0.35, 0.93, Math.cos(midTh) * 0.35],
      anchorY,
      isBack,
    );
    pushMirrorQuad(
      b,
      [skStep[i][0], skStep[i + 1][0], skMid[i + 1][0], skMid[i][0]],
      [skStep[i][1], skStep[i + 1][1], skMid[i + 1][1], skMid[i][1]],
      0,
      outXZ,
      anchorY,
      isBack,
    );
    pushMirrorQuad(
      b,
      [skMid[i][0], skMid[i + 1][0], skHem[i + 1][0], skHem[i][0]],
      [skMid[i][1], skMid[i + 1][1], skHem[i + 1][1], skHem[i][1]],
      0,
      outXZ,
      anchorY,
      isBack,
    );
    pushMirrorQuad(
      b,
      [skHem[i][0], skHem[i + 1][0], skHemIn[i + 1][0], skHemIn[i][0]],
      [skHem[i][1], skHem[i + 1][1], skHemIn[i + 1][1], skHemIn[i][1]],
      0,
      [Math.sin(midTh) * 0.2, -0.96, Math.cos(midTh) * 0.2],
      anchorY,
      isBack,
    );
    pushMirrorQuad(
      b,
      [skHemIn[i][0], skHemIn[i + 1][0], skTopIn[i + 1][0], skTopIn[i][0]],
      [skHemIn[i][1], skHemIn[i + 1][1], skTopIn[i + 1][1], skTopIn[i][1]],
      0,
      inXZ,
      anchorY,
      isBack,
    );
  }

  for (const sIdx of [0, 1] as const) {
    const sign = sIdx === 0 ? 1 : -1;
    const outFwd: Vec3Tuple = [sign * 0.35, -0.05, 0.93];
    b.markHardEdge(skStep[0][sIdx], skMid[0][sIdx]);
    b.markHardEdge(skMid[0][sIdx], skHem[0][sIdx]);
    b.markHardEdge(skHem[0][sIdx], skHemIn[0][sIdx]);
    b.addQuad(
      skStep[0][sIdx],
      skMid[0][sIdx],
      skHemIn[0][sIdx],
      skTopIn[0][sIdx],
      0,
      outFwd,
      [
        calcHeadUv(b.verts[skStep[0][sIdx]], sign, false, anchorY),
        calcHeadUv(b.verts[skMid[0][sIdx]], sign, false, anchorY),
        calcHeadUv(b.verts[skHemIn[0][sIdx]], sign, false, anchorY),
        calcHeadUv(b.verts[skTopIn[0][sIdx]], sign, false, anchorY),
      ],
    );
    b.addTri(
      skMid[0][sIdx],
      skHem[0][sIdx],
      skHemIn[0][sIdx],
      0,
      outFwd,
      [
        calcHeadUv(b.verts[skMid[0][sIdx]], sign, false, anchorY),
        calcHeadUv(b.verts[skHem[0][sIdx]], sign, false, anchorY),
        calcHeadUv(b.verts[skHemIn[0][sIdx]], sign, false, anchorY),
      ],
    );
  }

  // --- 4. ひさし裏面リターン・ベベル付きアイリム（第2層）・凹型3D眼窩（第1層） ---
  const browUnderPts: Vec3Tuple[] = [
    [0, y(1.743), 0.102],
    [0.014, y(1.746), 0.096],
    [0.026, y(1.751), 0.088],
    [0.038, y(1.756), 0.079],
    [0.049, y(1.761), 0.068],
    [0.059, y(1.766), 0.056],
    [0.065, y(1.770), 0.042],
  ];
  const rowBrowUnder: Array<[number, number]> = [];
  const rowEyeRimTop: Array<[number, number]> = [];
  for (let c = 0; c <= 6; c += 1) {
    const p = browUnderPts[c];
    rowBrowUnder.push(addSym(p, c));
    rowEyeRimTop.push(addSym([p[0] * 0.985, p[1] - 0.0022, p[2] - 0.0032], c));
  }

  for (let c = 0; c < 6; c += 1) {
    b.markHardEdge(rowBrow[c][0], rowBrow[c + 1][0]);
    b.markHardEdge(rowBrow[c][1], rowBrow[c + 1][1]);
    b.markHardEdge(rowBrowUnder[c][0], rowBrowUnder[c + 1][0]);
    b.markHardEdge(rowBrowUnder[c][1], rowBrowUnder[c + 1][1]);
    pushMirrorQuad(
      b,
      [rowBrow[c][0], rowBrow[c + 1][0], rowBrowUnder[c + 1][0], rowBrowUnder[c][0]],
      [rowBrow[c][1], rowBrow[c + 1][1], rowBrowUnder[c + 1][1], rowBrowUnder[c][1]],
      0,
      [0.2, -0.95, -0.22],
      anchorY,
    );
    // 上まぶたアイリム（わずかな厚みを持つベベル段差）
    pushMirrorQuad(
      b,
      [rowBrowUnder[c][0], rowBrowUnder[c + 1][0], rowEyeRimTop[c + 1][0], rowEyeRimTop[c][0]],
      [rowBrowUnder[c][1], rowBrowUnder[c + 1][1], rowEyeRimTop[c + 1][1], rowEyeRimTop[c][1]],
      1,
      [0.15, -0.58, 0.80],
      anchorY,
    );
  }

  pushMirrorQuad(
    b,
    [rowBrow[6][0], rowBrow[7][0], skTopIn[0][0], rowBrowUnder[6][0]],
    [rowBrow[6][1], rowBrow[7][1], skTopIn[0][1], rowBrowUnder[6][1]],
    0,
    [0.92, 0.05, 0.38],
    anchorY,
  );

  // 下まぶた・頬骨上端＋アイリムベベル
  const cheekTopPts: Vec3Tuple[] = [
    [0, y(1.736), 0.116],
    [0.015, y(1.737), 0.109],
    [0.027, y(1.739), 0.100],
    [0.040, y(1.741), 0.091],
    [0.052, y(1.743), 0.080],
    [0.062, y(1.746), 0.066],
    [0.070, y(1.749), 0.047],
  ];
  const rowCheekTop: Array<[number, number]> = [];
  const rowEyeBotLip: Array<[number, number]> = [];
  const rowEyeRimBot: Array<[number, number]> = [];
  for (let c = 0; c <= 6; c += 1) {
    rowCheekTop.push(addSym(cheekTopPts[c], c));
    const lp = cheekTopPts[c];
    const lipPt: Vec3Tuple = [lp[0] * 0.94, lp[1] + 0.002, lp[2] - 0.014];
    rowEyeBotLip.push(addSym(lipPt, c));
    rowEyeRimBot.push(addSym([lipPt[0] * 0.985, lipPt[1] + 0.0016, lipPt[2] - 0.003], c));
  }
  for (let c = 0; c < 6; c += 1) {
    b.markHardEdge(rowCheekTop[c][0], rowCheekTop[c + 1][0]);
    b.markHardEdge(rowCheekTop[c][1], rowCheekTop[c + 1][1]);
    pushMirrorQuad(
      b,
      [rowEyeBotLip[c][0], rowEyeBotLip[c + 1][0], rowCheekTop[c + 1][0], rowCheekTop[c][0]],
      [rowEyeBotLip[c][1], rowEyeBotLip[c + 1][1], rowCheekTop[c + 1][1], rowCheekTop[c][1]],
      0,
      [0.2, 0.94, 0.25],
      anchorY,
    );
    // 下まぶたアイリム（わずかな厚みを持つベベル段差）
    pushMirrorQuad(
      b,
      [rowEyeRimBot[c][0], rowEyeRimBot[c + 1][0], rowEyeBotLip[c + 1][0], rowEyeBotLip[c][0]],
      [rowEyeRimBot[c][1], rowEyeRimBot[c + 1][1], rowEyeBotLip[c + 1][1], rowEyeBotLip[c][1]],
      1,
      [0.15, 0.62, 0.77],
      anchorY,
    );
  }

  // 鼻梁中央の黒ブリッジ（c=0..1, matIdx=1 armor_eye_dark）
  pushMirrorQuad(
    b,
    [rowEyeRimTop[0][0], rowEyeRimTop[1][0], rowEyeRimBot[1][0], rowEyeRimBot[0][0]],
    [rowEyeRimTop[0][1], rowEyeRimTop[1][1], rowEyeRimBot[1][1], rowEyeRimBot[0][1]],
    1,
    [0.12, 0, 0.99],
    anchorY,
  );

  // 左右の凹型3D眼窩チャンバー（c=1..6 を奥へ押し込んで偏平卵型ドーム眼球を完全収容）
  const sockTopDeep: Array<[number, number]> = [];
  const sockBotDeep: Array<[number, number]> = [];
  for (let c = 1; c <= 6; c += 1) {
    const tPt = b.verts[rowEyeRimTop[c][0]];
    const bPt = b.verts[rowEyeRimBot[c][0]];
    const zBack = Math.min(tPt[2], bPt[2]) - 0.044;
    sockTopDeep.push(addSym([tPt[0] * 0.90, tPt[1] + 0.004, zBack], c));
    sockBotDeep.push(addSym([bPt[0] * 0.90, bPt[1] - 0.006, zBack], c));
  }
  for (let i = 0; i < 5; i += 1) {
    const c = i + 1;
    pushMirrorQuad(
      b,
      [rowEyeRimTop[c][0], rowEyeRimTop[c + 1][0], sockTopDeep[i + 1][0], sockTopDeep[i][0]],
      [rowEyeRimTop[c][1], rowEyeRimTop[c + 1][1], sockTopDeep[i + 1][1], sockTopDeep[i][1]],
      1,
      [0, -1, 0],
      anchorY,
    );
    pushMirrorQuad(
      b,
      [sockBotDeep[i][0], sockBotDeep[i + 1][0], rowEyeRimBot[c + 1][0], rowEyeRimBot[c][0]],
      [sockBotDeep[i][1], sockBotDeep[i + 1][1], rowEyeRimBot[c + 1][1], rowEyeRimBot[c][1]],
      1,
      [0, 1, 0],
      anchorY,
    );
    pushMirrorQuad(
      b,
      [sockTopDeep[i][0], sockTopDeep[i + 1][0], sockBotDeep[i + 1][0], sockBotDeep[i][0]],
      [sockTopDeep[i][1], sockTopDeep[i + 1][1], sockBotDeep[i + 1][1], sockBotDeep[i][1]],
      1,
      [0.2, 0, 0.98],
      anchorY,
    );
  }
  pushMirrorQuad(
    b,
    [rowEyeRimTop[1][0], sockTopDeep[0][0], sockBotDeep[0][0], rowEyeRimBot[1][0]],
    [rowEyeRimTop[1][1], sockTopDeep[0][1], sockBotDeep[0][1], rowEyeRimBot[1][1]],
    1,
    [1, 0, 0.2],
    anchorY,
  );
  pushMirrorQuad(
    b,
    [sockTopDeep[5][0], rowEyeRimTop[6][0], rowEyeRimBot[6][0], sockBotDeep[5][0]],
    [sockTopDeep[5][1], rowEyeRimTop[6][1], rowEyeRimBot[6][1], sockBotDeep[5][1]],
    1,
    [-1, 0, 0.2],
    anchorY,
  );

  // --- 5. 下顔面一体メッシュ（頬骨・上マスク・口元凹み・シェブロンV字顎ガード・顎裏クローズ） ---
  const buildRow = (pts: Vec3Tuple[]): Array<[number, number]> =>
    pts.map((pt, c) => addSym(pt, c));

  const rowMuzzlePeak = buildRow([
    [0, y(1.720), 0.118],
    [0.015, y(1.720), 0.112],
    [0.028, y(1.721), 0.102],
    [0.041, y(1.722), 0.091],
    [0.052, y(1.723), 0.078],
    [0.061, y(1.724), 0.063],
    [0.068, y(1.726), 0.044],
  ]);
  const rowMouthTop = buildRow([
    [0, y(1.716), 0.098],
    [0.014, y(1.716), 0.094],
    [0.026, y(1.716), 0.088],
    [0.037, y(1.717), 0.079],
    [0.047, y(1.718), 0.068],
    [0.055, y(1.719), 0.055],
    [0.060, y(1.720), 0.040],
  ]);
  const rowMouthBot = buildRow([
    [0, y(1.693), 0.094],
    [0.013, y(1.688), 0.090],
    [0.025, y(1.685), 0.084],
    [0.037, y(1.694), 0.074],
    [0.046, y(1.703), 0.062],
    [0.054, y(1.710), 0.050],
    [0.059, y(1.716), 0.037],
  ]);
  const rowChinTop = buildRow([
    [0, y(1.696), 0.105],
    [0.014, y(1.689), 0.099],
    [0.028, y(1.684), 0.091],
    [0.041, y(1.695), 0.079],
    [0.052, y(1.706), 0.066],
    [0.060, y(1.715), 0.052],
    [0.066, y(1.722), 0.039],
  ]);
  const rowChinBot = buildRow([
    [0, y(1.652), 0.104],
    [0.015, y(1.660), 0.095],
    [0.029, y(1.669), 0.084],
    [0.042, y(1.676), 0.071],
    [0.051, y(1.681), 0.057],
    [0.058, y(1.685), 0.042],
    [0.062, y(1.688), 0.026],
  ]);
  const rowChinUnder = buildRow([
    [0, y(1.674), 0.032],
    [0.012, y(1.676), 0.030],
    [0.024, y(1.678), 0.026],
    [0.034, y(1.680), 0.022],
    [0.042, y(1.682), 0.018],
    [0.049, y(1.684), 0.015],
    [0.054, y(1.686), 0.012],
  ]);

  const lowerBands: Array<{
    top: Array<[number, number]>;
    bot: Array<[number, number]>;
    outRef: Vec3Tuple;
    markTopHard?: boolean;
    markBotHard?: boolean;
    markCenterHard?: boolean;
  }> = [
    { top: rowCheekTop, bot: rowMuzzlePeak, outRef: [0.45, 0.05, 0.89], markBotHard: true, markCenterHard: true },
    { top: rowMuzzlePeak, bot: rowMouthTop, outRef: [0.25, -0.94, 0.1], markBotHard: true },
    { top: rowMouthTop, bot: rowMouthBot, outRef: [0.45, 0.05, 0.89], markCenterHard: true },
    { top: rowMouthBot, bot: rowChinTop, outRef: [0.2, 0.96, 0.18], markBotHard: true },
    { top: rowChinTop, bot: rowChinBot, outRef: [0.45, -0.18, 0.88], markBotHard: true, markCenterHard: true },
    { top: rowChinBot, bot: rowChinUnder, outRef: [0.25, -0.94, -0.2] },
  ];

  for (const band of lowerBands) {
    if (band.markCenterHard) {
      b.markHardEdge(band.top[0][0], band.bot[0][0]);
    }
    for (let c = 0; c < 6; c += 1) {
      if (band.markTopHard) {
        b.markHardEdge(band.top[c][0], band.top[c + 1][0]);
        b.markHardEdge(band.top[c][1], band.top[c + 1][1]);
      }
      if (band.markBotHard) {
        b.markHardEdge(band.bot[c][0], band.bot[c + 1][0]);
        b.markHardEdge(band.bot[c][1], band.bot[c + 1][1]);
      }
      pushMirrorQuad(
        b,
        [band.top[c][0], band.top[c + 1][0], band.bot[c + 1][0], band.bot[c][0]],
        [band.top[c][1], band.top[c + 1][1], band.bot[c + 1][1], band.bot[c][1]],
        0,
        band.outRef,
        anchorY,
      );
    }
  }

  const sealPairs: Array<[[number, number], [number, number]]> = [
    [rowCheekTop[6], rowMuzzlePeak[6]],
    [rowMuzzlePeak[6], rowMouthTop[6]],
    [rowMouthTop[6], rowMouthBot[6]],
    [rowMouthBot[6], rowChinTop[6]],
    [rowChinTop[6], rowChinBot[6]],
    [rowChinBot[6], rowChinUnder[6]],
  ];
  for (const [pA, pB] of sealPairs) {
    pushMirrorQuad(
      b,
      [pA[0], skTopIn[0][0], skHemIn[0][0], pB[0]],
      [pA[1], skTopIn[0][1], skHemIn[0][1], pB[1]],
      0,
      [0.95, 0, 0.25],
      anchorY,
    );
  }

  return b.buildBufferGeometry();
}

/**
 * 眼球の第4層：白目・青グラデーション虹彩・瞳孔・ハイライトを描画した高精細 CanvasTexture (512x512)。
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

  // 白目ベース + 外周の柔らかな眼窩影ビネット
  ctx.fillStyle = '#f5f8fc';
  ctx.fillRect(0, 0, size, size);

  const scleraVig = ctx.createRadialGradient(cx, cy, size * 0.16, cx, cy, size * 0.5);
  scleraVig.addColorStop(0, 'rgba(245, 248, 252, 0)');
  scleraVig.addColorStop(0.75, 'rgba(182, 198, 224, 0.28)');
  scleraVig.addColorStop(1, 'rgba(40, 56, 86, 0.72)');
  ctx.fillStyle = scleraVig;
  ctx.fillRect(0, 0, size, size);

  // 上まぶたの落ち影グラデーション
  const topShadow = ctx.createLinearGradient(0, size * 0.18, 0, size * 0.44);
  topShadow.addColorStop(0, 'rgba(15, 26, 48, 0.48)');
  topShadow.addColorStop(1, 'rgba(15, 26, 48, 0)');
  ctx.fillStyle = topShadow;
  ctx.fillRect(0, 0, size, size * 0.44);

  // リンバルリング（虹彩外周の濃紺〜黒フチ）
  const irisR = size * 0.255;
  ctx.beginPath();
  ctx.arc(cx, cy, irisR + 8, 0, Math.PI * 2);
  ctx.fillStyle = '#081529';
  ctx.fill();

  // 青グラデーション虹彩（上: 深いロイヤルブルー / 下: 発光感のあるシアン）
  const irisGrad = ctx.createLinearGradient(cx, cy - irisR, cx, cy + irisR);
  irisGrad.addColorStop(0.0, '#0b3582');
  irisGrad.addColorStop(0.45, '#1d7be6');
  irisGrad.addColorStop(0.80, '#54d0ff');
  irisGrad.addColorStop(1.0, '#a8eeff');
  ctx.beginPath();
  ctx.arc(cx, cy, irisR, 0, Math.PI * 2);
  ctx.fillStyle = irisGrad;
  ctx.fill();

  // 虹彩内の放射状繊維ディテール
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

  // 下半分の鮮やかなシアン三日月ハイライト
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

  // 瞳孔
  const pupilR = size * 0.11;
  ctx.beginPath();
  ctx.arc(cx, cy, pupilR, 0, Math.PI * 2);
  ctx.fillStyle = '#050810';
  ctx.fill();

  // キャッチライト（左上メイン・右下サブ）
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
 * 眼球の第3層：眼窩に収まり側面から突出しない偏平/卵型ドーム眼球。
 * +Z 極を中心とした方位角UVを割り当てて極歪みのない鮮明な虹彩を描画する。
 */
function createOvoidEyeballGeometry(rx: number, ry: number, rz: number): THREE.BufferGeometry {
  const geom = new THREE.SphereGeometry(1, 32, 24);
  const pos = geom.getAttribute('position');
  const uv = geom.getAttribute('uv');

  for (let i = 0; i < pos.count; i += 1) {
    const nx = pos.getX(i);
    const ny = pos.getY(i);
    const nz = pos.getZ(i);

    pos.setXYZ(i, nx * rx, ny * ry, nz * rz);

    // +Z 極基準の方位角UV（背面側は端へクランプして虹彩の裏写りを防ぐ）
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

/**
 * 滑らかな24角テーパー円錐の左右金ツノ（41°後方傾斜・先端 y ≈ 1.930）。
 */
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
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  geom.applyQuaternion(quat);
  const center = new THREE.Vector3().copy(from).addScaledVector(dir, 0.5);
  geom.translate(center.x, center.y, center.z);
  return geom;
}

/**
 * 口元へ自然に馴染む小さな鋭い白い牙プレートを生成する。
 */
function createIntegratedFangGeometry(sign: 1 | -1, anchorY: number): THREE.BufferGeometry {
  const b = new IndexedMeshBuilder();
  const y = (wy: number): number => wy - anchorY;

  const vIn = b.addVertex([sign * 0.022, y(1.720), 0.100]);
  const vOut = b.addVertex([sign * 0.036, y(1.724), 0.088]);
  const vBIn = b.addVertex([sign * 0.023, y(1.720), 0.086]);
  const vBOut = b.addVertex([sign * 0.035, y(1.724), 0.076]);
  const vTip = b.addVertex([sign * 0.029, y(1.698), 0.098]);

  const uv0: Vec2Tuple = [0, 1];
  const uv1: Vec2Tuple = [1, 1];
  const uvT: Vec2Tuple = [0.5, 0];

  b.markHardEdge(vIn, vTip);
  b.markHardEdge(vOut, vTip);
  b.addTri(vIn, vOut, vTip, 0, [sign * 0.35, -0.1, 0.93], [uv0, uv1, uvT]);
  b.addTri(vOut, vBOut, vTip, 0, [sign * 0.94, -0.12, 0.32], [uv0, uv1, uvT]);
  b.addTri(vBOut, vBIn, vTip, 0, [0, -0.1, -1], [uv0, uv1, uvT]);
  b.addTri(vBIn, vIn, vTip, 0, [-sign * 0.92, -0.1, 0.36], [uv0, uv1, uvT]);
  return b.buildBufferGeometry();
}

/**
 * オメガモン頭部＋首元（第2段-1d：中央ツノ一体メッシュ＋4層テクスチャ眼球）。
 * - 頬の青い稲妻などの模様ジオメトリは廃止し、将来のテクスチャ貼付向けに連続UVを割り当て
 * - +Z 前方、中央ツノ先端 worldY = 2.000 厳密一致、負スケール不使用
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
    isUnifiedMesh: true,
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

  // --- 2. ヘルメット〜中央ツノ〜顔〜ベベル付きアイリム〜凹型眼窩〜兜スカート一体メッシュ ---
  const unifiedGeom = buildUnifiedHelmetGeometry(anchorY, head.hornCenterTipY);
  addMesh(
    group,
    'HeadUnifiedHelmetMesh',
    unifiedGeom,
    [materials.armor_white, materials.armor_eye_dark],
  );

  // 頭蓋内部の遮光ライナー（下から覗いたときの完全遮光）
  const undercapGeom = new THREE.CylinderGeometry(0.066, 0.052, 0.054, 18);
  undercapGeom.scale(0.94, 1, 1.0);
  addMesh(
    group,
    'HeadSkullUndercapMesh',
    undercapGeom,
    materials.armor_black_tape,
    [0, y(1.706), -0.010],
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

  const leftEyeGeom = createOvoidEyeballGeometry(0.0205, 0.0185, 0.0105);
  addMesh(
    group,
    'HeadLeftEyeballMesh',
    leftEyeGeom,
    materials.armor_eye_ball,
    [0.030, y(1.751), 0.066],
    [0.02, 0.16, 0],
  );

  const rightEyeGeom = createOvoidEyeballGeometry(0.0205, 0.0185, 0.0105);
  addMesh(
    group,
    'HeadRightEyeballMesh',
    rightEyeGeom,
    materials.armor_eye_ball,
    [-0.030, y(1.751), 0.066],
    [0.02, -0.16, 0],
  );

  // --- 4. 口元の小さな牙 ---
  addMesh(group, 'HeadLeftFangMesh', createIntegratedFangGeometry(1, anchorY), materials.armor_white);
  addMesh(group, 'HeadRightFangMesh', createIntegratedFangGeometry(-1, anchorY), materials.armor_white);

  // --- 5. 左右金ツノ（根元をドーム内部へ埋めて段差を消し、滑らかな24角円錐で後方傾斜） ---
  addMesh(
    group,
    'HeadLeftHornMesh',
    createSmoothGoldHornGeometry([0.044, 1.792, 0.004], [0.144, 1.922, -0.106], 0.020, anchorY),
    materials.armor_gold,
  );
  addMesh(
    group,
    'HeadRightHornMesh',
    createSmoothGoldHornGeometry([-0.044, 1.792, 0.004], [-0.144, 1.922, -0.106], 0.020, anchorY),
    materials.armor_gold,
  );

  return group;
}
