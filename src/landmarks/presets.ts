import omegamonHeadImageUrl from '../../docs/ref/omegamon/head-3view.jpg?url';
import omegamonHeadConfigUrl from '../../docs/specs/measure-configs/omegamon-head.json?url';
import omegamonHeadMeasurementUrl from '../../docs/specs/measurements/omegamon-head.json?url';
import {
  DEFAULT_OMEGAMON_HEAD_MESH_BUDGET,
  type EdgeType,
  type LandmarkEntry,
  type LandmarkPart,
  type MeshBudgetConfig,
} from './schema';

export interface LandmarkTemplateItem {
  id: string;
  label: string;
  part: LandmarkPart;
  symmetric: boolean;
  edgeType: EdgeType;
  notes?: string;
}

export interface LandmarkPresetDefinition {
  id: string;
  name: string;
  imageUrl: string;
  imagePath: string;
  configUrl: string;
  configPath: string;
  measurementUrl?: string;
  recommendedOutputPath: string;
  defaultDownloadName: string;
  defaultMeshBudget: MeshBudgetConfig;
  templates: LandmarkTemplateItem[];
}

export const OMEGAMON_HEAD_TEMPLATES: readonly LandmarkTemplateItem[] = [
  { id: 'center_horn_tip', label: '中央ツノ先端', part: 'helmet_core', symmetric: false, edgeType: 'sharp' },
  { id: 'center_horn_base_front', label: '中央ツノ付け根・前', part: 'helmet_core', symmetric: false, edgeType: 'sharp' },
  { id: 'center_horn_base_top', label: '中央ツノ付け根・上', part: 'helmet_core', symmetric: false, edgeType: 'sharp' },
  { id: 'dome_top', label: '後頭部ドーム頂点', part: 'helmet_core', symmetric: false, edgeType: 'smooth' },
  { id: 'dome_back', label: '後頭部ドーム後端', part: 'helmet_core', symmetric: false, edgeType: 'smooth' },
  { id: 'brow_peak_center', label: '額の峰・V字ひさし中央', part: 'helmet_core', symmetric: false, edgeType: 'sharp' },
  { id: 'brow_corner_outer', label: 'V字ひさし外角', part: 'helmet_core', symmetric: true, edgeType: 'sharp' },
  { id: 'eye_socket_inner', label: '眼窩・目頭', part: 'helmet_core', symmetric: true, edgeType: 'sharp' },
  { id: 'eye_socket_outer', label: '眼窩・目尻', part: 'helmet_core', symmetric: true, edgeType: 'sharp' },
  { id: 'eye_socket_top', label: '眼窩・上縁', part: 'helmet_core', symmetric: true, edgeType: 'sharp' },
  { id: 'eye_socket_bottom', label: '眼窩・下縁', part: 'helmet_core', symmetric: true, edgeType: 'sharp' },
  { id: 'cheek_corner', label: '頬ガード外角', part: 'helmet_core', symmetric: true, edgeType: 'sharp' },
  { id: 'jaw_tip', label: '顎先', part: 'helmet_core', symmetric: false, edgeType: 'sharp' },
  { id: 'jaw_guard_corner', label: '顎ガード下角', part: 'helmet_core', symmetric: true, edgeType: 'sharp' },
  { id: 'skirt_front_corner', label: '兜スカート前角', part: 'helmet_core', symmetric: true, edgeType: 'sharp' },
  { id: 'skirt_side_outer', label: '兜スカート側面最外端', part: 'helmet_core', symmetric: true, edgeType: 'sharp' },
  { id: 'skirt_back_edge', label: '兜スカート後端', part: 'helmet_core', symmetric: false, edgeType: 'sharp' },
  { id: 'gold_horn_base', label: '左右金ツノ付け根', part: 'gold_horn', symmetric: true, edgeType: 'sharp' },
  { id: 'gold_horn_tip', label: '左右金ツノ先端', part: 'gold_horn', symmetric: true, edgeType: 'sharp' },
];

export const BUILTIN_PRESETS: readonly LandmarkPresetDefinition[] = [
  {
    id: 'omegamon-head',
    name: 'オメガモン頭部 (head-3view)',
    imageUrl: omegamonHeadImageUrl,
    imagePath: 'docs/ref/omegamon/head-3view.jpg',
    configUrl: omegamonHeadConfigUrl,
    configPath: 'docs/specs/measure-configs/omegamon-head.json',
    measurementUrl: omegamonHeadMeasurementUrl,
    recommendedOutputPath: 'docs/specs/landmarks/omegamon-head.json',
    defaultDownloadName: 'omegamon-head-landmarks.json',
    defaultMeshBudget: DEFAULT_OMEGAMON_HEAD_MESH_BUDGET,
    templates: [...OMEGAMON_HEAD_TEMPLATES],
  },
];

export function createLandmarksFromTemplates(
  templates: readonly LandmarkTemplateItem[],
): LandmarkEntry[] {
  return templates.map((tpl) => ({
    id: tpl.id,
    label: tpl.label,
    part: tpl.part,
    symmetric: tpl.symmetric,
    edgeType: tpl.edgeType,
    views: {},
    world: null,
    yDiscrepancy: null,
    ...(tpl.notes ? { notes: tpl.notes } : {}),
  }));
}

export function getPresetById(id: string): LandmarkPresetDefinition {
  const found = BUILTIN_PRESETS.find((preset) => preset.id === id);
  return found ?? BUILTIN_PRESETS[0];
}
