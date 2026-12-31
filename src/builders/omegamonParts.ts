import * as THREE from 'three';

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

interface OmegamonMaterialPalette {
  armorWhite: THREE.MeshStandardMaterial;
  frameDark: THREE.MeshStandardMaterial;
  shoulderBlue: THREE.MeshStandardMaterial;
  shoulderGold: THREE.MeshStandardMaterial;
  greyHeadOrange: THREE.MeshStandardMaterial;
  garuruMetal: THREE.MeshStandardMaterial;
  greyBlade: THREE.MeshStandardMaterial;
  chestJewel: THREE.MeshStandardMaterial;
  capeRed: THREE.MeshStandardMaterial;
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);

function createOmegamonMaterials(): OmegamonMaterialPalette {
  return {
    armorWhite: new THREE.MeshStandardMaterial({
      name: 'ArmorWhiteMat',
      color: 0xeef1f6,
      roughness: 0.36,
      metalness: 0.18,
    }),
    frameDark: new THREE.MeshStandardMaterial({
      name: 'FrameDarkMat',
      color: 0x2f3644,
      roughness: 0.55,
      metalness: 0.35,
    }),
    shoulderBlue: new THREE.MeshStandardMaterial({
      name: 'ShoulderBlueMat',
      color: 0x1d5fd6,
      roughness: 0.32,
      metalness: 0.45,
    }),
    shoulderGold: new THREE.MeshStandardMaterial({
      name: 'ShoulderGoldMat',
      color: 0xe2a829,
      roughness: 0.3,
      metalness: 0.62,
    }),
    greyHeadOrange: new THREE.MeshStandardMaterial({
      name: 'GreyHeadOrangeMat',
      color: 0xe67e22,
      roughness: 0.36,
      metalness: 0.38,
    }),
    garuruMetal: new THREE.MeshStandardMaterial({
      name: 'GaruruMetalMat',
      color: 0x6b7a90,
      roughness: 0.28,
      metalness: 0.78,
    }),
    greyBlade: new THREE.MeshStandardMaterial({
      name: 'GreyBladeMat',
      color: 0xd4dce8,
      roughness: 0.22,
      metalness: 0.85,
    }),
    chestJewel: new THREE.MeshStandardMaterial({
      name: 'ChestJewelMat',
      color: 0x29b6f6,
      roughness: 0.18,
      metalness: 0.25,
    }),
    capeRed: new THREE.MeshStandardMaterial({
      name: 'CapeRedMat',
      color: 0xb92b2b,
      roughness: 0.78,
      metalness: 0.05,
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
 * 頭部・首・3本ツノ（中央ツノ先端 y=2.00）の比率確認用ブロックを構築する。
 */
export function createHeadGroup(
  includeBlockout = false,
  palette?: OmegamonMaterialPalette,
): THREE.Group {
  const group = createPartGroup(OMEGAMON_PART_SPECS.head);
  if (!includeBlockout) return group;

  const mats = palette ?? createOmegamonMaterials();
  const { head, neck } = OMEGAMON_DIMS;
  const anchorY = neck.y;

  // 首（worldY = 1.60..1.68）
  addMesh(
    group,
    'NeckMesh',
    new THREE.CylinderGeometry(neck.radius, neck.radius * 1.08, neck.height, 12),
    mats.frameDark,
    [0, 0, 0],
  );

  // ヘルメット本体（worldY = 1.68..1.84）
  const helmetHeight = head.topY - head.chinY;
  const helmetCenterY = (head.topY + head.chinY) * 0.5 - anchorY;
  addMesh(
    group,
    'HeadHelmetMesh',
    new THREE.BoxGeometry(head.width, helmetHeight, head.depth),
    mats.armorWhite,
    [0, helmetCenterY, 0],
  );

  // 額クレスト（+Z前方）
  addMesh(
    group,
    'HeadForeheadCrestMesh',
    new THREE.BoxGeometry(0.036, 0.048, 0.045),
    mats.shoulderBlue,
    [0, head.topY - anchorY - 0.015, head.depth * 0.5 - 0.01],
  );

  // バイザー＆目（worldY = 1.77, +Z前方）
  const eyeLocalY = head.eyeY - anchorY;
  addMesh(
    group,
    'HeadVisorMesh',
    new THREE.BoxGeometry(head.width * 0.84, 0.042, 0.02),
    mats.frameDark,
    [0, eyeLocalY, head.depth * 0.5 + 0.002],
  );
  addMesh(
    group,
    'HeadLeftEyeMesh',
    new THREE.BoxGeometry(0.038, 0.016, 0.012),
    mats.chestJewel,
    [0.038, eyeLocalY, head.depth * 0.5 + 0.01],
  );
  addMesh(
    group,
    'HeadRightEyeMesh',
    new THREE.BoxGeometry(0.038, 0.016, 0.012),
    mats.chestJewel,
    [-0.038, eyeLocalY, head.depth * 0.5 + 0.01],
  );

  // 中央ツノ（回転なし、先端 worldY = 2.000 厳密一致）
  const centerHornHeight = 0.18;
  const centerHornGeom = new THREE.ConeGeometry(0.032, centerHornHeight, 8);
  centerHornGeom.scale(0.55, 1, 1.35);
  addMesh(
    group,
    'HeadCenterHornMesh',
    centerHornGeom,
    mats.armorWhite,
    [0, head.hornCenterTipY - centerHornHeight * 0.5 - anchorY, 0.02],
  );

  // 左右サイドツノ（先端 worldY = 1.950、全幅 hornSideSpanX = 0.30）
  const sideHalfSpanX = head.hornSideSpanX * 0.5;
  group.add(
    createOrientedCone(
      'HeadLeftHornMesh',
      new THREE.Vector3(head.width * 0.44, head.eyeY + 0.02 - anchorY, -0.01),
      new THREE.Vector3(sideHalfSpanX, head.hornSideTipY - anchorY, -0.04),
      0.022,
      8,
      mats.armorWhite,
    ),
  );
  group.add(
    createOrientedCone(
      'HeadRightHornMesh',
      new THREE.Vector3(-head.width * 0.44, head.eyeY + 0.02 - anchorY, -0.01),
      new THREE.Vector3(-sideHalfSpanX, head.hornSideTipY - anchorY, -0.04),
      0.022,
      8,
      mats.armorWhite,
    ),
  );

  return group;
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

  // 襟元（胸部と首を隙間なく接続）
  addMesh(
    group,
    'TorsoCollarMesh',
    new THREE.CylinderGeometry(0.082, 0.13, 0.06, 12),
    mats.armorWhite,
    [0, 1.59 - anchorY, 0],
  );

  // 上胸装甲（worldY = 1.36..1.58）
  const upperChestHeight = 0.22;
  addMesh(
    group,
    'TorsoChestUpperMesh',
    new THREE.BoxGeometry(torso.chestWidth, upperChestHeight, torso.chestDepth),
    mats.armorWhite,
    [0, torso.shoulderY - upperChestHeight * 0.5 - anchorY, 0],
  );

  // 下胸テーパー装甲
  addMesh(
    group,
    'TorsoChestLowerMesh',
    new THREE.BoxGeometry(torso.chestWidth * 0.68, 0.1, torso.chestDepth * 0.76),
    mats.armorWhite,
    [0, 1.34 - anchorY, 0],
  );

  // 胸中央の紋章台座＆宝玉（+Z前方, worldY = chestY = 1.44）
  addMesh(
    group,
    'TorsoChestCrestMesh',
    new THREE.BoxGeometry(0.14, 0.12, 0.02),
    mats.shoulderGold,
    [0, torso.chestY - anchorY, torso.chestDepth * 0.5 + 0.002],
  );
  addMesh(
    group,
    'TorsoChestJewelMesh',
    new THREE.SphereGeometry(torso.jewelRadius, 16, 12),
    mats.chestJewel,
    [0, torso.chestY - anchorY, torso.chestDepth * 0.5 + 0.012],
  );

  // くびれウエスト（フレーム）
  addMesh(
    group,
    'TorsoWaistMesh',
    new THREE.CylinderGeometry(torso.waistRadius * 1.05, torso.waistRadius, 0.2, 14),
    mats.frameDark,
    [0, torso.waistY - anchorY, 0],
  );

  // 骨盤ブロック＆ベルトアクセント
  addMesh(
    group,
    'TorsoPelvisMesh',
    new THREE.BoxGeometry(torso.pelvisWidth, 0.11, torso.pelvisDepth),
    mats.armorWhite,
    [0, 0, 0],
  );
  addMesh(
    group,
    'TorsoBeltAccentMesh',
    new THREE.BoxGeometry(torso.pelvisWidth + 0.01, 0.032, torso.pelvisDepth + 0.01),
    mats.shoulderGold,
    [0, 0.042, 0],
  );

  // 股間ブロック（下端 worldY = crotchY = 1.04）
  const crotchHeight = torso.pelvisY - torso.crotchY + 0.02;
  addMesh(
    group,
    'TorsoCrotchMesh',
    new THREE.BoxGeometry(0.11, crotchHeight, torso.pelvisDepth * 0.9),
    mats.armorWhite,
    [0, torso.crotchY + crotchHeight * 0.5 - anchorY, 0],
  );

  // 左右股関節球
  addMesh(
    group,
    'LeftHipJointMesh',
    new THREE.SphereGeometry(0.058, 12, 10),
    mats.frameDark,
    [0.105, torso.crotchY + 0.04 - anchorY, 0],
  );
  addMesh(
    group,
    'RightHipJointMesh',
    new THREE.SphereGeometry(0.058, 12, 10),
    mats.frameDark,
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
      mats.armorWhite,
      [sign * 0.112, legs.thighY, 0.005],
      [0, 0, sign * 0.035],
    );

    // 膝関節＆膝当て
    const kneePos = new THREE.Vector3(sign * kneeHalfX, legs.kneeY, 0.01);
    addMesh(
      group,
      `${prefix}KneeJointMesh`,
      new THREE.SphereGeometry(0.068, 12, 10),
      mats.frameDark,
      [kneePos.x, kneePos.y, kneePos.z],
    );
    addMesh(
      group,
      `${prefix}KneeGuardMesh`,
      new THREE.BoxGeometry(0.11, 0.12, 0.06),
      mats.armorWhite,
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
        mats.armorWhite,
        [0.95, 1.15],
      ),
    );
    const shinTiltZ = sign * Math.atan2(footHalfX - kneeHalfX, legs.kneeY - legs.ankleY);
    addMesh(
      group,
      `${prefix}ShinTrimMesh`,
      new THREE.BoxGeometry(0.036, 0.32, 0.03),
      mats.shoulderBlue,
      [sign * ((kneeHalfX + footHalfX) * 0.5), legs.shinY, 0.095],
      [0, 0, shinTiltZ],
    );

    // 足首関節
    addMesh(
      group,
      `${prefix}AnkleJointMesh`,
      new THREE.SphereGeometry(0.055, 10, 8),
      mats.frameDark,
      [anklePos.x, anklePos.y, anklePos.z],
    );

    // 足底ソール（無回転で minY = 0.000 を厳密保証）
    addMesh(
      group,
      `${prefix}FootSoleMesh`,
      new THREE.BoxGeometry(legs.footWidth, soleHeight, legs.footDepth),
      mats.frameDark,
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
      mats.armorWhite,
      [sign * footHalfX, soleHeight + footUpperHeight * 0.5, legs.footOffsetZ - 0.015],
    );
    addMesh(
      group,
      `${prefix}FootToeMesh`,
      new THREE.BoxGeometry(legs.footWidth * 0.8, 0.065, 0.09),
      mats.armorWhite,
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
    mats.shoulderGold,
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
      mats.frameDark,
    ),
  );
  addMesh(
    group,
    'LeftElbowMesh',
    new THREE.SphereGeometry(arms.elbowRadius, 14, 12),
    mats.frameDark,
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
    mats.greyHeadOrange,
    [0, -arms.greyHead.length * 0.5, 0],
  );
  addMesh(
    forearmPivot,
    'GreyJawPlateMesh',
    new THREE.BoxGeometry(arms.greyHead.width * 0.85, 0.18, 0.1),
    mats.armorWhite,
    [0, -arms.greyHead.length * 0.72, arms.greyHead.depth * 0.5 - 0.025],
  );
  forearmPivot.add(
    createOrientedCone(
      'GreyHornLeftMesh',
      new THREE.Vector3(0.075, -0.08, -0.08),
      new THREE.Vector3(0.14, 0.08, -0.16),
      0.028,
      8,
      mats.shoulderGold,
    ),
  );
  forearmPivot.add(
    createOrientedCone(
      'GreyHornRightMesh',
      new THREE.Vector3(-0.075, -0.08, -0.08),
      new THREE.Vector3(-0.14, 0.08, -0.16),
      0.028,
      8,
      mats.shoulderGold,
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
    mats.greyBlade,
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
    mats.greyBlade,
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
    mats.shoulderBlue,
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
      mats.frameDark,
    ),
  );
  addMesh(
    group,
    'RightElbowMesh',
    new THREE.SphereGeometry(arms.elbowRadius, 14, 12),
    mats.frameDark,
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
    mats.shoulderBlue,
    [0, -arms.garuruHead.length * 0.5, 0],
  );
  addMesh(
    forearmPivot,
    'GaruruJawPlateMesh',
    new THREE.BoxGeometry(arms.garuruHead.width * 0.84, 0.18, 0.1),
    mats.armorWhite,
    [0, -arms.garuruHead.length * 0.72, arms.garuruHead.depth * 0.5 - 0.025],
  );
  addMesh(
    forearmPivot,
    'GaruruSnoutStripeMesh',
    new THREE.BoxGeometry(0.056, 0.24, 0.04),
    mats.armorWhite,
    [0, -0.16, arms.garuruHead.depth * 0.5 + 0.002],
  );
  forearmPivot.add(
    createOrientedCone(
      'GaruruEarLeftMesh',
      new THREE.Vector3(0.065, -0.07, -0.08),
      new THREE.Vector3(0.11, 0.09, -0.15),
      0.025,
      8,
      mats.shoulderBlue,
    ),
  );
  forearmPivot.add(
    createOrientedCone(
      'GaruruEarRightMesh',
      new THREE.Vector3(-0.065, -0.07, -0.08),
      new THREE.Vector3(-0.11, 0.09, -0.15),
      0.025,
      8,
      mats.shoulderBlue,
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
    mats.garuruMetal,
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
    mats.frameDark,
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
  addMesh(sheetPivot, 'CapeOuterMesh', outerGeom, mats.armorWhite, [0, 0, -0.016]);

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
  addMesh(sheetPivot, 'CapeInnerMesh', innerGeom, mats.capeRed, [0, 0, 0.001]);

  // 肩留めクラスプ
  addMesh(
    group,
    'CapeClaspLeftMesh',
    new THREE.BoxGeometry(0.07, 0.055, 0.06),
    mats.armorWhite,
    [0.17, -0.015, 0.02],
  );
  addMesh(
    group,
    'CapeClaspRightMesh',
    new THREE.BoxGeometry(0.07, 0.055, 0.06),
    mats.armorWhite,
    [-0.17, -0.015, 0.02],
  );

  return group;
}

/**
 * オメガモン比率確認用ブロックモデル（第1段）を組み立てる。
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
 * 比率確認用ブロックモデルを即時生成するショートカット。
 */
export function buildOmegamonBlockout(): OmegamonPartsRig {
  return buildOmegamonPartsStub({ includePlaceholders: true });
}
