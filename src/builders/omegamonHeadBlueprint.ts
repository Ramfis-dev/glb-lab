import rawLandmarks from '../../docs/specs/landmarks/omegamon-head.json';
import rawMeasurements from '../../docs/specs/measurements/omegamon-head.json';
import {
  requireLandmarkWorld,
  validateLandmarkBlueprint,
  type LandmarkBlueprint,
  type MeshBudgetConfig,
  type WorldVec3,
} from '../landmarks/schema';

interface MeasuredFrontRow {
  worldWidth: number;
  worldHalfWidthLeft?: number;
  worldHalfWidthRight?: number;
}

interface MeasuredBackRow {
  worldWidth: number;
  worldHalfWidthLeft?: number;
  worldHalfWidthRight?: number;
}

interface MeasuredSideRow {
  worldZBack: number;
  worldZFront: number;
}

interface MeasurementRow {
  t: number;
  worldY: number;
  front: MeasuredFrontRow | null;
  side: MeasuredSideRow | null;
  back: MeasuredBackRow | null;
}

interface MeasurementFile {
  rows: MeasurementRow[];
  parts: {
    helmet_core: {
      rows: MeasurementRow[];
    };
  };
}

export interface OmegamonHeadLandmarks {
  center_horn_tip: WorldVec3;
  center_horn_base_front: WorldVec3;
  center_horn_base_top: WorldVec3;
  dome_top: WorldVec3;
  dome_back: WorldVec3;
  brow_peak_center: WorldVec3;
  brow_corner_outer: WorldVec3;
  eye_socket_inner: WorldVec3;
  eye_socket_outer: WorldVec3;
  eye_socket_top: WorldVec3;
  eye_socket_bottom: WorldVec3;
  cheek_corner: WorldVec3;
  jaw_tip: WorldVec3;
  jaw_guard_corner: WorldVec3;
  skirt_front_corner: WorldVec3;
  skirt_side_outer: WorldVec3;
  skirt_back_edge: WorldVec3;
  gold_horn_base: WorldVec3;
  gold_horn_tip: WorldVec3;
}

export interface OmegamonHeadBlueprintData {
  blueprint: LandmarkBlueprint;
  meshBudget: MeshBudgetConfig;
  landmarks: OmegamonHeadLandmarks;
  sampleHelmetFrontHalfX: (worldY: number) => number | null;
  sampleHelmetBackHalfX: (worldY: number) => number | null;
  sampleHelmetSideZ: (worldY: number) => { zBack: number; zFront: number } | null;
  sampleDomeHalfX: (worldY: number) => number;
  sampleOverallFrontHalfX: (worldY: number) => number | null;
  sampleOverallBackHalfX: (worldY: number) => number | null;
  sampleOverallSideZ: (worldY: number) => { zBack: number; zFront: number } | null;
}

function getFrontHalfWidth(row: MeasuredFrontRow): number {
  if (
    typeof row.worldHalfWidthLeft === 'number' &&
    typeof row.worldHalfWidthRight === 'number'
  ) {
    return (row.worldHalfWidthLeft + row.worldHalfWidthRight) * 0.5;
  }
  return row.worldWidth * 0.5;
}

function getBackHalfWidth(row: MeasuredBackRow): number {
  if (
    typeof row.worldHalfWidthLeft === 'number' &&
    typeof row.worldHalfWidthRight === 'number'
  ) {
    return (row.worldHalfWidthLeft + row.worldHalfWidthRight) * 0.5;
  }
  return row.worldWidth * 0.5;
}

function sampleLinear(
  rows: ReadonlyArray<MeasurementRow>,
  worldY: number,
  extractor: (row: MeasurementRow) => number | null,
): number | null {
  let prevY = -Infinity;
  let prevV = 0;
  let hasPrev = false;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const val = extractor(row);
    if (val === null || !Number.isFinite(val)) continue;

    if (Math.abs(row.worldY - worldY) < 1e-6) {
      return val;
    }
    if (row.worldY > worldY) {
      if (!hasPrev) return val;
      const span = row.worldY - prevY;
      const alpha = span > 1e-9 ? (worldY - prevY) / span : 0;
      return prevV + (val - prevV) * alpha;
    }
    prevY = row.worldY;
    prevV = val;
    hasPrev = true;
  }

  return hasPrev ? prevV : null;
}

function sampleSidePair(
  rows: ReadonlyArray<MeasurementRow>,
  worldY: number,
): { zBack: number; zFront: number } | null {
  const zBack = sampleLinear(rows, worldY, (r) => (r.side ? r.side.worldZBack : null));
  const zFront = sampleLinear(rows, worldY, (r) => (r.side ? r.side.worldZFront : null));
  if (zBack === null || zFront === null) return null;
  return { zBack, zFront };
}

let cachedBlueprintData: OmegamonHeadBlueprintData | null = null;

/**
 * Validates and loads the confirmed 19 landmarks and measurement tables
 * for the Omegamon head. Throws immediately if the blueprint schema is invalid
 * or any required confirmed landmark is missing.
 */
export function loadOmegamonHeadBlueprintData(): OmegamonHeadBlueprintData {
  if (cachedBlueprintData) return cachedBlueprintData;

  const validated = validateLandmarkBlueprint(rawLandmarks as unknown);
  if (!validated.ok) {
    throw new Error(`Invalid omegamon-head landmark blueprint: ${validated.error}`);
  }
  const blueprint = validated.blueprint;

  const landmarks: OmegamonHeadLandmarks = {
    center_horn_tip: requireLandmarkWorld(blueprint, 'center_horn_tip'),
    center_horn_base_front: requireLandmarkWorld(blueprint, 'center_horn_base_front'),
    center_horn_base_top: requireLandmarkWorld(blueprint, 'center_horn_base_top'),
    dome_top: requireLandmarkWorld(blueprint, 'dome_top'),
    dome_back: requireLandmarkWorld(blueprint, 'dome_back'),
    brow_peak_center: requireLandmarkWorld(blueprint, 'brow_peak_center'),
    brow_corner_outer: requireLandmarkWorld(blueprint, 'brow_corner_outer'),
    eye_socket_inner: requireLandmarkWorld(blueprint, 'eye_socket_inner'),
    eye_socket_outer: requireLandmarkWorld(blueprint, 'eye_socket_outer'),
    eye_socket_top: requireLandmarkWorld(blueprint, 'eye_socket_top'),
    eye_socket_bottom: requireLandmarkWorld(blueprint, 'eye_socket_bottom'),
    cheek_corner: requireLandmarkWorld(blueprint, 'cheek_corner'),
    jaw_tip: requireLandmarkWorld(blueprint, 'jaw_tip'),
    jaw_guard_corner: requireLandmarkWorld(blueprint, 'jaw_guard_corner'),
    skirt_front_corner: requireLandmarkWorld(blueprint, 'skirt_front_corner'),
    skirt_side_outer: requireLandmarkWorld(blueprint, 'skirt_side_outer'),
    skirt_back_edge: requireLandmarkWorld(blueprint, 'skirt_back_edge'),
    gold_horn_base: requireLandmarkWorld(blueprint, 'gold_horn_base'),
    gold_horn_tip: requireLandmarkWorld(blueprint, 'gold_horn_tip'),
  };

  const measurements = rawMeasurements as unknown as MeasurementFile;
  const helmetRows = measurements.parts.helmet_core.rows;
  const overallRows = measurements.rows;

  const sampleHelmetFrontHalfX = (worldY: number): number | null =>
    sampleLinear(helmetRows, worldY, (r) => (r.front ? getFrontHalfWidth(r.front) : null));

  const sampleHelmetBackHalfX = (worldY: number): number | null =>
    sampleLinear(helmetRows, worldY, (r) => (r.back ? getBackHalfWidth(r.back) : null));

  const sampleHelmetSideZ = (worldY: number): { zBack: number; zFront: number } | null =>
    sampleSidePair(helmetRows, worldY);

  const sampleOverallFrontHalfX = (worldY: number): number | null =>
    sampleLinear(overallRows, worldY, (r) => (r.front ? getFrontHalfWidth(r.front) : null));

  const sampleOverallBackHalfX = (worldY: number): number | null =>
    sampleLinear(overallRows, worldY, (r) => (r.back ? getBackHalfWidth(r.back) : null));

  const sampleOverallSideZ = (worldY: number): { zBack: number; zFront: number } | null =>
    sampleSidePair(overallRows, worldY);

  // Between y = 1.8368 and y = 1.8720 the gold_horn exclusion polygon clips ~6-8mm
  // off the outer edge of the dome in helmet_core rows. Bridge smoothly with an
  // elliptical arc anchored to the unclipped endpoints and dome_top.
  const notchY0 = 1.8368;
  const notchY1 = 1.872;
  const notchX0 = sampleHelmetFrontHalfX(notchY0) ?? 0.0818;
  const notchX1 = sampleHelmetFrontHalfX(notchY1) ?? 0.0632;
  const domeTopY = landmarks.dome_top.y;

  const sampleDomeHalfX = (worldY: number): number => {
    if (worldY >= domeTopY) return 0;
    const rawF = sampleHelmetFrontHalfX(worldY);
    const rawB = sampleHelmetBackHalfX(worldY);
    const raw =
      rawF !== null && rawB !== null
        ? (rawF + rawB) * 0.5
        : (rawF ?? rawB ?? 0);

    if (worldY > notchY0 && worldY < notchY1) {
      // Elliptical dome profile centered at y = notchY0..1.815 calibrated to pass through
      // (notchY0, notchX0) and (notchY1, notchX1) without any clipped horn notch.
      const yc = 1.808;
      const denom = Math.sqrt(Math.max(1e-6, 1 - ((notchY0 - yc) / (domeTopY - yc)) ** 2));
      const a0 = notchX0 / denom;
      const denom1 = Math.sqrt(Math.max(1e-6, 1 - ((notchY1 - yc) / (domeTopY - yc)) ** 2));
      const a1 = notchX1 / denom1;
      const u = (worldY - notchY0) / (notchY1 - notchY0);
      const a = a0 + (a1 - a0) * u;
      const dyNorm = Math.min(1, Math.max(0, (worldY - yc) / (domeTopY - yc)));
      const bridged = a * Math.sqrt(Math.max(0, 1 - dyNorm * dyNorm));
      return Math.max(raw, bridged);
    }

    return raw;
  };

  cachedBlueprintData = {
    blueprint,
    meshBudget: blueprint.meshBudget,
    landmarks,
    sampleHelmetFrontHalfX,
    sampleHelmetBackHalfX,
    sampleHelmetSideZ,
    sampleDomeHalfX,
    sampleOverallFrontHalfX,
    sampleOverallBackHalfX,
    sampleOverallSideZ,
  };

  return cachedBlueprintData;
}
