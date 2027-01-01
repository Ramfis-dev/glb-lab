import * as THREE from 'three';

export type Vec3Tuple = [number, number, number];
export type Vec2Tuple = [number, number];
export type SubdivLevel = 0 | 1 | 2;

export const DEFAULT_SUBDIV_LEVEL: SubdivLevel = 2;

export interface CageQuad {
  verts: [number, number, number, number];
  uvs: [Vec2Tuple, Vec2Tuple, Vec2Tuple, Vec2Tuple];
  matIdx?: number;
}

export interface EdgeCrease {
  edge: [number, number];
  sharpness: number; // 0 = smooth, 1.0..2.5 = semi-sharp bevel, Infinity = hard edge
}

export interface VertexCrease {
  vertex: number;
  sharpness: number; // Infinity locks exact position; 1.0..2.0 creates sharp tip/corner
}

export interface QuadControlCage {
  vertices: Vec3Tuple[];
  quads: CageQuad[];
  creases?: EdgeCrease[];
  vertexCreases?: VertexCrease[];
}

interface InternalEdge {
  a: number;
  b: number;
  quads: number[];
  sharpness: number;
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

function lerpVec3(a: Vec3Tuple, b: Vec3Tuple, t: number): Vec3Tuple {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function midVec3(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];
}

function midVec2(a: Vec2Tuple, b: Vec2Tuple): Vec2Tuple {
  return [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
}

function avgVec2(a: Vec2Tuple, b: Vec2Tuple, c: Vec2Tuple, d: Vec2Tuple): Vec2Tuple {
  return [
    (a[0] + b[0] + c[0] + d[0]) * 0.25,
    (a[1] + b[1] + c[1] + d[1]) * 0.25,
  ];
}

function otherVertex(edge: InternalEdge, vi: number): number {
  return edge.a === vi ? edge.b : edge.a;
}

function buildEdgeMap(cage: QuadControlCage): Map<string, InternalEdge> {
  const edgeMap = new Map<string, InternalEdge>();

  for (let qi = 0; qi < cage.quads.length; qi += 1) {
    const q = cage.quads[qi].verts;
    for (let k = 0; k < 4; k += 1) {
      const a = q[k];
      const b = q[(k + 1) % 4];
      const key = edgeKey(a, b);
      let entry = edgeMap.get(key);
      if (!entry) {
        entry = { a: Math.min(a, b), b: Math.max(a, b), quads: [], sharpness: 0 };
        edgeMap.set(key, entry);
      }
      entry.quads.push(qi);
    }
  }

  if (cage.creases) {
    for (const crease of cage.creases) {
      const key = edgeKey(crease.edge[0], crease.edge[1]);
      const entry = edgeMap.get(key);
      if (entry && crease.sharpness > entry.sharpness) {
        entry.sharpness = crease.sharpness;
      }
    }
  }

  return edgeMap;
}

function buildVertexSharpnessMap(cage: QuadControlCage): Map<number, number> {
  const map = new Map<number, number>();
  if (cage.vertexCreases) {
    for (const vc of cage.vertexCreases) {
      const prev = map.get(vc.vertex) ?? 0;
      if (vc.sharpness > prev) {
        map.set(vc.vertex, vc.sharpness);
      }
    }
  }
  return map;
}

/**
 * Performs one step of DeRose-Kass-Truong (Pixar 1998) semi-sharp Catmull-Clark
 * subdivision on a pure-quad control cage with per-corner UVs.
 */
function subdivideOnce(cage: QuadControlCage): QuadControlCage {
  const { vertices, quads } = cage;
  const edgeMap = buildEdgeMap(cage);
  const vSharpMap = buildVertexSharpnessMap(cage);

  // 1. Face points
  const facePoints: Vec3Tuple[] = new Array(quads.length);
  const facePointIds: number[] = new Array(quads.length);
  const newVertices: Vec3Tuple[] = vertices.map((v) => [v[0], v[1], v[2]]);

  for (let qi = 0; qi < quads.length; qi += 1) {
    const [a, b, c, d] = quads[qi].verts;
    const va = vertices[a];
    const vb = vertices[b];
    const vc = vertices[c];
    const vd = vertices[d];
    const fp: Vec3Tuple = [
      (va[0] + vb[0] + vc[0] + vd[0]) * 0.25,
      (va[1] + vb[1] + vc[1] + vd[1]) * 0.25,
      (va[2] + vb[2] + vc[2] + vd[2]) * 0.25,
    ];
    facePoints[qi] = fp;
    facePointIds[qi] = newVertices.length;
    newVertices.push(fp);
  }

  // 2. Edge points (semi-sharp blend between smooth Catmull-Clark point and edge midpoint)
  const edgePointIds = new Map<string, number>();
  const edgeMidpoints = new Map<string, Vec3Tuple>();

  for (const [key, edge] of edgeMap.entries()) {
    const va = vertices[edge.a];
    const vb = vertices[edge.b];
    const mid = midVec3(va, vb);
    edgeMidpoints.set(key, mid);

    let ep: Vec3Tuple;
    if (edge.quads.length !== 2 || edge.sharpness >= 1.0) {
      ep = mid;
    } else {
      const f0 = facePoints[edge.quads[0]];
      const f1 = facePoints[edge.quads[1]];
      const smooth: Vec3Tuple = [
        (va[0] + vb[0] + f0[0] + f1[0]) * 0.25,
        (va[1] + vb[1] + f0[1] + f1[1]) * 0.25,
        (va[2] + vb[2] + f0[2] + f1[2]) * 0.25,
      ];
      ep = edge.sharpness <= 0 ? smooth : lerpVec3(smooth, mid, edge.sharpness);
    }

    edgePointIds.set(key, newVertices.length);
    newVertices.push(ep);
  }

  // 3. Updated vertex positions (smooth / boundary / crease / corner / vertex crease)
  const vertQuads: number[][] = Array.from({ length: vertices.length }, () => []);
  const vertEdges: InternalEdge[][] = Array.from({ length: vertices.length }, () => []);

  for (let qi = 0; qi < quads.length; qi += 1) {
    for (const vi of quads[qi].verts) {
      vertQuads[vi].push(qi);
    }
  }
  for (const edge of edgeMap.values()) {
    vertEdges[edge.a].push(edge);
    vertEdges[edge.b].push(edge);
  }

  for (let vi = 0; vi < vertices.length; vi += 1) {
    const p = vertices[vi];
    const incQ = vertQuads[vi];
    const incE = vertEdges[vi];
    if (incQ.length === 0 || incE.length === 0) continue;

    // Smooth Catmull-Clark candidate
    let fx = 0;
    let fy = 0;
    let fz = 0;
    for (const qi of incQ) {
      const fp = facePoints[qi];
      fx += fp[0];
      fy += fp[1];
      fz += fp[2];
    }
    fx /= incQ.length;
    fy /= incQ.length;
    fz /= incQ.length;

    let rx = 0;
    let ry = 0;
    let rz = 0;
    for (const edge of incE) {
      const mid = edgeMidpoints.get(edgeKey(edge.a, edge.b))!;
      rx += mid[0];
      ry += mid[1];
      rz += mid[2];
    }
    rx /= incE.length;
    ry /= incE.length;
    rz /= incE.length;

    const n = Math.max(incQ.length, 3);
    const smoothPt: Vec3Tuple =
      incQ.length === incE.length && incQ.length >= 3
        ? [
            (fx + 2 * rx + (n - 3) * p[0]) / n,
            (fy + 2 * ry + (n - 3) * p[1]) / n,
            (fz + 2 * rz + (n - 3) * p[2]) / n,
          ]
        : [
            (fx + 2 * rx + p[0]) * 0.25,
            (fy + 2 * ry + p[1]) * 0.25,
            (fz + 2 * rz + p[2]) * 0.25,
          ];

    const boundaryEdges = incE.filter((e) => e.quads.length === 1);
    let basePt: Vec3Tuple;

    if (boundaryEdges.length === 2) {
      const n0 = vertices[otherVertex(boundaryEdges[0], vi)];
      const n1 = vertices[otherVertex(boundaryEdges[1], vi)];
      basePt = [
        0.75 * p[0] + 0.125 * (n0[0] + n1[0]),
        0.75 * p[1] + 0.125 * (n0[1] + n1[1]),
        0.75 * p[2] + 0.125 * (n0[2] + n1[2]),
      ];
    } else if (boundaryEdges.length > 2) {
      basePt = [p[0], p[1], p[2]];
    } else {
      const sharpEdges = incE.filter((e) => e.sharpness > 0);
      if (sharpEdges.length <= 1) {
        basePt = smoothPt;
      } else if (sharpEdges.length === 2) {
        const n0 = vertices[otherVertex(sharpEdges[0], vi)];
        const n1 = vertices[otherVertex(sharpEdges[1], vi)];
        const creasePt: Vec3Tuple = [
          0.75 * p[0] + 0.125 * (n0[0] + n1[0]),
          0.75 * p[1] + 0.125 * (n0[1] + n1[1]),
          0.75 * p[2] + 0.125 * (n0[2] + n1[2]),
        ];
        const s0 = sharpEdges[0].sharpness;
        const s1 = sharpEdges[1].sharpness;
        const sAvg = s0 === Infinity || s1 === Infinity ? Infinity : (s0 + s1) * 0.5;
        const w = sAvg >= 1.0 ? 1.0 : sAvg;
        basePt = lerpVec3(smoothPt, creasePt, w);
      } else {
        let sum = 0;
        let hasInf = false;
        for (const se of sharpEdges) {
          if (se.sharpness === Infinity) {
            hasInf = true;
            break;
          }
          sum += se.sharpness;
        }
        const sAvg = hasInf ? Infinity : sum / sharpEdges.length;
        const w = sAvg >= 1.0 ? 1.0 : sAvg;
        basePt = lerpVec3(smoothPt, p, w);
      }
    }

    const vSharp = vSharpMap.get(vi) ?? 0;
    if (vSharp >= 1.0) {
      newVertices[vi] = [p[0], p[1], p[2]];
    } else if (vSharp > 0) {
      newVertices[vi] = lerpVec3(basePt, p, vSharp);
    } else {
      newVertices[vi] = basePt;
    }
  }

  // 4. Child quads with bilinearly interpolated per-corner UVs
  const newQuads: CageQuad[] = [];
  for (let qi = 0; qi < quads.length; qi += 1) {
    const q = quads[qi];
    const [v0, v1, v2, v3] = q.verts;
    const [uv0, uv1, uv2, uv3] = q.uvs;
    const matIdx = q.matIdx ?? 0;

    const ep01 = edgePointIds.get(edgeKey(v0, v1))!;
    const ep12 = edgePointIds.get(edgeKey(v1, v2))!;
    const ep23 = edgePointIds.get(edgeKey(v2, v3))!;
    const ep30 = edgePointIds.get(edgeKey(v3, v0))!;
    const fp = facePointIds[qi];

    const uv01 = midVec2(uv0, uv1);
    const uv12 = midVec2(uv1, uv2);
    const uv23 = midVec2(uv2, uv3);
    const uv30 = midVec2(uv3, uv0);
    const uvC = avgVec2(uv0, uv1, uv2, uv3);

    newQuads.push(
      { verts: [v0, ep01, fp, ep30], uvs: [uv0, uv01, uvC, uv30], matIdx },
      { verts: [ep01, v1, ep12, fp], uvs: [uv01, uv1, uv12, uvC], matIdx },
      { verts: [fp, ep12, v2, ep23], uvs: [uvC, uv12, uv2, uv23], matIdx },
      { verts: [ep30, fp, ep23, v3], uvs: [uv30, uvC, uv23, uv3], matIdx },
    );
  }

  // 5. Propagate decremented edge & vertex crease sharpness
  const newCreases: EdgeCrease[] = [];
  for (const [key, edge] of edgeMap.entries()) {
    if (edge.sharpness <= 0) continue;
    const nextS = edge.sharpness === Infinity ? Infinity : Math.max(0, edge.sharpness - 1.0);
    if (nextS <= 0) continue;
    const ep = edgePointIds.get(key)!;
    newCreases.push(
      { edge: [edge.a, ep], sharpness: nextS },
      { edge: [ep, edge.b], sharpness: nextS },
    );
  }

  const newVertexCreases: VertexCrease[] = [];
  for (const [vi, vs] of vSharpMap.entries()) {
    const nextVS = vs === Infinity ? Infinity : Math.max(0, vs - 1.0);
    if (nextVS > 0) {
      newVertexCreases.push({ vertex: vi, sharpness: nextVS });
    }
  }

  return {
    vertices: newVertices,
    quads: newQuads,
    creases: newCreases,
    vertexCreases: newVertexCreases,
  };
}

/**
 * Returns the subdivided quad cage at the requested Catmull-Clark level (0, 1, or 2).
 */
export function subdivideQuadCage(
  cage: QuadControlCage,
  level: SubdivLevel,
): QuadControlCage {
  let current: QuadControlCage = cage;
  for (let i = 0; i < level; i += 1) {
    current = subdivideOnce(current);
  }
  return current;
}

interface TriRecord {
  verts: [number, number, number];
  uvs: [Vec2Tuple, Vec2Tuple, Vec2Tuple];
  matIdx: number;
  normal: THREE.Vector3;
}

/**
 * Subdivides a quad control cage to the given level and builds a Three.js BufferGeometry
 * with material groups, continuous per-corner UVs, and crease-aware area-weighted normals.
 */
export function buildSubdividedGeometry(
  cage: QuadControlCage,
  level: SubdivLevel,
): THREE.BufferGeometry {
  const result = subdivideQuadCage(cage, level);
  const { vertices, quads } = result;
  const edgeMap = buildEdgeMap(result);

  // Split normals across true hard edges (Infinity), and at level 0 across creases >= 1
  // so the low-poly control cage reads clearly as a faceted design blueprint.
  const hardEdges = new Set<string>();
  for (const [key, edge] of edgeMap.entries()) {
    if (edge.sharpness === Infinity || (level === 0 && edge.sharpness >= 1.0)) {
      hardEdges.add(key);
    }
  }

  const tris: TriRecord[] = [];
  const vertTris = new Map<number, number[]>();

  const pushTri = (
    a: number,
    b: number,
    c: number,
    uvA: Vec2Tuple,
    uvB: Vec2Tuple,
    uvC: Vec2Tuple,
    matIdx: number,
  ): void => {
    const pa = vertices[a];
    const pb = vertices[b];
    const pc = vertices[c];
    const e1 = new THREE.Vector3(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]);
    const e2 = new THREE.Vector3(pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]);
    const normal = e1.cross(e2);
    if (normal.lengthSq() < 1e-16) return;

    const triIdx = tris.length;
    tris.push({
      verts: [a, b, c],
      uvs: [uvA, uvB, uvC],
      matIdx,
      normal,
    });
    for (const vi of [a, b, c]) {
      let list = vertTris.get(vi);
      if (!list) {
        list = [];
        vertTris.set(vi, list);
      }
      list.push(triIdx);
    }
  };

  for (const q of quads) {
    const [v0, v1, v2, v3] = q.verts;
    const [uv0, uv1, uv2, uv3] = q.uvs;
    const matIdx = q.matIdx ?? 0;
    pushTri(v0, v1, v2, uv0, uv1, uv2, matIdx);
    pushTri(v0, v2, v3, uv0, uv2, uv3, matIdx);
  }

  // Area-weighted corner normal clustering respecting material boundaries & hard edges
  const cornerNormals = new Map<string, THREE.Vector3>();
  for (const [vi, incident] of vertTris.entries()) {
    const visited = new Set<number>();
    for (const startTi of incident) {
      if (visited.has(startTi)) continue;
      const cluster: number[] = [];
      const queue: number[] = [startTi];
      visited.add(startTi);
      const targetMat = tris[startTi].matIdx;

      while (queue.length > 0) {
        const curTi = queue.shift()!;
        cluster.push(curTi);
        const curVerts = tris[curTi].verts;

        for (const nextTi of incident) {
          if (visited.has(nextTi)) continue;
          if (tris[nextTi].matIdx !== targetMat) continue;

          let sharedOther = -1;
          for (const cv of curVerts) {
            if (cv === vi) continue;
            if (tris[nextTi].verts.includes(cv)) {
              sharedOther = cv;
              break;
            }
          }
          if (sharedOther !== -1 && !hardEdges.has(edgeKey(vi, sharedOther))) {
            visited.add(nextTi);
            queue.push(nextTi);
          }
        }
      }

      const avg = new THREE.Vector3();
      for (const ti of cluster) {
        avg.add(tris[ti].normal);
      }
      if (avg.lengthSq() > 1e-16) {
        avg.normalize();
      } else {
        avg.set(0, 1, 0);
      }
      for (const ti of cluster) {
        cornerNormals.set(`${ti}_${vi}`, avg);
      }
    }
  }

  // Emit grouped BufferGeometry sorted by matIdx
  const matIds = Array.from(new Set(tris.map((t) => t.matIdx))).sort((a, b) => a - b);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const groups: Array<{ start: number; count: number; matIdx: number }> = [];

  for (const matIdx of matIds) {
    const start = positions.length / 3;
    for (let ti = 0; ti < tris.length; ti += 1) {
      const tri = tris[ti];
      if (tri.matIdx !== matIdx) continue;
      for (let k = 0; k < 3; k += 1) {
        const vi = tri.verts[k];
        const p = vertices[vi];
        const n = cornerNormals.get(`${ti}_${vi}`) ?? new THREE.Vector3(0, 1, 0);
        const uv = tri.uvs[k];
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

// WeakMap registry keeps Three.js userData free of functions for clean GLTF export
const subdivUpdaterRegistry = new WeakMap<THREE.Object3D, (level: SubdivLevel) => void>();

export function registerSubdivUpdater(
  target: THREE.Object3D,
  updater: (level: SubdivLevel) => void,
): void {
  subdivUpdaterRegistry.set(target, updater);
}

export function applySubdivLevel(root: THREE.Object3D, level: SubdivLevel): boolean {
  let updated = false;
  root.traverse((obj) => {
    const fn = subdivUpdaterRegistry.get(obj);
    if (fn) {
      fn(level);
      updated = true;
    }
  });
  return updated;
}
