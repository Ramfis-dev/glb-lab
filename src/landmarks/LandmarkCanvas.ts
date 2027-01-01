import { clampPixelToViewCrop, detectViewAtPixel, pixelToViewPin, tToPixelY } from './coords';
import type {
  LandmarkEntry,
  MeasureCalibrationSpec,
  ResolvedViewCalibration,
  ViewName,
} from './schema';

export type CanvasToolMode = 'pin' | 'pan';

export interface CanvasOverlayOptions {
  showCrops: boolean;
  showTGrid: boolean;
  showGuides: boolean;
  showLabels: boolean;
}

export interface CanvasHoverInfo {
  view: ViewName | null;
  px: number;
  py: number;
  t: number | null;
  worldX?: number;
  worldY?: number;
  worldZ?: number;
}

export interface LandmarkCanvasCallbacks {
  onPlacePin: (view: ViewName, px: number, py: number) => void;
  onPinDragStart: (landmarkId: string, view: ViewName) => void;
  onPinMove: (landmarkId: string, view: ViewName, px: number, py: number) => void;
  onPinDragEnd: () => void;
  onHover: (info: CanvasHoverInfo | null) => void;
  onZoomChange: (percent: number) => void;
}

interface ActivePointer {
  id: number;
  x: number;
  y: number;
}

interface PinDragState {
  pointerId: number;
  landmarkId: string;
  view: ViewName;
  started: boolean;
}

interface PendingClickOrPan {
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  isPanning: boolean;
  forcePan: boolean;
}

interface PinchState {
  lastDist: number;
  lastMidX: number;
  lastMidY: number;
}

const VIEW_ORDER: readonly ViewName[] = ['front', 'side', 'back'];

const VIEW_COLORS: Record<ViewName, { stroke: string; badgeBg: string; label: string }> = {
  front: { stroke: '#38bdf8', badgeBg: 'rgba(14, 116, 144, 0.88)', label: 'FRONT (+X右 / -X左)' },
  side: { stroke: '#34d399', badgeBg: 'rgba(4, 120, 87, 0.88)', label: 'SIDE (+Z前)' },
  back: { stroke: '#a78bfa', badgeBg: 'rgba(109, 40, 217, 0.88)', label: 'BACK (補助 / +X左)' },
};

const PART_COLORS: Record<string, string> = {
  helmet_core: '#3b82f6',
  gold_horn: '#f59e0b',
  eye: '#06b6d4',
  neck: '#94a3b8',
};

function getPartColor(part: string): string {
  return PART_COLORS[part] ?? '#ec4899';
}

const MIN_SCALE = 0.08;
const MAX_SCALE = 12;
const PIN_HIT_RADIUS_PX = 14;
const PAN_DRAG_THRESHOLD_PX = 6;

export class LandmarkCanvas {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: LandmarkCanvasCallbacks;
  private readonly resizeObserver: ResizeObserver;

  private image: HTMLImageElement | null = null;
  private calibration: MeasureCalibrationSpec | null = null;
  private landmarks: LandmarkEntry[] = [];
  private selectedId: string | null = null;
  private toolMode: CanvasToolMode = 'pin';
  private overlays: CanvasOverlayOptions = {
    showCrops: true,
    showTGrid: true,
    showGuides: true,
    showLabels: true,
  };

  private cssWidth = 1;
  private cssHeight = 1;
  private scale = 1;
  private offsetX = 0;
  private offsetY = 0;
  private hasAutoFitted = false;

  private hoverImgPy: number | null = null;
  private hoverView: ViewName | null = null;
  private spaceHeld = false;

  private readonly activePointers = new Map<number, ActivePointer>();
  private pinDrag: PinDragState | null = null;
  private pendingPan: PendingClickOrPan | null = null;
  private pinchState: PinchState | null = null;

  private rafId: number | null = null;
  private disposed = false;

  constructor(container: HTMLElement, callbacks: LandmarkCanvasCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'lm-canvas';
    this.canvas.setAttribute('aria-label', '三面図ランドマーク配置キャンバス');
    this.canvas.style.touchAction = 'none';
    this.canvas.style.display = 'block';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';

    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('2D Canvas コンテキストの取得に失敗しました。');
    }
    this.ctx = ctx;
    container.appendChild(this.canvas);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('pointercancel', this.handlePointerUp);
    this.canvas.addEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);

    this.handleResize();
  }

  public setImage(image: HTMLImageElement | null): void {
    this.image = image;
    this.hasAutoFitted = false;
    if (this.image && this.cssWidth > 1 && this.cssHeight > 1) {
      this.fitToImage();
      this.hasAutoFitted = true;
    } else {
      this.requestRender();
    }
  }

  public setCalibration(cal: MeasureCalibrationSpec | null): void {
    this.calibration = cal;
    this.requestRender();
  }

  public setState(landmarks: LandmarkEntry[], selectedId: string | null): void {
    this.landmarks = landmarks;
    this.selectedId = selectedId;
    this.requestRender();
  }

  public setToolMode(mode: CanvasToolMode): void {
    this.toolMode = mode;
    this.updateCursor();
  }

  public setOverlays(next: Partial<CanvasOverlayOptions>): void {
    this.overlays = { ...this.overlays, ...next };
    this.requestRender();
  }

  public getZoomPercent(): number {
    return Math.round(this.scale * 100);
  }

  public refreshSize(): void {
    this.handleResize();
    if (this.image && !this.hasAutoFitted && this.cssWidth > 1 && this.cssHeight > 1) {
      this.fitToImage();
      this.hasAutoFitted = true;
    }
  }

  public fitToImage(): void {
    if (!this.image || this.cssWidth <= 1 || this.cssHeight <= 1) return;
    const pad = 20;
    const availW = Math.max(1, this.cssWidth - pad * 2);
    const availH = Math.max(1, this.cssHeight - pad * 2);
    const nextScale = Math.min(availW / this.image.naturalWidth, availH / this.image.naturalHeight);
    this.scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, nextScale));
    this.offsetX = (this.cssWidth - this.image.naturalWidth * this.scale) / 2;
    this.offsetY = (this.cssHeight - this.image.naturalHeight * this.scale) / 2;
    this.hasAutoFitted = true;
    this.callbacks.onZoomChange(this.getZoomPercent());
    this.requestRender();
  }

  public focusOnView(viewName: ViewName): void {
    const view = this.calibration?.views[viewName];
    if (!view || this.cssWidth <= 1 || this.cssHeight <= 1) return;
    const pad = 28;
    const availW = Math.max(1, this.cssWidth - pad * 2);
    const availH = Math.max(1, this.cssHeight - pad * 2);
    const nextScale = Math.min(availW / view.crop.width, availH / view.crop.height);
    this.scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, nextScale));
    const cx = view.crop.x + view.crop.width / 2;
    const cy = view.crop.y + view.crop.height / 2;
    this.offsetX = this.cssWidth / 2 - cx * this.scale;
    this.offsetY = this.cssHeight / 2 - cy * this.scale;
    this.hasAutoFitted = true;
    this.callbacks.onZoomChange(this.getZoomPercent());
    this.requestRender();
  }

  public zoomBy(factor: number, anchorCssX?: number, anchorCssY?: number): void {
    const ax = anchorCssX ?? this.cssWidth / 2;
    const ay = anchorCssY ?? this.cssHeight / 2;
    const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, this.scale * factor));
    if (Math.abs(nextScale - this.scale) < 1e-6) return;
    const imgX = (ax - this.offsetX) / this.scale;
    const imgY = (ay - this.offsetY) / this.scale;
    this.scale = nextScale;
    this.offsetX = ax - imgX * this.scale;
    this.offsetY = ay - imgY * this.scale;
    this.callbacks.onZoomChange(this.getZoomPercent());
    this.requestRender();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointercancel', this.handlePointerUp);
    this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.removeEventListener('wheel', this.handleWheel);
    this.canvas.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.canvas.remove();
  }

  private handleResize(): void {
    if (this.disposed) return;
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(Math.floor(rect.width), 0);
    const h = Math.max(Math.floor(rect.height), 0);
    if (w <= 0 || h <= 0) return;

    const prevW = this.cssWidth;
    const prevH = this.cssHeight;
    this.cssWidth = w;
    this.cssHeight = h;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);

    if (this.image && !this.hasAutoFitted) {
      this.fitToImage();
      this.hasAutoFitted = true;
      return;
    }

    if (prevW > 1 && prevH > 1) {
      this.offsetX += (w - prevW) / 2;
      this.offsetY += (h - prevH) / 2;
    }
    this.requestRender();
  }

  private requestRender(): void {
    if (this.disposed || this.rafId !== null) return;
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.render();
    });
  }

  private screenToImage(cssX: number, cssY: number): { px: number; py: number } {
    return {
      px: (cssX - this.offsetX) / this.scale,
      py: (cssY - this.offsetY) / this.scale,
    };
  }

  private imageToScreen(imgX: number, imgY: number): { x: number; y: number } {
    return {
      x: imgX * this.scale + this.offsetX,
      y: imgY * this.scale + this.offsetY,
    };
  }

  private getCanvasCoords(ev: PointerEvent | WheelEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ev.clientX - rect.left,
      y: ev.clientY - rect.top,
    };
  }

  private updateCursor(): void {
    if (this.pinDrag) {
      this.canvas.style.cursor = 'grabbing';
    } else if (this.pendingPan?.isPanning || this.pinchState) {
      this.canvas.style.cursor = 'grabbing';
    } else if (this.toolMode === 'pan' || this.spaceHeld) {
      this.canvas.style.cursor = 'grab';
    } else {
      this.canvas.style.cursor = 'crosshair';
    }
  }

  private hitTestPin(cssX: number, cssY: number): { landmarkId: string; view: ViewName } | null {
    let best: { landmarkId: string; view: ViewName; dist: number; isSelected: boolean } | null = null;
    for (const entry of this.landmarks) {
      const isSelected = entry.id === this.selectedId;
      for (const viewName of VIEW_ORDER) {
        const pin = entry.views[viewName];
        if (!pin) continue;
        const sc = this.imageToScreen(pin.px, pin.py);
        const dist = Math.hypot(cssX - sc.x, cssY - sc.y);
        if (dist > PIN_HIT_RADIUS_PX) continue;
        if (
          !best ||
          (isSelected && !best.isSelected) ||
          (isSelected === best.isSelected && dist < best.dist)
        ) {
          best = { landmarkId: entry.id, view: viewName, dist, isSelected };
        }
      }
    }
    return best ? { landmarkId: best.landmarkId, view: best.view } : null;
  }

  private updateHoverAt(cssX: number, cssY: number): void {
    if (!this.image) {
      this.hoverImgPy = null;
      this.hoverView = null;
      this.callbacks.onHover(null);
      return;
    }
    const { px, py } = this.screenToImage(cssX, cssY);
    this.hoverImgPy = py;

    if (!this.calibration) {
      this.hoverView = null;
      this.callbacks.onHover({
        view: null,
        px: Math.round(px * 10) / 10,
        py: Math.round(py * 10) / 10,
        t: null,
      });
      this.requestRender();
      return;
    }

    const view = detectViewAtPixel(px, py, this.calibration);
    this.hoverView = view;
    if (view) {
      const record = pixelToViewPin(view, px, py, this.calibration);
      this.callbacks.onHover({
        view,
        px: record.px,
        py: record.py,
        t: record.t,
        worldX: record.worldX,
        worldY: record.worldY,
        worldZ: record.worldZ,
      });
    } else {
      this.callbacks.onHover({
        view: null,
        px: Math.round(px * 10) / 10,
        py: Math.round(py * 10) / 10,
        t: null,
      });
    }
    this.requestRender();
  }

  private handleContextMenu = (ev: MouseEvent): void => {
    ev.preventDefault();
  };

  private handleKeyDown = (ev: KeyboardEvent): void => {
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (ev.code === 'Space' && !this.spaceHeld) {
      this.spaceHeld = true;
      this.updateCursor();
    }
  };

  private handleKeyUp = (ev: KeyboardEvent): void => {
    if (ev.code === 'Space') {
      this.spaceHeld = false;
      this.updateCursor();
    }
  };

  private handleWheel = (ev: WheelEvent): void => {
    ev.preventDefault();
    const { x, y } = this.getCanvasCoords(ev);
    const factor = ev.deltaY < 0 ? 1.14 : 1 / 1.14;
    this.zoomBy(factor, x, y);
  };

  private handlePointerDown = (ev: PointerEvent): void => {
    const pos = this.getCanvasCoords(ev);
    this.activePointers.set(ev.pointerId, { id: ev.pointerId, x: pos.x, y: pos.y });
    this.canvas.setPointerCapture(ev.pointerId);

    // 2-pointer pinch start
    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      this.pinchState = {
        lastDist: dist,
        lastMidX: (pts[0].x + pts[1].x) / 2,
        lastMidY: (pts[0].y + pts[1].y) / 2,
      };
      this.pinDrag = null;
      this.pendingPan = null;
      this.updateCursor();
      return;
    }

    if (this.activePointers.size > 2) return;

    const forcePan =
      this.toolMode === 'pan' || this.spaceHeld || ev.button === 1 || ev.button === 2;

    if (!forcePan && ev.button === 0 && this.calibration) {
      const hit = this.hitTestPin(pos.x, pos.y);
      if (hit) {
        this.pinDrag = {
          pointerId: ev.pointerId,
          landmarkId: hit.landmarkId,
          view: hit.view,
          started: false,
        };
        this.updateCursor();
        return;
      }
    }

    this.pendingPan = {
      pointerId: ev.pointerId,
      startX: pos.x,
      startY: pos.y,
      lastX: pos.x,
      lastY: pos.y,
      isPanning: forcePan,
      forcePan,
    };
    this.updateCursor();
  };

  private handlePointerMove = (ev: PointerEvent): void => {
    const pos = this.getCanvasCoords(ev);
    if (this.activePointers.has(ev.pointerId)) {
      this.activePointers.set(ev.pointerId, { id: ev.pointerId, x: pos.x, y: pos.y });
    }

    // Active pinch gesture
    if (this.pinchState && this.activePointers.size >= 2) {
      const pts = Array.from(this.activePointers.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;

      this.offsetX += midX - this.pinchState.lastMidX;
      this.offsetY += midY - this.pinchState.lastMidY;
      const factor = dist / this.pinchState.lastDist;
      this.zoomBy(factor, midX, midY);
      this.requestRender();

      this.pinchState.lastDist = dist;
      this.pinchState.lastMidX = midX;
      this.pinchState.lastMidY = midY;
      return;
    }

    // Active pin drag
    if (this.pinDrag && this.pinDrag.pointerId === ev.pointerId && this.calibration) {
      const view = this.calibration.views[this.pinDrag.view];
      if (view) {
        if (!this.pinDrag.started) {
          this.pinDrag.started = true;
          this.callbacks.onPinDragStart(this.pinDrag.landmarkId, this.pinDrag.view);
        }
        const rawImg = this.screenToImage(pos.x, pos.y);
        const clamped = clampPixelToViewCrop(rawImg.px, rawImg.py, view);
        this.callbacks.onPinMove(this.pinDrag.landmarkId, this.pinDrag.view, clamped.px, clamped.py);
        this.updateHoverAt(pos.x, pos.y);
      }
      return;
    }

    // Active pan or drag-threshold check
    if (this.pendingPan && this.pendingPan.pointerId === ev.pointerId) {
      const moved = Math.hypot(pos.x - this.pendingPan.startX, pos.y - this.pendingPan.startY);
      if (!this.pendingPan.isPanning && moved >= PAN_DRAG_THRESHOLD_PX) {
        this.pendingPan.isPanning = true;
        this.updateCursor();
      }
      if (this.pendingPan.isPanning) {
        this.offsetX += pos.x - this.pendingPan.lastX;
        this.offsetY += pos.y - this.pendingPan.lastY;
        this.pendingPan.lastX = pos.x;
        this.pendingPan.lastY = pos.y;
        this.requestRender();
        return;
      }
    }

    this.updateHoverAt(pos.x, pos.y);
  };

  private handlePointerUp = (ev: PointerEvent): void => {
    const pos = this.getCanvasCoords(ev);
    if (this.canvas.hasPointerCapture(ev.pointerId)) {
      this.canvas.releasePointerCapture(ev.pointerId);
    }
    this.activePointers.delete(ev.pointerId);

    if (this.activePointers.size < 2) {
      this.pinchState = null;
    }

    if (this.pinDrag && this.pinDrag.pointerId === ev.pointerId) {
      if (this.pinDrag.started) {
        this.callbacks.onPinDragEnd();
      }
      this.pinDrag = null;
      this.updateCursor();
      return;
    }

    if (this.pendingPan && this.pendingPan.pointerId === ev.pointerId) {
      const shouldPlace = !this.pendingPan.isPanning && !this.pendingPan.forcePan;
      this.pendingPan = null;
      this.updateCursor();

      if (shouldPlace && this.calibration && this.image) {
        const { px, py } = this.screenToImage(pos.x, pos.y);
        const view = detectViewAtPixel(px, py, this.calibration);
        if (view) {
          this.callbacks.onPlacePin(view, px, py);
        }
      }
    }
  };

  private handlePointerLeave = (): void => {
    if (this.pinDrag || this.pendingPan?.isPanning) return;
    this.hoverImgPy = null;
    this.hoverView = null;
    this.callbacks.onHover(null);
    this.requestRender();
  };

  private render(): void {
    const ctx = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Clear canvas background
    ctx.fillStyle = '#0f141e';
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);

    if (!this.image) {
      ctx.fillStyle = '#768399';
      ctx.font = '13px -apple-system, BlinkMacSystemFont, "Noto Sans JP", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('三面図画像を読み込み中...', this.cssWidth / 2, this.cssHeight / 2);
      return;
    }

    // Draw image with subtle frame
    const imgW = this.image.naturalWidth * this.scale;
    const imgH = this.image.naturalHeight * this.scale;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 24;
    ctx.fillStyle = '#1e2430';
    ctx.fillRect(this.offsetX, this.offsetY, imgW, imgH);
    ctx.restore();

    ctx.imageSmoothingEnabled = this.scale < 2.2;
    ctx.drawImage(this.image, this.offsetX, this.offsetY, imgW, imgH);

    if (this.calibration) {
      if (this.overlays.showTGrid) {
        this.drawTGrid(ctx, this.calibration);
      }
      if (this.overlays.showCrops) {
        this.drawCropsAndCenterlines(ctx, this.calibration);
      }
      if (this.overlays.showGuides) {
        this.drawHorizontalGuides(ctx, this.calibration);
      }
      this.drawPins(ctx, this.calibration);
    }
  }

  private drawCropsAndCenterlines(
    ctx: CanvasRenderingContext2D,
    cal: MeasureCalibrationSpec,
  ): void {
    for (const viewName of VIEW_ORDER) {
      const view = cal.views[viewName];
      if (!view) continue;
      const palette = VIEW_COLORS[viewName];
      const topLeft = this.imageToScreen(view.crop.x, view.crop.y);
      const rectW = view.crop.width * this.scale;
      const rectH = view.crop.height * this.scale;

      // Crop dashed rectangle
      ctx.save();
      ctx.strokeStyle = palette.stroke;
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(topLeft.x, topLeft.y, rectW, rectH);
      ctx.restore();

      // Center reference line (X=0 or Z=0)
      const cx = this.imageToScreen(view.centerRefPx, 0).x;
      ctx.save();
      ctx.strokeStyle = palette.stroke;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 1.25;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(cx, topLeft.y);
      ctx.lineTo(cx, topLeft.y + rectH);
      ctx.stroke();
      ctx.restore();

      // View corner badge
      ctx.save();
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Noto Sans JP", sans-serif';
      const text = palette.label;
      const metrics = ctx.measureText(text);
      const bw = metrics.width + 12;
      const bh = 20;
      const bx = topLeft.x + 4;
      const by = topLeft.y - bh - 4;
      ctx.fillStyle = palette.badgeBg;
      this.roundRect(ctx, bx, by, bw, bh, 5);
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, bx + 6, by + bh / 2 + 0.5);

      // Centerline pill at bottom
      const axisText =
        viewName === 'side'
          ? `Z=0 (${view.centerRefPx})`
          : `X=0 (${view.centerRefPx})`;
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      const am = ctx.measureText(axisText);
      const aw = am.width + 8;
      const ah = 16;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.strokeStyle = palette.stroke;
      ctx.lineWidth = 1;
      this.roundRect(ctx, cx - aw / 2, topLeft.y + rectH + 4, aw, ah, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = palette.stroke;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(axisText, cx, topLeft.y + rectH + 4 + ah / 2 + 0.5);
      ctx.restore();
    }
  }

  private drawTGrid(ctx: CanvasRenderingContext2D, cal: MeasureCalibrationSpec): void {
    const { yMin, yMax } = cal.worldRange;
    for (const viewName of VIEW_ORDER) {
      const view = cal.views[viewName];
      if (!view) continue;
      const xLeft = this.imageToScreen(view.crop.x, 0).x;
      const xRight = this.imageToScreen(view.crop.x + view.crop.width, 0).x;

      ctx.save();
      ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';

      for (let i = 0; i <= 10; i += 1) {
        const t = i / 10;
        const imgY = tToPixelY(view, t);
        const sy = this.imageToScreen(0, imgY).y;
        const isBound = i === 0 || i === 10;
        const isMid = i === 5;

        ctx.beginPath();
        ctx.strokeStyle = isBound
          ? 'rgba(248, 250, 252, 0.55)'
          : isMid
            ? 'rgba(148, 163, 184, 0.36)'
            : 'rgba(148, 163, 184, 0.2)';
        ctx.lineWidth = isBound ? 1.25 : 0.9;
        ctx.setLineDash(isBound ? [] : [3, 5]);
        ctx.moveTo(xLeft, sy);
        ctx.lineTo(xRight, sy);
        ctx.stroke();

        if (isBound || isMid || this.scale >= 0.65) {
          const wy = yMin + t * (yMax - yMin);
          const lbl = isBound
            ? `t=${t.toFixed(1)} (${wy.toFixed(3)})`
            : `t=${t.toFixed(1)}`;
          const tw = ctx.measureText(lbl).width;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.68)';
          ctx.fillRect(xLeft + 3, sy - 12, tw + 4, 11);
          ctx.fillStyle = isBound ? '#f1f5f9' : '#cbd5e1';
          ctx.fillText(lbl, xLeft + 5, sy - 1.5);
        }
      }
      ctx.restore();
    }
  }

  private drawCrossViewYLine(
    ctx: CanvasRenderingContext2D,
    cal: MeasureCalibrationSpec,
    t: number,
    color: string,
    label: string,
    skipView: ViewName | null,
    dash: number[],
    alpha: number,
  ): void {
    for (const viewName of VIEW_ORDER) {
      if (viewName === skipView) continue;
      const view = cal.views[viewName];
      if (!view) continue;
      const imgY = tToPixelY(view, t);
      const xLeft = this.imageToScreen(view.crop.x, 0).x;
      const xRight = this.imageToScreen(view.crop.x + view.crop.width, 0).x;
      const sy = this.imageToScreen(0, imgY).y;

      ctx.save();
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 1.6;
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(xLeft, sy);
      ctx.lineTo(xRight, sy);
      ctx.stroke();

      if (label.length > 0) {
        ctx.setLineDash([]);
        ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        const tw = ctx.measureText(label).width;
        const bx = xRight - tw - 10;
        const by = sy - 16;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        this.roundRect(ctx, bx, by, tw + 8, 14, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx + 4, by + 7.5);
      }
      ctx.restore();
    }
  }

  private drawHorizontalGuides(
    ctx: CanvasRenderingContext2D,
    cal: MeasureCalibrationSpec,
  ): void {
    const selected = this.landmarks.find((l) => l.id === this.selectedId);
    if (selected) {
      if (selected.views.side) {
        const sPin = selected.views.side;
        this.drawCrossViewYLine(
          ctx,
          cal,
          sPin.t,
          '#fbbf24',
          `side Y=${sPin.worldY.toFixed(4)}`,
          'side',
          [7, 4],
          0.92,
        );
      }
      if (selected.views.front) {
        const fPin = selected.views.front;
        this.drawCrossViewYLine(
          ctx,
          cal,
          fPin.t,
          '#22d3ee',
          `front Y=${fPin.worldY.toFixed(4)}`,
          'front',
          [5, 4],
          0.85,
        );
      }
    }

    // Subtle hover guide across all views
    if (this.hoverView && this.hoverImgPy !== null) {
      const hView = cal.views[this.hoverView];
      if (hView) {
        const t = (hView.measureYRange.bottom - this.hoverImgPy) / hView.spanPx;
        const wy = cal.worldRange.yMin + t * cal.worldRange.worldHeight;
        this.drawCrossViewYLine(
          ctx,
          cal,
          t,
          '#e2e8f0',
          `Y=${wy.toFixed(3)}`,
          null,
          [2, 4],
          0.42,
        );
      }
    }
  }

  private drawPinShape(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    edgeType: LandmarkEntry['edgeType'],
  ): void {
    ctx.beginPath();
    if (edgeType === 'sharp') {
      ctx.moveTo(x, y - radius * 1.18);
      ctx.lineTo(x + radius * 1.18, y);
      ctx.lineTo(x, y + radius * 1.18);
      ctx.lineTo(x - radius * 1.18, y);
      ctx.closePath();
    } else if (edgeType === 'bevel') {
      const r = radius * 0.95;
      this.roundRect(ctx, x - r, y - r, r * 2, r * 2, Math.max(2, r * 0.35));
    } else {
      ctx.arc(x, y, radius, 0, Math.PI * 2);
    }
  }

  private drawSymGhost(
    ctx: CanvasRenderingContext2D,
    view: ResolvedViewCalibration,
    pinPx: number,
    pinPy: number,
    entry: LandmarkEntry,
    isSelected: boolean,
  ): void {
    const mirrorPx = 2 * view.centerRefPx - pinPx;
    if (Math.abs(mirrorPx - pinPx) < 4) return;
    const sc = this.imageToScreen(pinPx, pinPy);
    const mc = this.imageToScreen(mirrorPx, pinPy);
    const color = getPartColor(entry.part);

    ctx.save();
    if (isSelected) {
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(sc.x, sc.y);
      ctx.lineTo(mc.x, mc.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = isSelected ? 0.62 : 0.35;
    this.drawPinShape(ctx, mc.x, mc.y, isSelected ? 5.5 : 4, entry.edgeType);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.globalAlpha = isSelected ? 0.35 : 0.2;
    ctx.fill();
    ctx.restore();
  }

  private drawPins(ctx: CanvasRenderingContext2D, cal: MeasureCalibrationSpec): void {
    // Draw unselected first, selected last on top
    const ordered = [...this.landmarks].sort((a, b) => {
      const aSel = a.id === this.selectedId ? 1 : 0;
      const bSel = b.id === this.selectedId ? 1 : 0;
      return aSel - bSel;
    });

    for (let idx = 0; idx < ordered.length; idx += 1) {
      const entry = ordered[idx];
      const listIndex = this.landmarks.findIndex((item) => item.id === entry.id) + 1;
      const isSelected = entry.id === this.selectedId;
      const hasWarning = Boolean(entry.yDiscrepancy?.warning);
      const baseColor = getPartColor(entry.part);

      for (const viewName of VIEW_ORDER) {
        const pin = entry.views[viewName];
        const view = cal.views[viewName];
        if (!pin || !view) continue;

        if (entry.symmetric && (viewName === 'front' || viewName === 'back')) {
          this.drawSymGhost(ctx, view, pin.px, pin.py, entry, isSelected);
        }

        const sc = this.imageToScreen(pin.px, pin.py);
        const radius = isSelected ? 6.5 : 4.8;

        ctx.save();
        if (isSelected) {
          // Crosshair
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(sc.x - 16, sc.y);
          ctx.lineTo(sc.x - 9, sc.y);
          ctx.moveTo(sc.x + 9, sc.y);
          ctx.lineTo(sc.x + 16, sc.y);
          ctx.moveTo(sc.x, sc.y - 16);
          ctx.lineTo(sc.x, sc.y - 9);
          ctx.moveTo(sc.x, sc.y + 9);
          ctx.lineTo(sc.x, sc.y + 16);
          ctx.stroke();

          // Outer glow ring
          ctx.strokeStyle = hasWarning ? '#fbbf24' : '#ffffff';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(sc.x, sc.y, radius + 5, 0, Math.PI * 2);
          ctx.stroke();
        } else if (hasWarning) {
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(sc.x, sc.y, radius + 3.5, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Main pin body
        this.drawPinShape(ctx, sc.x, sc.y, radius, entry.edgeType);
        ctx.fillStyle = baseColor;
        ctx.fill();
        ctx.lineWidth = isSelected ? 2 : 1.5;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        // Inner center dot
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, isSelected ? 1.8 : 1.2, 0, Math.PI * 2);
        ctx.fill();

        // Label pill
        if (this.overlays.showLabels || isSelected) {
          const text = isSelected ? `${listIndex}. ${entry.id}` : `${listIndex}`;
          ctx.font = isSelected
            ? '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace'
            : '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
          const tw = ctx.measureText(text).width;
          const lx = sc.x + (isSelected ? 12 : 8);
          const ly = sc.y - 8;
          const pw = tw + 8;
          const ph = 15;
          ctx.fillStyle = isSelected ? 'rgba(15, 23, 42, 0.94)' : 'rgba(15, 23, 42, 0.78)';
          ctx.strokeStyle = hasWarning ? '#fbbf24' : isSelected ? '#60a5fa' : baseColor;
          ctx.lineWidth = 1;
          this.roundRect(ctx, lx, ly, pw, ph, 4);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = hasWarning ? '#fde68a' : '#f8fafc';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, lx + 4, ly + ph / 2 + 0.5);
        }

        ctx.restore();
      }
    }
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    const cr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + cr, y);
    ctx.lineTo(x + w - cr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + cr);
    ctx.lineTo(x + w, y + h - cr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - cr, y + h);
    ctx.lineTo(x + cr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - cr);
    ctx.lineTo(x, y + cr);
    ctx.quadraticCurveTo(x, y, x + cr, y);
    ctx.closePath();
  }
}
