#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

const VIEW_ORDER = ['front', 'side', 'back'];

function parseArgs(argv) {
  const args = {
    configPath: null,
    fullRows: false,
    noDebugImage: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--config' && i + 1 < argv.length) {
      args.configPath = argv[i + 1];
      i += 1;
    } else if (token.startsWith('--config=')) {
      args.configPath = token.slice('--config='.length);
    } else if (token === '--full-rows') {
      args.fullRows = true;
    } else if (token === '--no-debug-image') {
      args.noDebugImage = true;
    } else if (token === '--help' || token === '-h') {
      console.log(
        'Usage: node scripts/measure-silhouette.mjs --config <config.json> [--full-rows] [--no-debug-image]',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }
  if (!args.configPath) {
    throw new Error('Missing required argument: --config <config.json>');
  }
  return args;
}

function round(val, decimals = 4) {
  if (val === null || val === undefined || Number.isNaN(val)) return null;
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function loadImage(absPath) {
  const ext = path.extname(absPath).toLowerCase();
  const buf = fs.readFileSync(absPath);
  if (ext === '.jpg' || ext === '.jpeg') {
    const decoded = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 512 });
    return {
      width: decoded.width,
      height: decoded.height,
      data: decoded.data instanceof Uint8Array ? decoded.data : new Uint8Array(decoded.data),
    };
  }
  if (ext === '.png') {
    const png = PNG.sync.read(buf);
    return {
      width: png.width,
      height: png.height,
      data: new Uint8Array(png.data),
    };
  }
  throw new Error(`Unsupported image format "${ext}". Supported: .jpg, .jpeg, .png`);
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function detectBackgroundRgb(img, patchSize = 30) {
  const { width, height, data } = img;
  const ps = Math.max(1, Math.min(patchSize, Math.floor(Math.min(width, height) / 4)));
  const corners = [
    [0, 0],
    [width - ps, 0],
    [0, height - ps],
    [width - ps, height - ps],
  ];
  const rs = [];
  const gs = [];
  const bs = [];
  for (const [ox, oy] of corners) {
    for (let y = oy; y < oy + ps; y += 2) {
      for (let x = ox; x < ox + ps; x += 2) {
        const idx = (y * width + x) * 4;
        rs.push(data[idx]);
        gs.push(data[idx + 1]);
        bs.push(data[idx + 2]);
      }
    }
  }
  return [Math.round(median(rs)), Math.round(median(gs)), Math.round(median(bs))];
}

function isRatioRect(rect) {
  if (rect.units === 'px') return false;
  if (rect.units === 'ratio') return true;
  return (
    rect.x >= 0 &&
    rect.x <= 1 &&
    rect.y >= 0 &&
    rect.y <= 1 &&
    rect.width >= 0 &&
    rect.width <= 1 &&
    rect.height >= 0 &&
    rect.height <= 1
  );
}

function resolveRect(rect, refW, refH, offsetX = 0, offsetY = 0) {
  const ratio = isRatioRect(rect);
  const x = Math.round((ratio ? rect.x * refW : rect.x) + offsetX);
  const y = Math.round((ratio ? rect.y * refH : rect.y) + offsetY);
  const w = Math.round(ratio ? rect.width * refW : rect.width);
  const h = Math.round(ratio ? rect.height * refH : rect.height);
  return { x, y, width: w, height: h };
}

function clampRect(rect, maxW, maxH) {
  const x0 = clamp(rect.x, 0, maxW);
  const y0 = clamp(rect.y, 0, maxH);
  const x1 = clamp(rect.x + rect.width, x0, maxW);
  const y1 = clamp(rect.y + rect.height, y0, maxH);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function resolveYRange(yRange, imgH, crop) {
  if (!yRange) return null;
  let isRatio = yRange.units === 'ratio';
  if (yRange.units !== 'px' && yRange.units !== 'ratio') {
    isRatio = yRange.top >= 0 && yRange.top <= 1 && yRange.bottom >= 0 && yRange.bottom <= 1;
  }
  const baseOffset = yRange.coordSpace === 'view' ? crop.y : 0;
  const scale = yRange.coordSpace === 'view' ? crop.height : imgH;
  const top = Math.round((isRatio ? yRange.top * scale : yRange.top) + baseOffset);
  const bottom = Math.round((isRatio ? yRange.bottom * scale : yRange.bottom) + baseOffset);
  if (bottom <= top) {
    throw new Error(`Invalid measureYRange: top (${top}) must be < bottom (${bottom})`);
  }
  return {
    top: clamp(top, crop.y, crop.y + crop.height - 1),
    bottom: clamp(bottom, crop.y, crop.y + crop.height - 1),
  };
}

function resolveExcludeRegion(region, img, crop) {
  const isViewSpace = region.coordSpace === 'view';
  const refW = isViewSpace ? crop.width : img.width;
  const refH = isViewSpace ? crop.height : img.height;
  const offX = isViewSpace ? crop.x : 0;
  const offY = isViewSpace ? crop.y : 0;

  if (region.type === 'rect') {
    const r = resolveRect(region, refW, refH, offX, offY);
    return {
      type: 'rect',
      label: region.label || '',
      ...clampRect(r, img.width, img.height),
    };
  }
  if (region.type === 'polygon') {
    const pts = region.points || [];
    if (pts.length < 3) {
      throw new Error(`Polygon excludeRegion "${region.label || ''}" needs at least 3 points`);
    }
    let isRatio = region.units === 'ratio';
    if (region.units !== 'px' && region.units !== 'ratio') {
      isRatio = pts.every(([px, py]) => px >= 0 && px <= 1 && py >= 0 && py <= 1);
    }
    const resolvedPts = pts.map(([px, py]) => [
      Math.round((isRatio ? px * refW : px) + offX),
      Math.round((isRatio ? py * refH : py) + offY),
    ]);
    return {
      type: 'polygon',
      label: region.label || '',
      points: resolvedPts,
    };
  }
  throw new Error(`Unknown excludeRegion type: "${region.type}"`);
}

function pointInPolygon(px, py, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const xi = points[i][0];
    const yi = points[i][1];
    const xj = points[j][0];
    const yj = points[j][1];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function applyExcludeRegions(mask, crop, regions) {
  if (!regions || regions.length === 0) return;
  const { width: w, height: h, x: ox, y: oy } = crop;
  for (const reg of regions) {
    if (reg.type === 'rect') {
      const x0 = clamp(reg.x - ox, 0, w);
      const y0 = clamp(reg.y - oy, 0, h);
      const x1 = clamp(reg.x + reg.width - ox, x0, w);
      const y1 = clamp(reg.y + reg.height - oy, y0, h);
      for (let j = y0; j < y1; j += 1) {
        const rowOff = j * w;
        for (let i = x0; i < x1; i += 1) {
          mask[rowOff + i] = 0;
        }
      }
    } else if (reg.type === 'polygon') {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const [px, py] of reg.points) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      const x0 = clamp(minX - ox, 0, w - 1);
      const x1 = clamp(maxX - ox, 0, w - 1);
      const y0 = clamp(minY - oy, 0, h - 1);
      const y1 = clamp(maxY - oy, 0, h - 1);
      for (let j = y0; j <= y1; j += 1) {
        const imgY = oy + j + 0.5;
        const rowOff = j * w;
        for (let i = x0; i <= x1; i += 1) {
          if (mask[rowOff + i] === 0) continue;
          const imgX = ox + i + 0.5;
          if (pointInPolygon(imgX, imgY, reg.points)) {
            mask[rowOff + i] = 0;
          }
        }
      }
    }
  }
}

function removeSmallComponents(mask, w, h, minAreaPx) {
  if (!minAreaPx || minAreaPx <= 1) return { discardedCount: 0, discardedPixels: 0 };
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  const compIndices = [];
  let discardedCount = 0;
  let discardedPixels = 0;

  for (let start = 0; start < w * h; start += 1) {
    if (mask[start] === 0 || visited[start] === 1) continue;
    let head = 0;
    let tail = 0;
    queue[tail] = start;
    tail += 1;
    visited[start] = 1;
    compIndices.length = 0;

    while (head < tail) {
      const idx = queue[head];
      head += 1;
      compIndices.push(idx);
      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0) {
        const n = idx - 1;
        if (mask[n] === 1 && visited[n] === 0) {
          visited[n] = 1;
          queue[tail] = n;
          tail += 1;
        }
      }
      if (x + 1 < w) {
        const n = idx + 1;
        if (mask[n] === 1 && visited[n] === 0) {
          visited[n] = 1;
          queue[tail] = n;
          tail += 1;
        }
      }
      if (y > 0) {
        const n = idx - w;
        if (mask[n] === 1 && visited[n] === 0) {
          visited[n] = 1;
          queue[tail] = n;
          tail += 1;
        }
      }
      if (y + 1 < h) {
        const n = idx + w;
        if (mask[n] === 1 && visited[n] === 0) {
          visited[n] = 1;
          queue[tail] = n;
          tail += 1;
        }
      }
    }

    if (compIndices.length < minAreaPx) {
      for (let k = 0; k < compIndices.length; k += 1) {
        mask[compIndices[k]] = 0;
      }
      discardedCount += 1;
      discardedPixels += compIndices.length;
    }
  }

  return { discardedCount, discardedPixels };
}

function extractViewMask(img, crop, bgRgb, bgConfig) {
  const { width: imgW, data } = img;
  const { x: ox, y: oy, width: w, height: h } = crop;
  const total = w * h;

  const colorThreshold = bgConfig.colorThreshold ?? 20;
  const thrSq = colorThreshold * colorThreshold;
  const [br, bg, bb] = bgRgb;

  const nonBg = new Uint8Array(total);
  for (let j = 0; j < h; j += 1) {
    const imgRowOff = (oy + j) * imgW;
    const rowOff = j * w;
    for (let i = 0; i < w; i += 1) {
      const pIdx = (imgRowOff + ox + i) * 4;
      const dr = data[pIdx] - br;
      const dg = data[pIdx + 1] - bg;
      const db = data[pIdx + 2] - bb;
      if (dr * dr + dg * dg + db * db > thrSq) {
        nonBg[rowOff + i] = 1;
      }
    }
  }

  let guidelinePixelsRemoved = 0;
  const gf = bgConfig.guidelineFilter;
  if (gf && gf.enabled !== false) {
    const maxThick = gf.maxVerticalThicknessPx ?? 5;
    const maxSat = gf.maxSaturation ?? 18;
    const minLuma = gf.minLuma ?? 145;

    for (let i = 0; i < w; i += 1) {
      let j = 0;
      while (j < h) {
        if (nonBg[j * w + i] === 1) {
          const start = j;
          while (j < h && nonBg[j * w + i] === 1) {
            j += 1;
          }
          const runLen = j - start;
          if (runLen <= maxThick) {
            let isGuideline = true;
            for (let k = start; k < j; k += 1) {
              const pIdx = ((oy + k) * imgW + ox + i) * 4;
              const r = data[pIdx];
              const g = data[pIdx + 1];
              const b = data[pIdx + 2];
              const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
              const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
              const sat = maxC - minC;
              const luma = 0.299 * r + 0.587 * g + 0.114 * b;
              if (sat > maxSat || luma < minLuma) {
                isGuideline = false;
                break;
              }
            }
            if (isGuideline) {
              for (let k = start; k < j; k += 1) {
                nonBg[k * w + i] = 0;
                guidelinePixelsRemoved += 1;
              }
            }
          }
        } else {
          j += 1;
        }
      }
    }
  }

  // Exterior 4-connected flood fill using typed array BFS queue
  const borders = bgConfig.floodFillBorders || ['top', 'left', 'right'];
  const exterior = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const trySeed = (i, j) => {
    const idx = j * w + i;
    if (nonBg[idx] === 0 && exterior[idx] === 0) {
      exterior[idx] = 1;
      queue[tail] = idx;
      tail += 1;
    }
  };

  if (borders.includes('top')) {
    for (let i = 0; i < w; i += 1) trySeed(i, 0);
  }
  if (borders.includes('bottom')) {
    for (let i = 0; i < w; i += 1) trySeed(i, h - 1);
  }
  if (borders.includes('left')) {
    for (let j = 0; j < h; j += 1) trySeed(0, j);
  }
  if (borders.includes('right')) {
    for (let j = 0; j < h; j += 1) trySeed(w - 1, j);
  }

  while (head < tail) {
    const idx = queue[head];
    head += 1;
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) trySeed(x - 1, y);
    if (x + 1 < w) trySeed(x + 1, y);
    if (y > 0) trySeed(x, y - 1);
    if (y + 1 < h) trySeed(x, y + 1);
  }

  const fg = new Uint8Array(total);
  for (let idx = 0; idx < total; idx += 1) {
    fg[idx] = exterior[idx] === 1 ? 0 : 1;
  }

  const minAreaPx = bgConfig.minComponentAreaPx ?? 200;
  const speckStats = removeSmallComponents(fg, w, h, minAreaPx);

  return {
    fg,
    guidelinePixelsRemoved,
    discardedSpeckCount: speckStats.discardedCount,
    discardedSpeckPixels: speckStats.discardedPixels,
  };
}

function getMaskVerticalBounds(mask, crop) {
  const { width: w, height: h, y: oy } = crop;
  let minJ = h;
  let maxJ = -1;
  for (let j = 0; j < h; j += 1) {
    const rowOff = j * w;
    let found = false;
    for (let i = 0; i < w; i += 1) {
      if (mask[rowOff + i] === 1) {
        found = true;
        break;
      }
    }
    if (found) {
      if (j < minJ) minJ = j;
      maxJ = j;
    }
  }
  if (maxJ < 0) return null;
  return { top: oy + minJ, bottom: oy + maxJ };
}

function scanMaskRow(mask, crop, imgY) {
  const j = imgY - crop.y;
  if (j < 0 || j >= crop.height) return null;
  const w = crop.width;
  const rowOff = j * w;
  let minI = w;
  let maxI = -1;
  let filledPx = 0;
  let segmentCount = 0;
  let inSeg = false;

  for (let i = 0; i < w; i += 1) {
    if (mask[rowOff + i] === 1) {
      if (i < minI) minI = i;
      maxI = i;
      filledPx += 1;
      if (!inSeg) {
        segmentCount += 1;
        inSeg = true;
      }
    } else {
      inSeg = false;
    }
  }

  if (maxI < 0) return null;
  return {
    minX: crop.x + minI,
    maxX: crop.x + maxI,
    spanPx: maxI - minI + 1,
    filledPx,
    segmentCount,
    touchesLeftCrop: minI <= 2,
    touchesRightCrop: maxI >= w - 3,
  };
}

function computeCenterRefPx(viewName, mask, crop, yRange) {
  const span = yRange.bottom - yRange.top;
  const allCenters = [];
  const midCenters = [];
  for (let y = yRange.top; y <= yRange.bottom; y += 1) {
    const scan = scanMaskRow(mask, crop, y);
    if (!scan) continue;
    const c = (scan.minX + scan.maxX) / 2;
    allCenters.push(c);
    const t = span > 0 ? (yRange.bottom - y) / span : 0.5;
    if (t >= 0.15 && t <= 0.75) {
      midCenters.push(c);
    }
  }
  if (viewName === 'side' && midCenters.length >= 10) {
    return { centerRefPx: round(median(midCenters), 2), method: 'median_t_0.15_0.75' };
  }
  return { centerRefPx: round(median(allCenters), 2), method: 'median_all_valid_rows' };
}

function measureViewRows(viewName, mask, crop, yRange, sampleTargets, worldHeight, facing, centerRefPx) {
  const spanPx = yRange.bottom - yRange.top;
  const facingSign = facing === '-x' ? -1 : 1;
  const measured = [];
  let touchesCropCount = 0;

  for (const target of sampleTargets) {
    const yPx =
      target.yPx !== undefined
        ? clamp(target.yPx, yRange.top, yRange.bottom)
        : clamp(Math.round(yRange.bottom - target.t * spanPx), yRange.top, yRange.bottom);
    const scan = scanMaskRow(mask, crop, yPx);
    if (!scan) {
      measured.push(null);
      continue;
    }
    if (scan.touchesLeftCrop || scan.touchesRightCrop) {
      touchesCropCount += 1;
    }

    const centerPx = (scan.minX + scan.maxX) / 2;
    const norm = scan.spanPx / spanPx;
    const worldSize = norm * worldHeight;

    if (viewName === 'side') {
      const backPx = facingSign === 1 ? scan.minX : scan.maxX;
      const frontPx = facingSign === 1 ? scan.maxX : scan.minX;
      const zOffsetPx = facingSign * (centerPx - centerRefPx);
      const worldZBack = facingSign === 1
        ? ((scan.minX - centerRefPx) / spanPx) * worldHeight
        : -((scan.maxX - centerRefPx) / spanPx) * worldHeight;
      const worldZFront = facingSign === 1
        ? ((scan.maxX - centerRefPx) / spanPx) * worldHeight
        : -((scan.minX - centerRefPx) / spanPx) * worldHeight;

      measured.push({
        yPx,
        backPx,
        frontPx,
        depthPx: scan.spanPx,
        filledPx: scan.filledPx,
        segmentCount: scan.segmentCount,
        depthNorm: round(norm, 4),
        worldDepth: round(worldSize, 4),
        centerPx: round(centerPx, 2),
        zCenterOffsetPx: round(zOffsetPx, 2),
        zCenterOffsetNorm: round(zOffsetPx / spanPx, 4),
        worldZBack: round(worldZBack, 4),
        worldZFront: round(worldZFront, 4),
      });
    } else if (viewName === 'front') {
      const symOffsetPx = centerPx - centerRefPx;
      measured.push({
        yPx,
        leftPx: scan.minX,
        rightPx: scan.maxX,
        widthPx: scan.spanPx,
        filledPx: scan.filledPx,
        segmentCount: scan.segmentCount,
        widthNorm: round(norm, 4),
        worldWidth: round(worldSize, 4),
        centerPx: round(centerPx, 2),
        symmetryOffsetPx: round(symOffsetPx, 2),
        symmetryOffsetNorm: round(symOffsetPx / spanPx, 4),
        worldHalfWidthLeft: round(((centerRefPx - scan.minX) / spanPx) * worldHeight, 4),
        worldHalfWidthRight: round(((scan.maxX - centerRefPx) / spanPx) * worldHeight, 4),
      });
    } else {
      const symOffsetPx = centerPx - centerRefPx;
      measured.push({
        yPx,
        leftPx: scan.minX,
        rightPx: scan.maxX,
        widthPx: scan.spanPx,
        filledPx: scan.filledPx,
        segmentCount: scan.segmentCount,
        widthNorm: round(norm, 4),
        worldWidth: round(worldSize, 4),
        centerPx: round(centerPx, 2),
        symmetryOffsetPx: round(symOffsetPx, 2),
        symmetryOffsetNorm: round(symOffsetPx / spanPx, 4),
      });
    }
  }

  return { measured, touchesCropCount };
}

function buildSampleTargets(sampleRowsConfig, forceFullRows, primarySpanPx) {
  if (forceFullRows || sampleRowsConfig === 'all') {
    const targets = [];
    for (let k = 0; k <= primarySpanPx; k += 1) {
      targets.push({ t: round(k / primarySpanPx, 4) });
    }
    return { targets, mode: 'all_rows', count: targets.length };
  }
  const n = Number(sampleRowsConfig ?? 200);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`Invalid sampleRows: ${sampleRowsConfig}`);
  }
  const targets = [];
  for (let k = 0; k <= n; k += 1) {
    targets.push({ t: round(k / n, 4) });
  }
  return { targets, mode: 'normalized_intervals', intervals: n, count: targets.length };
}

function buildSummaryForTable(tableName, rows, viewsMeta, touchesCropByView, warnings) {
  const findMax = (viewKey, normKey, worldKey, pxKey) => {
    let best = null;
    for (const row of rows) {
      const v = row[viewKey];
      if (!v) continue;
      if (!best || v[pxKey] > best.px) {
        best = {
          atT: row.t,
          atWorldY: row.worldY,
          px: v[pxKey],
          norm: v[normKey],
          world: v[worldKey],
        };
      }
    }
    return best;
  };

  const maxFrontWidth = viewsMeta.front ? findMax('front', 'widthNorm', 'worldWidth', 'widthPx') : null;
  const maxSideDepth = viewsMeta.side ? findMax('side', 'depthNorm', 'worldDepth', 'depthPx') : null;
  const maxBackWidth = viewsMeta.back ? findMax('back', 'widthNorm', 'worldWidth', 'widthPx') : null;

  const milestones = [];
  for (let pct = 0; pct <= 100; pct += 10) {
    const targetT = pct / 100;
    let nearest = rows[0];
    let bestDiff = Math.abs(nearest.t - targetT);
    for (let i = 1; i < rows.length; i += 1) {
      const d = Math.abs(rows[i].t - targetT);
      if (d < bestDiff) {
        bestDiff = d;
        nearest = rows[i];
      }
    }
    milestones.push({
      percent: pct,
      t: nearest.t,
      worldY: nearest.worldY,
      frontWidthNorm: nearest.front ? nearest.front.widthNorm : null,
      frontWorldWidth: nearest.front ? nearest.front.worldWidth : null,
      sideDepthNorm: nearest.side ? nearest.side.depthNorm : null,
      sideWorldDepth: nearest.side ? nearest.side.worldDepth : null,
      backWidthNorm: nearest.back ? nearest.back.widthNorm : null,
      backWorldWidth: nearest.back ? nearest.back.worldWidth : null,
    });
  }

  // Warnings
  for (const viewKey of Object.keys(viewsMeta)) {
    const meta = viewsMeta[viewKey];
    const touchCount = touchesCropByView[viewKey] || 0;
    if (touchCount > 0) {
      warnings.push({
        scope: tableName,
        view: viewKey,
        type: 'crop_edge_touch',
        message: `${touchCount} sampled row(s) touch within 2px of left/right crop boundary (check for unremoved guideline or clipped crop).`,
      });
    }

    if (viewKey === 'front' || viewKey === 'back') {
      let maxAbsOff = 0;
      let maxOffAtT = 0;
      for (const row of rows) {
        const v = row[viewKey];
        if (!v) continue;
        const absOff = Math.abs(v.symmetryOffsetPx);
        if (absOff > maxAbsOff) {
          maxAbsOff = absOff;
          maxOffAtT = row.t;
        }
      }
      const asymThreshold = Math.max(8, 0.015 * meta.spanPx);
      if (maxAbsOff > asymThreshold) {
        warnings.push({
          scope: tableName,
          view: viewKey,
          type: 'asymmetry',
          message: `Max horizontal center offset ${round(maxAbsOff, 2)}px at t=${maxOffAtT} exceeds threshold ${round(asymThreshold, 2)}px.`,
        });
      }
    }
  }

  if (viewsMeta.front && viewsMeta.back) {
    for (const ms of milestones) {
      if (ms.t < 0.2 || ms.t > 0.9) continue;
      if (ms.frontWidthNorm === null || ms.backWidthNorm === null) continue;
      const diff = Math.abs(ms.frontWidthNorm - ms.backWidthNorm);
      if (diff > 0.08) {
        warnings.push({
          scope: tableName,
          view: 'front_vs_back',
          type: 'front_back_width_mismatch',
          message: `At t=${ms.t} (${ms.percent}%), |front.widthNorm (${ms.frontWidthNorm}) - back.widthNorm (${ms.backWidthNorm})| = ${round(diff, 4)} > 0.08.`,
        });
      }
    }
  }

  const firstRow = rows[0];
  const lastRow = rows[rows.length - 1];
  for (const viewKey of ['front', 'side']) {
    if (!viewsMeta[viewKey]) continue;
    if (!firstRow[viewKey]) {
      warnings.push({
        scope: tableName,
        view: viewKey,
        type: 'missing_boundary',
        message: `No foreground pixel found at t=${firstRow.t} (bottom boundary).`,
      });
    }
    if (!lastRow[viewKey]) {
      warnings.push({
        scope: tableName,
        view: viewKey,
        type: 'missing_boundary',
        message: `No foreground pixel found at t=${lastRow.t} (top boundary).`,
      });
    }
  }

  const depthToWidth =
    maxFrontWidth && maxSideDepth && maxFrontWidth.norm > 0
      ? round(maxSideDepth.norm / maxFrontWidth.norm, 4)
      : null;

  return {
    maxFrontWidth,
    maxSideDepth,
    maxBackWidth,
    aspectRatios: {
      maxFrontWidthNorm: maxFrontWidth ? maxFrontWidth.norm : null,
      maxSideDepthNorm: maxSideDepth ? maxSideDepth.norm : null,
      depthToWidth,
    },
    milestones,
  };
}

// =============================================================================
// Debug PNG Rendering (pure JS, zero external font deps)
// =============================================================================

const FONT_5X7 = {
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '_': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1f],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  ':': [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x0c, 0x00],
  '=': [0x00, 0x00, 0x1f, 0x00, 0x1f, 0x00, 0x00],
  '/': [0x01, 0x02, 0x04, 0x08, 0x10, 0x00, 0x00],
  '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  '+': [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
};

function createCanvas(img) {
  const png = new PNG({ width: img.width, height: img.height });
  png.data.set(img.data);
  const w = img.width;
  const h = img.height;
  const d = png.data;

  const blendPixel = (x, y, r, g, b, a = 1) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= w || iy < 0 || iy >= h) return;
    const idx = (iy * w + ix) * 4;
    const inv = 1 - a;
    d[idx] = Math.round(d[idx] * inv + r * a);
    d[idx + 1] = Math.round(d[idx + 1] * inv + g * a);
    d[idx + 2] = Math.round(d[idx + 2] * inv + b * a);
    d[idx + 3] = 255;
  };

  const drawDot = (x, y, radius, color) => {
    const [r, g, b, a] = color;
    const rad = Math.max(0, radius);
    for (let dy = -rad; dy <= rad; dy += 1) {
      for (let dx = -rad; dx <= rad; dx += 1) {
        if (dx * dx + dy * dy <= rad * rad + 0.5) {
          blendPixel(x + dx, y + dy, r, g, b, a);
        }
      }
    }
  };

  const drawLine = (x0, y0, x1, y1, color, thickness = 1, dash = 0, gap = 0) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
    const period = dash > 0 ? dash + gap : 0;
    const radius = Math.floor((thickness - 1) / 2);
    for (let s = 0; s <= steps; s += 1) {
      if (period > 0 && s % period >= dash) continue;
      const x = Math.round(x0 + (dx * s) / steps);
      const y = Math.round(y0 + (dy * s) / steps);
      if (radius <= 0) {
        blendPixel(x, y, color[0], color[1], color[2], color[3]);
      } else {
        drawDot(x, y, radius, color);
      }
    }
  };

  const drawRect = (rect, color, thickness = 2, dash = 0, gap = 0) => {
    const x0 = rect.x;
    const y0 = rect.y;
    const x1 = rect.x + rect.width - 1;
    const y1 = rect.y + rect.height - 1;
    drawLine(x0, y0, x1, y0, color, thickness, dash, gap);
    drawLine(x1, y0, x1, y1, color, thickness, dash, gap);
    drawLine(x1, y1, x0, y1, color, thickness, dash, gap);
    drawLine(x0, y1, x0, y0, color, thickness, dash, gap);
  };

  const fillRect = (rect, color) => {
    const x0 = clamp(rect.x, 0, w - 1);
    const y0 = clamp(rect.y, 0, h - 1);
    const x1 = clamp(rect.x + rect.width - 1, 0, w - 1);
    const y1 = clamp(rect.y + rect.height - 1, 0, h - 1);
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        blendPixel(x, y, color[0], color[1], color[2], color[3]);
      }
    }
  };

  const drawRegionHatch = (reg, fillColor, borderColor, hatchSpacing = 12) => {
    if (reg.type === 'rect') {
      const x0 = clamp(reg.x, 0, w - 1);
      const y0 = clamp(reg.y, 0, h - 1);
      const x1 = clamp(reg.x + reg.width - 1, 0, w - 1);
      const y1 = clamp(reg.y + reg.height - 1, 0, h - 1);
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const onHatch = (x + y) % hatchSpacing < 2;
          blendPixel(
            x,
            y,
            fillColor[0],
            fillColor[1],
            fillColor[2],
            onHatch ? Math.min(1, fillColor[3] * 1.8) : fillColor[3],
          );
        }
      }
      drawRect(reg, borderColor, 1, 6, 4);
    } else if (reg.type === 'polygon') {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const [px, py] of reg.points) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      const x0 = clamp(minX, 0, w - 1);
      const x1 = clamp(maxX, 0, w - 1);
      const y0 = clamp(minY, 0, h - 1);
      const y1 = clamp(maxY, 0, h - 1);
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          if (!pointInPolygon(x + 0.5, y + 0.5, reg.points)) continue;
          const onHatch = (x + y) % hatchSpacing < 2;
          blendPixel(
            x,
            y,
            fillColor[0],
            fillColor[1],
            fillColor[2],
            onHatch ? Math.min(1, fillColor[3] * 1.8) : fillColor[3],
          );
        }
      }
      for (let i = 0; i < reg.points.length; i += 1) {
        const p0 = reg.points[i];
        const p1 = reg.points[(i + 1) % reg.points.length];
        drawLine(p0[0], p0[1], p1[0], p1[1], borderColor, 1, 6, 4);
      }
    }
  };

  const drawLabel = (text, x, y, fgColor = [255, 255, 255, 1], bgColor = [15, 20, 30, 0.85], scale = 2) => {
    const upper = String(text).toUpperCase();
    const charW = 6 * scale;
    const textW = upper.length * charW - scale;
    const textH = 7 * scale;
    const padX = 4 * scale;
    const padY = 2 * scale;
    const bx = Math.round(x);
    const by = Math.round(y);
    fillRect({ x: bx, y: by, width: textW + padX * 2, height: textH + padY * 2 }, bgColor);
    for (let ci = 0; ci < upper.length; ci += 1) {
      const glyph = FONT_5X7[upper[ci]] || FONT_5X7[' '];
      const gx = bx + padX + ci * charW;
      const gy = by + padY;
      for (let row = 0; row < 7; row += 1) {
        const bits = glyph[row];
        for (let col = 0; col < 5; col += 1) {
          if ((bits >> (4 - col)) & 1) {
            for (let sy = 0; sy < scale; sy += 1) {
              for (let sx = 0; sx < scale; sx += 1) {
                blendPixel(gx + col * scale + sx, gy + row * scale + sy, fgColor[0], fgColor[1], fgColor[2], fgColor[3]);
              }
            }
          }
        }
      }
    }
  };

  return { png, blendPixel, drawLine, drawRect, fillRect, drawRegionHatch, drawLabel };
}

function renderDebugImage(img, ctxData, outputPath) {
  const { viewsData, partsData, overallRows, worldRange } = ctxData;
  const canvas = createCanvas(img);
  const { blendPixel, drawLine, drawRect, drawRegionHatch, drawLabel } = canvas;
  const primaryPart = partsData.length > 0 ? partsData[0] : null;
  const worldHeight = worldRange.yMax - worldRange.yMin;

  // 1. Translucent hatched exclusion regions (view collar exclusions + primary part exclusions)
  for (const viewKey of VIEW_ORDER) {
    const vd = viewsData[viewKey];
    if (!vd) continue;
    for (const reg of vd.excludeRegions) {
      drawRegionHatch(reg, [235, 50, 50, 0.16], [210, 30, 30, 0.75], 14);
    }
  }
  if (primaryPart) {
    for (const viewKey of VIEW_ORDER) {
      const pvd = primaryPart.views[viewKey];
      if (!pvd) continue;
      for (const reg of pvd.excludeRegions) {
        drawRegionHatch(reg, [145, 55, 220, 0.16], [130, 30, 200, 0.75], 12);
      }
    }
  }

  // 2. Overall silhouette mask (semi-transparent cyan) inside measureYRange
  for (const viewKey of VIEW_ORDER) {
    const vd = viewsData[viewKey];
    if (!vd) continue;
    const { crop, yRange, mask } = vd;
    for (let j = 0; j < crop.height; j += 1) {
      const imgY = crop.y + j;
      if (imgY < yRange.top || imgY > yRange.bottom) continue;
      const rowOff = j * crop.width;
      for (let i = 0; i < crop.width; i += 1) {
        if (mask[rowOff + i] === 1) {
          blendPixel(crop.x + i, imgY, 0, 180, 255, 0.24);
        }
      }
    }
  }

  // 3. Primary part mask tint (semi-transparent green)
  if (primaryPart) {
    for (const viewKey of VIEW_ORDER) {
      const pvd = primaryPart.views[viewKey];
      if (!pvd) continue;
      const { crop, yRange, mask } = pvd;
      for (let j = 0; j < crop.height; j += 1) {
        const imgY = crop.y + j;
        if (imgY < yRange.top || imgY > yRange.bottom) continue;
        const rowOff = j * crop.width;
        for (let i = 0; i < crop.width; i += 1) {
          if (mask[rowOff + i] === 1) {
            blendPixel(crop.x + i, imgY, 30, 220, 110, 0.16);
          }
        }
      }
    }
  }

  // 4. View crop boxes (blue)
  for (const viewKey of VIEW_ORDER) {
    const vd = viewsData[viewKey];
    if (!vd) continue;
    drawRect(vd.crop, [0, 102, 255, 0.95], 2);
    drawLabel(
      `${viewKey.toUpperCase()} CROP`,
      vd.crop.x + 6,
      Math.max(4, vd.crop.y - 26),
      [255, 255, 255, 1],
      [0, 82, 210, 0.9],
      2,
    );
  }

  // 5. Primary part ROI boxes (dashed magenta)
  if (primaryPart) {
    for (const viewKey of VIEW_ORDER) {
      const pvd = primaryPart.views[viewKey];
      if (!pvd || !pvd.roi) continue;
      drawRect(pvd.roi, [224, 0, 176, 0.95], 2, 10, 6);
      drawLabel(
        `${primaryPart.name}`,
        pvd.roi.x + 6,
        pvd.roi.y + 6,
        [255, 255, 255, 1],
        [185, 0, 140, 0.88],
        1,
      );
    }
  }

  // 6. Normalized height tick lines (t = 0.0, 0.2, 0.4, 0.6, 0.8, 1.0)
  const ticks = [0.0, 0.2, 0.4, 0.6, 0.8, 1.0];
  for (const viewKey of VIEW_ORDER) {
    const vd = viewsData[viewKey];
    if (!vd) continue;
    const spanPx = vd.yRange.bottom - vd.yRange.top;
    for (const t of ticks) {
      const y = Math.round(vd.yRange.bottom - t * spanPx);
      drawLine(vd.crop.x, y, vd.crop.x + vd.crop.width - 1, y, [204, 0, 68, 0.85], 1, 8, 5);
      const wy = (worldRange.yMin + t * worldHeight).toFixed(3);
      drawLabel(
        `t=${t.toFixed(1)} (${wy})`,
        vd.crop.x + 6,
        y - 14,
        [255, 255, 255, 1],
        [175, 0, 58, 0.86],
        1,
      );
    }
  }

  // 7. Vertical centerRefPx axis (dashed yellow) + measured row center trace
  for (const viewKey of VIEW_ORDER) {
    const vd = viewsData[viewKey];
    if (!vd) continue;
    drawLine(
      vd.centerRefPx,
      vd.yRange.top,
      vd.centerRefPx,
      vd.yRange.bottom,
      [255, 204, 0, 0.9],
      2,
      8,
      6,
    );
    let prevC = null;
    for (const row of overallRows) {
      const v = row[viewKey];
      if (!v) {
        prevC = null;
        continue;
      }
      if (prevC) {
        drawLine(prevC.x, prevC.y, v.centerPx, v.yPx, [255, 230, 60, 0.9], 2);
      }
      prevC = { x: v.centerPx, y: v.yPx };
    }
  }

  // 8. Measured outer contour lines (overall: green front/back, orange side; part: magenta)
  for (const viewKey of VIEW_ORDER) {
    const vd = viewsData[viewKey];
    if (!vd) continue;
    const contourColor = viewKey === 'side' ? [255, 119, 0, 1] : [0, 204, 68, 1];
    let prevL = null;
    let prevR = null;
    for (const row of overallRows) {
      const v = row[viewKey];
      if (!v) {
        prevL = null;
        prevR = null;
        continue;
      }
      const lx = viewKey === 'side' ? v.backPx : v.leftPx;
      const rx = viewKey === 'side' ? v.frontPx : v.rightPx;
      if (prevL && Math.abs(v.yPx - prevL.y) <= 12) {
        drawLine(prevL.x, prevL.y, lx, v.yPx, contourColor, 2);
      }
      if (prevR && Math.abs(v.yPx - prevR.y) <= 12) {
        drawLine(prevR.x, prevR.y, rx, v.yPx, contourColor, 2);
      }
      prevL = { x: lx, y: v.yPx };
      prevR = { x: rx, y: v.yPx };
    }
  }

  if (primaryPart) {
    const partColor = [255, 0, 204, 0.95];
    for (const viewKey of VIEW_ORDER) {
      if (!primaryPart.views[viewKey]) continue;
      let prevL = null;
      let prevR = null;
      for (const row of primaryPart.rows) {
        const v = row[viewKey];
        if (!v) {
          prevL = null;
          prevR = null;
          continue;
        }
        const lx = viewKey === 'side' ? v.backPx : v.leftPx;
        const rx = viewKey === 'side' ? v.frontPx : v.rightPx;
        if (prevL && Math.abs(v.yPx - prevL.y) <= 12) {
          drawLine(prevL.x, prevL.y, lx, v.yPx, partColor, 2);
        }
        if (prevR && Math.abs(v.yPx - prevR.y) <= 12) {
          drawLine(prevR.x, prevR.y, rx, v.yPx, partColor, 2);
        }
        prevL = { x: lx, y: v.yPx };
        prevR = { x: rx, y: v.yPx };
      }
    }
  }

  // 9. Compact legend strip in top-left empty margin
  const legendItems = [
    ['VIEW CROP', [0, 102, 255, 0.95]],
    ['OVERALL MASK', [0, 180, 255, 0.9]],
    ['F/B CONTOUR', [0, 204, 68, 1]],
    ['SIDE CONTOUR', [255, 119, 0, 1]],
    ['CENTER AXIS', [255, 204, 0, 1]],
    ['T TICKS', [204, 0, 68, 0.95]],
    ['VIEW EXCL', [210, 30, 30, 0.95]],
  ];
  if (primaryPart) {
    legendItems.push([`PART ${primaryPart.name}`, [224, 0, 176, 0.95]]);
    legendItems.push(['PART EXCL', [130, 30, 200, 0.95]]);
  }
  let lx = 16;
  const ly = 14;
  for (const [text, color] of legendItems) {
    canvas.fillRect({ x: lx, y: ly, width: 14, height: 14 }, color);
    drawLabel(text, lx + 18, ly - 1, [255, 255, 255, 1], [15, 20, 30, 0.85], 1);
    lx += 18 + text.length * 6 + 22;
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, PNG.sync.write(canvas.png));
}

// =============================================================================
// Main
// =============================================================================

function main() {
  const args = parseArgs(process.argv.slice(2));
  const configAbsPath = path.resolve(process.cwd(), args.configPath);
  const config = JSON.parse(fs.readFileSync(configAbsPath, 'utf8'));

  if (!config.name || !config.imagePath || !config.outputJsonPath || !config.views) {
    throw new Error('Config missing required fields: name, imagePath, outputJsonPath, views');
  }

  const imageAbsPath = path.resolve(process.cwd(), config.imagePath);
  const outputJsonAbsPath = path.resolve(process.cwd(), config.outputJsonPath);
  const outputDebugAbsPath = config.outputDebugImagePath
    ? path.resolve(process.cwd(), config.outputDebugImagePath)
    : null;

  const img = loadImage(imageAbsPath);
  const bgConfig = config.background || {};
  const bgRgb =
    bgConfig.autoDetectCorners || !Array.isArray(bgConfig.rgb)
      ? detectBackgroundRgb(img)
      : bgConfig.rgb;

  const worldRange = config.worldRange || { yMin: 0, yMax: 1, referenceAxis: 'y' };
  const worldHeight = worldRange.yMax - worldRange.yMin;
  if (worldHeight <= 0) {
    throw new Error(`Invalid worldRange: yMax (${worldRange.yMax}) must be > yMin (${worldRange.yMin})`);
  }

  // Extract overall masks per configured view
  const viewsData = {};
  const viewsMeta = {};
  let primarySpanPx = 0;

  for (const viewKey of VIEW_ORDER) {
    const viewCfg = config.views[viewKey];
    if (!viewCfg) continue;
    const crop = clampRect(resolveRect(viewCfg.crop, img.width, img.height), img.width, img.height);
    const extracted = extractViewMask(img, crop, bgRgb, bgConfig);
    const rawMask = new Uint8Array(extracted.fg);
    const excludeRegions = (viewCfg.excludeRegions || []).map((reg) =>
      resolveExcludeRegion(reg, img, crop),
    );
    const mask = new Uint8Array(rawMask);
    applyExcludeRegions(mask, crop, excludeRegions);

    let yRange = resolveYRange(viewCfg.measureYRange, img.height, crop);
    if (!yRange) {
      yRange = getMaskVerticalBounds(mask, crop);
      if (!yRange) {
        throw new Error(`No foreground pixels detected in view "${viewKey}"`);
      }
    }

    const spanPx = yRange.bottom - yRange.top;
    if (spanPx > primarySpanPx) primarySpanPx = spanPx;
    const facing = viewKey === 'side' ? viewCfg.facing || '+x' : null;
    const { centerRefPx, method: centerMethod } = computeCenterRefPx(viewKey, mask, crop, yRange);

    viewsData[viewKey] = {
      crop,
      rawMask,
      mask,
      excludeRegions,
      yRange,
      spanPx,
      facing,
      centerRefPx,
      centerMethod,
      extracted,
    };

    viewsMeta[viewKey] = {
      crop,
      measureYRange: yRange,
      spanPx,
      facing,
      centerRefPx,
      centerRefMethod: centerMethod,
      guidelinePixelsRemoved: extracted.guidelinePixelsRemoved,
      discardedSpeckCount: extracted.discardedSpeckCount,
      discardedSpeckPixels: extracted.discardedSpeckPixels,
      excludeRegionCount: excludeRegions.length,
    };
  }

  if (Object.keys(viewsData).length === 0) {
    throw new Error('At least one view (front, side, back) must be defined in config.views');
  }

  const samplingInfo = buildSampleTargets(config.sampleRows, args.fullRows, primarySpanPx);
  const sampleTargets = samplingInfo.targets;

  // Measure overall rows
  const overallViewArrays = {};
  const touchesCropByView = {};
  for (const viewKey of Object.keys(viewsData)) {
    const vd = viewsData[viewKey];
    const { measured, touchesCropCount } = measureViewRows(
      viewKey,
      vd.mask,
      vd.crop,
      vd.yRange,
      sampleTargets,
      worldHeight,
      vd.facing,
      vd.centerRefPx,
    );
    overallViewArrays[viewKey] = measured;
    touchesCropByView[viewKey] = touchesCropCount;
  }

  const overallRows = sampleTargets.map((target, idx) => {
    const row = {
      t: target.t,
      worldY: round(worldRange.yMin + target.t * worldHeight, 4),
    };
    for (const viewKey of VIEW_ORDER) {
      if (viewsData[viewKey]) {
        row[viewKey] = overallViewArrays[viewKey][idx];
      }
    }
    return row;
  });

  const warnings = [];
  const overallSummary = buildSummaryForTable(
    'overall',
    overallRows,
    viewsMeta,
    touchesCropByView,
    warnings,
  );

  // Measure optional parts
  const partsOutput = {};
  const partsSummary = {};
  const partsDebug = [];

  for (const partCfg of config.parts || []) {
    const partViewsMeta = {};
    const partViewArrays = {};
    const partTouchesByView = {};
    const partDebugViews = {};
    const inheritViewExclusions = partCfg.inheritViewExclusions !== false;
    const partMinAreaPx = partCfg.minComponentAreaPx ?? 50;

    for (const viewKey of VIEW_ORDER) {
      const parentVd = viewsData[viewKey];
      const partViewCfg = partCfg.views ? partCfg.views[viewKey] : null;
      if (!parentVd || !partViewCfg) continue;

      const baseMask = inheritViewExclusions ? parentVd.mask : parentVd.rawMask;
      const partMask = new Uint8Array(baseMask);
      const roi = partViewCfg.roi
        ? clampRect(
            resolveRect(
              partViewCfg.roi,
              partViewCfg.roi.coordSpace === 'view' ? parentVd.crop.width : img.width,
              partViewCfg.roi.coordSpace === 'view' ? parentVd.crop.height : img.height,
              partViewCfg.roi.coordSpace === 'view' ? parentVd.crop.x : 0,
              partViewCfg.roi.coordSpace === 'view' ? parentVd.crop.y : 0,
            ),
            img.width,
            img.height,
          )
        : null;

      if (roi) {
        const { x: ox, y: oy, width: w, height: h } = parentVd.crop;
        for (let j = 0; j < h; j += 1) {
          const imgY = oy + j;
          const rowOff = j * w;
          const outsideY = imgY < roi.y || imgY >= roi.y + roi.height;
          for (let i = 0; i < w; i += 1) {
            if (partMask[rowOff + i] === 0) continue;
            const imgX = ox + i;
            if (outsideY || imgX < roi.x || imgX >= roi.x + roi.width) {
              partMask[rowOff + i] = 0;
            }
          }
        }
      }

      const partExcludeRegions = (partViewCfg.excludeRegions || []).map((reg) =>
        resolveExcludeRegion(reg, img, parentVd.crop),
      );
      applyExcludeRegions(partMask, parentVd.crop, partExcludeRegions);
      const partSpeckStats = removeSmallComponents(
        partMask,
        parentVd.crop.width,
        parentVd.crop.height,
        partMinAreaPx,
      );

      const yRange =
        resolveYRange(partViewCfg.measureYRange, img.height, parentVd.crop) || parentVd.yRange;
      const spanPx = yRange.bottom - yRange.top;
      const { measured, touchesCropCount } = measureViewRows(
        viewKey,
        partMask,
        parentVd.crop,
        yRange,
        sampleTargets,
        worldHeight,
        parentVd.facing,
        parentVd.centerRefPx,
      );

      partViewArrays[viewKey] = measured;
      partTouchesByView[viewKey] = touchesCropCount;
      partViewsMeta[viewKey] = {
        roi,
        measureYRange: yRange,
        spanPx,
        facing: parentVd.facing,
        centerRefPx: parentVd.centerRefPx,
        discardedSpeckCount: partSpeckStats.discardedCount,
        excludeRegionCount: partExcludeRegions.length,
      };
      partDebugViews[viewKey] = {
        crop: parentVd.crop,
        roi,
        yRange,
        mask: partMask,
        excludeRegions: partExcludeRegions,
      };
    }

    const partRows = sampleTargets.map((target, idx) => {
      const row = {
        t: target.t,
        worldY: round(worldRange.yMin + target.t * worldHeight, 4),
      };
      for (const viewKey of VIEW_ORDER) {
        if (partViewArrays[viewKey]) {
          row[viewKey] = partViewArrays[viewKey][idx];
        }
      }
      return row;
    });

    partsOutput[partCfg.name] = {
      description: partCfg.description || '',
      viewsMeta: partViewsMeta,
      rows: partRows,
    };
    partsSummary[partCfg.name] = buildSummaryForTable(
      `part:${partCfg.name}`,
      partRows,
      partViewsMeta,
      partTouchesByView,
      warnings,
    );
    partsDebug.push({
      name: partCfg.name,
      views: partDebugViews,
      rows: partRows,
    });
  }

  const output = {
    schemaVersion: '1.0.0',
    generator: 'scripts/measure-silhouette.mjs',
    generatedAt: new Date().toISOString(),
    name: config.name,
    sourceImage: {
      path: config.imagePath,
      width: img.width,
      height: img.height,
    },
    background: {
      rgb: bgRgb,
      colorThreshold: bgConfig.colorThreshold ?? 20,
      guidelineFilter: bgConfig.guidelineFilter || null,
      minComponentAreaPx: bgConfig.minComponentAreaPx ?? 200,
      floodFillBorders: bgConfig.floodFillBorders || ['top', 'left', 'right'],
    },
    worldRange: {
      ...worldRange,
      worldHeight: round(worldHeight, 4),
    },
    sampling: samplingInfo,
    viewsMeta,
    rows: overallRows,
    parts: partsOutput,
    summary: {
      overall: overallSummary,
      parts: partsSummary,
      warnings,
    },
  };

  fs.mkdirSync(path.dirname(outputJsonAbsPath), { recursive: true });
  fs.writeFileSync(outputJsonAbsPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  if (outputDebugAbsPath && !args.noDebugImage) {
    renderDebugImage(img, { viewsData, partsData: partsDebug, overallRows, worldRange }, outputDebugAbsPath);
  }

  console.log(`[measure-silhouette] name=${config.name} image=${img.width}x${img.height} bgRGB=[${bgRgb.join(',')}]`);
  for (const viewKey of Object.keys(viewsMeta)) {
    const m = viewsMeta[viewKey];
    console.log(
      `  view=${viewKey} y=${m.measureYRange.top}..${m.measureYRange.bottom} (span=${m.spanPx}px) centerRef=${m.centerRefPx} guideRemoved=${m.guidelinePixelsRemoved}px specksDropped=${m.discardedSpeckCount}`,
    );
  }
  console.log(`  rows=${overallRows.length} parts=[${Object.keys(partsOutput).join(', ')}] warnings=${warnings.length}`);
  if (overallSummary.aspectRatios) {
    console.log(
      `  overall maxWidthNorm=${overallSummary.aspectRatios.maxFrontWidthNorm} maxDepthNorm=${overallSummary.aspectRatios.maxSideDepthNorm} depthToWidth=${overallSummary.aspectRatios.depthToWidth}`,
    );
  }
  for (const [pName, pSum] of Object.entries(partsSummary)) {
    console.log(
      `  part:${pName} maxWidthNorm=${pSum.aspectRatios.maxFrontWidthNorm} maxDepthNorm=${pSum.aspectRatios.maxSideDepthNorm} depthToWidth=${pSum.aspectRatios.depthToWidth}`,
    );
  }
  console.log(`  wrote json: ${config.outputJsonPath}`);
  if (outputDebugAbsPath && !args.noDebugImage) {
    console.log(`  wrote debug image: ${config.outputDebugImagePath}`);
  }
}

main();
