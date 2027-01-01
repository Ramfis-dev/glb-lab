export const LANDMARK_SCHEMA_VERSION = '1.0.0' as const;

export type ViewName = 'front' | 'side' | 'back';
export type EdgeType = 'sharp' | 'smooth' | 'bevel';
export type LandmarkPart = 'helmet_core' | 'gold_horn' | 'eye' | 'neck' | (string & {});

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface YRangePx {
  top: number;
  bottom: number;
}

export interface WorldRangeSpec {
  yMin: number;
  yMax: number;
  referenceAxis: 'y';
  worldHeight: number;
}

export interface ResolvedViewCalibration {
  crop: CropRect;
  measureYRange: YRangePx;
  spanPx: number;
  centerRefPx: number;
  centerRefSource: 'measured' | 'config' | 'crop_center' | 'manual';
  facing: '+x' | '-x' | null;
}

export interface MeasureCalibrationSpec {
  name: string;
  imagePath: string;
  sourceImage?: { width: number; height: number };
  configPath?: string;
  worldRange: WorldRangeSpec;
  views: Partial<Record<ViewName, ResolvedViewCalibration>>;
}

export interface ViewPinRecord {
  px: number;
  py: number;
  t: number;
  worldX?: number;
  worldY: number;
  worldZ?: number;
}

export interface WorldVec3 {
  x: number;
  y: number;
  z: number;
}

export interface YDiscrepancyInfo {
  deltaWorldY: number;
  deltaMm: number;
  deltaPx: number;
  warning: boolean;
}

export interface LandmarkEntry {
  id: string;
  label: string;
  part: LandmarkPart;
  symmetric: boolean;
  edgeType: EdgeType;
  views: Partial<Record<ViewName, ViewPinRecord>>;
  world: WorldVec3 | null;
  yDiscrepancy?: YDiscrepancyInfo | null;
  notes?: string;
}

export interface MeshBudgetConfig {
  baseControlVerticesTarget: number;
  domeRadialSegments: number;
  verticalRings: number;
  maxTriangles: number;
  bevelWidthWorld: number;
  bevelSegments: number;
  edgeControlStrategy: 'bevel_and_split' | 'vertex_split' | 'bevel_only';
  subdivisionLevel: number;
  notes?: string;
}

export interface LandmarkBlueprint {
  schemaVersion: typeof LANDMARK_SCHEMA_VERSION;
  target: string;
  recommendedOutputPath: string;
  updatedAt: string;
  coordinateSystem: {
    forward: '+Z';
    up: '+Y';
    left: '+X';
    right: '-X';
    priority: ['side(Y,Z)', 'front(X)', 'back(aux)'];
    symmetricConvention: string;
  };
  source: {
    imagePath: string;
    imageWidth: number;
    imageHeight: number;
    measureConfigName: string;
    measureConfigPath?: string;
    worldRange: WorldRangeSpec;
    views: Partial<Record<ViewName, ResolvedViewCalibration>>;
  };
  meshBudget: MeshBudgetConfig;
  landmarks: LandmarkEntry[];
}

export const DEFAULT_OMEGAMON_HEAD_MESH_BUDGET: MeshBudgetConfig = {
  baseControlVerticesTarget: 96,
  domeRadialSegments: 16,
  verticalRings: 10,
  maxTriangles: 4000,
  bevelWidthWorld: 0.0025,
  bevelSegments: 1,
  edgeControlStrategy: 'bevel_and_split',
  subdivisionLevel: 0,
  notes:
    'AGENTS.md v2.1 準拠: 滑曲面はスムース、鋭角稜線は頂点スプリット/細ベベル制御。全体Catmull-Clark不使用。',
};

const VALID_VIEWS: readonly ViewName[] = ['front', 'side', 'back'];
const VALID_EDGE_TYPES: readonly EdgeType[] = ['sharp', 'smooth', 'bevel'];
const VALID_STRATEGIES: readonly MeshBudgetConfig['edgeControlStrategy'][] = [
  'bevel_and_split',
  'vertex_split',
  'bevel_only',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidWorldVec3(value: unknown): value is WorldVec3 {
  if (!isRecord(value)) return false;
  return isFiniteNumber(value.x) && isFiniteNumber(value.y) && isFiniteNumber(value.z);
}

function isValidViewPin(value: unknown): value is ViewPinRecord {
  if (!isRecord(value)) return false;
  if (!isFiniteNumber(value.px) || !isFiniteNumber(value.py) || !isFiniteNumber(value.t)) {
    return false;
  }
  if (!isFiniteNumber(value.worldY)) return false;
  if (value.worldX !== undefined && !isFiniteNumber(value.worldX)) return false;
  if (value.worldZ !== undefined && !isFiniteNumber(value.worldZ)) return false;
  return true;
}

export function validateLandmarkBlueprint(
  raw: unknown,
): { ok: true; blueprint: LandmarkBlueprint } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: 'ルートがJSONオブジェクトではありません。' };
  }

  if (raw.schemaVersion !== LANDMARK_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `schemaVersion が非対応です（期待: "${LANDMARK_SCHEMA_VERSION}" / 実際: "${String(raw.schemaVersion)}"）。`,
    };
  }

  if (typeof raw.target !== 'string' || raw.target.trim().length === 0) {
    return { ok: false, error: 'target 文字列が必要です。' };
  }

  if (!Array.isArray(raw.landmarks)) {
    return { ok: false, error: 'landmarks 配列が必要です。' };
  }

  const seenIds = new Set<string>();
  const landmarks: LandmarkEntry[] = [];

  for (let i = 0; i < raw.landmarks.length; i += 1) {
    const item = raw.landmarks[i];
    if (!isRecord(item)) {
      return { ok: false, error: `landmarks[${i}] がオブジェクトではありません。` };
    }
    if (typeof item.id !== 'string' || !/^[a-zA-Z0-9_]+$/.test(item.id)) {
      return {
        ok: false,
        error: `landmarks[${i}].id が不正です（英数字とアンダースコアのみ許可）。`,
      };
    }
    if (seenIds.has(item.id)) {
      return { ok: false, error: `ランドマークID "${item.id}" が重複しています。` };
    }
    seenIds.add(item.id);

    if (typeof item.label !== 'string') {
      return { ok: false, error: `landmarks[${i}].label が文字列ではありません。` };
    }
    if (typeof item.part !== 'string' || item.part.trim().length === 0) {
      return { ok: false, error: `landmarks[${i}].part が不正です。` };
    }
    if (typeof item.symmetric !== 'boolean') {
      return { ok: false, error: `landmarks[${i}].symmetric が真偽値ではありません。` };
    }
    if (
      typeof item.edgeType !== 'string' ||
      !VALID_EDGE_TYPES.includes(item.edgeType as EdgeType)
    ) {
      return {
        ok: false,
        error: `landmarks[${i}].edgeType が不正です（sharp / smooth / bevel）。`,
      };
    }
    if (!isRecord(item.views)) {
      return { ok: false, error: `landmarks[${i}].views がオブジェクトではありません。` };
    }

    const views: Partial<Record<ViewName, ViewPinRecord>> = {};
    for (const vName of VALID_VIEWS) {
      const pin = item.views[vName];
      if (pin === undefined || pin === null) continue;
      if (!isValidViewPin(pin)) {
        return {
          ok: false,
          error: `landmarks[${i}].views.${vName} の座標形式が不正です。`,
        };
      }
      views[vName] = {
        px: pin.px,
        py: pin.py,
        t: pin.t,
        worldY: pin.worldY,
        ...(pin.worldX !== undefined ? { worldX: pin.worldX } : {}),
        ...(pin.worldZ !== undefined ? { worldZ: pin.worldZ } : {}),
      };
    }

    let world: WorldVec3 | null = null;
    if (item.world !== null && item.world !== undefined) {
      if (!isValidWorldVec3(item.world)) {
        return { ok: false, error: `landmarks[${i}].world の形式が不正です。` };
      }
      world = { x: item.world.x, y: item.world.y, z: item.world.z };
    }

    let yDiscrepancy: YDiscrepancyInfo | null | undefined;
    if (item.yDiscrepancy === null || item.yDiscrepancy === undefined) {
      yDiscrepancy = item.yDiscrepancy;
    } else if (
      isRecord(item.yDiscrepancy) &&
      isFiniteNumber(item.yDiscrepancy.deltaWorldY) &&
      isFiniteNumber(item.yDiscrepancy.deltaMm) &&
      isFiniteNumber(item.yDiscrepancy.deltaPx) &&
      typeof item.yDiscrepancy.warning === 'boolean'
    ) {
      yDiscrepancy = {
        deltaWorldY: item.yDiscrepancy.deltaWorldY,
        deltaMm: item.yDiscrepancy.deltaMm,
        deltaPx: item.yDiscrepancy.deltaPx,
        warning: item.yDiscrepancy.warning,
      };
    } else {
      return { ok: false, error: `landmarks[${i}].yDiscrepancy の形式が不正です。` };
    }

    landmarks.push({
      id: item.id,
      label: item.label,
      part: item.part,
      symmetric: item.symmetric,
      edgeType: item.edgeType as EdgeType,
      views,
      world,
      ...(yDiscrepancy !== undefined ? { yDiscrepancy } : {}),
      ...(typeof item.notes === 'string' && item.notes.length > 0
        ? { notes: item.notes }
        : {}),
    });
  }

  let meshBudget: MeshBudgetConfig = { ...DEFAULT_OMEGAMON_HEAD_MESH_BUDGET };
  if (raw.meshBudget !== undefined) {
    if (!isRecord(raw.meshBudget)) {
      return { ok: false, error: 'meshBudget がオブジェクトではありません。' };
    }
    const mb = raw.meshBudget;
    const strategy =
      typeof mb.edgeControlStrategy === 'string' &&
      VALID_STRATEGIES.includes(mb.edgeControlStrategy as MeshBudgetConfig['edgeControlStrategy'])
        ? (mb.edgeControlStrategy as MeshBudgetConfig['edgeControlStrategy'])
        : meshBudget.edgeControlStrategy;
    meshBudget = {
      baseControlVerticesTarget: isFiniteNumber(mb.baseControlVerticesTarget)
        ? Math.max(4, Math.round(mb.baseControlVerticesTarget))
        : meshBudget.baseControlVerticesTarget,
      domeRadialSegments: isFiniteNumber(mb.domeRadialSegments)
        ? Math.max(4, Math.round(mb.domeRadialSegments))
        : meshBudget.domeRadialSegments,
      verticalRings: isFiniteNumber(mb.verticalRings)
        ? Math.max(2, Math.round(mb.verticalRings))
        : meshBudget.verticalRings,
      maxTriangles: isFiniteNumber(mb.maxTriangles)
        ? Math.max(100, Math.round(mb.maxTriangles))
        : meshBudget.maxTriangles,
      bevelWidthWorld: isFiniteNumber(mb.bevelWidthWorld)
        ? Math.max(0, mb.bevelWidthWorld)
        : meshBudget.bevelWidthWorld,
      bevelSegments: isFiniteNumber(mb.bevelSegments)
        ? Math.max(0, Math.round(mb.bevelSegments))
        : meshBudget.bevelSegments,
      edgeControlStrategy: strategy,
      subdivisionLevel: isFiniteNumber(mb.subdivisionLevel)
        ? Math.max(0, Math.round(mb.subdivisionLevel))
        : meshBudget.subdivisionLevel,
      ...(typeof mb.notes === 'string' ? { notes: mb.notes } : { notes: meshBudget.notes }),
    };
  }

  if (!isRecord(raw.source) || !isRecord(raw.source.worldRange) || !isRecord(raw.source.views)) {
    return {
      ok: false,
      error: 'source (worldRange / views) 定義が必要です。',
    };
  }

  const wr = raw.source.worldRange;
  if (!isFiniteNumber(wr.yMin) || !isFiniteNumber(wr.yMax) || wr.yMax <= wr.yMin) {
    return { ok: false, error: 'source.worldRange (yMin < yMax) が不正です。' };
  }

  const parsedViews: Partial<Record<ViewName, ResolvedViewCalibration>> = {};
  for (const vName of VALID_VIEWS) {
    const vRaw = raw.source.views[vName];
    if (!vRaw) continue;
    if (
      !isRecord(vRaw) ||
      !isRecord(vRaw.crop) ||
      !isRecord(vRaw.measureYRange) ||
      !isFiniteNumber(vRaw.crop.x) ||
      !isFiniteNumber(vRaw.crop.y) ||
      !isFiniteNumber(vRaw.crop.width) ||
      !isFiniteNumber(vRaw.crop.height) ||
      !isFiniteNumber(vRaw.measureYRange.top) ||
      !isFiniteNumber(vRaw.measureYRange.bottom) ||
      !isFiniteNumber(vRaw.centerRefPx)
    ) {
      return { ok: false, error: `source.views.${vName} の形式が不正です。` };
    }
    const spanPx = vRaw.measureYRange.bottom - vRaw.measureYRange.top;
    if (spanPx <= 0) {
      return { ok: false, error: `source.views.${vName}.measureYRange が不正です。` };
    }
    const sourceTag =
      vRaw.centerRefSource === 'measured' ||
      vRaw.centerRefSource === 'config' ||
      vRaw.centerRefSource === 'crop_center' ||
      vRaw.centerRefSource === 'manual'
        ? vRaw.centerRefSource
        : 'config';
    parsedViews[vName] = {
      crop: {
        x: vRaw.crop.x,
        y: vRaw.crop.y,
        width: vRaw.crop.width,
        height: vRaw.crop.height,
      },
      measureYRange: {
        top: vRaw.measureYRange.top,
        bottom: vRaw.measureYRange.bottom,
      },
      spanPx,
      centerRefPx: vRaw.centerRefPx,
      centerRefSource: sourceTag,
      facing: vRaw.facing === '+x' || vRaw.facing === '-x' ? vRaw.facing : null,
    };
  }

  if (Object.keys(parsedViews).length === 0) {
    return { ok: false, error: 'source.views に少なくとも1つのビューが必要です。' };
  }

  const blueprint: LandmarkBlueprint = {
    schemaVersion: LANDMARK_SCHEMA_VERSION,
    target: raw.target,
    recommendedOutputPath:
      typeof raw.recommendedOutputPath === 'string' && raw.recommendedOutputPath.length > 0
        ? raw.recommendedOutputPath
        : `docs/specs/landmarks/${raw.target}.json`,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.length > 0
        ? raw.updatedAt
        : new Date().toISOString(),
    coordinateSystem: {
      forward: '+Z',
      up: '+Y',
      left: '+X',
      right: '-X',
      priority: ['side(Y,Z)', 'front(X)', 'back(aux)'],
      symmetricConvention:
        'symmetric=true の場合、world.x は非負値(|x|)で保存し、メッシュ生成時に (+x, y, z) と (-x, y, z) のペアへ展開する。',
    },
    source: {
      imagePath: typeof raw.source.imagePath === 'string' ? raw.source.imagePath : '',
      imageWidth: isFiniteNumber(raw.source.imageWidth) ? raw.source.imageWidth : 0,
      imageHeight: isFiniteNumber(raw.source.imageHeight) ? raw.source.imageHeight : 0,
      measureConfigName:
        typeof raw.source.measureConfigName === 'string'
          ? raw.source.measureConfigName
          : raw.target,
      ...(typeof raw.source.measureConfigPath === 'string'
        ? { measureConfigPath: raw.source.measureConfigPath }
        : {}),
      worldRange: {
        yMin: wr.yMin,
        yMax: wr.yMax,
        referenceAxis: 'y',
        worldHeight: wr.yMax - wr.yMin,
      },
      views: parsedViews,
    },
    meshBudget,
    landmarks,
  };

  return { ok: true, blueprint };
}

export function getLandmarkMap(blueprint: LandmarkBlueprint): Map<string, LandmarkEntry> {
  const map = new Map<string, LandmarkEntry>();
  for (const entry of blueprint.landmarks) {
    map.set(entry.id, entry);
  }
  return map;
}

export function requireLandmarkWorld(blueprint: LandmarkBlueprint, id: string): WorldVec3 {
  const entry = blueprint.landmarks.find((item) => item.id === id);
  if (!entry) {
    throw new Error(`Landmark "${id}" が設計図 "${blueprint.target}" に存在しません。`);
  }
  if (!entry.world) {
    throw new Error(
      `Landmark "${id}" (${entry.label}) の3D座標が未確定です（front と side の両方を配置してください）。`,
    );
  }
  return { x: entry.world.x, y: entry.world.y, z: entry.world.z };
}

export function expandSymmetricLandmark(entry: LandmarkEntry): WorldVec3[] {
  if (!entry.world) return [];
  if (!entry.symmetric || Math.abs(entry.world.x) < 1e-6) {
    return [{ x: entry.world.x, y: entry.world.y, z: entry.world.z }];
  }
  const absX = Math.abs(entry.world.x);
  return [
    { x: absX, y: entry.world.y, z: entry.world.z },
    { x: -absX, y: entry.world.y, z: entry.world.z },
  ];
}
