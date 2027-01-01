import type {
  CropRect,
  LandmarkEntry,
  MeasureCalibrationSpec,
  ResolvedViewCalibration,
  ViewName,
  ViewPinRecord,
  WorldVec3,
  YDiscrepancyInfo,
  YRangePx,
} from './schema';

const VIEW_ORDER: readonly ViewName[] = ['front', 'side', 'back'];

export const Y_WARN_THRESHOLD_PX = 3.0;
export const Y_WARN_THRESHOLD_MM = 1.5;

export function roundNum(val: number, decimals = 4): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(val * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isRatioRect(rect: Record<string, unknown>): boolean {
  if (rect.units === 'px') return false;
  if (rect.units === 'ratio') return true;
  const x = rect.x as number;
  const y = rect.y as number;
  const width = rect.width as number;
  const height = rect.height as number;
  return (
    x >= 0 &&
    x <= 1 &&
    y >= 0 &&
    y <= 1 &&
    width >= 0 &&
    width <= 1 &&
    height >= 0 &&
    height <= 1
  );
}

function resolveCropRect(
  rawCrop: unknown,
  refW: number,
  refH: number,
  viewName: ViewName,
): CropRect {
  if (
    !isRecord(rawCrop) ||
    !isFiniteNumber(rawCrop.x) ||
    !isFiniteNumber(rawCrop.y) ||
    !isFiniteNumber(rawCrop.width) ||
    !isFiniteNumber(rawCrop.height)
  ) {
    throw new Error(`view "${viewName}" の crop 定義が不正です。`);
  }
  const ratio = isRatioRect(rawCrop);
  if (ratio && (refW <= 0 || refH <= 0)) {
    throw new Error(
      `view "${viewName}" は比率 crop を使用していますが、画像サイズ (width/height) が不明です。`,
    );
  }
  const x = ratio ? rawCrop.x * refW : rawCrop.x;
  const y = ratio ? rawCrop.y * refH : rawCrop.y;
  const width = ratio ? rawCrop.width * refW : rawCrop.width;
  const height = ratio ? rawCrop.height * refH : rawCrop.height;

  const clampedX = refW > 0 ? clamp(Math.round(x), 0, refW) : Math.round(x);
  const clampedY = refH > 0 ? clamp(Math.round(y), 0, refH) : Math.round(y);
  const clampedW =
    refW > 0 ? clamp(Math.round(width), 1, Math.max(1, refW - clampedX)) : Math.max(1, Math.round(width));
  const clampedH =
    refH > 0 ? clamp(Math.round(height), 1, Math.max(1, refH - clampedY)) : Math.max(1, Math.round(height));

  return { x: clampedX, y: clampedY, width: clampedW, height: clampedH };
}

function resolveYRange(
  rawRange: unknown,
  refH: number,
  crop: CropRect,
): YRangePx {
  if (!isRecord(rawRange) || !isFiniteNumber(rawRange.top) || !isFiniteNumber(rawRange.bottom)) {
    return {
      top: crop.y,
      bottom: crop.y + crop.height,
    };
  }
  let isRatio = rawRange.units === 'ratio';
  if (rawRange.units !== 'px' && rawRange.units !== 'ratio') {
    isRatio =
      rawRange.top >= 0 &&
      rawRange.top <= 1 &&
      rawRange.bottom >= 0 &&
      rawRange.bottom <= 1;
  }
  const isViewSpace = rawRange.coordSpace === 'view';
  const baseOffset = isViewSpace ? crop.y : 0;
  const scale = isViewSpace ? crop.height : refH;
  if (isRatio && scale <= 0) {
    return {
      top: crop.y,
      bottom: crop.y + crop.height,
    };
  }
  const top = Math.round((isRatio ? rawRange.top * scale : rawRange.top) + baseOffset);
  const bottom = Math.round((isRatio ? rawRange.bottom * scale : rawRange.bottom) + baseOffset);
  if (bottom <= top) {
    return {
      top: crop.y,
      bottom: crop.y + crop.height,
    };
  }
  return {
    top: clamp(top, crop.y, crop.y + crop.height - 1),
    bottom: clamp(bottom, crop.y, crop.y + crop.height),
  };
}

/**
 * アセット1の計測設定JSON（views）または計測結果JSON（viewsMeta）を
 * Landmark Picker が直接使えるキャリブレーション仕様へ変換する。
 * measurementOverrideRaw を併用すると viewsMeta から実測 centerRefPx を優先採用する。
 */
export function parseMeasureConfigJson(
  raw: unknown,
  imageWidth?: number,
  imageHeight?: number,
  measurementOverrideRaw?: unknown,
): MeasureCalibrationSpec {
  if (!isRecord(raw)) {
    throw new Error('設定JSONがオブジェクトではありません。');
  }

  const rawViewsContainer = isRecord(raw.views)
    ? raw.views
    : isRecord(raw.viewsMeta)
      ? raw.viewsMeta
      : null;
  if (!rawViewsContainer) {
    throw new Error('設定JSONに "views" または "viewsMeta" が見つかりません。');
  }

  const isMeasurementOutput = !isRecord(raw.views) && isRecord(raw.viewsMeta);
  const overrideViewsMeta =
    isRecord(measurementOverrideRaw) && isRecord(measurementOverrideRaw.viewsMeta)
      ? measurementOverrideRaw.viewsMeta
      : null;

  const srcImgRaw = isRecord(raw.sourceImage) ? raw.sourceImage : null;
  const overrideImgRaw =
    isRecord(measurementOverrideRaw) && isRecord(measurementOverrideRaw.sourceImage)
      ? measurementOverrideRaw.sourceImage
      : null;

  const refW =
    (isFiniteNumber(imageWidth) && imageWidth > 0 ? imageWidth : 0) ||
    (srcImgRaw && isFiniteNumber(srcImgRaw.width) ? srcImgRaw.width : 0) ||
    (overrideImgRaw && isFiniteNumber(overrideImgRaw.width) ? overrideImgRaw.width : 0);
  const refH =
    (isFiniteNumber(imageHeight) && imageHeight > 0 ? imageHeight : 0) ||
    (srcImgRaw && isFiniteNumber(srcImgRaw.height) ? srcImgRaw.height : 0) ||
    (overrideImgRaw && isFiniteNumber(overrideImgRaw.height) ? overrideImgRaw.height : 0);

  const wrRaw = isRecord(raw.worldRange) ? raw.worldRange : null;
  const yMin = wrRaw && isFiniteNumber(wrRaw.yMin) ? wrRaw.yMin : 0;
  const yMax = wrRaw && isFiniteNumber(wrRaw.yMax) ? wrRaw.yMax : 1;
  if (yMax <= yMin) {
    throw new Error(`worldRange が不正です: yMax (${yMax}) > yMin (${yMin}) である必要があります。`);
  }

  const views: Partial<Record<ViewName, ResolvedViewCalibration>> = {};
  for (const viewName of VIEW_ORDER) {
    const viewRaw = rawViewsContainer[viewName];
    if (!isRecord(viewRaw)) continue;

    const overrideMeta =
      overrideViewsMeta && isRecord(overrideViewsMeta[viewName])
        ? overrideViewsMeta[viewName]
        : null;

    const crop = resolveCropRect(viewRaw.crop, refW, refH, viewName);
    const measureYRange = overrideMeta?.measureYRange
      ? resolveYRange(overrideMeta.measureYRange, refH, crop)
      : resolveYRange(viewRaw.measureYRange, refH, crop);
    const spanPx = Math.max(1, measureYRange.bottom - measureYRange.top);

    let centerRefPx: number;
    let centerRefSource: ResolvedViewCalibration['centerRefSource'];
    if (overrideMeta && isFiniteNumber(overrideMeta.centerRefPx)) {
      centerRefPx = roundNum(overrideMeta.centerRefPx, 2);
      centerRefSource = 'measured';
    } else if (isFiniteNumber(viewRaw.centerRefPx)) {
      centerRefPx = roundNum(viewRaw.centerRefPx, 2);
      centerRefSource = isMeasurementOutput ? 'measured' : 'config';
    } else {
      centerRefPx = roundNum(crop.x + crop.width / 2, 2);
      centerRefSource = 'crop_center';
    }

    const facingRaw = viewRaw.facing ?? overrideMeta?.facing;
    const facing: '+x' | '-x' | null =
      viewName === 'side' ? (facingRaw === '-x' ? '-x' : '+x') : null;

    views[viewName] = {
      crop,
      measureYRange,
      spanPx,
      centerRefPx,
      centerRefSource,
      facing,
    };
  }

  if (Object.keys(views).length === 0) {
    throw new Error('有効なビュー (front / side / back) が定義されていません。');
  }

  const imagePath =
    typeof raw.imagePath === 'string'
      ? raw.imagePath
      : srcImgRaw && typeof srcImgRaw.path === 'string'
        ? srcImgRaw.path
        : '';

  return {
    name: typeof raw.name === 'string' && raw.name.length > 0 ? raw.name : 'custom',
    imagePath,
    ...(refW > 0 && refH > 0 ? { sourceImage: { width: refW, height: refH } } : {}),
    worldRange: {
      yMin,
      yMax,
      referenceAxis: 'y',
      worldHeight: roundNum(yMax - yMin, 6),
    },
    views,
  };
}

export function detectViewAtPixel(
  px: number,
  py: number,
  cal: MeasureCalibrationSpec,
): ViewName | null {
  for (const viewName of VIEW_ORDER) {
    const view = cal.views[viewName];
    if (!view) continue;
    const { x, y, width, height } = view.crop;
    if (px >= x && px <= x + width && py >= y && py <= y + height) {
      return viewName;
    }
  }
  return null;
}

export function tToPixelY(view: ResolvedViewCalibration, t: number): number {
  return view.measureYRange.bottom - t * view.spanPx;
}

export function clampPixelToViewCrop(
  px: number,
  py: number,
  view: ResolvedViewCalibration,
): { px: number; py: number } {
  return {
    px: roundNum(clamp(px, view.crop.x, view.crop.x + view.crop.width), 1),
    py: roundNum(clamp(py, view.crop.y, view.crop.y + view.crop.height), 1),
  };
}

/**
 * 画像座標 (px, py) をビュー仕様に基づいて正規化高さ t とワールド座標へ変換する。
 * - front: 画面右 = +X (キャラ左), 画面左 = -X (キャラ右)
 * - side: facing=+x なら画面右 = +Z (顔前方), facing=-x なら反転
 * - back: 背面から見ているため画面左 = +X (キャラ左), 画面右 = -X (キャラ右)
 */
export function pixelToViewPin(
  viewName: ViewName,
  px: number,
  py: number,
  cal: MeasureCalibrationSpec,
): ViewPinRecord {
  const view = cal.views[viewName];
  if (!view) {
    throw new Error(`ビュー "${viewName}" のキャリブレーションが存在しません。`);
  }
  const { worldHeight, yMin } = cal.worldRange;
  const clamped = clampPixelToViewCrop(px, py, view);
  const t = (view.measureYRange.bottom - clamped.py) / view.spanPx;
  const worldY = yMin + t * worldHeight;

  if (viewName === 'front') {
    const worldX = ((clamped.px - view.centerRefPx) / view.spanPx) * worldHeight;
    return {
      px: clamped.px,
      py: clamped.py,
      t: roundNum(t, 4),
      worldX: roundNum(worldX, 4),
      worldY: roundNum(worldY, 4),
    };
  }

  if (viewName === 'side') {
    const facingSign = view.facing === '-x' ? -1 : 1;
    const worldZ = facingSign * ((clamped.px - view.centerRefPx) / view.spanPx) * worldHeight;
    return {
      px: clamped.px,
      py: clamped.py,
      t: roundNum(t, 4),
      worldY: roundNum(worldY, 4),
      worldZ: roundNum(worldZ, 4),
    };
  }

  // back view: looking from -Z toward +Z, so screen-left is +X (character left)
  const worldX = -((clamped.px - view.centerRefPx) / view.spanPx) * worldHeight;
  return {
    px: clamped.px,
    py: clamped.py,
    t: roundNum(t, 4),
    worldX: roundNum(worldX, 4),
    worldY: roundNum(worldY, 4),
  };
}

export interface PartialWorldSynthesis {
  x: number | null;
  y: number | null;
  z: number | null;
  xSource: 'front' | 'back' | null;
  ySource: 'side' | 'front' | 'back' | null;
  zSource: 'side' | null;
}

export interface SynthesisResult {
  world: WorldVec3 | null;
  partial: PartialWorldSynthesis;
  yDiscrepancy: YDiscrepancyInfo | null;
  backYDiscrepancy: YDiscrepancyInfo | null;
}

/**
 * AGENTS.md v2.1 優先順位準拠で3D座標を合成する:
 * - Y: side → front → back
 * - Z: side
 * - X: front → back
 * symmetric=true の場合は x を |x| に正規化し、±X ペアとして扱う。
 */
export function synthesizeLandmarkWorld(
  views: Partial<Record<ViewName, ViewPinRecord>>,
  symmetric: boolean,
  cal: MeasureCalibrationSpec,
): SynthesisResult {
  const front = views.front;
  const side = views.side;
  const back = views.back;

  let y: number | null = null;
  let ySource: PartialWorldSynthesis['ySource'] = null;
  if (side) {
    y = side.worldY;
    ySource = 'side';
  } else if (front) {
    y = front.worldY;
    ySource = 'front';
  } else if (back) {
    y = back.worldY;
    ySource = 'back';
  }

  let z: number | null = null;
  let zSource: PartialWorldSynthesis['zSource'] = null;
  if (side && side.worldZ !== undefined) {
    z = side.worldZ;
    zSource = 'side';
  }

  let x: number | null = null;
  let xSource: PartialWorldSynthesis['xSource'] = null;
  if (front && front.worldX !== undefined) {
    x = symmetric ? Math.abs(front.worldX) : front.worldX;
    xSource = 'front';
  } else if (back && back.worldX !== undefined) {
    x = symmetric ? Math.abs(back.worldX) : back.worldX;
    xSource = 'back';
  }

  let yDiscrepancy: YDiscrepancyInfo | null = null;
  if (front && side && cal.views.front) {
    const deltaWorldY = roundNum(front.worldY - side.worldY, 4);
    const deltaMm = roundNum(Math.abs(front.worldY - side.worldY) * 1000, 1);
    const expectedFrontPy = tToPixelY(cal.views.front, side.t);
    const deltaPx = roundNum(Math.abs(front.py - expectedFrontPy), 1);
    yDiscrepancy = {
      deltaWorldY,
      deltaMm,
      deltaPx,
      warning: deltaPx >= Y_WARN_THRESHOLD_PX || deltaMm >= Y_WARN_THRESHOLD_MM,
    };
  }

  let backYDiscrepancy: YDiscrepancyInfo | null = null;
  const refForBack = side ?? front;
  if (back && refForBack && cal.views.back) {
    const deltaWorldY = roundNum(back.worldY - refForBack.worldY, 4);
    const deltaMm = roundNum(Math.abs(back.worldY - refForBack.worldY) * 1000, 1);
    const expectedBackPy = tToPixelY(cal.views.back, refForBack.t);
    const deltaPx = roundNum(Math.abs(back.py - expectedBackPy), 1);
    backYDiscrepancy = {
      deltaWorldY,
      deltaMm,
      deltaPx,
      warning: deltaPx >= Y_WARN_THRESHOLD_PX || deltaMm >= Y_WARN_THRESHOLD_MM,
    };
  }

  const world: WorldVec3 | null =
    x !== null && y !== null && z !== null
      ? {
          x: roundNum(x, 4),
          y: roundNum(y, 4),
          z: roundNum(z, 4),
        }
      : null;

  return {
    world,
    partial: {
      x: x !== null ? roundNum(x, 4) : null,
      y: y !== null ? roundNum(y, 4) : null,
      z: z !== null ? roundNum(z, 4) : null,
      xSource,
      ySource,
      zSource,
    },
    yDiscrepancy,
    backYDiscrepancy,
  };
}

export function recalculateLandmarks(
  landmarks: LandmarkEntry[],
  cal: MeasureCalibrationSpec,
): LandmarkEntry[] {
  return landmarks.map((entry) => {
    const nextViews: Partial<Record<ViewName, ViewPinRecord>> = {};
    for (const viewName of VIEW_ORDER) {
      const existing = entry.views[viewName];
      if (!existing || !cal.views[viewName]) continue;
      nextViews[viewName] = pixelToViewPin(viewName, existing.px, existing.py, cal);
    }
    const synthesis = synthesizeLandmarkWorld(nextViews, entry.symmetric, cal);
    return {
      ...entry,
      views: nextViews,
      world: synthesis.world,
      yDiscrepancy: synthesis.yDiscrepancy,
    };
  });
}
