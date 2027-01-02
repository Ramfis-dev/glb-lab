import * as THREE from 'three';

export type Vec2Tuple = [number, number];
export type Vec3Tuple = [number, number, number];

export type HeadUvMapper = (
  pos: Vec3Tuple,
  sideSign: 1 | -1,
  isBackSeam: boolean,
) => Vec2Tuple;

interface FaceTri {
  verts: [number, number, number];
  sideSign: 1 | -1;
  matIdx: number;
  backSeamMask: [boolean, boolean, boolean];
}

export interface TopologyAuditResult {
  vertexCount: number;
  triangleCount: number;
  undirectedEdgeCount: number;
  boundaryEdges: number;
  nonManifoldEdges: number;
  windingMismatches: number;
  windingMismatchSamples?: Array<{ a: Vec3Tuple; b: Vec3Tuple; count: number }>;
  degenerateTriangles: number;
  signedVolume: number;
  maxSymmetryError: number;
  isWatertight: boolean;
}

export interface HeadPartAudit {
  name: string;
  triangles: number;
  signedVolume: number;
  invertedNormalTriangles: number;
  invertedSamples?: Array<{ center: Vec3Tuple; dot: number }>;
}

export interface GlbAuditResult {
  minY: number;
  maxY: number;
  size: Vec3Tuple;
  negativeScaleCount: number;
  negativeScaleNodes: string[];
  negativeDeterminantCount: number;
  materialNames: string[];
  materialNamingErrors: string[];
  clayMaterialCount: number;
  headFound: boolean;
  headTriangleCount: number;
  maxHeadTriangles: number;
  headRequiredParts: string[];
  headMissingParts: string[];
  headPartAudits: HeadPartAudit[];
  invertedNormalTriangles: number;
  headSymmetryErrors: number;
  headMaxSymmetryError: number;
  passed: boolean;
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

function computeTriCross(
  a: Vec3Tuple,
  b: Vec3Tuple,
  c: Vec3Tuple,
): Vec3Tuple {
  const e1x = b[0] - a[0];
  const e1y = b[1] - a[1];
  const e1z = b[2] - a[2];
  const e2x = c[0] - a[0];
  const e2y = c[1] - a[1];
  const e2z = c[2] - a[2];
  return [
    e1y * e2z - e1z * e2y,
    e1z * e2x - e1x * e2z,
    e1x * e2y - e1y * e2x,
  ];
}

function dot3(a: Vec3Tuple, b: Vec3Tuple): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Pure hard-surface topological mesh builder (NO Catmull-Clark subdivision).
 * Supports exact vertex-level X symmetry, sharp-edge normal splitting,
 * per-material grouping, and 2-manifold topology auditing.
 */
export class HardSurfaceMeshBuilder {
  private readonly vertices: Vec3Tuple[] = [];
  private readonly tris: FaceTri[] = [];
  private readonly sharpEdges = new Set<string>();

  public get vertexCount(): number {
    return this.vertices.length;
  }

  public get triangleCount(): number {
    return this.tris.length;
  }

  public getVertex(id: number): Vec3Tuple {
    const v = this.vertices[id];
    if (!v) {
      throw new Error(`Invalid vertex index: ${id}`);
    }
    return [v[0], v[1], v[2]];
  }

  public addCenterVertex(y: number, z: number): number {
    this.vertices.push([0, y, z]);
    return this.vertices.length - 1;
  }

  public addRawVertex(x: number, y: number, z: number): number {
    this.vertices.push([x, y, z]);
    return this.vertices.length - 1;
  }

  public addSymVertex(x: number, y: number, z: number): [number, number] {
    if (Math.abs(x) < 1e-6) {
      const id = this.addCenterVertex(y, z);
      return [id, id];
    }
    const absX = Math.abs(x);
    return [
      this.addRawVertex(absX, y, z),
      this.addRawVertex(-absX, y, z),
    ];
  }

  public markSharpEdge(a: number, b: number): void {
    if (a === b) return;
    this.sharpEdges.add(edgeKey(a, b));
  }

  public markSymSharpEdge(pairA: [number, number], pairB: [number, number]): void {
    this.markSharpEdge(pairA[0], pairB[0]);
    if (pairA[1] !== pairA[0] || pairB[1] !== pairB[0]) {
      this.markSharpEdge(pairA[1], pairB[1]);
    }
  }

  public markSharpChain(pairs: ReadonlyArray<[number, number]>, closed = false): void {
    for (let i = 0; i < pairs.length - 1; i += 1) {
      this.markSymSharpEdge(pairs[i], pairs[i + 1]);
    }
    if (closed && pairs.length >= 2) {
      this.markSymSharpEdge(pairs[pairs.length - 1], pairs[0]);
    }
  }

  private pushTriRaw(
    a: number,
    b: number,
    c: number,
    sideSign: 1 | -1,
    matIdx: number,
    seam: [boolean, boolean, boolean],
  ): void {
    if (a === b || b === c || c === a) return;
    this.tris.push({
      verts: [a, b, c],
      sideSign,
      matIdx,
      backSeamMask: seam,
    });
  }

  public addTri(
    verts: [number, number, number],
    outRef: Vec3Tuple,
    sideSign: 1 | -1,
    matIdx = 0,
    backSeamMask: [boolean, boolean, boolean] = [false, false, false],
  ): void {
    const [a, b, c] = verts;
    if (a === b || b === c || c === a) return;
    const n = computeTriCross(this.vertices[a], this.vertices[b], this.vertices[c]);
    if (dot3(n, outRef) >= 0) {
      this.pushTriRaw(a, b, c, sideSign, matIdx, backSeamMask);
    } else {
      this.pushTriRaw(a, c, b, sideSign, matIdx, [
        backSeamMask[0],
        backSeamMask[2],
        backSeamMask[1],
      ]);
    }
  }

  public addSymTri(
    leftIds: [number, number, number],
    rightIds: [number, number, number],
    outRefLeft: Vec3Tuple,
    matIdx = 0,
    backSeamMask: [boolean, boolean, boolean] = [false, false, false],
  ): void {
    const [l0, l1, l2] = leftIds;
    const [r0, r1, r2] = rightIds;
    if (l0 === l1 || l1 === l2 || l2 === l0) return;
    const n = computeTriCross(this.vertices[l0], this.vertices[l1], this.vertices[l2]);
    const flip = dot3(n, outRefLeft) < 0;

    if (!flip) {
      this.pushTriRaw(l0, l1, l2, 1, matIdx, backSeamMask);
      this.pushTriRaw(r0, r2, r1, -1, matIdx, [
        backSeamMask[0],
        backSeamMask[2],
        backSeamMask[1],
      ]);
    } else {
      this.pushTriRaw(l0, l2, l1, 1, matIdx, [
        backSeamMask[0],
        backSeamMask[2],
        backSeamMask[1],
      ]);
      this.pushTriRaw(r0, r1, r2, -1, matIdx, backSeamMask);
    }
  }

  private emitQuadWithParity(
    verts: [number, number, number, number],
    flip: boolean,
    sideSign: 1 | -1,
    matIdx: number,
    seam: [boolean, boolean, boolean, boolean],
  ): void {
    const [v0, v1, v2, v3] = verts;
    const [s0, s1, s2, s3] = seam;
    if (!flip) {
      this.pushTriRaw(v0, v1, v2, sideSign, matIdx, [s0, s1, s2]);
      this.pushTriRaw(v0, v2, v3, sideSign, matIdx, [s0, s2, s3]);
    } else {
      this.pushTriRaw(v0, v3, v2, sideSign, matIdx, [s0, s3, s2]);
      this.pushTriRaw(v0, v2, v1, sideSign, matIdx, [s0, s2, s1]);
    }
  }

  public addQuad(
    verts: [number, number, number, number],
    outRef: Vec3Tuple,
    sideSign: 1 | -1,
    matIdx = 0,
    backSeamMask: [boolean, boolean, boolean, boolean] = [false, false, false, false],
  ): void {
    const [v0, v1, v2, v3] = verts;
    const n0 = computeTriCross(this.vertices[v0], this.vertices[v1], this.vertices[v2]);
    const n1 = computeTriCross(this.vertices[v0], this.vertices[v2], this.vertices[v3]);
    const avg: Vec3Tuple = [n0[0] + n1[0], n0[1] + n1[1], n0[2] + n1[2]];
    const flip = dot3(avg, outRef) < 0;
    this.emitQuadWithParity(verts, flip, sideSign, matIdx, backSeamMask);
  }

  /**
   * Adds a mirrored quad pair preserving outward winding AND symmetric triangulation diagonals.
   */
  public addSymQuad(
    leftIds: [number, number, number, number],
    rightIds: [number, number, number, number],
    outRefLeft: Vec3Tuple,
    matIdx = 0,
    backSeamMask: [boolean, boolean, boolean, boolean] = [false, false, false, false],
  ): void {
    const [l0, l1, l2, l3] = leftIds;
    const n0 = computeTriCross(this.vertices[l0], this.vertices[l1], this.vertices[l2]);
    const n1 = computeTriCross(this.vertices[l0], this.vertices[l2], this.vertices[l3]);
    const avg: Vec3Tuple = [n0[0] + n1[0], n0[1] + n1[1], n0[2] + n1[2]];
    const flip = dot3(avg, outRefLeft) < 0;

    this.emitQuadWithParity(leftIds, flip, 1, matIdx, backSeamMask);
    this.emitQuadWithParity(rightIds, !flip, -1, matIdx, backSeamMask);
  }

  /**
   * Adds a quad whose orientation is chosen to keep consistent outward normal along a known center direction.
   * For radial/closed loops, `outRef` is usually vertex midpoint minus center.
   */
  public addQuadAutoNormal(
    verts: [number, number, number, number],
    center: Vec3Tuple,
    sideSign: 1 | -1,
    matIdx = 0,
    backSeamMask: [boolean, boolean, boolean, boolean] = [false, false, false, false],
  ): void {
    const p0 = this.vertices[verts[0]];
    const p1 = this.vertices[verts[1]];
    const p2 = this.vertices[verts[2]];
    const p3 = this.vertices[verts[3]];
    const mx = (p0[0] + p1[0] + p2[0] + p3[0]) * 0.25 - center[0];
    const my = (p0[1] + p1[1] + p2[1] + p3[1]) * 0.25 - center[1];
    const mz = (p0[2] + p1[2] + p2[2] + p3[2]) * 0.25 - center[2];
    this.addQuad(verts, [mx, my, mz], sideSign, matIdx, backSeamMask);
  }

  public addSymQuadStrictWinding(
    leftIds: [number, number, number, number],
    rightIds: [number, number, number, number],
    flip: boolean,
    matIdx = 0,
    backSeamMask: [boolean, boolean, boolean, boolean] = [false, false, false, false],
  ): void {
    this.emitQuadWithParity(leftIds, flip, 1, matIdx, backSeamMask);
    this.emitQuadWithParity(rightIds, !flip, -1, matIdx, backSeamMask);
  }

  /**
   * Flips winding on all triangles (for sanity recovery when signed volume < 0).
   */
  public flipAllWinding(): void {
    for (const tri of this.tris) {
      tri.verts = [tri.verts[0], tri.verts[2], tri.verts[1]];
      tri.backSeamMask = [tri.backSeamMask[0], tri.backSeamMask[2], tri.backSeamMask[1]];
    }
  }

  /**
   * Audits topological integrity (manifoldness, watertightness, winding consistency, signed volume, X symmetry).
   */
  public auditTopology(): TopologyAuditResult {
    const edgeUndirCount = new Map<string, number>();
    const edgeDirCount = new Map<string, number>();
    let degenerateTriangles = 0;
    let signedVolume = 0;

    for (const tri of this.tris) {
      const [a, b, c] = tri.verts;
      const pa = this.vertices[a];
      const pb = this.vertices[b];
      const pc = this.vertices[c];
      const cross = computeTriCross(pa, pb, pc);
      const lenSq = dot3(cross, cross);
      if (lenSq < 1e-18) {
        degenerateTriangles += 1;
      }

      const bxc: Vec3Tuple = [
        pb[1] * pc[2] - pb[2] * pc[1],
        pb[2] * pc[0] - pb[0] * pc[2],
        pb[0] * pc[1] - pb[1] * pc[0],
      ];
      signedVolume += dot3(pa, bxc) / 6;

      const pairs: Array<[number, number]> = [
        [a, b],
        [b, c],
        [c, a],
      ];
      for (const [u, v] of pairs) {
        const uk = edgeKey(u, v);
        edgeUndirCount.set(uk, (edgeUndirCount.get(uk) ?? 0) + 1);
        const dk = `${u}>${v}`;
        edgeDirCount.set(dk, (edgeDirCount.get(dk) ?? 0) + 1);
      }
    }

    let boundaryEdges = 0;
    let nonManifoldEdges = 0;
    for (const count of edgeUndirCount.values()) {
      if (count === 1) boundaryEdges += 1;
      else if (count > 2) nonManifoldEdges += 1;
    }

    let windingMismatches = 0;
    const windingMismatchSamples: Array<{ a: Vec3Tuple; b: Vec3Tuple; count: number }> = [];
    for (const [dk, count] of edgeDirCount.entries()) {
      if (count > 1) {
        windingMismatches += 1;
        if (windingMismatchSamples.length < 12) {
          const [uStr, vStr] = dk.split('>');
          const u = Number(uStr);
          const v = Number(vStr);
          windingMismatchSamples.push({
            a: this.vertices[u],
            b: this.vertices[v],
            count,
          });
        }
      }
    }

    let maxSymmetryError = 0;
    for (let i = 0; i < this.vertices.length; i += 1) {
      const v = this.vertices[i];
      if (Math.abs(v[0]) < 1e-6) {
        maxSymmetryError = Math.max(maxSymmetryError, Math.abs(v[0]));
        continue;
      }
      const tx = -v[0];
      const ty = v[1];
      const tz = v[2];
      let bestDistSq = Infinity;
      for (let j = 0; j < this.vertices.length; j += 1) {
        const o = this.vertices[j];
        const dx = o[0] - tx;
        const dy = o[1] - ty;
        const dz = o[2] - tz;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < bestDistSq) bestDistSq = dSq;
      }
      maxSymmetryError = Math.max(maxSymmetryError, Math.sqrt(bestDistSq));
    }

    return {
      vertexCount: this.vertices.length,
      triangleCount: this.tris.length,
      undirectedEdgeCount: edgeUndirCount.size,
      boundaryEdges,
      nonManifoldEdges,
      windingMismatches,
      windingMismatchSamples,
      degenerateTriangles,
      signedVolume,
      maxSymmetryError,
      isWatertight:
        boundaryEdges === 0 &&
        nonManifoldEdges === 0 &&
        windingMismatches === 0 &&
        signedVolume > 0,
    };
  }

  /**
   * Builds a non-indexed BufferGeometry with area-weighted smoothing groups
   * split strictly across marked sharp edges and material boundaries.
   */
  public buildGeometry(uvMapper: HeadUvMapper): THREE.BufferGeometry {
    const faceNormals: Vec3Tuple[] = [];
    const vertTris = new Map<number, number[]>();

    for (let ti = 0; ti < this.tris.length; ti += 1) {
      const tri = this.tris[ti];
      const [a, b, c] = tri.verts;
      const fn = computeTriCross(this.vertices[a], this.vertices[b], this.vertices[c]);
      faceNormals.push(fn);

      for (const vi of tri.verts) {
        let list = vertTris.get(vi);
        if (!list) {
          list = [];
          vertTris.set(vi, list);
        }
        list.push(ti);
      }
    }

    const cornerNormals = new Map<string, Vec3Tuple>();
    for (const [vi, incident] of vertTris.entries()) {
      const visited = new Set<number>();

      for (const startTi of incident) {
        if (visited.has(startTi)) continue;
        const cluster: number[] = [];
        const queue: number[] = [startTi];
        visited.add(startTi);
        const targetMat = this.tris[startTi].matIdx;

        while (queue.length > 0) {
          const curTi = queue.shift()!;
          cluster.push(curTi);
          const curVerts = this.tris[curTi].verts;

          for (const nextTi of incident) {
            if (visited.has(nextTi)) continue;
            if (this.tris[nextTi].matIdx !== targetMat) continue;

            const nextVerts = this.tris[nextTi].verts;
            let sharedOther = -1;
            for (let k = 0; k < 3; k += 1) {
              const cv = curVerts[k];
              if (cv === vi) continue;
              if (nextVerts[0] === cv || nextVerts[1] === cv || nextVerts[2] === cv) {
                sharedOther = cv;
                break;
              }
            }

            if (sharedOther !== -1 && !this.sharpEdges.has(edgeKey(vi, sharedOther))) {
              visited.add(nextTi);
              queue.push(nextTi);
            }
          }
        }

        let ax = 0;
        let ay = 0;
        let az = 0;
        for (const ti of cluster) {
          const fn = faceNormals[ti];
          ax += fn[0];
          ay += fn[1];
          az += fn[2];
        }
        const len = Math.hypot(ax, ay, az);
        const avg: Vec3Tuple = len > 1e-12 ? [ax / len, ay / len, az / len] : [0, 1, 0];
        for (const ti of cluster) {
          cornerNormals.set(`${ti}_${vi}`, avg);
        }
      }
    }

    const matIds = Array.from(new Set(this.tris.map((t) => t.matIdx))).sort((a, b) => a - b);
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const groups: Array<{ start: number; count: number; matIdx: number }> = [];

    for (const matIdx of matIds) {
      const start = positions.length / 3;
      for (let ti = 0; ti < this.tris.length; ti += 1) {
        const tri = this.tris[ti];
        if (tri.matIdx !== matIdx) continue;
        for (let k = 0; k < 3; k += 1) {
          const vi = tri.verts[k];
          const p = this.vertices[vi];
          const n = cornerNormals.get(`${ti}_${vi}`) ?? [0, 1, 0];
          const uv = uvMapper(p, tri.sideSign, tri.backSeamMask[k]);
          positions.push(p[0], p[1], p[2]);
          normals.push(n[0], n[1], n[2]);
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
    geom.computeBoundingBox();
    geom.computeBoundingSphere();
    return geom;
  }
}

export interface AuditOptions {
  headNodeName?: string;
  maxHeadTriangles?: number;
  requiredHeadParts?: string[];
  symmetryTolerance?: number;
}

const DEFAULT_REQUIRED_HEAD_PARTS = [
  'helmet_core',
  'eye_left',
  'eye_right',
  'gold_horn_left',
  'gold_horn_right',
  'neck_tape',
];

function getMeshTriangleCount(geom: THREE.BufferGeometry): number {
  if (geom.index) return Math.floor(geom.index.count / 3);
  const pos = geom.getAttribute('position');
  return pos ? Math.floor(pos.count / 3) : 0;
}

function accumulateMeshAudit(
  mesh: THREE.Mesh,
  normalMatrix: THREE.Matrix3,
  worldVertsOut: Vec3Tuple[],
): {
  triangles: number;
  signedVolume: number;
  invertedNormals: number;
  invertedSamples: Array<{ center: Vec3Tuple; dot: number }>;
} {
  const geom = mesh.geometry;
  const posAttr = geom.getAttribute('position');
  if (!posAttr) {
    return { triangles: 0, signedVolume: 0, invertedNormals: 0, invertedSamples: [] };
  }
  const nrmAttr = geom.getAttribute('normal');
  const index = geom.index;
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(posAttr.count / 3);

  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fn = new THREE.Vector3();
  const n0 = new THREE.Vector3();
  const n1 = new THREE.Vector3();
  const n2 = new THREE.Vector3();
  const nAvg = new THREE.Vector3();
  const bxc = new THREE.Vector3();

  let signedVolume = 0;
  let invertedNormals = 0;
  const invertedSamples: Array<{ center: Vec3Tuple; dot: number }> = [];

  for (let i = 0; i < triCount; i += 1) {
    const i0 = index ? index.getX(i * 3) : i * 3;
    const i1 = index ? index.getX(i * 3 + 1) : i * 3 + 1;
    const i2 = index ? index.getX(i * 3 + 2) : i * 3 + 2;

    v0.fromBufferAttribute(posAttr, i0).applyMatrix4(mesh.matrixWorld);
    v1.fromBufferAttribute(posAttr, i1).applyMatrix4(mesh.matrixWorld);
    v2.fromBufferAttribute(posAttr, i2).applyMatrix4(mesh.matrixWorld);

    worldVertsOut.push([v0.x, v0.y, v0.z], [v1.x, v1.y, v1.z], [v2.x, v2.y, v2.z]);

    bxc.crossVectors(v1, v2);
    signedVolume += v0.dot(bxc) / 6;

    e1.subVectors(v1, v0);
    e2.subVectors(v2, v0);
    fn.crossVectors(e1, e2);
    const fnLenSq = fn.lengthSq();
    if (fnLenSq < 1e-18 || !nrmAttr) continue;
    fn.divideScalar(Math.sqrt(fnLenSq));

    n0.fromBufferAttribute(nrmAttr, i0).applyMatrix3(normalMatrix);
    n1.fromBufferAttribute(nrmAttr, i1).applyMatrix3(normalMatrix);
    n2.fromBufferAttribute(nrmAttr, i2).applyMatrix3(normalMatrix);
    nAvg.copy(n0).add(n1).add(n2);
    if (nAvg.lengthSq() > 1e-16) {
      nAvg.normalize();
      const d = fn.dot(nAvg);
      if (d < -1e-4) {
        invertedNormals += 1;
        if (invertedSamples.length < 10) {
          invertedSamples.push({
            center: [
              Number(((v0.x + v1.x + v2.x) / 3).toFixed(4)),
              Number(((v0.y + v1.y + v2.y) / 3).toFixed(4)),
              Number(((v0.z + v1.z + v2.z) / 3).toFixed(4)),
            ],
            dot: Number(d.toFixed(4)),
          });
        }
      }
    }
  }

  return { triangles: triCount, signedVolume, invertedNormals, invertedSamples };
}

function checkSpatialSymmetry(
  verts: Vec3Tuple[],
  tolerance: number,
): { errorCount: number; maxError: number } {
  const cell = Math.max(tolerance * 4, 0.002);
  const invCell = 1 / cell;
  const grid = new Map<string, Vec3Tuple[]>();

  const keyFor = (ix: number, iy: number, iz: number): string => `${ix},${iy},${iz}`;

  // Deduplicate vertices approximately for fast spatial lookup
  const uniqueVerts: Vec3Tuple[] = [];
  const seen = new Set<string>();
  for (const v of verts) {
    const sk = `${Math.round(v[0] * 1e4)},${Math.round(v[1] * 1e4)},${Math.round(v[2] * 1e4)}`;
    if (seen.has(sk)) continue;
    seen.add(sk);
    uniqueVerts.push(v);

    const ix = Math.floor(v[0] * invCell);
    const iy = Math.floor(v[1] * invCell);
    const iz = Math.floor(v[2] * invCell);
    const gk = keyFor(ix, iy, iz);
    let bucket = grid.get(gk);
    if (!bucket) {
      bucket = [];
      grid.set(gk, bucket);
    }
    bucket.push(v);
  }

  const tolSq = tolerance * tolerance;
  let errorCount = 0;
  let maxError = 0;

  for (const v of uniqueVerts) {
    if (Math.abs(v[0]) <= tolerance) {
      continue;
    }
    const tx = -v[0];
    const ty = v[1];
    const tz = v[2];
    const ix = Math.floor(tx * invCell);
    const iy = Math.floor(ty * invCell);
    const iz = Math.floor(tz * invCell);

    let bestDistSq = Infinity;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const bucket = grid.get(keyFor(ix + dx, iy + dy, iz + dz));
          if (!bucket) continue;
          for (const o of bucket) {
            const ox = o[0] - tx;
            const oy = o[1] - ty;
            const oz = o[2] - tz;
            const dSq = ox * ox + oy * oy + oz * oz;
            if (dSq < bestDistSq) bestDistSq = dSq;
          }
        }
      }
    }

    const dist = Math.sqrt(bestDistSq);
    if (dist > maxError) maxError = dist;
    if (bestDistSq > tolSq) errorCount += 1;
  }

  return { errorCount, maxError };
}

/**
 * Audits a live Object3D or GLTFLoader-reloaded GLB scene against AGENTS.md v2.1 rules.
 */
export function auditObject3D(
  root: THREE.Object3D,
  options: AuditOptions = {},
): GlbAuditResult {
  const headNodeName = options.headNodeName ?? 'HeadGroup';
  const maxHeadTriangles = options.maxHeadTriangles ?? 4000;
  const requiredHeadParts = options.requiredHeadParts ?? DEFAULT_REQUIRED_HEAD_PARTS;
  const symmetryTolerance = options.symmetryTolerance ?? 2.5e-4;

  root.updateMatrixWorld(true);

  const negativeScaleNodes: string[] = [];
  let negativeDeterminantCount = 0;
  const materialSet = new Set<THREE.Material>();

  root.traverse((obj) => {
    if (obj.scale.x <= 0 || obj.scale.y <= 0 || obj.scale.z <= 0) {
      negativeScaleNodes.push(obj.name || obj.type);
    }
    if (obj.matrixWorld.determinant() <= 0) {
      negativeDeterminantCount += 1;
    }
    if (obj instanceof THREE.Mesh) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m) materialSet.add(m);
      }
    }
  });

  const materialNames: string[] = [];
  const materialNamingErrors: string[] = [];
  let clayMaterialCount = 0;

  for (const mat of materialSet) {
    const name = mat.name || '(unnamed)';
    materialNames.push(name);
    if (name.includes('viewer_clay_')) {
      clayMaterialCount += 1;
    }
    if (!/^(armor_|weapon_|cape_)/.test(name)) {
      materialNamingErrors.push(name);
    }
  }

  const box = new THREE.Box3().setFromObject(root);
  const minY = box.isEmpty() ? 0 : box.min.y;
  const maxY = box.isEmpty() ? 0 : box.max.y;
  const size: Vec3Tuple = box.isEmpty()
    ? [0, 0, 0]
    : [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z];

  const headNode = root.getObjectByName(headNodeName);
  const headMissingParts: string[] = [];
  const headPartAudits: HeadPartAudit[] = [];
  const allHeadWorldVerts: Vec3Tuple[] = [];
  let headTriangleCount = 0;
  let invertedNormalTriangles = 0;

  if (headNode) {
    const normalMatrix = new THREE.Matrix3();

    // Count all triangles under HeadGroup regardless of multi-material grouping
    headNode.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        headTriangleCount += getMeshTriangleCount(obj.geometry);
      }
    });

    for (const partName of requiredHeadParts) {
      const partObj = headNode.getObjectByName(partName);
      if (!partObj) {
        headMissingParts.push(partName);
        continue;
      }

      let partTris = 0;
      let partVol = 0;
      let partInv = 0;
      const partInvSamples: Array<{ center: Vec3Tuple; dot: number }> = [];

      partObj.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        normalMatrix.getNormalMatrix(obj.matrixWorld);
        const res = accumulateMeshAudit(obj, normalMatrix, allHeadWorldVerts);
        partTris += res.triangles;
        partVol += res.signedVolume;
        partInv += res.invertedNormals;
        for (const s of res.invertedSamples) {
          if (partInvSamples.length < 10) partInvSamples.push(s);
        }
      });

      headPartAudits.push({
        name: partName,
        triangles: partTris,
        signedVolume: partVol,
        invertedNormalTriangles: partInv,
        ...(partInvSamples.length > 0 ? { invertedSamples: partInvSamples } : {}),
      });
      invertedNormalTriangles += partInv;
    }

    // Check any remaining meshes directly under HeadGroup not in requiredHeadParts
    headNode.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      let curr: THREE.Object3D | null = obj;
      let covered = false;
      while (curr && curr !== headNode) {
        if (requiredHeadParts.includes(curr.name)) {
          covered = true;
          break;
        }
        curr = curr.parent;
      }
      if (!covered) {
        normalMatrix.getNormalMatrix(obj.matrixWorld);
        const res = accumulateMeshAudit(obj, normalMatrix, allHeadWorldVerts);
        headPartAudits.push({
          name: obj.name || '(unnamed_mesh)',
          triangles: res.triangles,
          signedVolume: res.signedVolume,
          invertedNormalTriangles: res.invertedNormals,
        });
        invertedNormalTriangles += res.invertedNormals;
      }
    });
  } else {
    headMissingParts.push(...requiredHeadParts);
  }

  const sym = headNode
    ? checkSpatialSymmetry(allHeadWorldVerts, symmetryTolerance)
    : { errorCount: 1, maxError: Infinity };

  const allPositiveVol = headPartAudits.every((p) => p.signedVolume > 0);
  const passed =
    Math.abs(minY) < 0.0005 &&
    Math.abs(maxY - 2.0) < 0.0005 &&
    negativeScaleNodes.length === 0 &&
    negativeDeterminantCount === 0 &&
    materialNamingErrors.length === 0 &&
    clayMaterialCount === 0 &&
    headNode !== undefined &&
    headMissingParts.length === 0 &&
    headTriangleCount <= maxHeadTriangles &&
    invertedNormalTriangles === 0 &&
    allPositiveVol &&
    sym.errorCount === 0;

  return {
    minY,
    maxY,
    size,
    negativeScaleCount: negativeScaleNodes.length,
    negativeScaleNodes,
    negativeDeterminantCount,
    materialNames,
    materialNamingErrors,
    clayMaterialCount,
    headFound: headNode !== undefined,
    headTriangleCount,
    maxHeadTriangles,
    headRequiredParts: requiredHeadParts,
    headMissingParts,
    headPartAudits,
    invertedNormalTriangles,
    headSymmetryErrors: sym.errorCount,
    headMaxSymmetryError: sym.maxError,
    passed,
  };
}
