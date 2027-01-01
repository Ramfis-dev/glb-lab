import {
  LandmarkCanvas,
  type CanvasHoverInfo,
  type CanvasOverlayOptions,
  type CanvasToolMode,
} from './LandmarkCanvas';
import {
  parseMeasureConfigJson,
  pixelToViewPin,
  recalculateLandmarks,
  roundNum,
  synthesizeLandmarkWorld,
  tToPixelY,
} from './coords';
import {
  BUILTIN_PRESETS,
  createLandmarksFromTemplates,
  getLandmarkHint,
  getPresetById,
  type LandmarkPresetDefinition,
} from './presets';
import {
  LANDMARK_SCHEMA_VERSION,
  validateLandmarkBlueprint,
  type EdgeType,
  type LandmarkBlueprint,
  type LandmarkEntry,
  type MeasureCalibrationSpec,
  type MeshBudgetConfig,
  type ResolvedViewCalibration,
  type ViewName,
} from './schema';

type SidebarTab = 'landmarks' | 'mesh' | 'json';

interface HistorySnapshot {
  landmarks: LandmarkEntry[];
  selectedId: string | null;
}

const VIEW_ORDER: readonly ViewName[] = ['front', 'side', 'back'];
const STANDARD_PARTS = ['helmet_core', 'gold_horn', 'eye', 'neck'] as const;
const MAX_UNDO_STEPS = 100;
const STORAGE_PREFIX = 'glb-lab:landmark-picker:v1:';

const EDGE_LABELS: Record<EdgeType, string> = {
  sharp: 'sharp (鋭角)',
  smooth: 'smooth (滑曲)',
  bevel: 'bevel (面取り)',
};

const SOURCE_LABELS: Record<ResolvedViewCalibration['centerRefSource'], string> = {
  measured: '実測',
  config: '設定',
  crop_center: '仮(クロップ中央)',
  manual: '手動',
};

function cloneLandmarks(list: LandmarkEntry[]): LandmarkEntry[] {
  return list.map((entry) => ({
    ...entry,
    views: {
      ...(entry.views.front ? { front: { ...entry.views.front } } : {}),
      ...(entry.views.side ? { side: { ...entry.views.side } } : {}),
      ...(entry.views.back ? { back: { ...entry.views.back } } : {}),
    },
    world: entry.world ? { ...entry.world } : null,
    yDiscrepancy: entry.yDiscrepancy ? { ...entry.yDiscrepancy } : null,
  }));
}

function fmt(val: number | undefined | null, digits = 4): string {
  if (val === undefined || val === null || !Number.isFinite(val)) return '—';
  const normalized = Math.abs(val) < 10 ** -(digits + 1) ? 0 : val;
  return normalized.toFixed(digits);
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`画像の読み込みに失敗しました: ${src}`));
    img.src = src;
  });
}

function downloadJsonFile(jsonText: string, fileName: string): void {
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function readFileAsText(file: File): Promise<string> {
  return file.text();
}

export class LandmarkPickerApp {
  private readonly root: HTMLElement;
  private canvasController: LandmarkCanvas | null = null;

  private activePreset: LandmarkPresetDefinition = BUILTIN_PRESETS[0];
  private activeImage: HTMLImageElement | null = null;
  private activeImageObjectUrl: string | null = null;
  private activeImagePath = '';
  private calibration: MeasureCalibrationSpec | null = null;
  private landmarks: LandmarkEntry[] = [];
  private selectedId: string | null = null;
  private meshBudget: MeshBudgetConfig = { ...BUILTIN_PRESETS[0].defaultMeshBudget };
  private presetInitialBlueprint: LandmarkBlueprint | null = null;
  private undoStack: HistorySnapshot[] = [];

  private activeTab: SidebarTab = 'landmarks';
  private partFilter = 'all';
  private overlays: CanvasOverlayOptions = {
    showCrops: true,
    showTGrid: true,
    showGuides: true,
    showLabels: true,
  };
  private isDraggingPin = false;
  private disposed = false;

  // DOM references
  private selectPreset!: HTMLSelectElement;
  private inputImageFile!: HTMLInputElement;
  private inputConfigFile!: HTMLInputElement;
  private inputImportJsonFile!: HTMLInputElement;
  private btnToolPin!: HTMLButtonElement;
  private btnToolPan!: HTMLButtonElement;
  private zoomReadout!: HTMLSpanElement;
  private btnUndo!: HTMLButtonElement;
  private btnClearPins!: HTMLButtonElement;
  private btnLoadInitial!: HTMLButtonElement;
  private btnJsonLoadInitial!: HTMLButtonElement;
  private statusBarText!: HTMLSpanElement;
  private cursorCoordsText!: HTMLSpanElement;
  private selectedSummaryText!: HTMLSpanElement;

  private tabButtons!: Record<SidebarTab, HTMLButtonElement>;
  private tabPanels!: Record<SidebarTab, HTMLElement>;

  private statsSummaryEl!: HTMLDivElement;
  private partFilterSelect!: HTMLSelectElement;
  private landmarkListEl!: HTMLUListElement;
  private selectedEditorEl!: HTMLDivElement;
  private meshPanelEl!: HTMLDivElement;
  private jsonTextarea!: HTMLTextAreaElement;
  private jsonFeedbackEl!: HTMLParagraphElement;
  private outputPathBadge!: HTMLSpanElement;

  constructor(root: HTMLElement) {
    this.root = root;
    this.buildDom();
    this.bindGlobalEvents();
    void this.loadPreset(BUILTIN_PRESETS[0].id);
  }

  public onShown(): void {
    this.canvasController?.refreshSize();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('keydown', this.handleWindowKeyDown);
    if (this.activeImageObjectUrl) {
      URL.revokeObjectURL(this.activeImageObjectUrl);
      this.activeImageObjectUrl = null;
    }
    this.canvasController?.dispose();
    this.canvasController = null;
    this.root.replaceChildren();
  }

  private getStorageKey(presetId: string): string {
    return `${STORAGE_PREFIX}${presetId}`;
  }

  private buildDom(): void {
    this.root.innerHTML = `
      <div class="lm-layout">
        <div class="lm-workspace">
          <div class="lm-toolbar" role="toolbar" aria-label="ランドマークツールバー">
            <div class="lm-toolbar-group">
              <select id="lm-preset-select" class="lm-select" aria-label="プリセット選択"></select>
              <button id="lm-btn-load-image" type="button" class="lm-btn">画像読込</button>
              <button id="lm-btn-load-config" type="button" class="lm-btn">設定JSON読込</button>
              <input id="lm-input-image" type="file" accept="image/*" hidden />
              <input id="lm-input-config" type="file" accept=".json,application/json" hidden />
            </div>

            <div class="lm-toolbar-sep" aria-hidden="true"></div>

            <div class="lm-toolbar-group" role="group" aria-label="ツールモード">
              <button id="lm-tool-pin" type="button" class="lm-btn lm-btn-toggle" aria-pressed="true">ピン配置</button>
              <button id="lm-tool-pan" type="button" class="lm-btn lm-btn-toggle" aria-pressed="false">パンのみ</button>
            </div>

            <div class="lm-toolbar-sep" aria-hidden="true"></div>

            <div class="lm-toolbar-group" role="group" aria-label="ズーム・表示範囲">
              <button id="lm-zoom-out" type="button" class="lm-btn lm-btn-icon" aria-label="ズームアウト">−</button>
              <span id="lm-zoom-value" class="lm-zoom-pill">100%</span>
              <button id="lm-zoom-in" type="button" class="lm-btn lm-btn-icon" aria-label="ズームイン">+</button>
              <button id="lm-zoom-fit" type="button" class="lm-btn">フィット</button>
              <button id="lm-focus-front" type="button" class="lm-btn">正面</button>
              <button id="lm-focus-side" type="button" class="lm-btn">側面</button>
              <button id="lm-focus-back" type="button" class="lm-btn">背面</button>
            </div>

            <div class="lm-toolbar-sep" aria-hidden="true"></div>

            <div class="lm-toolbar-group" role="group" aria-label="オーバーレイ表示">
              <button id="lm-ov-crops" type="button" class="lm-btn lm-btn-toggle" aria-pressed="true">枠・中心線</button>
              <button id="lm-ov-tgrid" type="button" class="lm-btn lm-btn-toggle" aria-pressed="true">t基準線</button>
              <button id="lm-ov-guides" type="button" class="lm-btn lm-btn-toggle" aria-pressed="true">ガイド線</button>
              <button id="lm-ov-labels" type="button" class="lm-btn lm-btn-toggle" aria-pressed="true">ラベル</button>
            </div>

            <div class="lm-toolbar-sep" aria-hidden="true"></div>

            <div class="lm-toolbar-group">
              <button id="lm-btn-undo" type="button" class="lm-btn" disabled>戻す (Undo)</button>
              <button id="lm-btn-clear-pins" type="button" class="lm-btn lm-btn-danger">ピン削除</button>
              <button id="lm-btn-load-initial" type="button" class="lm-btn">仮配置（初期値）を読み込む</button>
            </div>
          </div>

          <div id="lm-canvas-wrap" class="lm-canvas-wrap"></div>

          <div class="lm-coord-bar" role="status" aria-live="polite">
            <span id="lm-cursor-coords" class="lm-mono">カーソル: ビュー上で移動すると座標を表示</span>
            <span id="lm-selected-summary" class="lm-mono lm-muted">選択中: —</span>
            <span id="lm-status-text" class="lm-status-inline">準備完了</span>
          </div>
        </div>

        <aside class="lm-sidebar" aria-label="ランドマーク設定パネル">
          <div class="lm-tabs" role="tablist" aria-label="パネル切替">
            <button id="lm-tab-landmarks" type="button" role="tab" class="lm-tab" aria-selected="true">ランドマーク</button>
            <button id="lm-tab-mesh" type="button" role="tab" class="lm-tab" aria-selected="false">メッシュ・基準</button>
            <button id="lm-tab-json" type="button" role="tab" class="lm-tab" aria-selected="false">JSON入出力</button>
          </div>

          <div id="lm-panel-landmarks" class="lm-tab-panel" role="tabpanel">
            <div class="lm-list-header">
              <div id="lm-stats-summary" class="lm-stats"></div>
              <div class="lm-list-controls">
                <select id="lm-part-filter" class="lm-select lm-select-sm" aria-label="部位フィルタ"></select>
                <button id="lm-btn-add-landmark" type="button" class="lm-btn lm-btn-primary lm-btn-sm">+ 追加</button>
              </div>
            </div>
            <ul id="lm-landmark-list" class="lm-landmark-list" aria-label="ランドマーク一覧"></ul>
            <div id="lm-selected-editor" class="lm-editor-card"></div>
          </div>

          <div id="lm-panel-mesh" class="lm-tab-panel" role="tabpanel" hidden>
            <div id="lm-mesh-panel" class="lm-mesh-panel"></div>
          </div>

          <div id="lm-panel-json" class="lm-tab-panel" role="tabpanel" hidden>
            <div class="lm-json-panel">
              <div class="lm-info-banner">
                <span class="lm-label-sm">推奨保存先（リポジトリ規約）</span>
                <span id="lm-output-path" class="lm-mono lm-path-code"></span>
              </div>
              <div class="lm-json-actions">
                <button id="lm-json-copy" type="button" class="lm-btn lm-btn-primary">JSONコピー</button>
                <button id="lm-json-download" type="button" class="lm-btn">JSONダウンロード</button>
                <button id="lm-json-file-btn" type="button" class="lm-btn">JSONファイル読込</button>
                <button id="lm-json-paste-btn" type="button" class="lm-btn">貼付JSONを読込</button>
                <button id="lm-json-load-initial" type="button" class="lm-btn">仮配置（初期値）を読み込む</button>
                <button id="lm-json-reset" type="button" class="lm-btn lm-btn-danger">初期状態にリセット</button>
                <input id="lm-input-json" type="file" accept=".json,application/json" hidden />
              </div>
              <p id="lm-json-feedback" class="lm-feedback" role="status" aria-live="polite"></p>
              <label class="lm-label-sm" for="lm-json-textarea">プレビュー / 貼付インポート</label>
              <textarea id="lm-json-textarea" class="lm-json-textarea" spellcheck="false" aria-label="ランドマークJSON"></textarea>
            </div>
          </div>

          <footer class="lm-sidebar-footer">
            <button id="lm-footer-copy" type="button" class="lm-btn">JSONコピー</button>
            <button id="lm-footer-download" type="button" class="lm-btn lm-btn-primary">JSONダウンロード</button>
          </footer>
        </aside>
      </div>
    `;

    const q = <T extends HTMLElement>(id: string): T => {
      const el = this.root.querySelector<T>(`#${id}`);
      if (!el) throw new Error(`Landmark Picker 必須要素 #${id} が見つかりません`);
      return el;
    };

    this.selectPreset = q<HTMLSelectElement>('lm-preset-select');
    this.inputImageFile = q<HTMLInputElement>('lm-input-image');
    this.inputConfigFile = q<HTMLInputElement>('lm-input-config');
    this.inputImportJsonFile = q<HTMLInputElement>('lm-input-json');
    this.btnToolPin = q<HTMLButtonElement>('lm-tool-pin');
    this.btnToolPan = q<HTMLButtonElement>('lm-tool-pan');
    this.zoomReadout = q<HTMLSpanElement>('lm-zoom-value');
    this.btnUndo = q<HTMLButtonElement>('lm-btn-undo');
    this.btnClearPins = q<HTMLButtonElement>('lm-btn-clear-pins');
    this.btnLoadInitial = q<HTMLButtonElement>('lm-btn-load-initial');
    this.btnJsonLoadInitial = q<HTMLButtonElement>('lm-json-load-initial');
    this.statusBarText = q<HTMLSpanElement>('lm-status-text');
    this.cursorCoordsText = q<HTMLSpanElement>('lm-cursor-coords');
    this.selectedSummaryText = q<HTMLSpanElement>('lm-selected-summary');

    this.tabButtons = {
      landmarks: q<HTMLButtonElement>('lm-tab-landmarks'),
      mesh: q<HTMLButtonElement>('lm-tab-mesh'),
      json: q<HTMLButtonElement>('lm-tab-json'),
    };
    this.tabPanels = {
      landmarks: q<HTMLElement>('lm-panel-landmarks'),
      mesh: q<HTMLElement>('lm-panel-mesh'),
      json: q<HTMLElement>('lm-panel-json'),
    };

    this.statsSummaryEl = q<HTMLDivElement>('lm-stats-summary');
    this.partFilterSelect = q<HTMLSelectElement>('lm-part-filter');
    this.landmarkListEl = q<HTMLUListElement>('lm-landmark-list');
    this.selectedEditorEl = q<HTMLDivElement>('lm-selected-editor');
    this.meshPanelEl = q<HTMLDivElement>('lm-mesh-panel');
    this.jsonTextarea = q<HTMLTextAreaElement>('lm-json-textarea');
    this.jsonFeedbackEl = q<HTMLParagraphElement>('lm-json-feedback');
    this.outputPathBadge = q<HTMLSpanElement>('lm-output-path');

    // Populate preset options
    for (const preset of BUILTIN_PRESETS) {
      const opt = document.createElement('option');
      opt.value = preset.id;
      opt.textContent = preset.name;
      this.selectPreset.appendChild(opt);
    }

    const canvasWrap = q<HTMLDivElement>('lm-canvas-wrap');
    this.canvasController = new LandmarkCanvas(canvasWrap, {
      onPlacePin: (view, px, py) => this.placePinForSelected(view, px, py),
      onPinDragStart: (landmarkId, view) => this.handlePinDragStart(landmarkId, view),
      onPinMove: (landmarkId, view, px, py) => this.handlePinMove(landmarkId, view, px, py),
      onPinDragEnd: () => this.handlePinDragEnd(),
      onHover: (info) => this.handleHover(info),
      onZoomChange: (percent) => {
        this.zoomReadout.textContent = `${percent}%`;
      },
    });
  }

  private bindGlobalEvents(): void {
    const q = <T extends HTMLElement>(id: string): T =>
      this.root.querySelector<T>(`#${id}`)!;

    this.selectPreset.addEventListener('change', () => {
      void this.loadPreset(this.selectPreset.value);
    });

    q('lm-btn-load-image').addEventListener('click', () => this.inputImageFile.click());
    this.inputImageFile.addEventListener('change', () => {
      const file = this.inputImageFile.files?.[0];
      this.inputImageFile.value = '';
      if (file) void this.handleLoadLocalImage(file);
    });

    q('lm-btn-load-config').addEventListener('click', () => this.inputConfigFile.click());
    this.inputConfigFile.addEventListener('change', () => {
      const file = this.inputConfigFile.files?.[0];
      this.inputConfigFile.value = '';
      if (file) void this.handleLoadLocalConfig(file);
    });

    this.btnToolPin.addEventListener('click', () => this.setToolMode('pin'));
    this.btnToolPan.addEventListener('click', () => this.setToolMode('pan'));

    q('lm-zoom-out').addEventListener('click', () => this.canvasController?.zoomBy(1 / 1.25));
    q('lm-zoom-in').addEventListener('click', () => this.canvasController?.zoomBy(1.25));
    q('lm-zoom-fit').addEventListener('click', () => this.canvasController?.fitToImage());
    q('lm-focus-front').addEventListener('click', () => this.canvasController?.focusOnView('front'));
    q('lm-focus-side').addEventListener('click', () => this.canvasController?.focusOnView('side'));
    q('lm-focus-back').addEventListener('click', () => this.canvasController?.focusOnView('back'));

    const bindOverlayToggle = (id: string, key: keyof CanvasOverlayOptions): void => {
      const btn = q<HTMLButtonElement>(id);
      btn.addEventListener('click', () => {
        this.overlays = { ...this.overlays, [key]: !this.overlays[key] };
        btn.setAttribute('aria-pressed', String(this.overlays[key]));
        this.canvasController?.setOverlays(this.overlays);
      });
    };
    bindOverlayToggle('lm-ov-crops', 'showCrops');
    bindOverlayToggle('lm-ov-tgrid', 'showTGrid');
    bindOverlayToggle('lm-ov-guides', 'showGuides');
    bindOverlayToggle('lm-ov-labels', 'showLabels');

    this.btnUndo.addEventListener('click', () => this.undo());
    this.btnClearPins.addEventListener('click', () => this.clearSelectedPins());
    this.btnLoadInitial.addEventListener('click', () => void this.loadInitialProvisionalData());

    for (const tab of ['landmarks', 'mesh', 'json'] as SidebarTab[]) {
      this.tabButtons[tab].addEventListener('click', () => this.setActiveTab(tab));
    }

    this.partFilterSelect.addEventListener('change', () => {
      this.partFilter = this.partFilterSelect.value;
      this.renderLandmarkList();
    });

    q('lm-btn-add-landmark').addEventListener('click', () => this.addNewLandmark());

    const copyHandler = () => void this.copyJsonToClipboard();
    const downloadHandler = () => this.downloadJson();
    q('lm-json-copy').addEventListener('click', copyHandler);
    q('lm-footer-copy').addEventListener('click', copyHandler);
    q('lm-json-download').addEventListener('click', downloadHandler);
    q('lm-footer-download').addEventListener('click', downloadHandler);

    q('lm-json-file-btn').addEventListener('click', () => this.inputImportJsonFile.click());
    this.inputImportJsonFile.addEventListener('change', () => {
      const file = this.inputImportJsonFile.files?.[0];
      this.inputImportJsonFile.value = '';
      if (file) void this.handleImportJsonFile(file);
    });

    q('lm-json-paste-btn').addEventListener('click', () => {
      this.importJsonText(this.jsonTextarea.value);
    });

    this.btnJsonLoadInitial.addEventListener('click', () => void this.loadInitialProvisionalData());

    q('lm-json-reset').addEventListener('click', () => {
      if (window.confirm('作業中のピン配置を破棄して初期プリセット状態に戻しますか？')) {
        this.resetToPresetDefaults();
      }
    });

    window.addEventListener('keydown', this.handleWindowKeyDown);
  }

  private handleWindowKeyDown = (ev: KeyboardEvent): void => {
    if (this.root.closest('[hidden]')) return;
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !ev.shiftKey) {
      ev.preventDefault();
      this.undo();
      return;
    }
    if (ev.key === 'Delete' || ev.key === 'Backspace') {
      ev.preventDefault();
      this.clearSelectedPins();
    }
  };

  private setToolMode(mode: CanvasToolMode): void {
    this.btnToolPin.setAttribute('aria-pressed', String(mode === 'pin'));
    this.btnToolPan.setAttribute('aria-pressed', String(mode === 'pan'));
    this.canvasController?.setToolMode(mode);
  }

  private setActiveTab(tab: SidebarTab): void {
    this.activeTab = tab;
    for (const key of ['landmarks', 'mesh', 'json'] as SidebarTab[]) {
      const selected = key === tab;
      this.tabButtons[key].setAttribute('aria-selected', String(selected));
      this.tabPanels[key].hidden = !selected;
    }
    if (tab === 'json') {
      this.renderJsonPreview();
    } else if (tab === 'mesh') {
      this.renderMeshAndCalibrationPanel();
    }
  }

  private setStatus(msg: string, tone: 'neutral' | 'warn' | 'error' = 'neutral'): void {
    this.statusBarText.textContent = msg;
    this.statusBarText.classList.remove('is-warn', 'is-error');
    if (tone === 'warn') this.statusBarText.classList.add('is-warn');
    if (tone === 'error') this.statusBarText.classList.add('is-error');
  }

  private setJsonFeedback(msg: string, tone: 'neutral' | 'success' | 'error' = 'neutral'): void {
    this.jsonFeedbackEl.textContent = msg;
    this.jsonFeedbackEl.classList.remove('is-success', 'is-error');
    if (tone === 'success') this.jsonFeedbackEl.classList.add('is-success');
    if (tone === 'error') this.jsonFeedbackEl.classList.add('is-error');
  }

  private async loadPreset(presetId: string): Promise<void> {
    const preset = getPresetById(presetId);
    this.activePreset = preset;
    this.selectPreset.value = preset.id;
    this.outputPathBadge.textContent = preset.recommendedOutputPath;
    this.setStatus(`${preset.name} を読み込み中...`);

    try {
      const [img, cfgRes, measRes, initialRes] = await Promise.all([
        loadHtmlImage(preset.imageUrl),
        fetch(preset.configUrl),
        preset.measurementUrl ? fetch(preset.measurementUrl) : Promise.resolve(null),
        preset.initialLandmarksUrl ? fetch(preset.initialLandmarksUrl) : Promise.resolve(null),
      ]);
      if (!cfgRes.ok) {
        throw new Error(`設定JSONの取得に失敗しました (HTTP ${cfgRes.status})`);
      }
      const cfgRaw: unknown = await cfgRes.json();
      const measRaw: unknown = measRes && measRes.ok ? await measRes.json() : undefined;

      let initialBlueprint: LandmarkBlueprint | null = null;
      if (initialRes && initialRes.ok) {
        const initialRaw: unknown = await initialRes.json();
        const checked = validateLandmarkBlueprint(initialRaw);
        if (checked.ok) {
          initialBlueprint = checked.blueprint;
        }
      }
      this.presetInitialBlueprint = initialBlueprint;
      const noInitial = !initialBlueprint && !preset.initialLandmarksUrl;
      this.btnLoadInitial.disabled = noInitial;
      this.btnJsonLoadInitial.disabled = noInitial;

      const cal = parseMeasureConfigJson(cfgRaw, img.naturalWidth, img.naturalHeight, measRaw);
      cal.configPath = preset.configPath;
      if (!cal.imagePath) cal.imagePath = preset.imagePath;

      if (this.activeImageObjectUrl) {
        URL.revokeObjectURL(this.activeImageObjectUrl);
        this.activeImageObjectUrl = null;
      }

      this.activeImage = img;
      this.activeImagePath = preset.imagePath;
      this.calibration = cal;
      this.undoStack = [];
      this.updateUndoButton();

      const restored = this.tryRestoreFromStorage(preset.id);
      if (restored) {
        // Re-apply stored manual calibration overrides if present
        this.applyStoredCalibrationOverrides(cal, restored.source);
        this.landmarks = recalculateLandmarks(restored.landmarks, cal);
        this.meshBudget = { ...restored.meshBudget };
        this.selectedId = this.landmarks[0]?.id ?? null;
        this.setStatus(`前回の作業状態を復元しました（${this.landmarks.length}項目）。`);
      } else if (initialBlueprint) {
        this.landmarks = recalculateLandmarks(initialBlueprint.landmarks, cal);
        this.meshBudget = { ...initialBlueprint.meshBudget };
        this.selectedId = this.landmarks[0]?.id ?? null;
        const confirmed = this.landmarks.filter((l) => l.world !== null).length;
        this.setStatus(
          `${preset.name} の仮配置を読み込みました（3D確定 ${confirmed}/${this.landmarks.length}）。各ピンをドラッグして微調整できます。`,
        );
      } else {
        this.landmarks = createLandmarksFromTemplates(preset.templates);
        this.meshBudget = { ...preset.defaultMeshBudget };
        this.selectedId = this.landmarks[0]?.id ?? null;
        this.setStatus(
          `${preset.name} 読み込み完了（${img.naturalWidth}×${img.naturalHeight}px / ${this.landmarks.length}項目）。`,
        );
      }

      this.canvasController?.setCalibration(cal);
      this.canvasController?.setImage(img);
      this.canvasController?.setState(this.landmarks, this.selectedId);
      this.renderAll();
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'プリセット読込に失敗しました';
      this.setStatus(msg, 'error');
    }
  }

  private async loadInitialProvisionalData(): Promise<void> {
    if (!this.calibration) return;
    let bp = this.presetInitialBlueprint;
    if (!bp && this.activePreset.initialLandmarksUrl) {
      try {
        const res = await fetch(this.activePreset.initialLandmarksUrl);
        if (res.ok) {
          const raw: unknown = await res.json();
          const checked = validateLandmarkBlueprint(raw);
          if (checked.ok) {
            bp = checked.blueprint;
            this.presetInitialBlueprint = bp;
          }
        }
      } catch {
        // Handled cleanly below
      }
    }
    if (!bp) {
      const msg = 'このプリセットには仮配置データが用意されていません。';
      this.setStatus(msg, 'warn');
      this.setJsonFeedback(msg, 'error');
      return;
    }

    this.pushUndoSnapshot();
    this.landmarks = recalculateLandmarks(bp.landmarks, this.calibration);
    this.meshBudget = { ...bp.meshBudget };
    if (!this.selectedId || !this.landmarks.some((l) => l.id === this.selectedId)) {
      this.selectedId = this.landmarks[0]?.id ?? null;
    }

    this.canvasController?.setState(this.landmarks, this.selectedId);
    this.persistToStorage();
    this.renderAll();

    const confirmed = this.landmarks.filter((l) => l.world !== null).length;
    const msg = `仮配置（初期値）を読み込みました（3D確定 ${confirmed}/${this.landmarks.length}）。戻す(Undo)で直前へ戻せます。`;
    this.setStatus(msg);
    this.setJsonFeedback(msg, 'success');
  }

  private applyStoredCalibrationOverrides(
    target: MeasureCalibrationSpec,
    storedSource: LandmarkBlueprint['source'],
  ): void {
    if (
      storedSource.worldRange.yMax > storedSource.worldRange.yMin &&
      Number.isFinite(storedSource.worldRange.yMin)
    ) {
      target.worldRange = {
        yMin: storedSource.worldRange.yMin,
        yMax: storedSource.worldRange.yMax,
        referenceAxis: 'y',
        worldHeight: roundNum(storedSource.worldRange.yMax - storedSource.worldRange.yMin, 6),
      };
    }
    for (const viewName of VIEW_ORDER) {
      const sv = storedSource.views[viewName];
      const tv = target.views[viewName];
      if (sv && tv && sv.centerRefSource === 'manual' && Number.isFinite(sv.centerRefPx)) {
        tv.centerRefPx = roundNum(sv.centerRefPx, 2);
        tv.centerRefSource = 'manual';
      }
    }
  }

  private async handleLoadLocalImage(file: File): Promise<void> {
    try {
      const url = URL.createObjectURL(file);
      const img = await loadHtmlImage(url);
      if (this.activeImageObjectUrl) {
        URL.revokeObjectURL(this.activeImageObjectUrl);
      }
      this.activeImageObjectUrl = url;
      this.activeImage = img;
      this.activeImagePath = file.name;
      if (this.calibration) {
        this.calibration.imagePath = file.name;
        this.calibration.sourceImage = { width: img.naturalWidth, height: img.naturalHeight };
      }
      this.canvasController?.setImage(img);
      this.renderAll();
      this.setStatus(
        `画像を読み込みました: ${file.name} (${img.naturalWidth}×${img.naturalHeight}px)`,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : '画像読み込みエラー';
      this.setStatus(msg, 'error');
    }
  }

  private async handleLoadLocalConfig(file: File): Promise<void> {
    try {
      const text = await readFileAsText(file);
      const parsed: unknown = JSON.parse(text);
      const imgW = this.activeImage?.naturalWidth;
      const imgH = this.activeImage?.naturalHeight;
      const nextCal = parseMeasureConfigJson(parsed, imgW, imgH);
      nextCal.configPath = file.name;
      this.calibration = nextCal;
      this.landmarks = recalculateLandmarks(this.landmarks, nextCal);
      this.canvasController?.setCalibration(nextCal);
      this.canvasController?.setState(this.landmarks, this.selectedId);
      this.persistToStorage();
      this.renderAll();
      const viewsList = Object.keys(nextCal.views).join(' / ');
      this.setStatus(`設定JSON読込完了: ${file.name} (${viewsList})`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '設定JSONの解析に失敗しました';
      this.setStatus(msg, 'error');
    }
  }

  private pushUndoSnapshot(): void {
    this.undoStack.push({
      landmarks: cloneLandmarks(this.landmarks),
      selectedId: this.selectedId,
    });
    if (this.undoStack.length > MAX_UNDO_STEPS) {
      this.undoStack.shift();
    }
    this.updateUndoButton();
  }

  private undo(): void {
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.landmarks = prev.landmarks;
    this.selectedId = prev.selectedId;
    this.updateUndoButton();
    this.canvasController?.setState(this.landmarks, this.selectedId);
    this.persistToStorage();
    this.renderAll();
    this.setStatus('直前の操作を取り消しました。');
  }

  private updateUndoButton(): void {
    this.btnUndo.disabled = this.undoStack.length === 0;
  }

  private getSelectedLandmark(): LandmarkEntry | null {
    return this.landmarks.find((item) => item.id === this.selectedId) ?? null;
  }

  private placePinForSelected(view: ViewName, px: number, py: number): void {
    if (!this.calibration) return;
    const entry = this.getSelectedLandmark();
    if (!entry) {
      this.setStatus('先に右リストからランドマークを選択してください。', 'warn');
      return;
    }

    this.pushUndoSnapshot();
    const record = pixelToViewPin(view, px, py, this.calibration);
    entry.views[view] = record;
    const syn = synthesizeLandmarkWorld(entry.views, entry.symmetric, this.calibration);
    entry.world = syn.world;
    entry.yDiscrepancy = syn.yDiscrepancy;

    this.canvasController?.setState(this.landmarks, this.selectedId);
    this.persistToStorage();
    this.renderStats();
    this.renderLandmarkList();
    this.renderSelectedEditor();
    this.updateSelectedBarSummary();
    if (this.activeTab === 'json') this.renderJsonPreview();

    if (syn.yDiscrepancy?.warning) {
      this.setStatus(
        `${entry.id} (${view}) 配置 — Yズレ警告: ${syn.yDiscrepancy.deltaMm.toFixed(1)} mm (${syn.yDiscrepancy.deltaPx.toFixed(1)} px)`,
        'warn',
      );
    } else if (entry.world) {
      this.setStatus(
        `${entry.id} 3D確定: (${entry.world.x.toFixed(4)}, ${entry.world.y.toFixed(4)}, ${entry.world.z.toFixed(4)})`,
      );
    } else {
      this.setStatus(
        `${entry.id} (${view}) を配置しました（px=${record.px}, py=${record.py}, t=${record.t.toFixed(4)}）。`,
      );
    }
  }

  private handlePinDragStart(landmarkId: string, _view: ViewName): void {
    this.isDraggingPin = true;
    this.pushUndoSnapshot();
    if (this.selectedId !== landmarkId) {
      this.selectedId = landmarkId;
      this.renderLandmarkList();
    }
  }

  private handlePinMove(landmarkId: string, view: ViewName, px: number, py: number): void {
    if (!this.calibration) return;
    const entry = this.landmarks.find((item) => item.id === landmarkId);
    if (!entry) return;
    entry.views[view] = pixelToViewPin(view, px, py, this.calibration);
    const syn = synthesizeLandmarkWorld(entry.views, entry.symmetric, this.calibration);
    entry.world = syn.world;
    entry.yDiscrepancy = syn.yDiscrepancy;

    this.canvasController?.setState(this.landmarks, this.selectedId);
    this.renderSelectedEditor();
    this.updateSelectedBarSummary();
  }

  private handlePinDragEnd(): void {
    this.isDraggingPin = false;
    this.persistToStorage();
    this.renderStats();
    this.renderLandmarkList();
    if (this.activeTab === 'json') this.renderJsonPreview();
    const entry = this.getSelectedLandmark();
    if (entry?.yDiscrepancy?.warning) {
      this.setStatus(
        `${entry.id} 移動完了 — Yズレ警告: ${entry.yDiscrepancy.deltaMm.toFixed(1)} mm (${entry.yDiscrepancy.deltaPx.toFixed(1)} px)`,
        'warn',
      );
    } else if (entry?.world) {
      this.setStatus(
        `${entry.id} 更新: (${entry.world.x.toFixed(4)}, ${entry.world.y.toFixed(4)}, ${entry.world.z.toFixed(4)})`,
      );
    }
  }

  private handleHover(info: CanvasHoverInfo | null): void {
    if (!info) {
      this.cursorCoordsText.textContent = 'カーソル: ビュー上で移動すると座標を表示';
      return;
    }
    if (!info.view) {
      this.cursorCoordsText.textContent = `範囲外 px=(${info.px.toFixed(1)}, ${info.py.toFixed(1)})`;
      return;
    }
    const axisPart =
      info.view === 'side'
        ? `Z=${fmt(info.worldZ)} Y=${fmt(info.worldY)}`
        : `X=${fmt(info.worldX)} Y=${fmt(info.worldY)}`;
    this.cursorCoordsText.textContent = `[${info.view}] px=(${info.px.toFixed(1)}, ${info.py.toFixed(1)}) t=${fmt(info.t)} | ${axisPart}`;
  }

  private clearSelectedPins(): void {
    const entry = this.getSelectedLandmark();
    if (!entry) return;
    if (!entry.views.front && !entry.views.side && !entry.views.back) return;
    this.pushUndoSnapshot();
    entry.views = {};
    entry.world = null;
    entry.yDiscrepancy = null;
    this.canvasController?.setState(this.landmarks, this.selectedId);
    this.persistToStorage();
    this.renderAll();
    this.setStatus(`${entry.id} の全ピンを削除しました。`);
  }

  private clearSingleViewPin(view: ViewName): void {
    const entry = this.getSelectedLandmark();
    if (!entry || !entry.views[view] || !this.calibration) return;
    this.pushUndoSnapshot();
    delete entry.views[view];
    const syn = synthesizeLandmarkWorld(entry.views, entry.symmetric, this.calibration);
    entry.world = syn.world;
    entry.yDiscrepancy = syn.yDiscrepancy;
    this.canvasController?.setState(this.landmarks, this.selectedId);
    this.persistToStorage();
    this.renderAll();
    this.setStatus(`${entry.id} の ${view} ピンを削除しました。`);
  }

  private snapFrontCenterFromSide(): void {
    const entry = this.getSelectedLandmark();
    const frontCal = this.calibration?.views.front;
    if (!entry || !entry.views.side || !frontCal || !this.calibration) return;
    const py = tToPixelY(frontCal, entry.views.side.t);
    this.placePinForSelected('front', frontCal.centerRefPx, py);
  }

  private alignFrontYToSide(): void {
    const entry = this.getSelectedLandmark();
    const frontCal = this.calibration?.views.front;
    if (!entry || !entry.views.front || !entry.views.side || !frontCal || !this.calibration) return;
    const py = tToPixelY(frontCal, entry.views.side.t);
    this.placePinForSelected('front', entry.views.front.px, py);
  }

  private addNewLandmark(): void {
    let idx = this.landmarks.length + 1;
    let newId = `landmark_${idx}`;
    const existing = new Set(this.landmarks.map((l) => l.id));
    while (existing.has(newId)) {
      idx += 1;
      newId = `landmark_${idx}`;
    }

    this.pushUndoSnapshot();
    const item: LandmarkEntry = {
      id: newId,
      label: `新規ランドマーク ${idx}`,
      part: 'helmet_core',
      symmetric: false,
      edgeType: 'sharp',
      views: {},
      world: null,
      yDiscrepancy: null,
    };
    this.landmarks.push(item);
    this.selectedId = newId;
    this.partFilter = 'all';
    this.canvasController?.setState(this.landmarks, this.selectedId);
    this.persistToStorage();
    this.renderAll();
    this.setStatus(`新規ランドマーク "${newId}" を追加しました。`);
  }

  private deleteSelectedLandmark(): void {
    const entry = this.getSelectedLandmark();
    if (!entry) return;
    this.pushUndoSnapshot();
    const idx = this.landmarks.findIndex((l) => l.id === entry.id);
    this.landmarks.splice(idx, 1);
    this.selectedId = this.landmarks[Math.min(idx, this.landmarks.length - 1)]?.id ?? null;
    this.canvasController?.setState(this.landmarks, this.selectedId);
    this.persistToStorage();
    this.renderAll();
    this.setStatus(`ランドマーク "${entry.id}" を削除しました。`);
  }

  private buildBlueprint(): LandmarkBlueprint | null {
    if (!this.calibration) return null;
    const cal = this.calibration;
    return {
      schemaVersion: LANDMARK_SCHEMA_VERSION,
      target: this.activePreset.id,
      recommendedOutputPath: this.activePreset.recommendedOutputPath,
      updatedAt: new Date().toISOString(),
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
        imagePath: this.activeImagePath || cal.imagePath,
        imageWidth: this.activeImage?.naturalWidth ?? cal.sourceImage?.width ?? 0,
        imageHeight: this.activeImage?.naturalHeight ?? cal.sourceImage?.height ?? 0,
        measureConfigName: cal.name,
        ...(cal.configPath ? { measureConfigPath: cal.configPath } : {}),
        worldRange: { ...cal.worldRange },
        views: {
          ...(cal.views.front ? { front: { ...cal.views.front, crop: { ...cal.views.front.crop }, measureYRange: { ...cal.views.front.measureYRange } } } : {}),
          ...(cal.views.side ? { side: { ...cal.views.side, crop: { ...cal.views.side.crop }, measureYRange: { ...cal.views.side.measureYRange } } } : {}),
          ...(cal.views.back ? { back: { ...cal.views.back, crop: { ...cal.views.back.crop }, measureYRange: { ...cal.views.back.measureYRange } } } : {}),
        },
      },
      meshBudget: { ...this.meshBudget },
      landmarks: cloneLandmarks(this.landmarks),
    };
  }

  private persistToStorage(): void {
    const bp = this.buildBlueprint();
    if (!bp) return;
    try {
      window.localStorage.setItem(this.getStorageKey(this.activePreset.id), JSON.stringify(bp));
    } catch {
      // Ignore quota/privacy storage errors cleanly
    }
  }

  private tryRestoreFromStorage(presetId: string): LandmarkBlueprint | null {
    try {
      const rawText = window.localStorage.getItem(this.getStorageKey(presetId));
      if (!rawText) return null;
      const parsed: unknown = JSON.parse(rawText);
      const checked = validateLandmarkBlueprint(parsed);
      return checked.ok ? checked.blueprint : null;
    } catch {
      return null;
    }
  }

  private resetToPresetDefaults(): void {
    try {
      window.localStorage.removeItem(this.getStorageKey(this.activePreset.id));
    } catch {
      // ignore
    }
    void this.loadPreset(this.activePreset.id);
    this.setJsonFeedback('初期プリセット状態へリセットしました。', 'neutral');
  }

  private getJsonString(): string {
    const bp = this.buildBlueprint();
    if (!bp) return '';
    return `${JSON.stringify(bp, null, 2)}\n`;
  }

  private async copyJsonToClipboard(): Promise<void> {
    const json = this.getJsonString();
    if (!json) return;
    try {
      await navigator.clipboard.writeText(json);
      this.setStatus('JSONをクリップボードへコピーしました。');
      this.setJsonFeedback('JSONをクリップボードへコピーしました。', 'success');
    } catch {
      this.setActiveTab('json');
      this.jsonTextarea.value = json;
      this.jsonTextarea.focus();
      this.jsonTextarea.select();
      this.setJsonFeedback(
        '自動コピーに失敗したためテキストを選択しました（Ctrl/Cmd+Cでコピーしてください）。',
        'neutral',
      );
    }
  }

  private downloadJson(): void {
    const json = this.getJsonString();
    if (!json) return;
    const fileName = this.activePreset.defaultDownloadName;
    downloadJsonFile(json, fileName);
    this.setStatus(`${fileName} をダウンロードしました。`);
    this.setJsonFeedback(`${fileName} をダウンロードしました。`, 'success');
  }

  private async handleImportJsonFile(file: File): Promise<void> {
    try {
      const text = await readFileAsText(file);
      this.jsonTextarea.value = text;
      this.importJsonText(text);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'ファイル読込エラー';
      this.setJsonFeedback(msg, 'error');
    }
  }

  private importJsonText(text: string): void {
    if (!text.trim()) {
      this.setJsonFeedback('JSONテキストが空です。', 'error');
      return;
    }
    try {
      const raw: unknown = JSON.parse(text);
      const checked = validateLandmarkBlueprint(raw);
      if (!checked.ok) {
        this.setJsonFeedback(`検証エラー: ${checked.error}`, 'error');
        return;
      }
      const bp = checked.blueprint;
      this.pushUndoSnapshot();
      const nextCal: MeasureCalibrationSpec = {
        name: bp.source.measureConfigName,
        imagePath: bp.source.imagePath,
        ...(bp.source.imageWidth > 0 && bp.source.imageHeight > 0
          ? { sourceImage: { width: bp.source.imageWidth, height: bp.source.imageHeight } }
          : {}),
        ...(bp.source.measureConfigPath ? { configPath: bp.source.measureConfigPath } : {}),
        worldRange: { ...bp.source.worldRange },
        views: bp.source.views,
      };
      this.calibration = nextCal;
      this.meshBudget = { ...bp.meshBudget };
      this.landmarks = recalculateLandmarks(bp.landmarks, nextCal);
      this.selectedId = this.landmarks[0]?.id ?? null;

      this.canvasController?.setCalibration(nextCal);
      this.canvasController?.setState(this.landmarks, this.selectedId);
      this.persistToStorage();
      this.renderAll();
      this.setJsonFeedback(
        `インポート成功: ${this.landmarks.length} 項目を読み込みました。`,
        'success',
      );
      this.setStatus(`JSONインポート完了（${this.landmarks.length}項目）。`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'JSON解析に失敗しました';
      this.setJsonFeedback(`解析エラー: ${msg}`, 'error');
    }
  }

  private renderAll(): void {
    this.renderStats();
    this.renderPartFilterOptions();
    this.renderLandmarkList();
    this.renderSelectedEditor();
    this.updateSelectedBarSummary();
    if (this.activeTab === 'mesh') this.renderMeshAndCalibrationPanel();
    if (this.activeTab === 'json') this.renderJsonPreview();
  }

  private renderStats(): void {
    const total = this.landmarks.length;
    const confirmed = this.landmarks.filter((l) => l.world !== null).length;
    const warnings = this.landmarks.filter((l) => l.yDiscrepancy?.warning).length;
    this.statsSummaryEl.innerHTML = `
      <span class="lm-stat-pill is-ok">3D確定 <strong>${confirmed}/${total}</strong></span>
      <span class="lm-stat-pill ${warnings > 0 ? 'is-warn' : ''}">Yズレ警告 <strong>${warnings}件</strong></span>
    `;
  }

  private renderPartFilterOptions(): void {
    const parts = new Set<string>(STANDARD_PARTS);
    for (const l of this.landmarks) parts.add(l.part);
    const current = this.partFilter;
    this.partFilterSelect.replaceChildren();
    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = '部位: すべて';
    this.partFilterSelect.appendChild(allOpt);
    for (const p of parts) {
      const opt = document.createElement('option');
      opt.value = p;
      opt.textContent = p;
      this.partFilterSelect.appendChild(opt);
    }
    this.partFilterSelect.value = parts.has(current) ? current : 'all';
    this.partFilter = this.partFilterSelect.value;
  }

  private getHintForLandmark(entry: LandmarkEntry): string | undefined {
    return getLandmarkHint(this.activePreset, entry.id) ?? (entry.notes?.trim() || undefined);
  }

  private renderLandmarkList(): void {
    const filtered = this.landmarks.filter(
      (l) => this.partFilter === 'all' || l.part === this.partFilter,
    );
    const items = filtered.map((entry) => {
      const idx = this.landmarks.findIndex((x) => x.id === entry.id) + 1;
      const li = document.createElement('li');
      li.className = 'lm-list-item';
      if (entry.id === this.selectedId) li.classList.add('is-selected');
      if (entry.yDiscrepancy?.warning) li.classList.add('has-warning');

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lm-list-btn';
      const hint = this.getHintForLandmark(entry);
      if (hint) {
        btn.title = `${entry.label}: ${hint}`;
      }
      btn.addEventListener('click', () => {
        this.selectedId = entry.id;
        this.canvasController?.setState(this.landmarks, this.selectedId);
        this.renderLandmarkList();
        this.renderSelectedEditor();
        this.updateSelectedBarSummary();
      });

      const topRow = document.createElement('div');
      topRow.className = 'lm-list-row-top';
      const title = document.createElement('span');
      title.className = 'lm-list-title';
      title.textContent = `${idx}. ${entry.label}`;

      const badges = document.createElement('span');
      badges.className = 'lm-list-badges';

      for (const [key, ch] of [
        ['front', 'F'],
        ['side', 'S'],
        ['back', 'B'],
      ] as const) {
        const pill = document.createElement('span');
        pill.className = `lm-dot-pill${entry.views[key] ? ' is-set' : ''}`;
        pill.textContent = ch;
        badges.appendChild(pill);
      }

      if (entry.world) {
        const ok = document.createElement('span');
        ok.className = 'lm-mini-tag is-3d';
        ok.textContent = '3D';
        badges.appendChild(ok);
      }
      if (entry.yDiscrepancy?.warning) {
        const warn = document.createElement('span');
        warn.className = 'lm-mini-tag is-warn';
        warn.textContent = '⚠Y';
        badges.appendChild(warn);
      }

      topRow.append(title, badges);

      const metaRow = document.createElement('div');
      metaRow.className = 'lm-list-row-meta';
      metaRow.textContent = `${entry.id} · ${entry.part} · ${entry.edgeType}${entry.symmetric ? ' · ±X' : ''}`;

      btn.append(topRow, metaRow);
      li.appendChild(btn);
      return li;
    });

    if (items.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'lm-list-empty';
      empty.textContent = '該当するランドマークはありません';
      this.landmarkListEl.replaceChildren(empty);
    } else {
      this.landmarkListEl.replaceChildren(...items);
    }
  }

  private updateSelectedBarSummary(): void {
    const entry = this.getSelectedLandmark();
    if (!entry) {
      this.selectedSummaryText.textContent = '選択中: —';
      return;
    }
    const views = VIEW_ORDER.filter((v) => Boolean(entry.views[v])).join('+');
    if (entry.world) {
      const xStr = entry.symmetric ? `±${fmt(entry.world.x)}` : fmt(entry.world.x);
      this.selectedSummaryText.textContent = `選択: ${entry.id} [${views}] → (${xStr}, ${fmt(entry.world.y)}, ${fmt(entry.world.z)})`;
    } else {
      this.selectedSummaryText.textContent = `選択: ${entry.id} [${views || '未配置'}]`;
    }
  }

  private renderSelectedEditor(): void {
    if (this.isDraggingPin && this.selectedEditorEl.dataset.editingId === this.selectedId) {
      this.refreshEditorCoordsOnly();
      return;
    }

    const entry = this.getSelectedLandmark();
    if (!entry || !this.calibration) {
      this.selectedEditorEl.dataset.editingId = '';
      this.selectedEditorEl.innerHTML = '<div class="lm-empty-note">ランドマークを選択してください</div>';
      return;
    }

    this.selectedEditorEl.dataset.editingId = entry.id;
    const isStandardPart = (STANDARD_PARTS as readonly string[]).includes(entry.part);

    this.selectedEditorEl.innerHTML = `
      <div class="lm-editor-head">
        <span class="lm-editor-title">選択項目を編集</span>
        <button id="lm-ed-delete-item" type="button" class="lm-btn lm-btn-danger lm-btn-xs">この項目を削除</button>
      </div>

      <p id="lm-ed-hint" class="lm-editor-hint" hidden></p>

      <div class="lm-form-grid">
        <label class="lm-field">
          <span class="lm-label-sm">ID (英数字・_)</span>
          <input id="lm-ed-id" class="lm-input lm-mono" type="text" value="" />
        </label>
        <label class="lm-field">
          <span class="lm-label-sm">表示名</span>
          <input id="lm-ed-label" class="lm-input" type="text" value="" />
        </label>
        <label class="lm-field">
          <span class="lm-label-sm">部位 (part)</span>
          <select id="lm-ed-part-select" class="lm-select">
            <option value="helmet_core">helmet_core</option>
            <option value="gold_horn">gold_horn</option>
            <option value="eye">eye</option>
            <option value="neck">neck</option>
            <option value="__custom__">カスタム...</option>
          </select>
        </label>
        <label class="lm-field">
          <span class="lm-label-sm">エッジ種別</span>
          <select id="lm-ed-edge" class="lm-select">
            <option value="sharp">${EDGE_LABELS.sharp}</option>
            <option value="smooth">${EDGE_LABELS.smooth}</option>
            <option value="bevel">${EDGE_LABELS.bevel}</option>
          </select>
        </label>
      </div>

      <label id="lm-ed-part-custom-wrap" class="lm-field" ${isStandardPart ? 'hidden' : ''}>
        <span class="lm-label-sm">カスタム部位名</span>
        <input id="lm-ed-part-custom" class="lm-input lm-mono" type="text" value="" />
      </label>

      <label class="lm-checkbox-row">
        <input id="lm-ed-sym" type="checkbox" />
        <span>左右対称 (±X ペアとして扱う)</span>
      </label>

      <div id="lm-ed-coords-box" class="lm-coords-box"></div>
    `;

    const hintEl = this.selectedEditorEl.querySelector<HTMLParagraphElement>('#lm-ed-hint')!;
    const updateHintEl = (): void => {
      const hintText = this.getHintForLandmark(entry);
      if (hintText) {
        hintEl.textContent = `位置ガイド: ${hintText}`;
        hintEl.hidden = false;
      } else {
        hintEl.textContent = '';
        hintEl.hidden = true;
      }
    };
    updateHintEl();

    const idInput = this.selectedEditorEl.querySelector<HTMLInputElement>('#lm-ed-id')!;
    const labelInput = this.selectedEditorEl.querySelector<HTMLInputElement>('#lm-ed-label')!;
    const partSelect = this.selectedEditorEl.querySelector<HTMLSelectElement>('#lm-ed-part-select')!;
    const customWrap = this.selectedEditorEl.querySelector<HTMLLabelElement>('#lm-ed-part-custom-wrap')!;
    const customPartInput = this.selectedEditorEl.querySelector<HTMLInputElement>('#lm-ed-part-custom')!;
    const edgeSelect = this.selectedEditorEl.querySelector<HTMLSelectElement>('#lm-ed-edge')!;
    const symCheck = this.selectedEditorEl.querySelector<HTMLInputElement>('#lm-ed-sym')!;

    idInput.value = entry.id;
    labelInput.value = entry.label;
    partSelect.value = isStandardPart ? entry.part : '__custom__';
    customPartInput.value = entry.part;
    edgeSelect.value = entry.edgeType;
    symCheck.checked = entry.symmetric;

    this.selectedEditorEl.querySelector<HTMLButtonElement>('#lm-ed-delete-item')!.addEventListener('click', () => {
      this.deleteSelectedLandmark();
    });

    idInput.addEventListener('change', () => {
      const nextId = idInput.value.trim();
      if (!/^[a-zA-Z0-9_]+$/.test(nextId)) {
        this.setStatus('IDは英数字とアンダースコアのみ使用できます。', 'error');
        idInput.value = entry.id;
        return;
      }
      if (nextId !== entry.id && this.landmarks.some((l) => l.id === nextId)) {
        this.setStatus(`ID "${nextId}" は既に存在します。`, 'error');
        idInput.value = entry.id;
        return;
      }
      if (nextId === entry.id) return;
      this.pushUndoSnapshot();
      entry.id = nextId;
      this.selectedId = nextId;
      this.selectedEditorEl.dataset.editingId = nextId;
      updateHintEl();
      this.canvasController?.setState(this.landmarks, this.selectedId);
      this.persistToStorage();
      this.renderLandmarkList();
      this.updateSelectedBarSummary();
      if (this.activeTab === 'json') this.renderJsonPreview();
    });

    labelInput.addEventListener('input', () => {
      entry.label = labelInput.value;
      this.persistToStorage();
      this.renderLandmarkList();
      if (this.activeTab === 'json') this.renderJsonPreview();
    });

    partSelect.addEventListener('change', () => {
      if (partSelect.value === '__custom__') {
        customWrap.hidden = false;
        customPartInput.focus();
        return;
      }
      customWrap.hidden = true;
      this.pushUndoSnapshot();
      entry.part = partSelect.value;
      this.canvasController?.setState(this.landmarks, this.selectedId);
      this.persistToStorage();
      this.renderPartFilterOptions();
      this.renderLandmarkList();
      if (this.activeTab === 'json') this.renderJsonPreview();
    });

    customPartInput.addEventListener('change', () => {
      const val = customPartInput.value.trim();
      if (!val) return;
      this.pushUndoSnapshot();
      entry.part = val;
      this.canvasController?.setState(this.landmarks, this.selectedId);
      this.persistToStorage();
      this.renderPartFilterOptions();
      this.renderLandmarkList();
      if (this.activeTab === 'json') this.renderJsonPreview();
    });

    edgeSelect.addEventListener('change', () => {
      this.pushUndoSnapshot();
      entry.edgeType = edgeSelect.value as EdgeType;
      this.canvasController?.setState(this.landmarks, this.selectedId);
      this.persistToStorage();
      this.renderLandmarkList();
      if (this.activeTab === 'json') this.renderJsonPreview();
    });

    symCheck.addEventListener('change', () => {
      if (!this.calibration) return;
      this.pushUndoSnapshot();
      entry.symmetric = symCheck.checked;
      const syn = synthesizeLandmarkWorld(entry.views, entry.symmetric, this.calibration);
      entry.world = syn.world;
      entry.yDiscrepancy = syn.yDiscrepancy;
      this.canvasController?.setState(this.landmarks, this.selectedId);
      this.persistToStorage();
      this.renderLandmarkList();
      this.refreshEditorCoordsOnly();
      this.updateSelectedBarSummary();
      if (this.activeTab === 'json') this.renderJsonPreview();
    });

    this.refreshEditorCoordsOnly();
  }

  private refreshEditorCoordsOnly(): void {
    const box = this.selectedEditorEl.querySelector<HTMLDivElement>('#lm-ed-coords-box');
    const entry = this.getSelectedLandmark();
    if (!box || !entry || !this.calibration) return;

    const syn = synthesizeLandmarkWorld(entry.views, entry.symmetric, this.calibration);

    const viewRowsHtml = VIEW_ORDER.map((viewName) => {
      const pin = entry.views[viewName];
      if (!pin) {
        return `
          <div class="lm-view-row is-empty">
            <span class="lm-view-tag is-${viewName}">${viewName}</span>
            <span class="lm-muted">未配置</span>
          </div>
        `;
      }
      const axis = viewName === 'side' ? `Z:${fmt(pin.worldZ)}` : `X:${fmt(pin.worldX)}`;
      return `
        <div class="lm-view-row">
          <span class="lm-view-tag is-${viewName}">${viewName}</span>
          <span class="lm-mono lm-view-vals">px(${pin.px.toFixed(1)}, ${pin.py.toFixed(1)}) t=${fmt(pin.t)} ${axis} Y:${fmt(pin.worldY)}</span>
          <button type="button" class="lm-clear-view-btn" data-clear-view="${viewName}" aria-label="${viewName}ピンを削除">×</button>
        </div>
      `;
    }).join('');

    const showSnapCenter = !entry.symmetric && Boolean(entry.views.side) && !entry.views.front && Boolean(this.calibration.views.front);
    const showAlignY = Boolean(syn.yDiscrepancy?.warning);

    const xDisplay =
      syn.partial.x === null
        ? '—'
        : entry.symmetric
          ? `±${fmt(syn.partial.x)}`
          : fmt(syn.partial.x);

    const worldBoxHtml = `
      <div class="lm-world-box ${entry.world ? 'is-ready' : ''}">
        <div class="lm-world-head">
          <span>合成3D座標 (side Y,Z + front X)</span>
          <span class="lm-mini-tag ${entry.world ? 'is-3d' : ''}">${entry.world ? '確定' : '未完成'}</span>
        </div>
        <div class="lm-world-grid lm-mono">
          <div><small>X (${syn.partial.xSource ?? '—'})</small><span>${xDisplay}</span></div>
          <div><small>Y (${syn.partial.ySource ?? '—'})</small><span>${fmt(syn.partial.y)}</span></div>
          <div><small>Z (${syn.partial.zSource ?? '—'})</small><span>${fmt(syn.partial.z)}</span></div>
        </div>
      </div>
    `;

    const yAlertHtml = syn.yDiscrepancy
      ? `<div class="lm-y-diff ${syn.yDiscrepancy.warning ? 'is-warn' : 'is-ok'}">
          ${syn.yDiscrepancy.warning ? '⚠ ' : '✓ '}front/side Y差分: <strong>${syn.yDiscrepancy.deltaMm.toFixed(1)} mm</strong> (${syn.yDiscrepancy.deltaPx.toFixed(1)} px)
          ${syn.yDiscrepancy.warning ? '— ガイド線に合わせて調整推奨（3D合成はside Yを優先）' : ''}
        </div>`
      : '';

    const backAlertHtml = syn.backYDiscrepancy?.warning
      ? `<div class="lm-y-diff is-warn">⚠ back補助 Y差分: <strong>${syn.backYDiscrepancy.deltaMm.toFixed(1)} mm</strong> (${syn.backYDiscrepancy.deltaPx.toFixed(1)} px)</div>`
      : '';

    const helpersHtml =
      showSnapCenter || showAlignY
        ? `<div class="lm-helper-btns">
            ${showSnapCenter ? '<button id="lm-btn-snap-center" type="button" class="lm-btn lm-btn-sm">正面中央(X=0)に配置</button>' : ''}
            ${showAlignY ? '<button id="lm-btn-align-y" type="button" class="lm-btn lm-btn-sm">frontをsideのYに揃える</button>' : ''}
          </div>`
        : '';

    box.innerHTML = `${viewRowsHtml}${worldBoxHtml}${yAlertHtml}${backAlertHtml}${helpersHtml}`;

    box.querySelectorAll<HTMLButtonElement>('[data-clear-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = btn.dataset.clearView as ViewName;
        this.clearSingleViewPin(v);
      });
    });

    box.querySelector<HTMLButtonElement>('#lm-btn-snap-center')?.addEventListener('click', () => {
      this.snapFrontCenterFromSide();
    });
    box.querySelector<HTMLButtonElement>('#lm-btn-align-y')?.addEventListener('click', () => {
      this.alignFrontYToSide();
    });
  }

  private renderMeshAndCalibrationPanel(): void {
    if (!this.calibration) {
      this.meshPanelEl.innerHTML = '<div class="lm-empty-note">キャリブレーション読込中...</div>';
      return;
    }
    const cal = this.calibration;
    const mb = this.meshBudget;

    const viewsCalHtml = VIEW_ORDER.filter((v) => Boolean(cal.views[v]))
      .map((v) => {
        const vc = cal.views[v]!;
        return `
          <div class="lm-cal-view">
            <div class="lm-cal-view-head">
              <span class="lm-view-tag is-${v}">${v}</span>
              <span class="lm-source-badge is-${vc.centerRefSource}">${SOURCE_LABELS[vc.centerRefSource]}</span>
            </div>
            <div class="lm-cal-meta lm-mono">
              crop: x=${vc.crop.x}, y=${vc.crop.y}, w=${vc.crop.width}, h=${vc.crop.height}<br/>
              yRange: ${vc.measureYRange.top}..${vc.measureYRange.bottom} (span=${vc.spanPx}px)${vc.facing ? ` · facing=${vc.facing}` : ''}
            </div>
            <label class="lm-field lm-field-inline">
              <span class="lm-label-sm">centerRefPx</span>
              <input class="lm-input lm-mono" type="number" step="0.25" data-cal-center="${v}" value="${vc.centerRefPx}" />
            </label>
          </div>
        `;
      })
      .join('');

    this.meshPanelEl.innerHTML = `
      <section class="lm-subcard">
        <h3 class="lm-card-title">補間前メッシュ予算 (meshBudget)</h3>
        <div class="lm-form-grid">
          <label class="lm-field">
            <span class="lm-label-sm">基準制御頂点数</span>
            <input id="mb-verts" class="lm-input lm-mono" type="number" min="4" step="1" value="${mb.baseControlVerticesTarget}" />
          </label>
          <label class="lm-field">
            <span class="lm-label-sm">ドーム周方向分割数</span>
            <input id="mb-radial" class="lm-input lm-mono" type="number" min="4" step="1" value="${mb.domeRadialSegments}" />
          </label>
          <label class="lm-field">
            <span class="lm-label-sm">縦リング数</span>
            <input id="mb-rings" class="lm-input lm-mono" type="number" min="2" step="1" value="${mb.verticalRings}" />
          </label>
          <label class="lm-field">
            <span class="lm-label-sm">目標三角面数上限</span>
            <input id="mb-tris" class="lm-input lm-mono" type="number" min="100" step="100" value="${mb.maxTriangles}" />
          </label>
          <label class="lm-field">
            <span class="lm-label-sm">ベベル幅 (<span id="mb-bevel-mm">${(mb.bevelWidthWorld * 1000).toFixed(2)} mm</span>)</span>
            <input id="mb-bevel-w" class="lm-input lm-mono" type="number" min="0" step="0.0005" value="${mb.bevelWidthWorld}" />
          </label>
          <label class="lm-field">
            <span class="lm-label-sm">ベベル分割数</span>
            <input id="mb-bevel-seg" class="lm-input lm-mono" type="number" min="0" step="1" value="${mb.bevelSegments}" />
          </label>
          <label class="lm-field">
            <span class="lm-label-sm">エッジ制御方式</span>
            <select id="mb-strategy" class="lm-select">
              <option value="bevel_and_split">bevel_and_split</option>
              <option value="vertex_split">vertex_split</option>
              <option value="bevel_only">bevel_only</option>
            </select>
          </label>
          <label class="lm-field">
            <span class="lm-label-sm">細分化レベル</span>
            <input id="mb-subdiv" class="lm-input lm-mono" type="number" min="0" max="2" step="1" value="${mb.subdivisionLevel}" />
          </label>
        </div>
        <label class="lm-field">
          <span class="lm-label-sm">メモ</span>
          <textarea id="mb-notes" class="lm-textarea" rows="3"></textarea>
        </label>
      </section>

      <section class="lm-subcard">
        <h3 class="lm-card-title">アセット1 基準キャリブレーション</h3>
        <div class="lm-cal-meta lm-mono">設定: ${cal.name} (${cal.configPath ?? 'custom'})</div>
        <div class="lm-form-grid">
          <label class="lm-field">
            <span class="lm-label-sm">worldRange.yMin</span>
            <input id="cal-ymin" class="lm-input lm-mono" type="number" step="0.01" value="${cal.worldRange.yMin}" />
          </label>
          <label class="lm-field">
            <span class="lm-label-sm">worldRange.yMax</span>
            <input id="cal-ymax" class="lm-input lm-mono" type="number" step="0.01" value="${cal.worldRange.yMax}" />
          </label>
        </div>
        <div class="lm-cal-views">${viewsCalHtml}</div>
      </section>
    `;

    const bindNum = (id: string, onChange: (val: number) => void): void => {
      const input = this.meshPanelEl.querySelector<HTMLInputElement>(`#${id}`)!;
      input.addEventListener('change', () => {
        const val = Number(input.value);
        if (!Number.isFinite(val)) return;
        onChange(val);
        this.persistToStorage();
        if (this.activeTab === 'json') this.renderJsonPreview();
      });
    };

    bindNum('mb-verts', (v) => {
      this.meshBudget.baseControlVerticesTarget = Math.max(4, Math.round(v));
    });
    bindNum('mb-radial', (v) => {
      this.meshBudget.domeRadialSegments = Math.max(4, Math.round(v));
    });
    bindNum('mb-rings', (v) => {
      this.meshBudget.verticalRings = Math.max(2, Math.round(v));
    });
    bindNum('mb-tris', (v) => {
      this.meshBudget.maxTriangles = Math.max(100, Math.round(v));
    });
    const bevelWInput = this.meshPanelEl.querySelector<HTMLInputElement>('#mb-bevel-w')!;
    const bevelMmEl = this.meshPanelEl.querySelector<HTMLSpanElement>('#mb-bevel-mm')!;
    bevelWInput.addEventListener('input', () => {
      const v = Number(bevelWInput.value);
      if (!Number.isFinite(v) || v < 0) return;
      this.meshBudget.bevelWidthWorld = v;
      bevelMmEl.textContent = `${(v * 1000).toFixed(2)} mm`;
      this.persistToStorage();
    });
    bindNum('mb-bevel-seg', (v) => {
      this.meshBudget.bevelSegments = Math.max(0, Math.round(v));
    });
    bindNum('mb-subdiv', (v) => {
      this.meshBudget.subdivisionLevel = Math.max(0, Math.min(2, Math.round(v)));
    });

    const stratSel = this.meshPanelEl.querySelector<HTMLSelectElement>('#mb-strategy')!;
    stratSel.value = mb.edgeControlStrategy;
    stratSel.addEventListener('change', () => {
      this.meshBudget.edgeControlStrategy =
        stratSel.value as MeshBudgetConfig['edgeControlStrategy'];
      this.persistToStorage();
    });

    const notesEl = this.meshPanelEl.querySelector<HTMLTextAreaElement>('#mb-notes')!;
    notesEl.value = mb.notes ?? '';
    notesEl.addEventListener('input', () => {
      this.meshBudget.notes = notesEl.value;
      this.persistToStorage();
    });

    const applyWorldRange = (): void => {
      const yMin = Number(this.meshPanelEl.querySelector<HTMLInputElement>('#cal-ymin')!.value);
      const yMax = Number(this.meshPanelEl.querySelector<HTMLInputElement>('#cal-ymax')!.value);
      if (!Number.isFinite(yMin) || !Number.isFinite(yMax) || yMax <= yMin) {
        this.setStatus('worldRange は yMax > yMin が必要です。', 'error');
        return;
      }
      cal.worldRange = {
        yMin,
        yMax,
        referenceAxis: 'y',
        worldHeight: roundNum(yMax - yMin, 6),
      };
      this.landmarks = recalculateLandmarks(this.landmarks, cal);
      this.canvasController?.setCalibration(cal);
      this.canvasController?.setState(this.landmarks, this.selectedId);
      this.persistToStorage();
      this.renderStats();
      this.renderLandmarkList();
      this.renderSelectedEditor();
      this.updateSelectedBarSummary();
      this.setStatus(`worldRange を更新しました (${yMin} .. ${yMax})。`);
    };

    this.meshPanelEl.querySelector<HTMLInputElement>('#cal-ymin')!.addEventListener('change', applyWorldRange);
    this.meshPanelEl.querySelector<HTMLInputElement>('#cal-ymax')!.addEventListener('change', applyWorldRange);

    this.meshPanelEl.querySelectorAll<HTMLInputElement>('[data-cal-center]').forEach((input) => {
      input.addEventListener('change', () => {
        const vName = input.dataset.calCenter as ViewName;
        const val = Number(input.value);
        const vc = cal.views[vName];
        if (!vc || !Number.isFinite(val)) return;
        vc.centerRefPx = roundNum(val, 2);
        vc.centerRefSource = 'manual';
        this.landmarks = recalculateLandmarks(this.landmarks, cal);
        this.canvasController?.setCalibration(cal);
        this.canvasController?.setState(this.landmarks, this.selectedId);
        this.persistToStorage();
        this.renderStats();
        this.renderLandmarkList();
        this.renderSelectedEditor();
        this.renderMeshAndCalibrationPanel();
        this.updateSelectedBarSummary();
        this.setStatus(`${vName} centerRefPx を ${vc.centerRefPx} に更新しました。`);
      });
    });
  }

  private renderJsonPreview(): void {
    this.jsonTextarea.value = this.getJsonString();
  }
}
