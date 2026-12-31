import * as THREE from 'three';

export interface MeshInfo {
  name: string;
  parentName: string;
  geometryType: string;
  vertices: number;
  triangles: number;
  materialNames: string[];
}

export interface MaterialInfo {
  name: string;
  type: string;
  colorHex: string | null;
  roughness: number | null;
  metalness: number | null;
}

export interface ModelBoundsInfo {
  hasGeometry: boolean;
  minY: number;
  maxY: number;
  size: [number, number, number];
}

export interface ModelInspection {
  rootName: string;
  nodeCount: number;
  meshes: MeshInfo[];
  materials: MaterialInfo[];
  bounds: ModelBoundsInfo;
}

function getTriangleCount(geometry: THREE.BufferGeometry): number {
  if (geometry.index) {
    return Math.floor(geometry.index.count / 3);
  }
  const position = geometry.getAttribute('position');
  return position ? Math.floor(position.count / 3) : 0;
}

function extractMaterialInfo(material: THREE.Material, fallbackIndex: number): MaterialInfo {
  const stdLike = material as THREE.MeshStandardMaterial;
  const colorHex =
    stdLike.color instanceof THREE.Color ? `#${stdLike.color.getHexString()}` : null;
  const roughness = typeof stdLike.roughness === 'number' ? stdLike.roughness : null;
  const metalness = typeof stdLike.metalness === 'number' ? stdLike.metalness : null;

  return {
    name: material.name || `Material_${fallbackIndex + 1}`,
    type: material.type,
    colorHex,
    roughness,
    metalness,
  };
}

/**
 * モデル内のノード数・メッシュ一覧・ユニークマテリアル一覧・バウンディング情報を抽出する。
 */
export function inspectModel(root: THREE.Object3D): ModelInspection {
  root.updateMatrixWorld(true);

  let nodeCount = 0;
  const meshes: MeshInfo[] = [];
  const materialMap = new Map<THREE.Material, MaterialInfo>();

  root.traverse((obj) => {
    nodeCount += 1;
    if (!(obj instanceof THREE.Mesh)) return;

    const geometry = obj.geometry;
    const positionAttr = geometry.getAttribute('position');
    const vertices = positionAttr ? positionAttr.count : 0;
    const triangles = getTriangleCount(geometry);

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const materialNames: string[] = [];

    for (const mat of mats) {
      if (!mat) continue;
      let info = materialMap.get(mat);
      if (!info) {
        info = extractMaterialInfo(mat, materialMap.size);
        materialMap.set(mat, info);
      }
      materialNames.push(info.name);
    }

    meshes.push({
      name: obj.name || `Mesh_${meshes.length + 1}`,
      parentName: obj.parent?.name || '-',
      geometryType: geometry.type,
      vertices,
      triangles,
      materialNames,
    });
  });

  const box = new THREE.Box3().setFromObject(root);
  const bounds: ModelBoundsInfo = box.isEmpty()
    ? {
        hasGeometry: false,
        minY: 0,
        maxY: 0,
        size: [0, 0, 0],
      }
    : {
        hasGeometry: true,
        minY: box.min.y,
        maxY: box.max.y,
        size: [
          box.max.x - box.min.x,
          box.max.y - box.min.y,
          box.max.z - box.min.z,
        ],
      };

  return {
    rootName: root.name || 'Root',
    nodeCount,
    meshes,
    materials: Array.from(materialMap.values()),
    bounds,
  };
}

/**
 * モデル配下のすべてのマテリアルに対して wireframe 表示を切り替える。
 */
export function setWireframeOnObject(root: THREE.Object3D, enabled: boolean): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of materials) {
      if (mat && 'wireframe' in mat && typeof mat.wireframe === 'boolean') {
        mat.wireframe = enabled;
      }
    }
  });
}

function disposeMaterial(material: THREE.Material): void {
  const record = material as unknown as Record<string, unknown>;
  for (const value of Object.values(record)) {
    if (value instanceof THREE.Texture) {
      value.dispose();
    }
  }
  material.dispose();
}

/**
 * モバイルGPUのメモリリークを防ぐため、ジオメトリ・マテリアル・テクスチャを解放する。
 */
export function disposeObject3D(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.geometry) {
      geometries.add(obj.geometry);
    }
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (mat) materials.add(mat);
    }
  });

  for (const geometry of geometries) {
    geometry.dispose();
  }
  for (const material of materials) {
    disposeMaterial(material);
  }
}
