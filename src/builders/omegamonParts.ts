import * as THREE from 'three';

export type OmegamonPartKey = 'head' | 'torso' | 'leftWeapon' | 'rightWeapon' | 'cape';

export interface OmegamonPartSpec {
  key: OmegamonPartKey;
  nodeName: string;
  label: string;
  anchor: [number, number, number];
}

export interface OmegamonPartsRig {
  root: THREE.Group;
  parts: Record<OmegamonPartKey, THREE.Group>;
}

export interface OmegamonStubOptions {
  includePlaceholders?: boolean;
}

export const OMEGAMON_PART_SPECS: Record<OmegamonPartKey, OmegamonPartSpec> = {
  head: {
    key: 'head',
    nodeName: 'HeadGroup',
    label: '頭部',
    anchor: [0, 1.56, 0],
  },
  torso: {
    key: 'torso',
    nodeName: 'TorsoGroup',
    label: '胴体',
    anchor: [0, 1.05, 0],
  },
  leftWeapon: {
    key: 'leftWeapon',
    nodeName: 'LeftWeaponGroup',
    label: '左武装',
    anchor: [0.52, 1.12, 0.06],
  },
  rightWeapon: {
    key: 'rightWeapon',
    nodeName: 'RightWeaponGroup',
    label: '右武装',
    anchor: [-0.52, 1.12, 0.06],
  },
  cape: {
    key: 'cape',
    nodeName: 'CapeGroup',
    label: 'マント',
    anchor: [0, 1.38, -0.22],
  },
};

function createPartGroup(spec: OmegamonPartSpec): THREE.Group {
  const group = new THREE.Group();
  group.name = spec.nodeName;
  group.position.set(spec.anchor[0], spec.anchor[1], spec.anchor[2]);
  group.userData = {
    partKey: spec.key,
    label: spec.label,
    isStub: true,
  };
  return group;
}

function attachPlaceholderMesh(
  group: THREE.Group,
  meshName: string,
  geometry: THREE.BufferGeometry,
  materialName: string,
  color: number,
  roughness: number,
  metalness: number,
  offset: [number, number, number] = [0, 0, 0],
): void {
  const material = new THREE.MeshStandardMaterial({
    name: materialName,
    color,
    roughness,
    metalness,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = meshName;
  mesh.position.set(offset[0], offset[1], offset[2]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
}

/**
 * 頭部ノードの拡張用スタブを生成する。
 */
export function createHeadGroup(includePlaceholder = false): THREE.Group {
  const group = createPartGroup(OMEGAMON_PART_SPECS.head);
  if (includePlaceholder) {
    attachPlaceholderMesh(
      group,
      'HeadPlaceholderMesh',
      new THREE.BoxGeometry(0.28, 0.3, 0.28),
      'HeadStubMaterial',
      0xe5e9f0,
      0.38,
      0.22,
    );
  }
  return group;
}

/**
 * 胴体ノードの拡張用スタブを生成する。
 */
export function createTorsoGroup(includePlaceholder = false): THREE.Group {
  const group = createPartGroup(OMEGAMON_PART_SPECS.torso);
  if (includePlaceholder) {
    attachPlaceholderMesh(
      group,
      'TorsoPlaceholderMesh',
      new THREE.CylinderGeometry(0.26, 0.2, 0.68, 12),
      'TorsoStubMaterial',
      0xd8dee9,
      0.42,
      0.25,
    );
    // 接地確認用の簡易ベースを足元 y=0 に揃える
    attachPlaceholderMesh(
      group,
      'BaseAnchorPlaceholderMesh',
      new THREE.CylinderGeometry(0.32, 0.36, 0.08, 16),
      'BaseAnchorStubMaterial',
      0x4c566a,
      0.65,
      0.1,
      [0, -1.01, 0],
    );
  }
  return group;
}

/**
 * 左武装ノードの拡張用スタブを生成する。
 */
export function createLeftWeaponGroup(includePlaceholder = false): THREE.Group {
  const group = createPartGroup(OMEGAMON_PART_SPECS.leftWeapon);
  if (includePlaceholder) {
    attachPlaceholderMesh(
      group,
      'LeftWeaponPlaceholderMesh',
      new THREE.BoxGeometry(0.24, 0.26, 0.72),
      'LeftWeaponStubMaterial',
      0xc7cedb,
      0.34,
      0.55,
      [0, 0, 0.2],
    );
  }
  return group;
}

/**
 * 右武装ノードの拡張用スタブを生成する。
 */
export function createRightWeaponGroup(includePlaceholder = false): THREE.Group {
  const group = createPartGroup(OMEGAMON_PART_SPECS.rightWeapon);
  if (includePlaceholder) {
    attachPlaceholderMesh(
      group,
      'RightWeaponPlaceholderMesh',
      new THREE.CylinderGeometry(0.11, 0.13, 0.68, 12).rotateX(Math.PI / 2),
      'RightWeaponStubMaterial',
      0xb8c2d4,
      0.32,
      0.6,
      [0, 0, 0.18],
    );
  }
  return group;
}

/**
 * マントノードの拡張用スタブを生成する。
 */
export function createCapeGroup(includePlaceholder = false): THREE.Group {
  const group = createPartGroup(OMEGAMON_PART_SPECS.cape);
  if (includePlaceholder) {
    const geometry = new THREE.BoxGeometry(0.68, 1.18, 0.05);
    attachPlaceholderMesh(
      group,
      'CapePlaceholderMesh',
      geometry,
      'CapeStubMaterial',
      0x8b3a3a,
      0.82,
      0.04,
      [0, -0.58, -0.04],
    );
  }
  return group;
}

/**
 * 将来のオメガモンパーツ分割を見据えた Group/Node 階層スタブを組み立てる。
 * 初期表示では未有効とし、切替操作でプレースホルダ表示を有効化する。
 */
export function buildOmegamonPartsStub(
  options: OmegamonStubOptions = {},
): OmegamonPartsRig {
  const includePlaceholders = options.includePlaceholders ?? false;

  const root = new THREE.Group();
  root.name = 'OmegamonRoot';
  root.userData = {
    exportFileName: 'omegamon-stub.glb',
    sourceKind: 'omegamon-stub',
  };

  const parts: Record<OmegamonPartKey, THREE.Group> = {
    head: createHeadGroup(includePlaceholders),
    torso: createTorsoGroup(includePlaceholders),
    leftWeapon: createLeftWeaponGroup(includePlaceholders),
    rightWeapon: createRightWeaponGroup(includePlaceholders),
    cape: createCapeGroup(includePlaceholders),
  };

  root.add(parts.torso, parts.head, parts.leftWeapon, parts.rightWeapon, parts.cape);

  return { root, parts };
}
