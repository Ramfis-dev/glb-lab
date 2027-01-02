import './style.css';
import { buildOmegamonPartsStub } from './builders/omegamonParts';
import { buildSphereModel } from './builders/sphere';
import { exportObjectToGlb, triggerBlobDownload } from './glb/exporter';
import { loadGlbFromFile } from './glb/loader';
import { LandmarkPickerApp } from './landmarks/LandmarkPickerApp';
import { CaptureApp } from './viewer/CaptureApp';
import {
  SceneViewer,
  type HeadViewAngle,
  type LightingPreset,
} from './viewer/SceneViewer';
import type { SubdivLevel } from './geometry/subdivision';
import type { ModelInspection } from './viewer/inspect';

type SourceKind = 'sphere' | 'omegamon-stub' | 'imported';
type AppMode = 'viewer' | 'landmark' | 'capture';

function getRequiredElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`必須要素 #${id} が見つかりません`);
  }
  return el as T;
}

function formatNumber(value: number, digits = 3): string {
  const normalized = Math.abs(value) < 0.0005 ? 0 : value;
  return normalized.toFixed(digits);
}

function formatBytes(byteLength: number): string {
  if (byteLength < 1024) return `${byteLength} B`;
  return `${(byteLength / 1024).toFixed(1)} KB`;
}

function createStatCell(label: string, value: string): HTMLDivElement {
  const cell = document.createElement('div');
  cell.className = 'stat-cell';

  const labelEl = document.createElement('span');
  labelEl.className = 'stat-label';
  labelEl.textContent = label;

  const valueEl = document.createElement('span');
  valueEl.className = 'stat-value';
  valueEl.textContent = value;

  cell.append(labelEl, valueEl);
  return cell;
}

function getInitialModeFromUrl(): AppMode {
  const params = new URLSearchParams(window.location.search);
  const rawMode = params.get('mode');
  if (rawMode === 'capture') return 'capture';
  if (rawMode === 'landmark') return 'landmark';
  return 'viewer';
}

function syncUrlMode(mode: AppMode): void {
  const url = new URL(window.location.href);
  if (mode === 'landmark' || mode === 'capture') {
    url.searchParams.set('mode', mode);
  } else {
    url.searchParams.delete('mode');
  }
  window.history.replaceState(null, '', url.toString());
}

function bootstrap(): void {
  const viewerStage = getRequiredElement<HTMLElement>('viewer-stage');
  const landmarkStage = getRequiredElement<HTMLElement>('landmark-stage');

  let activeMode: AppMode = getInitialModeFromUrl();
  if (activeMode === 'capture') {
    document.body.classList.add('capture-mode');
    viewerStage.hidden = false;
    landmarkStage.hidden = true;
    const viewport = getRequiredElement<HTMLDivElement>('viewport');
    const captureApp = new CaptureApp(viewport);
    window.addEventListener('beforeunload', () => {
      captureApp.dispose();
    });
    return;
  }

  const btnModeViewer = getRequiredElement<HTMLButtonElement>('btn-mode-viewer');
  const btnModeLandmark = getRequiredElement<HTMLButtonElement>('btn-mode-landmark');
  const dropOverlay = getRequiredElement<HTMLDivElement>('drop-overlay');
  let viewer: SceneViewer | null = null;
  let viewerInitialized = false;
  let landmarkApp: LandmarkPickerApp | null = null;
  let handleLoadFileRef: ((file: File) => Promise<void>) | null = null;
  let dragDepth = 0;

  const setDropOverlayVisible = (visible: boolean): void => {
    dropOverlay.hidden = !visible;
    dropOverlay.setAttribute('aria-hidden', String(!visible));
  };

  const ensureViewerInitialized = (): SceneViewer => {
    if (viewerInitialized && viewer) {
      return viewer;
    }
    viewerInitialized = true;

    const viewport = getRequiredElement<HTMLDivElement>('viewport');
    const hud = getRequiredElement<HTMLElement>('hud');
    const modelBadge = getRequiredElement<HTMLSpanElement>('model-badge');
    const statusEl = getRequiredElement<HTMLParagraphElement>('status-message');

    const btnToggleHud = getRequiredElement<HTMLButtonElement>('btn-toggle-hud');
    const btnDownloadGlb = getRequiredElement<HTMLButtonElement>('btn-download-glb');
    const btnLoadGlb = getRequiredElement<HTMLButtonElement>('btn-load-glb');
    const inputGlbFile = getRequiredElement<HTMLInputElement>('input-glb-file');
    const btnSourceSphere = getRequiredElement<HTMLButtonElement>('btn-source-sphere');
    const btnSourceOmegamon = getRequiredElement<HTMLButtonElement>('btn-source-omegamon');
    const btnToggleGrid = getRequiredElement<HTMLButtonElement>('btn-toggle-grid');
    const btnToggleWireframe = getRequiredElement<HTMLButtonElement>('btn-toggle-wireframe');
    const btnToggleClay = getRequiredElement<HTMLButtonElement>('btn-toggle-clay');
    const btnHeadFront = getRequiredElement<HTMLButtonElement>('btn-head-front');
    const btnHead3Quarter = getRequiredElement<HTMLButtonElement>('btn-head-3quarter');
    const btnHeadSide = getRequiredElement<HTMLButtonElement>('btn-head-side');
    const btnHeadBack = getRequiredElement<HTMLButtonElement>('btn-head-back');
    const btnSubdiv0 = getRequiredElement<HTMLButtonElement>('btn-subdiv-0');
    const btnSubdiv1 = getRequiredElement<HTMLButtonElement>('btn-subdiv-1');
    const btnSubdiv2 = getRequiredElement<HTMLButtonElement>('btn-subdiv-2');
    const btnLightStudio = getRequiredElement<HTMLButtonElement>('btn-light-studio');
    const btnLightOutdoor = getRequiredElement<HTMLButtonElement>('btn-light-outdoor');
    const btnLightDramatic = getRequiredElement<HTMLButtonElement>('btn-light-dramatic');
    const sliderLightAzimuth = getRequiredElement<HTMLInputElement>('slider-light-azimuth');
    const lightAzimuthValue = getRequiredElement<HTMLSpanElement>('light-azimuth-value');
    const btnResetView = getRequiredElement<HTMLButtonElement>('btn-reset-view');

    const boundsSummary = getRequiredElement<HTMLDivElement>('bounds-summary');
    const meshCountEl = getRequiredElement<HTMLSpanElement>('mesh-count');
    const meshListEl = getRequiredElement<HTMLUListElement>('mesh-list');
    const materialCountEl = getRequiredElement<HTMLSpanElement>('material-count');
    const materialListEl = getRequiredElement<HTMLUListElement>('material-list');

    const sceneViewer = new SceneViewer(viewport);
    viewer = sceneViewer;

    let gridVisible = true;
    let wireframeEnabled = false;
    let clayEnabled = false;
    let activeSource: SourceKind = 'sphere';
    let exportFileName = 'sphere.glb';

    const setStatus = (
      message: string,
      tone: 'neutral' | 'success' | 'error' = 'neutral',
    ): void => {
      statusEl.textContent = message;
      statusEl.classList.remove('is-success', 'is-error');
      if (tone === 'success') statusEl.classList.add('is-success');
      if (tone === 'error') statusEl.classList.add('is-error');
    };

    const syncSourceButtons = (kind: SourceKind, badgeLabel: string): void => {
      activeSource = kind;
      modelBadge.textContent = badgeLabel;
      btnSourceSphere.setAttribute('aria-pressed', String(kind === 'sphere'));
      btnSourceOmegamon.setAttribute('aria-pressed', String(kind === 'omegamon-stub'));
    };

    const renderInspection = (inspection: ModelInspection): void => {
      boundsSummary.replaceChildren(
        createStatCell('minY', formatNumber(inspection.bounds.minY)),
        createStatCell('高さ (Y)', formatNumber(inspection.bounds.size[1])),
        createStatCell('ノード数', String(inspection.nodeCount)),
      );

      meshCountEl.textContent = String(inspection.meshes.length);
      if (inspection.meshes.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'info-empty';
        empty.textContent = 'メッシュがありません';
        meshListEl.replaceChildren(empty);
      } else {
        const items = inspection.meshes.map((mesh) => {
          const li = document.createElement('li');
          li.className = 'info-item';

          const head = document.createElement('div');
          head.className = 'info-item-head';
          head.textContent = mesh.name;

          const meta = document.createElement('div');
          meta.className = 'info-item-meta';
          meta.textContent = `親: ${mesh.parentName} / 頂点: ${mesh.vertices} / 面: ${mesh.triangles}`;

          li.append(head, meta);
          return li;
        });
        meshListEl.replaceChildren(...items);
      }

      materialCountEl.textContent = String(inspection.materials.length);
      if (inspection.materials.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'info-empty';
        empty.textContent = 'マテリアルがありません';
        materialListEl.replaceChildren(empty);
      } else {
        const items = inspection.materials.map((mat) => {
          const li = document.createElement('li');
          li.className = 'info-item';

          const head = document.createElement('div');
          head.className = 'info-item-head';

          if (mat.colorHex) {
            const swatch = document.createElement('span');
            swatch.className = 'color-swatch';
            swatch.style.backgroundColor = mat.colorHex;
            head.appendChild(swatch);
          }

          const nameSpan = document.createElement('span');
          nameSpan.textContent = mat.name;
          head.appendChild(nameSpan);

          const parts = [mat.type];
          if (mat.colorHex) parts.push(mat.colorHex);
          if (mat.roughness !== null) parts.push(`R:${mat.roughness.toFixed(2)}`);
          if (mat.metalness !== null) parts.push(`M:${mat.metalness.toFixed(2)}`);

          const meta = document.createElement('div');
          meta.className = 'info-item-meta';
          meta.textContent = parts.join(' / ');

          li.append(head, meta);
          return li;
        });
        materialListEl.replaceChildren(...items);
      }
    };

    const showSphere = (): void => {
      const sphereRoot = buildSphereModel();
      exportFileName = 'sphere.glb';
      const inspection = sceneViewer.setModel(sphereRoot);
      syncSourceButtons('sphere', '球体');
      renderInspection(inspection);
      setStatus(
        `初期球体を生成しました（minY=${formatNumber(inspection.bounds.minY)}）。`,
        'neutral',
      );
    };

    const showOmegamonStub = (): void => {
      const rig = buildOmegamonPartsStub({ includePlaceholders: true });
      exportFileName = 'omegamon-blockout.glb';
      const inspection = sceneViewer.setModel(rig.root);
      syncSourceButtons('omegamon-stub', 'オメガモン比率');
      renderInspection(inspection);
      setStatus(
        `オメガモン比率ブロックを表示中（minY=${formatNumber(inspection.bounds.minY)} / 全高=${formatNumber(inspection.bounds.size[1])}）。`,
        'neutral',
      );
    };

    const handleLoadFile = async (file: File): Promise<void> => {
      setStatus(`${file.name} を読み込み中...`, 'neutral');
      try {
        const loaded = await loadGlbFromFile(file);
        const userExportName = loaded.root.userData?.exportFileName;
        exportFileName =
          typeof userExportName === 'string' && userExportName.length > 0
            ? userExportName
            : 'imported.glb';
        const inspection = sceneViewer.setModel(loaded.root);
        syncSourceButtons('imported', loaded.fileName);
        renderInspection(inspection);
        setStatus(
          `${loaded.fileName} を読み込みました（${formatBytes(loaded.byteLength)} / メッシュ ${inspection.meshes.length}）。`,
          'success',
        );
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'GLBの読み込みに失敗しました';
        setStatus(`読み込みエラー: ${message}`, 'error');
      }
    };
    handleLoadFileRef = handleLoadFile;

    btnToggleHud.addEventListener('click', () => {
      const collapsed = hud.classList.toggle('is-collapsed');
      btnToggleHud.setAttribute('aria-expanded', String(!collapsed));
      btnToggleHud.textContent = collapsed ? '操作を開く' : '閉じる';
    });

    btnDownloadGlb.addEventListener('click', async () => {
      const activeModel = sceneViewer.getActiveModel();
      if (!activeModel) return;

      btnDownloadGlb.disabled = true;
      setStatus(`${exportFileName} を書き出し中...`, 'neutral');

      try {
        const blob = await sceneViewer.withOriginalMaterials((model) => exportObjectToGlb(model));
        triggerBlobDownload(blob, exportFileName);
        setStatus(
          `${exportFileName} をダウンロードしました（${formatBytes(blob.size)}）。`,
          'success',
        );
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'GLBの書き出しに失敗しました';
        setStatus(`書き出しエラー: ${message}`, 'error');
      } finally {
        btnDownloadGlb.disabled = false;
      }
    });

    btnLoadGlb.addEventListener('click', () => {
      inputGlbFile.click();
    });

    inputGlbFile.addEventListener('change', () => {
      const file = inputGlbFile.files?.[0];
      inputGlbFile.value = '';
      if (!file) return;
      void handleLoadFile(file);
    });

    btnSourceSphere.addEventListener('click', () => {
      if (activeSource === 'sphere') return;
      showSphere();
    });

    btnSourceOmegamon.addEventListener('click', () => {
      if (activeSource === 'omegamon-stub') return;
      showOmegamonStub();
    });

    btnToggleGrid.addEventListener('click', () => {
      gridVisible = !gridVisible;
      sceneViewer.setGridVisible(gridVisible);
      btnToggleGrid.setAttribute('aria-pressed', String(gridVisible));
    });

    btnToggleWireframe.addEventListener('click', () => {
      wireframeEnabled = !wireframeEnabled;
      sceneViewer.setWireframe(wireframeEnabled);
      btnToggleWireframe.setAttribute('aria-pressed', String(wireframeEnabled));
    });

    btnToggleClay.addEventListener('click', () => {
      clayEnabled = !clayEnabled;
      sceneViewer.setClayMode(clayEnabled);
      btnToggleClay.setAttribute('aria-pressed', String(clayEnabled));
      setStatus(
        clayEnabled
          ? 'クレイ表示を ON にしました（GLB書き出しは元マテリアルを保持）。'
          : 'クレイ表示を OFF にしました。',
        'neutral',
      );
    });

    const ensureOmegamonVisible = (): void => {
      if (activeSource === 'sphere') {
        showOmegamonStub();
      }
    };

    const bindHeadAngleButton = (
      button: HTMLButtonElement,
      angle: HeadViewAngle,
      label: string,
    ): void => {
      button.addEventListener('click', () => {
        ensureOmegamonVisible();
        sceneViewer.setHeadView(angle, 1.80);
        setStatus(`頭部 ${label} 視点へ移動しました。`, 'neutral');
      });
    };

    bindHeadAngleButton(btnHeadFront, 'front', '正面');
    bindHeadAngleButton(btnHead3Quarter, '3quarter', '斜め45°');
    bindHeadAngleButton(btnHeadSide, 'side', '側面');
    bindHeadAngleButton(btnHeadBack, 'back', '背面');

    const subdivButtons: Record<SubdivLevel, HTMLButtonElement> = {
      0: btnSubdiv0,
      1: btnSubdiv1,
      2: btnSubdiv2,
    };
    const applySubdiv = (level: SubdivLevel): void => {
      const inspection = sceneViewer.setSubdivLevel(level);
      for (const lv of [0, 1, 2] as SubdivLevel[]) {
        subdivButtons[lv].setAttribute('aria-pressed', String(lv === level));
      }
      if (inspection) {
        renderInspection(inspection);
      }
      const suffix =
        level === 0
          ? '制御ケージ（GLB書出し時は常に Level 2）'
          : level === 1
            ? '細分化 1回（GLB書出し時は常に Level 2）'
            : '本番細分化 2回';
      setStatus(`細分化レベルを ${level} に切り替えました：${suffix}。`, 'neutral');
    };

    btnSubdiv0.addEventListener('click', () => applySubdiv(0));
    btnSubdiv1.addEventListener('click', () => applySubdiv(1));
    btnSubdiv2.addEventListener('click', () => applySubdiv(2));

    const lightingButtons: Record<LightingPreset, HTMLButtonElement> = {
      studio: btnLightStudio,
      outdoor: btnLightOutdoor,
      dramatic: btnLightDramatic,
    };
    const lightingLabels: Record<LightingPreset, string> = {
      studio: 'スタジオ',
      outdoor: '屋外',
      dramatic: 'ドラマ',
    };

    const applyLightingPreset = (preset: LightingPreset): void => {
      sceneViewer.setLightingPreset(preset);
      for (const key of Object.keys(lightingButtons) as LightingPreset[]) {
        lightingButtons[key].setAttribute('aria-pressed', String(key === preset));
      }
      setStatus(`照明プリセットを「${lightingLabels[preset]}」に切り替えました。`, 'neutral');
    };

    btnLightStudio.addEventListener('click', () => applyLightingPreset('studio'));
    btnLightOutdoor.addEventListener('click', () => applyLightingPreset('outdoor'));
    btnLightDramatic.addEventListener('click', () => applyLightingPreset('dramatic'));

    sliderLightAzimuth.addEventListener('input', () => {
      const deg = Number(sliderLightAzimuth.value);
      sceneViewer.setKeyLightAzimuth(deg);
      lightAzimuthValue.textContent = `${Math.round(deg)}°`;
    });

    btnResetView.addEventListener('click', () => {
      sceneViewer.resetView();
    });

    showSphere();
    return sceneViewer;
  };

  const ensureLandmarkInitialized = (): LandmarkPickerApp => {
    if (!landmarkApp) {
      landmarkApp = new LandmarkPickerApp(landmarkStage);
    }
    return landmarkApp;
  };

  const setMode = (mode: AppMode, updateUrl = true): void => {
    activeMode = mode;
    const isViewer = mode === 'viewer';

    btnModeViewer.setAttribute('aria-selected', String(isViewer));
    btnModeLandmark.setAttribute('aria-selected', String(!isViewer));
    viewerStage.hidden = !isViewer;
    landmarkStage.hidden = isViewer;

    if (!isViewer) {
      dragDepth = 0;
      setDropOverlayVisible(false);
    }

    if (isViewer) {
      const v = ensureViewerInitialized();
      v.setPaused(false);
    } else {
      viewer?.setPaused(true);
      const lm = ensureLandmarkInitialized();
      lm.onShown();
    }

    if (updateUrl) {
      syncUrlMode(mode);
    }
  };

  btnModeViewer.addEventListener('click', () => setMode('viewer'));
  btnModeLandmark.addEventListener('click', () => setMode('landmark'));

  window.addEventListener('dragenter', (event) => {
    if (activeMode !== 'viewer' || !handleLoadFileRef) return;
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    dragDepth += 1;
    setDropOverlayVisible(true);
  });

  window.addEventListener('dragover', (event) => {
    if (activeMode !== 'viewer' || !handleLoadFileRef) return;
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });

  window.addEventListener('dragleave', (event) => {
    if (activeMode !== 'viewer' || !handleLoadFileRef) return;
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      setDropOverlayVisible(false);
    }
  });

  window.addEventListener('drop', (event) => {
    if (activeMode !== 'viewer' || !handleLoadFileRef) return;
    event.preventDefault();
    dragDepth = 0;
    setDropOverlayVisible(false);

    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    void handleLoadFileRef(file);
  });

  window.addEventListener('beforeunload', () => {
    viewer?.dispose();
    landmarkApp?.dispose();
  });

  setMode(activeMode, false);
}

bootstrap();
