import * as THREE from 'three';
import { buildOmegamonHead } from './omegamonHead';

export const OMEGAMON_DIMS = {
  totalHeight: 2.0,
  head: {
    hornCenterTipY: 2.0,
    hornSideTipY: 1.95,
    hornSideSpanX: 0.3,
    topY: 1.84,
    eyeY: 1.77,
    chinY: 1.68,
    width: 0.18,
    depth: 0.24,
  },
  neck: { y: 1.64, radius: 0.055, height: 0.08 },
  torso: {
    shoulderY: 1.58,
    chestY: 1.44,
    chestWidth: 0.42,
    chestDepth: 0.28,
    jewelRadius: 0.035,
    waistY: 1.28,
    waistRadius: 0.07,
    pelvisY: 1.16,
    pelvisWidth: 0.3,
    pelvisDepth: 0.18,
    crotchY: 1.04,
  },
  legs: {
    thighY: 0.9,
    thighWidth: 0.15,
    thighDepth: 0.17,
    kneeY: 0.68,
    kneeSpanX: 0.24,
    shinY: 0.45,
    ankleY: 0.15,
    footWidth: 0.2,
    footDepth: 0.34,
    footSpanX: 0.4,
    footOffsetZ: 0.07,
  },
  arms: {
    shoulderPivotX: 0.28,
    shoulderPivotY: 1.56,
    shoulderRadius: 0.09,
    upperArmLength: 0.26,
    upperArmRadius: 0.04,
    elbowY: 1.28,
    elbowRadius: 0.06,
    garuruHead: { length: 0.42, width: 0.18, depth: 0.24 },
    garuruBarrel: { length: 0.26, radius: 0.07 },
    greyHead: { length: 0.4, width: 0.2, depth: 0.24 },
    greyBlade: { length: 0.78, width: 0.14, thickness: 0.03 },
  },
  cape: {
    anchorY: 1.56,
    anchorZ: -0.14,
    topWidth: 0.4,
    hemY: 0.12,
  },
} as const;

export type OmegamonDims = typeof OMEGAMON_DIMS;

export type OmegamonPartKey =
  | 'head'
  | 'torso'
  | 'legs'
  | 'leftWeapon'
  | 'rightWeapon'
  | 'cape';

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
    anchor: [0, OMEGAMON_DIMS.neck.y, 0],
  },
  torso: {
    key: 'torso',
    nodeName: 'TorsoGroup',
    label: '胴体',
    anchor: [0, OMEGAMON_DIMS.torso.pelvisY, 0],
  },
  legs: {
    key: 'legs',
    nodeName: 'LegsGroup',
    label: '脚部',
    anchor: [0, 0, 0],
  },
  leftWeapon: {
    key: 'leftWeapon',
    nodeName: 'LeftWeaponGroup',
    label: '左武装 (グレイソード)',
    anchor: [OMEGAMON_DIMS.arms.shoulderPivotX, OMEGAMON_DIMS.arms.shoulderPivotY, 0],
  },
  rightWeapon: {
    key: 'rightWeapon',
    nodeName: 'RightWeaponGroup',
    label: '右武装 (ガルルキャノン)',
    anchor: [-OMEGAMON_DIMS.arms.shoulderPivotX, OMEGAMON_DIMS.arms.shoulderPivotY, 0],
  },
  cape: {
    key: 'cape',
    nodeName: 'CapeGroup',
    label: 'マント',
    anchor: [0, OMEGAMON_DIMS.cape.anchorY, OMEGAMON_DIMS.cape.anchorZ],
  },
};

/**
 * GaleFang 互換の共有マテリアルパレット（armor_* / cape_* プレフィックスで envMapIntensity 分離に整合）。
 */
export interface OmegamonMaterialPalette {
  armor_white: THREE.MeshStandardMaterial;
  armor_blue: THREE.MeshStandardMaterial;
  armor_gold: THREE.MeshStandardMaterial;
  armor_black_tape: THREE.MeshStandardMaterial;
  armor_eye_dark: THREE.MeshStandardMaterial;
  armor_eye_ball: THREE.MeshStandardMaterial;
  armor_orange: THREE.MeshStandardMaterial;
  armor_gunmetal: THREE.MeshStandardMaterial;
  armor_silver: THREE.MeshStandardMaterial;
  armor_jewel: THREE.MeshStandardMaterial;
  cape_white: THREE.MeshStandardMaterial;
  cape_red: THREE.MeshStandardMaterial;
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);

export function createOmegamonMaterials(): OmegamonMaterialPalette {
  return {
    armor_white: new THREE.MeshStandardMaterial({
      name: 'armor_white',
      color: 0xf2f5fa,
      roughness: 0.26,
      metalness: 0.16,
      envMapIntensity: 0.95,
    }),
    armor_blue: new THREE.MeshStandardMaterial({
      name: 'armor_blue',
      color: 0x1d5fd6,
      roughness: 0.30,
      metalness: 0.45,
      envMapIntensity: 0.95,
    }),
    armor_gold: new THREE.MeshStandardMaterial({
      name: 'armor_gold',
      color: 0xe6ae24,
      roughness: 0.20,
      metalness: 0.85,
      envMapIntensity: 1.65,
    }),
    armor_black_tape: new THREE.MeshStandardMaterial({
      name: 'armor_black_tape',
      color: 0x1e232d,
      roughness: 0.78,
      metalness: 0.06,
      envMapIntensity: 0.20,
    }),
    armor_eye_dark: new THREE.MeshStandardMaterial({
      name: 'armor_eye_dark',
      color: 0x090b10,
      roughness: 0.95,
      metalness: 0.0,
      envMapIntensity: 0.05,
    }),
    armor_eye_ball: new THREE.MeshStandardMaterial({
      name: 'armor_eye_ball',
      color: 0xffffff,
      roughness: 0.12,
      metalness: 0.04,
      envMapIntensity: 1.35,
    }),
    armor_orange: new THREE.MeshStandardMaterial({
      name: 'armor_orange',
      color: 0xe67e22,
      roughness: 0.34,
      metalness: 0.38,
      envMapIntensity: 0.95,
    }),
    armor_gunmetal: new THREE.MeshStandardMaterial({
      name: 'armor_gunmetal',
      color: 0x6b7a90,
      roughness: 0.26,
      metalness: 0.82,
      envMapIntensity: 1.65,
    }),
    armor_silver: new THREE.MeshStandardMaterial({
      name: 'armor_silver',
      color: 0xd4dce8,
      roughness: 0.20,
      metalness: 0.88,
      envMapIntensity: 1.65,
    }),
    armor_jewel: new THREE.MeshStandardMaterial({
      name: 'armor_jewel',
      color: 0x29b6f6,
      roughness: 0.16,
      metalness: 0.25,
      envMapIntensity: 1.4,
    }),
    cape_white: new THREE.MeshStandardMaterial({
      name: 'cape_white',
      color: 0xeef1f6,
      roughness: 0.76,
      metalness: 0.04,
      envMapIntensity: 0.22,
    }),
    cape_red: new THREE.MeshStandardMaterial({
      name: 'cape_red',
      color: 0xb92b2b,
      roughness: 0.80,
      metalness: 0.04,
      envMapIntensity: 0.22,
    }),
  };
}

function createPartGroup(spec: OmegamonPartSpec): THREE.Group {
  const group = new THREE.Group();
  group.name = spec.nodeName;
  group.position.set(spec.anchor[0], spec.anchor[1], spec.anchor[2]);
  group.userData = {
    partKey: spec.key,
    label: spec.label,
    isBlockout: true,
  };
  return group;
}

function addMesh(
  parent: THREE.Object3D,
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  position: [number, number, number] = [0, 0, 0],
  rotation: [number, number, number] = [0, 0, 0],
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

function createOrientedCylinder(
  name: string,
  from: THREE.Vector3,
  to: THREE.Vector3,
  radiusTop: number,
  radiusBottom: number,
  radialSegments: number,
  material: THREE.Material,
  scaleXZ: [number, number] = [1, 1],
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(to, from);
  const length = Math.max(dir.length(), 0.001);
  const geometry = new THREE.CylinderGeometry(
    radiusTop,
    radiusBottom,
    length,
    radialSegments,
  );
  if (scaleXZ[0] !== 1 || scaleXZ[1] !== 1) {
    geometry.scale(scaleXZ[0], 1, scaleXZ[1]);
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.position.copy(from).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(UP_AXIS, dir.normalize());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createOrientedCone(
  name: string,
  base: THREE.Vector3,
  tip: THREE.Vector3,
  radius: number,
  radialSegments: number,
  material: THREE.Material,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(tip, base);
  const length = Math.max(dir.length(), 0.001);
  const geometry = new THREE.ConeGeometry(radius, length, radialSegments);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.position.copy(base).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(UP_AXIS, dir.normalize());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * 頭部・首元を buildOmegamonHead で構築する（本造形 第2段-1）。
 */
export function createHeadGroup(
  includeBlockout = false,
  palette?: OmegamonMaterialPalette,
): THREE.Group {
  if (!includeBlockout) {
    return createPartGroup(OMEGAMON_PART_SPECS.head);
  }
  const mats = palette ?? createOmegamonMaterials();
  return buildOmegamonHead(OMEGAMON_DIMS, mats);
}

/**
 * 胸部・宝玉・ウエスト・骨盤・股関節の比率確認用ブロックを構築する。
 */
export function createTorsoGroup(
  includeBlockout = false,
  palette?: OmegamonMaterialPalette,
): THREE.Group {
  const group = createPartGroup(OMEGAMON_PART_SPECS.torso);
  if (!includeBlockout) return group;

  const mats = palette ?? createOmegamonMaterials();
  const { torso } = OMEGAMON_DIMS;
  const anchorY = torso.pelvisY;

  // 襟元（胸部と首元テープを隙間なく接続）
  addMesh(
    group,
    'TorsoCollarMesh',
    new THREE.CylinderGeometry(0.082, 0.13, 0.06, 12),
    mats.armor_white,
    [0, 1.59 - anchorY, 0],
  );

  // 上胸装甲（worldY = 1.36..1.58）
  const upperChestHeight = 0.22;
  addMesh(
    group,
    'TorsoChestUpperMesh',
    new THREE.BoxGeometry(torso.chestWidth, upperChestHeight, torso.chestDepth),
    mats.armor_white,
    [0, torso.shoulderY - upperChestHeight * 0.5 - anchorY, 0],
  );

  // 下胸テーパー装甲
  addMesh(
    group,
    'TorsoChestLowerMesh',
    new THREE.BoxGeometry(torso.chestWidth * 0.68, 0.1, torso.chestDepth * 0.76),
    mats.armor_white,
    [0, 1.34 - anchorY, 0],
  );

  // 胸中央の紋章台座＆宝玉（+Z前方, worldY = chestY = 1.44）
  addMesh(
    group,
    'TorsoChestCrestMesh',
    new THREE.BoxGeometry(0.14, 0.12, 0.02),
    mats.armor_gold,
    [0, torso.chestY - anchorY, torso.chestDepth * 0.5 + 0.002],
  );
  addMesh(
    group,
    'TorsoChestJewelMesh',
    new THREE.SphereGeometry(torso.jewelRadius, 16, 12),
    mats.armor_jewel,
    [0, torso.chestY - anchorY, torso.chestDepth * 0.5 + 0.012],
  );

  // くびれウエスト（フレーム）
  addMesh(
    group,
    'TorsoWaistMesh',
    new THREE.CylinderGeometry(torso.waistRadius * 1.05, torso.waistRadius, 0.2, 14),
    mats.armor_black_tape,
    [0, torso.waistY - anchorY, 0],
  );

  // 骨盤ブロック＆ベルトアクセント
  addMesh(
    group,
    'TorsoPelvisMesh',
    new THREE.BoxGeometry(torso.pelvisWidth, 0.11, torso.pelvisDepth),
    mats.armor_white,
    [0, 0, 0],
  );
  addMesh(
    group,
    'TorsoBeltAccentMesh',
    new THREE.BoxGeometry(torso.pelvisWidth + 0.01, 0.032, torso.pelvisDepth + 0.01),
    mats.armor_gold,
    [0, 0.042, 0],
  );

  // 股間ブロック（下端 worldY = crotchY = 1.04）
  const crotchHeight = torso.pelvisY - torso.crotchY + 0.02;
  addMesh(
    group,
    'TorsoCrotchMesh',
    new THREE.BoxGeometry(0.11, crotchHeight, torso.pelvisDepth * 0.9),
    mats.armor_white,
    [0, torso.crotchY + crotchHeight * 0.5 - anchorY, 0],
  );

  // 左右股関節球
  addMesh(
    group,
    'LeftHipJointMesh',
    new THREE.SphereGeometry(0.058, 12, 10),
    mats.armor_black_tape,
    [0.105, torso.crotchY + 0.04 - anchorY, 0],
  );
  addMesh(
    group,
    'RightHipJointMesh',
    new THREE.SphereGeometry(0.058, 12, 10),
    mats.armor_black_tape,
    [-0.105, torso.crotchY + 0.04 - anchorY, 0],
  );

  return group;
}

/**
 * 太もも・膝・すね・足首・足平（足底 y=0.000）の比率確認用ブロックを構築する。
 */
export function createLegsGroup(
  includeBlockout = false,
  palette?: OmegamonMaterialPalette,
): THREE.Group {
  const group = createPartGroup(OMEGAMON_PART_SPECS.legs);
  if (!includeBlockout) return group;

  const mats = palette ?? createOmegamonMaterials();
  const { legs } = OMEGAMON_DIMS;
  const kneeHalfX = legs.kneeSpanX * 0.5;
  const footHalfX = legs.footSpanX * 0.5;
  const soleHeight = 0.04;
  const footUpperHeight = legs.ankleY - soleHeight;

  const sides: Array<{ prefix: string; sign: 1 | -1 }> = [
    { prefix: 'Left', sign: 1 },
    { prefix: 'Right', sign: -1 },
  ];

  for (const { prefix, sign } of sides) {
    // 太もも
    addMesh(
      group,
      `${prefix}ThighMesh`,
      new THREE.BoxGeometry(legs.thighWidth, 0.38, legs.thighDepth),
      mats.armor_white,
      [sign * 0.112, legs.thighY, 0.005],
      [0, 0, sign * 0.035],
    );

    // 膝関節＆膝当て
    const kneePos = new THREE.Vector3(sign * kneeHalfX, legs.kneeY, 0.01);
    addMesh(
      group,
      `${prefix}KneeJointMesh`,
      new THREE.SphereGeometry(0.068, 12, 10),
      mats.armor_black_tape,
      [kneePos.x, kneePos.y, kneePos.z],
    );
    addMesh(
      group,
      `${prefix}KneeGuardMesh`,
      new THREE.BoxGeometry(0.11, 0.12, 0.06),
      mats.armor_white,
      [kneePos.x, kneePos.y + 0.01, 0.075],
    );

    // すね（膝から足首へ向けて自然に八の字へ開く）
    const anklePos = new THREE.Vector3(sign * footHalfX, legs.ankleY, 0.02);
    group.add(
      createOrientedCylinder(
        `${prefix}ShinMesh`,
        anklePos,
        kneePos,
        0.062,
        0.082,
        10,
        mats.armor_white,
        [0.95, 1.15],
      ),
    );
    const shinTiltZ = sign * Math.atan2(footHalfX - kneeHalfX, legs.kneeY - legs.ankleY);
    addMesh(
      group,
      `${prefix}ShinTrimMesh`,
      new THREE.BoxGeometry(0.036, 0.32, 0.03),
      mats.armor_blue,
      [sign * ((kneeHalfX + footHalfX) * 0.5), legs.shinY, 0.095],
      [0, 0, shinTiltZ],
    );

    // 足首関節
    addMesh(
      group,
      `${prefix}AnkleJointMesh`,
      new THREE.SphereGeometry(0.055, 10, 8),
      mats.armor_black_tape,
      [anklePos.x, anklePos.y, anklePos.z],
    );

    // 足底ソール（無回転で minY = 0.000 を厳密保証）
    addMesh(
      group,
      `${prefix}FootSoleMesh`,
      new THREE.BoxGeometry(legs.footWidth, soleHeight, legs.footDepth),
      mats.armor_black_tape,
      [sign * footHalfX, soleHeight * 0.5, legs.footOffsetZ],
    );

    // 足甲＆つま先（y >= 0.04）
    addMesh(
      group,
      `${prefix}FootUpperMesh`,
      new THREE.BoxGeometry(
        legs.footWidth * 0.96,
        footUpperHeight,
        legs.footDepth * 0.86,
      ),
      mats.armor_white,
      [sign * footHalfX, soleHeight + footUpperHeight * 0.5, legs.footOffsetZ - 0.015],
    );
    addMesh(
      group,
      `${prefix}FootToeMesh`,
      new THREE.BoxGeometry(legs.footWidth * 0.8, 0.065, 0.09),
      mats.armor_white,
      [sign * footHalfX, soleHeight + 0.0325, legs.footOffsetZ + legs.footDepth * 0.5 - 0.045],
    );
  }

  return group;
}

/**
 * 左腕（+X側）：金肩球体＋グレイソード（ウォーグレイモン側）を構築する。
 */
export function createLeftWeaponGroup(
  includeBlockout = false,
  palette?: OmegamonMaterialPalette,
): THREE.Group {
  const group = createPartGroup(OMEGAMON_PART_SPECS.leftWeapon);
  if (!includeBlockout) return group;

  const mats = palette ?? createOmegamonMaterials();
  const { arms } = OMEGAMON_DIMS;

  // 左肩球体（金）
  addMesh(
    group,
    'LeftShoulderSphereMesh',
    new THREE.SphereGeometry(arms.shoulderRadius, 20, 16),
    mats.armor_gold,
    [0, 0, 0],
  );

  // 上腕＆肘関節
  const elbowLocal = new THREE.Vector3(0.06, arms.elbowY - arms.shoulderPivotY, 0.01);
  group.add(
    createOrientedCylinder(
      'LeftUpperArmMesh',
      new THREE.Vector3(0, 0, 0),
      elbowLocal,
      arms.upperArmRadius,
      arms.upperArmRadius,
      12,
      mats.armor_black_tape,
    ),
  );
  addMesh(
    group,
    'LeftElbowMesh',
    new THREE.SphereGeometry(arms.elbowRadius, 14, 12),
    mats.armor_black_tape,
    [elbowLocal.x, elbowLocal.y, elbowLocal.z],
  );

  // 前腕ピボット（自然なAスタンス）
  const forearmPivot = new THREE.Group();
  forearmPivot.name = 'LeftForearmPivot';
  forearmPivot.position.copy(elbowLocal);
  forearmPivot.rotation.set(-0.08, 0, 0.14);
  group.add(forearmPivot);

  // ウォーグレイモン頭部（前腕ハウジング）
  addMesh(
    forearmPivot,
    'GreyHeadMesh',
    new THREE.BoxGeometry(arms.greyHead.width, arms.greyHead.length, arms.greyHead.depth),
    mats.armor_orange,
    [0, -arms.greyHead.length * 0.5, 0],
  );
  addMesh(
    forearmPivot,
    'GreyJawPlateMesh',
    new THREE.BoxGeometry(arms.greyHead.width * 0.85, 0.18, 0.1),
    mats.armor_white,
    [0, -arms.greyHead.length * 0.72, arms.greyHead.depth * 0.5 - 0.025],
  );
  forearmPivot.add(
    createOrientedCone(
      'GreyHornLeftMesh',
      new THREE.Vector3(0.075, -0.08, -0.08),
      new THREE.Vector3(0.14, 0.08, -0.16),
      0.028,
      8,
      mats.armor_gold,
    ),
  );
  forearmPivot.add(
    createOrientedCone(
      'GreyHornRightMesh',
      new THREE.Vector3(-0.075, -0.08, -0.08),
      new THREE.Vector3(-0.14, 0.08, -0.16),
      0.028,
      8,
      mats.armor_gold,
    ),
  );

  // グレイソード刀身（全長 arms.greyBlade.length = 0.78）
  const bladeGroup = new THREE.Group();
  bladeGroup.name = 'GreyBladeGroup';
  bladeGroup.position.set(0, -arms.greyHead.length, 0);
  bladeGroup.rotation.y = Math.PI / 6;
  forearmPivot.add(bladeGroup);

  const tipLength = 0.14;
  const bodyLength = arms.greyBlade.length - tipLength;
  addMesh(
    bladeGroup,
    'GreyBladeBodyMesh',
    new THREE.BoxGeometry(arms.greyBlade.thickness, bodyLength, arms.greyBlade.width),
    mats.armor_silver,
    [0, -bodyLength * 0.5, 0],
  );

  const tipGeom = new THREE.ConeGeometry(Math.SQRT1_2, tipLength, 4);
  tipGeom.rotateY(Math.PI / 4);
  tipGeom.rotateX(Math.PI);
  tipGeom.scale(arms.greyBlade.thickness, 1, arms.greyBlade.width);
  addMesh(
    bladeGroup,
    'GreyBladeTipMesh',
    tipGeom,
    mats.armor_silver,
    [0, -bodyLength - tipLength * 0.5, 0],
  );

  return group;
}

/**
 * 右腕（-X側）：青肩球体＋ガルルキャノン（メタルガルルモン側）を構築する。
 */
export function createRightWeaponGroup(
  includeBlockout = false,
  palette?: OmegamonMaterialPalette,
): THREE.Group {
  const group = createPartGroup(OMEGAMON_PART_SPECS.rightWeapon);
  if (!includeBlockout) return group;

  const mats = palette ?? createOmegamonMaterials();
  const { arms } = OMEGAMON_DIMS;

  // 右肩球体（青）
  addMesh(
    group,
    'RightShoulderSphereMesh',
    new THREE.SphereGeometry(arms.shoulderRadius, 20, 16),
    mats.armor_blue,
    [0, 0, 0],
  );

  // 上腕＆肘関節
  const elbowLocal = new THREE.Vector3(-0.06, arms.elbowY - arms.shoulderPivotY, 0.01);
  group.add(
    createOrientedCylinder(
      'RightUpperArmMesh',
      new THREE.Vector3(0, 0, 0),
      elbowLocal,
      arms.upperArmRadius,
      arms.upperArmRadius,
      12,
      mats.armor_black_tape,
    ),
  );
  addMesh(
    group,
    'RightElbowMesh',
    new THREE.SphereGeometry(arms.elbowRadius, 14, 12),
    mats.armor_black_tape,
    [elbowLocal.x, elbowLocal.y, elbowLocal.z],
  );

  // 前腕ピボット（自然なAスタンス）
  const forearmPivot = new THREE.Group();
  forearmPivot.name = 'RightForearmPivot';
  forearmPivot.position.copy(elbowLocal);
  forearmPivot.rotation.set(-0.08, 0, -0.14);
  group.add(forearmPivot);

  // メタルガルルモン頭部（前腕ハウジング）
  addMesh(
    forearmPivot,
    'GaruruHeadMesh',
    new THREE.BoxGeometry(
      arms.garuruHead.width,
      arms.garuruHead.length,
      arms.garuruHead.depth,
    ),
    mats.armor_blue,
    [0, -arms.garuruHead.length * 0.5, 0],
  );
  addMesh(
    forearmPivot,
    'GaruruJawPlateMesh',
    new THREE.BoxGeometry(arms.garuruHead.width * 0.84, 0.18, 0.1),
    mats.armor_white,
    [0, -arms.garuruHead.length * 0.72, arms.garuruHead.depth * 0.5 - 0.025],
  );
  addMesh(
    forearmPivot,
    'GaruruSnoutStripeMesh',
    new THREE.BoxGeometry(0.056, 0.24, 0.04),
    mats.armor_white,
    [0, -0.16, arms.garuruHead.depth * 0.5 + 0.002],
  );
  forearmPivot.add(
    createOrientedCone(
      'GaruruEarLeftMesh',
      new THREE.Vector3(0.065, -0.07, -0.08),
      new THREE.Vector3(0.11, 0.09, -0.15),
      0.025,
      8,
      mats.armor_blue,
    ),
  );
  forearmPivot.add(
    createOrientedCone(
      'GaruruEarRightMesh',
      new THREE.Vector3(-0.065, -0.07, -0.08),
      new THREE.Vector3(-0.11, 0.09, -0.15),
      0.025,
      8,
      mats.armor_blue,
    ),
  );

  // ガルルキャノン砲身
  const barrelCenterY = -arms.garuruHead.length - arms.garuruBarrel.length * 0.5 + 0.04;
  addMesh(
    forearmPivot,
    'GaruruBarrelMesh',
    new THREE.CylinderGeometry(
      arms.garuruBarrel.radius,
      arms.garuruBarrel.radius * 0.92,
      arms.garuruBarrel.length,
      16,
    ),
    mats.armor_gunmetal,
    [0, barrelCenterY, 0],
  );
  addMesh(
    forearmPivot,
    'GaruruMuzzleMesh',
    new THREE.CylinderGeometry(
      arms.garuruBarrel.radius * 0.78,
      arms.garuruBarrel.radius * 0.78,
      0.04,
      16,
    ),
    mats.armor_black_tape,
    [0, barrelCenterY - arms.garuruBarrel.length * 0.5 + 0.005, 0],
  );

  return group;
}

/**
 * 背面マント（外側白・内側赤・裾 worldY = 0.12）を構築する。
 */
export function createCapeGroup(
  includeBlockout = false,
  palette?: OmegamonMaterialPalette,
): THREE.Group {
  const group = createPartGroup(OMEGAMON_PART_SPECS.cape);
  if (!includeBlockout) return group;

  const mats = palette ?? createOmegamonMaterials();
  const { cape } = OMEGAMON_DIMS;

  const tiltX = 0.11;
  const capeLength = (cape.anchorY - cape.hemY) / Math.cos(tiltX);
  const topHalfW = cape.topWidth * 0.5;
  const hemHalfW = 0.43;

  const sheetPivot = new THREE.Group();
  sheetPivot.name = 'CapeSheetPivot';
  sheetPivot.rotation.x = tiltX;
  group.add(sheetPivot);

  // 外側（白）
  const outerShape = new THREE.Shape();
  outerShape.moveTo(-topHalfW, 0);
  outerShape.lineTo(topHalfW, 0);
  outerShape.lineTo(hemHalfW, -capeLength);
  outerShape.lineTo(-hemHalfW, -capeLength);
  outerShape.closePath();

  const outerGeom = new THREE.ExtrudeGeometry(outerShape, {
    depth: 0.016,
    bevelEnabled: false,
  });
  addMesh(sheetPivot, 'CapeOuterMesh', outerGeom, mats.cape_white, [0, 0, -0.016]);

  // 内側（赤）
  const innerInsetTop = 0.018;
  const innerInsetHem = 0.022;
  const innerShape = new THREE.Shape();
  innerShape.moveTo(-topHalfW + innerInsetTop, -0.015);
  innerShape.lineTo(topHalfW - innerInsetTop, -0.015);
  innerShape.lineTo(hemHalfW - innerInsetHem, -capeLength + 0.015);
  innerShape.lineTo(-hemHalfW + innerInsetHem, -capeLength + 0.015);
  innerShape.closePath();

  const innerGeom = new THREE.ExtrudeGeometry(innerShape, {
    depth: 0.01,
    bevelEnabled: false,
  });
  addMesh(sheetPivot, 'CapeInnerMesh', innerGeom, mats.cape_red, [0, 0, 0.001]);

  // 肩留めクラスプ
  addMesh(
    group,
    'CapeClaspLeftMesh',
    new THREE.BoxGeometry(0.07, 0.055, 0.06),
    mats.armor_white,
    [0.17, -0.015, 0.02],
  );
  addMesh(
    group,
    'CapeClaspRightMesh',
    new THREE.BoxGeometry(0.07, 0.055, 0.06),
    mats.armor_white,
    [-0.17, -0.015, 0.02],
  );

  return group;
}

/**
 * オメガモンモデル（第2段-1：頭部本造形＋胴体/脚部/武装/マント比率ブロック）を組み立てる。
 * +Z前方・足底 y=0.00・XZ中心 (0,0)・全高 2.00（中央ツノ先端）
 * 右腕 (-X): ガルルキャノン / 青肩球体
 * 左腕 (+X): グレイソード / 金肩球体
 */
export function buildOmegamonPartsStub(
  options: OmegamonStubOptions = {},
): OmegamonPartsRig {
  const includeBlockout = options.includePlaceholders ?? false;
  const palette = includeBlockout ? createOmegamonMaterials() : undefined;

  const root = new THREE.Group();
  root.name = 'OmegamonRoot';
  root.userData = {
    exportFileName: 'omegamon-blockout.glb',
    sourceKind: 'omegamon-stub',
  };

  const parts: Record<OmegamonPartKey, THREE.Group> = {
    head: createHeadGroup(includeBlockout, palette),
    torso: createTorsoGroup(includeBlockout, palette),
    legs: createLegsGroup(includeBlockout, palette),
    leftWeapon: createLeftWeaponGroup(includeBlockout, palette),
    rightWeapon: createRightWeaponGroup(includeBlockout, palette),
    cape: createCapeGroup(includeBlockout, palette),
  };

  root.add(
    parts.torso,
    parts.head,
    parts.legs,
    parts.leftWeapon,
    parts.rightWeapon,
    parts.cape,
  );

  return { root, parts };
}

/**
 * オメガモンモデルを即時生成するショートカット。
 */
export function buildOmegamonBlockout(): OmegamonPartsRig {
  return buildOmegamonPartsStub({ includePlaceholders: true });
}
