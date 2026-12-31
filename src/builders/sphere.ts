import * as THREE from 'three';

export interface SphereBuilderOptions {
  radius?: number;
  widthSegments?: number;
  heightSegments?: number;
  color?: number;
  roughness?: number;
  metalness?: number;
}

const DEFAULT_OPTIONS: Required<SphereBuilderOptions> = {
  radius: 0.5,
  widthSegments: 32,
  heightSegments: 24,
  color: 0xd8dee9,
  roughness: 0.42,
  metalness: 0.15,
};

/**
 * 初期表示・GLB出力用の最小UV球モデルを生成する。
 * ジオメトリの頂点自体を radius 分だけ +Y 方向へ平行移動し、
 * ビューワ上でも GLB 内でも足元が y=0 に接地する状態にする。
 */
export function buildSphereModel(options: SphereBuilderOptions = {}): THREE.Group {
  const opts: Required<SphereBuilderOptions> = {
    ...DEFAULT_OPTIONS,
    ...options,
  };

  const geometry = new THREE.SphereGeometry(
    opts.radius,
    opts.widthSegments,
    opts.heightSegments,
  );
  geometry.translate(0, opts.radius, 0);

  const material = new THREE.MeshStandardMaterial({
    name: 'SpherePBRMaterial',
    color: opts.color,
    roughness: opts.roughness,
    metalness: opts.metalness,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'UVSphereMesh';
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const root = new THREE.Group();
  root.name = 'SphereRoot';
  root.userData = {
    exportFileName: 'sphere.glb',
    sourceKind: 'sphere',
  };
  root.add(mesh);

  return root;
}
