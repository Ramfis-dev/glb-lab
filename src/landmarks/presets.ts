import omegamonHeadImageUrl from '../../docs/ref/omegamon/head-3view.jpg?url';
import omegamonHeadConfigUrl from '../../docs/specs/measure-configs/omegamon-head.json?url';
import omegamonHeadMeasurementUrl from '../../docs/specs/measurements/omegamon-head.json?url';
import omegamonHeadLandmarksUrl from '../../docs/specs/landmarks/omegamon-head.json?url';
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
  hint?: string;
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
  initialLandmarksUrl?: string;
  recommendedOutputPath: string;
  defaultDownloadName: string;
  defaultMeshBudget: MeshBudgetConfig;
  templates: LandmarkTemplateItem[];
}

export const OMEGAMON_HEAD_TEMPLATES: readonly LandmarkTemplateItem[] = [
  {
    id: 'center_horn_tip',
    label: '中央ツノ先端',
    part: 'helmet_core',
    symmetric: false,
    edgeType: 'sharp',
    hint: '額の中央から伸びる白いツノの最先端（全高 y=2.000 の基準点）',
  },
  {
    id: 'center_horn_base_front',
    label: '中央ツノ付け根・前',
    part: 'helmet_core',
    symmetric: false,
    edgeType: 'sharp',
    hint: '中央ツノの前面の付け根（額のひさし上部に接するV字の下端）',
  },
  {
    id: 'center_horn_base_top',
    label: '中央ツノ付け根・上',
    part: 'helmet_core',
    symmetric: false,
    edgeType: 'sharp',
    hint: '中央ツノの後側の付け根（頭頂ドームからツノが立ち上がる境界）',
  },
  {
    id: 'dome_top',
    label: '後頭部ドーム頂点',
    part: 'helmet_core',
    symmetric: false,
    edgeType: 'smooth',
    hint: '中央ツノの後ろにある丸い後頭部ドームの一番高い位置',
  },
  {
    id: 'dome_back',
    label: '後頭部ドーム後端',
    part: 'helmet_core',
    symmetric: false,
    edgeType: 'smooth',
    hint: '後頭部ドームの後ろ側が、下の兜スカートへ広がり始める境界',
  },
  {
    id: 'brow_peak_center',
    label: '額の峰・V字ひさし中央',
    part: 'helmet_core',
    symmetric: false,
    edgeType: 'sharp',
    hint: '両目の間に張り出す額のV字ひさしの中央先端',
  },
  {
    id: 'brow_corner_outer',
    label: 'V字ひさし外角',
    part: 'helmet_core',
    symmetric: true,
    edgeType: 'sharp',
    hint: '目の上のV字ひさしの外側の角（こめかみ側）',
  },
  {
    id: 'eye_socket_inner',
    label: '眼窩・目頭',
    part: 'helmet_core',
    symmetric: true,
    edgeType: 'sharp',
    hint: '黒い眼窩（目のくぼみ）の鼻側・目頭の角',
  },
  {
    id: 'eye_socket_outer',
    label: '眼窩・目尻',
    part: 'helmet_core',
    symmetric: true,
    edgeType: 'sharp',
    hint: '黒い眼窩（目のくぼみ）の外側・目尻の奥の角',
  },
  {
    id: 'eye_socket_top',
    label: '眼窩・上縁',
    part: 'helmet_core',
    symmetric: true,
    edgeType: 'sharp',
    hint: '瞳の真上にあたる眼窩の上フチ（ひさしの下端）',
  },
  {
    id: 'eye_socket_bottom',
    label: '眼窩・下縁',
    part: 'helmet_core',
    symmetric: true,
    edgeType: 'sharp',
    hint: '瞳の真下にあたる眼窩の下フチ（頬の上端）',
  },
  {
    id: 'cheek_corner',
    label: '頬ガード外角',
    part: 'helmet_core',
    symmetric: true,
    edgeType: 'sharp',
    hint: '目の下の頬装甲が外へ張り出して兜スカートと接する角',
  },
  {
    id: 'jaw_tip',
    label: '顎先',
    part: 'helmet_core',
    symmetric: false,
    edgeType: 'sharp',
    hint: '顎ガードの中央最下端（頭部の下限 y=1.680 の基準点）',
  },
  {
    id: 'jaw_guard_corner',
    label: '顎ガード下角',
    part: 'helmet_core',
    symmetric: true,
    edgeType: 'sharp',
    hint: '顎先から斜め上に伸びる顎ガード下縁の外側の折れ角',
  },
  {
    id: 'skirt_front_corner',
    label: '兜スカート前角',
    part: 'helmet_core',
    symmetric: true,
    edgeType: 'sharp',
    hint: '頬の横から下がる兜の裾（スカート）の前側の尖った角',
  },
  {
    id: 'skirt_side_outer',
    label: '兜スカート側面最外端',
    part: 'helmet_core',
    symmetric: true,
    edgeType: 'sharp',
    hint: '兜の裾（スカート）が左右方向へ最も広く張り出す外端',
  },
  {
    id: 'skirt_back_edge',
    label: '兜スカート後端',
    part: 'helmet_core',
    symmetric: false,
    edgeType: 'sharp',
    hint: '後頭部の下で後ろへ突き出す兜スカートの中央後端',
  },
  {
    id: 'gold_horn_base',
    label: '左右金ツノ付け根',
    part: 'gold_horn',
    symmetric: true,
    edgeType: 'sharp',
    hint: '頭頂の左右側面から生える金色ツノの付け根の中心',
  },
  {
    id: 'gold_horn_tip',
    label: '左右金ツノ先端',
    part: 'gold_horn',
    symmetric: true,
    edgeType: 'sharp',
    hint: '斜め上・後ろへ伸びる金色ツノの先端',
  },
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
    initialLandmarksUrl: omegamonHeadLandmarksUrl,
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

export function getLandmarkHint(
  preset: LandmarkPresetDefinition,
  landmarkId: string,
): string | undefined {
  return preset.templates.find((tpl) => tpl.id === landmarkId)?.hint;
}
