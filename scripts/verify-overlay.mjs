#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import puppeteer from 'puppeteer-core';

const VIEW_ORDER = ['front', 'side', 'back', '3quarter'];

const DEFAULT_THRESHOLDS = {
  primaryViews: ['front', 'side', 'back'],
  goal: {
    minIoU: 0.85,
    maxMeanContourErrorPx: 12.0,
  },
  regression: {
    rejectDeltaMeanErrorPx: 5.0,
    rejectDeltaIoU: -0.04,
    warnDeltaMeanErrorPx: 2.0,
    warnDeltaIoU: -0.015,
  },
};

function parseArgs(argv) {
  const args = {
    configPath: null,
    baselinePath: null,
    glbPath: null,
    outReportPath: null,
    outOverlayPath: null,
    chromePath: null,
    noBuild: false,
    failOnReject: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for argument: ${token}`);
      }
      i += 1;
      return argv[i];
    };
    if (token === '--config') args.configPath = next();
    else if (token.startsWith('--config=')) args.configPath = token.slice('--config='.length);
    else if (token === '--baseline') args.baselinePath = next();
    else if (token.startsWith('--baseline=')) args.baselinePath = token.slice('--baseline='.length);
    else if (token === '--glb') args.glbPath = next();
    else if (token.startsWith('--glb=')) args.glbPath = token.slice('--glb='.length);
    else if (token === '--out-report') args.outReportPath = next();
    else if (token.startsWith('--out-report=')) args.outReportPath = token.slice('--out-report='.length);
    else if (token === '--out-overlay') args.outOverlayPath = next();
    else if (token.startsWith('--out-overlay=')) args.outOverlayPath = token.slice('--out-overlay='.length);
    else if (token === '--chrome') args.chromePath = next();
    else if (token.startsWith('--chrome=')) args.chromePath = token.slice('--chrome='.length);
    else if (token === '--no-build') args.noBuild = true;
    else if (token === '--fail-on-reject') args.failOnReject = true;
    else if (token === '--help' || token === '-h') {
      console.log(
        [
          'Usage: node scripts/verify-overlay.mjs --config <config.json> [options]',
          'Options:',
          '  --baseline <prev-report.json>  Compare against previous report (loose REJECT guardrail)',
          '  --glb <path-to-glb>            Load a GLB file instead of the built-in model',
          '  --out-report <path>            Override output report JSON path',
          '  --out-overlay <path>           Override output overlay PNG path',
          '  --chrome <path>                Override Chrome/Chromium executable path',
          '  --no-build                     Skip auto vite build freshness check',
          '  --fail-on-reject               Exit with code 2 when verdict is REJECT',
        ].join('\n'),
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
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  const f = 10 ** decimals;
  const r = Math.round(val * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = clamp((p / 100) * (sorted.length - 1), 0, sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

// =============================================================================
// Image loading & silhouette mask extraction (consistent with measure-silhouette.mjs)
// =============================================================================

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
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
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
  return {
    x: Math.round((ratio ? rect.x * refW : rect.x) + offsetX),
    y: Math.round((ratio ? rect.y * refH : rect.y) + offsetY),
    width: Math.round(ratio ? rect.width * refW : rect.width),
    height: Math.round(ratio ? rect.height * refH : rect.height),
  };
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

function buildExcludedMask(crop, regions) {
  const { width: w, height: h, x: ox, y: oy } = crop;
  const excluded = new Uint8Array(w * h);
  if (!regions || regions.length === 0) return excluded;
  for (const reg of regions) {
    if (reg.type === 'rect') {
      const x0 = clamp(reg.x - ox, 0, w);
      const y0 = clamp(reg.y - oy, 0, h);
      const x1 = clamp(reg.x + reg.width - ox, x0, w);
      const y1 = clamp(reg.y + reg.height - oy, y0, h);
      for (let j = y0; j < y1; j += 1) {
        const rowOff = j * w;
        for (let i = x0; i < x1; i += 1) {
          excluded[rowOff + i] = 1;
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
          if (pointInPolygon(ox + i + 0.5, imgY, reg.points)) {
            excluded[rowOff + i] = 1;
          }
        }
      }
    }
  }
  return excluded;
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
      if (x > 0 && mask[idx - 1] === 1 && visited[idx - 1] === 0) {
        visited[idx - 1] = 1;
        queue[tail++] = idx - 1;
      }
      if (x + 1 < w && mask[idx + 1] === 1 && visited[idx + 1] === 0) {
        visited[idx + 1] = 1;
        queue[tail++] = idx + 1;
      }
      if (y > 0 && mask[idx - w] === 1 && visited[idx - w] === 0) {
        visited[idx - w] = 1;
        queue[tail++] = idx - w;
      }
      if (y + 1 < h && mask[idx + w] === 1 && visited[idx + w] === 0) {
        visited[idx + w] = 1;
        queue[tail++] = idx + w;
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
          while (j < h && nonBg[j * w + i] === 1) j += 1;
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

  const borders = bgConfig.floodFillBorders || ['top', 'left', 'right'];
  const exterior = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const trySeed = (i, j) => {
    const idx = j * w + i;
    if (nonBg[idx] === 0 && exterior[idx] === 0) {
      exterior[idx] = 1;
      queue[tail++] = idx;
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
    const idx = queue[head++];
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
  };
}

function cropRgba(img, crop) {
  const out = new Uint8Array(crop.width * crop.height * 4);
  for (let j = 0; j < crop.height; j += 1) {
    const srcOff = ((crop.y + j) * img.width + crop.x) * 4;
    const dstOff = j * crop.width * 4;
    out.set(img.data.subarray(srcOff, srcOff + crop.width * 4), dstOff);
  }
  return out;
}

function resampleRgbaBilinear(src, srcW, srcH, dstW, dstH) {
  if (srcW === dstW && srcH === dstH) return src;
  const dst = new Uint8Array(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  for (let y = 0; y < dstH; y += 1) {
    const sy = clamp((y + 0.5) * scaleY - 0.5, 0, srcH - 1);
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < dstW; x += 1) {
      const sx = clamp((x + 0.5) * scaleX - 0.5, 0, srcW - 1);
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = sx - x0;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;
      const o = (y * dstW + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const v0 = src[i00 + c] * (1 - fx) + src[i10 + c] * fx;
        const v1 = src[i01 + c] * (1 - fx) + src[i11 + c] * fx;
        dst[o + c] = Math.round(v0 * (1 - fy) + v1 * fy);
      }
    }
  }
  return dst;
}

function resampleMaskArea(src, srcW, srcH, dstW, dstH) {
  if (srcW === dstW && srcH === dstH) return src;
  const dst = new Uint8Array(dstW * dstH);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  for (let y = 0; y < dstH; y += 1) {
    const sy0 = Math.floor(y * scaleY);
    const sy1 = Math.max(sy0 + 1, Math.min(srcH, Math.ceil((y + 1) * scaleY)));
    for (let x = 0; x < dstW; x += 1) {
      const sx0 = Math.floor(x * scaleX);
      const sx1 = Math.max(sx0 + 1, Math.min(srcW, Math.ceil((x + 1) * scaleX)));
      let sum = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        const rowOff = sy * srcW;
        for (let sx = sx0; sx < sx1; sx += 1) {
          sum += src[rowOff + sx];
          count += 1;
        }
      }
      dst[y * dstW + x] = count > 0 && sum / count >= 0.5 ? 1 : 0;
    }
  }
  return dst;
}

// =============================================================================
// Build freshness, static preview server, and Chrome discovery
// =============================================================================

function getLatestMtimeMs(targetPath) {
  if (!fs.existsSync(targetPath)) return 0;
  const stat = fs.statSync(targetPath);
  if (!stat.isDirectory()) return stat.mtimeMs;
  let latest = stat.mtimeMs;
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    const childPath = path.join(targetPath, entry.name);
    const mtime = getLatestMtimeMs(childPath);
    if (mtime > latest) latest = mtime;
  }
  return latest;
}

function resolveViteBin(repoRoot) {
  const localVite = path.join(repoRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  if (fs.existsSync(localVite)) {
    return { cmd: process.execPath, prefixArgs: [localVite] };
  }
  return { cmd: 'npx', prefixArgs: ['vite'] };
}

function ensureDistFresh(repoRoot, skipBuild) {
  if (skipBuild) return;
  const distIndex = path.join(repoRoot, 'dist', 'index.html');
  const distMtime = fs.existsSync(distIndex) ? fs.statSync(distIndex).mtimeMs : 0;
  const srcMtime = Math.max(
    getLatestMtimeMs(path.join(repoRoot, 'src')),
    getLatestMtimeMs(path.join(repoRoot, 'index.html')),
    getLatestMtimeMs(path.join(repoRoot, 'vite.config.ts')),
  );
  if (distMtime === 0 || srcMtime > distMtime) {
    console.log('[verify-overlay] dist/ is missing or stale; running vite build...');
    const viteBin = resolveViteBin(repoRoot);
    const res = spawnSync(viteBin.cmd, [...viteBin.prefixArgs, 'build'], {
      cwd: repoRoot,
      stdio: 'inherit',
      shell: false,
    });
    if (res.status !== 0) {
      throw new Error(`vite build failed with exit code ${res.status}`);
    }
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Failed to acquire free port')));
        return;
      }
      const { port } = addr;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function httpGetStatus(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve(res.statusCode || 0);
    });
    req.on('error', () => resolve(0));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(0);
    });
  });
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const status = await httpGetStatus(url);
    if (status >= 200 && status < 400) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for preview server at ${url}`);
}

function stopProcess(child) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

function findChromeExecutable(overridePath) {
  const candidates = [];
  if (overridePath) candidates.push(overridePath);
  if (process.env.CHROME_PATH) candidates.push(process.env.CHROME_PATH);
  if (process.env.PUPPETEER_EXECUTABLE_PATH) candidates.push(process.env.PUPPETEER_EXECUTABLE_PATH);
  candidates.push(
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/opt/google/chrome/chrome',
  );

  // Check Playwright chromium directory if present
  const pwDir = '/opt/ms-playwright';
  if (fs.existsSync(pwDir)) {
    for (const entry of fs.readdirSync(pwDir)) {
      if (!entry.startsWith('chromium-')) continue;
      candidates.push(path.join(pwDir, entry, 'chrome-linux64', 'chrome'));
      candidates.push(path.join(pwDir, entry, 'chrome-linux', 'chrome'));
    }
  }

  // macOS fallback
  candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');

  for (const cand of candidates) {
    if (cand && fs.existsSync(cand)) return cand;
  }
  throw new Error(
    'Chrome/Chromium executable not found. Pass --chrome <path> or set CHROME_PATH.',
  );
}

// =============================================================================
// Camera basis, frustum, projection, and metrics
// =============================================================================

function computeCameraBasis(azimuthDeg, elevationDeg) {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  const sinA = Math.sin(az);
  const cosA = Math.cos(az);
  const sinE = Math.sin(el);
  const cosE = Math.cos(el);
  return {
    forward: [-sinA * cosE, -sinE, -cosA * cosE],
    right: [cosA, 0, -sinA],
    up: [-sinA * sinE, cosE, -cosA * sinE],
  };
}

function computeOrthoFrustum(crop, measureYRange, centerRefPx, worldRange) {
  const rawSpanPx = measureYRange.bottom - measureYRange.top;
  const worldHeight = worldRange.yMax - worldRange.yMin;
  const targetY = (worldRange.yMin + worldRange.yMax) * 0.5;
  const s = worldHeight / rawSpanPx;

  return {
    rawSpanPx,
    worldHeight,
    targetY,
    worldPerRawPx: s,
    frustum: {
      left: (crop.x - centerRefPx) * s,
      right: (crop.x + crop.width - centerRefPx) * s,
      top: worldRange.yMax - targetY + (measureYRange.top - crop.y) * s,
      bottom: worldRange.yMin - targetY - (crop.y + crop.height - measureYRange.bottom) * s,
    },
  };
}

function computeViewMetrics(refMask, renderMask, excludedMask, width, height, yTop, yBottom, worldHeight, evalSpanPx) {
  let intersection = 0;
  let union = 0;
  let overflowPx = 0;
  let underflowPx = 0;
  let refAreaPx = 0;
  let renderAreaPx = 0;

  const rowErrors = [];
  let maxContourErrorPx = 0;
  let missingRows = 0;
  let extraRows = 0;
  let evaluatedRows = 0;

  const y0 = clamp(yTop, 0, height - 1);
  const y1 = clamp(yBottom, y0, height - 1);

  for (let y = y0; y <= y1; y += 1) {
    const rowOff = y * width;
    let refMin = width;
    let refMax = -1;
    let renMin = width;
    let renMax = -1;

    for (let x = 0; x < width; x += 1) {
      const idx = rowOff + x;
      if (excludedMask[idx] === 1) continue;
      const rf = refMask[idx] === 1;
      const rn = renderMask[idx] === 1;
      if (rf) {
        refAreaPx += 1;
        if (x < refMin) refMin = x;
        if (x > refMax) refMax = x;
      }
      if (rn) {
        renderAreaPx += 1;
        if (x < renMin) renMin = x;
        if (x > renMax) renMax = x;
      }
      if (rf && rn) {
        intersection += 1;
        union += 1;
      } else if (rn && !rf) {
        overflowPx += 1;
        union += 1;
      } else if (rf && !rn) {
        underflowPx += 1;
        union += 1;
      }
    }

    const hasRef = refMax >= 0;
    const hasRen = renMax >= 0;
    if (!hasRef && !hasRen) continue;
    evaluatedRows += 1;

    let rowErr = 0;
    let rowMax = 0;
    if (hasRef && hasRen) {
      const leftErr = Math.abs(renMin - refMin);
      const rightErr = Math.abs(renMax - refMax);
      rowErr = (leftErr + rightErr) * 0.5;
      rowMax = Math.max(leftErr, rightErr);
    } else if (hasRef) {
      const spanW = refMax - refMin + 1;
      rowErr = spanW * 0.5;
      rowMax = spanW;
      missingRows += 1;
    } else {
      const spanW = renMax - renMin + 1;
      rowErr = spanW * 0.5;
      rowMax = spanW;
      extraRows += 1;
    }
    rowErrors.push(rowErr);
    if (rowMax > maxContourErrorPx) maxContourErrorPx = rowMax;
  }

  const iou = union > 0 ? intersection / union : 0;
  const overflowRatio = union > 0 ? overflowPx / union : 0;
  const underflowRatio = union > 0 ? underflowPx / union : 0;
  const meanContourErrorPx =
    rowErrors.length > 0 ? rowErrors.reduce((a, b) => a + b, 0) / rowErrors.length : 0;
  const p95ContourErrorPx = percentile(rowErrors, 95);
  const mmPerPx = evalSpanPx > 0 ? (worldHeight / evalSpanPx) * 1000 : 0;

  return {
    iou: round(iou, 4),
    meanContourErrorPx: round(meanContourErrorPx, 2),
    p95ContourErrorPx: round(p95ContourErrorPx, 2),
    maxContourErrorPx: round(maxContourErrorPx, 2),
    meanContourErrorMm: round(meanContourErrorPx * mmPerPx, 2),
    overflowRatio: round(overflowRatio, 4),
    underflowRatio: round(underflowRatio, 4),
    pixels: {
      intersection,
      union,
      overflow: overflowPx,
      underflow: underflowPx,
      refArea: refAreaPx,
      renderArea: renderAreaPx,
    },
    rows: {
      evaluated: evaluatedRows,
      missing: missingRows,
      extra: extraRows,
    },
  };
}

function evaluateBaselineComparison(viewsResult, baselineJson, regressionCfg) {
  const baselineViews = baselineJson.views || {};
  const comparisons = {};
  const rejectedViews = [];
  const warnedViews = [];

  for (const [viewName, curr] of Object.entries(viewsResult)) {
    const prev = baselineViews[viewName];
    if (!prev || !prev.metrics) {
      comparisons[viewName] = { status: 'NO_BASELINE', deltaIoU: null, deltaMeanErrorPx: null };
      continue;
    }
    const deltaIoU = round(curr.metrics.iou - prev.metrics.iou, 4);
    const deltaMeanErrorPx = round(
      curr.metrics.meanContourErrorPx - prev.metrics.meanContourErrorPx,
      2,
    );

    let status = 'STABLE';
    const isReject =
      deltaMeanErrorPx >= regressionCfg.rejectDeltaMeanErrorPx ||
      deltaIoU <= regressionCfg.rejectDeltaIoU;
    const isWarn =
      deltaMeanErrorPx >= regressionCfg.warnDeltaMeanErrorPx ||
      deltaIoU <= regressionCfg.warnDeltaIoU;
    const isImproved = deltaMeanErrorPx <= -1.0 || deltaIoU >= 0.01;

    if (isReject) {
      status = 'REJECT';
      rejectedViews.push({
        view: viewName,
        deltaIoU,
        deltaMeanErrorPx,
        prevIoU: prev.metrics.iou,
        currIoU: curr.metrics.iou,
        prevMeanErrorPx: prev.metrics.meanContourErrorPx,
        currMeanErrorPx: curr.metrics.meanContourErrorPx,
      });
    } else if (isWarn) {
      status = 'WARN';
      warnedViews.push({
        view: viewName,
        deltaIoU,
        deltaMeanErrorPx,
      });
    } else if (isImproved) {
      status = 'IMPROVED';
    }

    comparisons[viewName] = {
      status,
      prevIoU: prev.metrics.iou,
      prevMeanErrorPx: prev.metrics.meanContourErrorPx,
      deltaIoU,
      deltaMeanErrorPx,
    };
  }

  let verdict = 'ACCEPT';
  if (rejectedViews.length > 0) verdict = 'REJECT';
  else if (warnedViews.length > 0) verdict = 'WARN';

  return { verdict, comparisons, rejectedViews, warnedViews };
}

// =============================================================================
// Pure-JS Overlay PNG Renderer (5x7 bitmap font + pngjs)
// =============================================================================

const FONT_5X7 = {
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '_': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1f],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  ',': [0x00, 0x00, 0x00, 0x00, 0x04, 0x04, 0x08],
  ':': [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x0c, 0x00],
  '=': [0x00, 0x00, 0x1f, 0x00, 0x1f, 0x00, 0x00],
  '/': [0x01, 0x02, 0x04, 0x08, 0x10, 0x00, 0x00],
  '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  '[': [0x0e, 0x08, 0x08, 0x08, 0x08, 0x08, 0x0e],
  ']': [0x0e, 0x02, 0x02, 0x02, 0x02, 0x02, 0x0e],
  '+': [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
  '%': [0x18, 0x19, 0x02, 0x04, 0x08, 0x13, 0x03],
  '|': [0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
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

function createPngSurface(width, height, bgColor = [15, 20, 30]) {
  const png = new PNG({ width, height });
  const d = png.data;
  for (let i = 0; i < width * height; i += 1) {
    const o = i * 4;
    d[o] = bgColor[0];
    d[o + 1] = bgColor[1];
    d[o + 2] = bgColor[2];
    d[o + 3] = 255;
  }

  const blendPixel = (x, y, r, g, b, a = 1) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= width || iy < 0 || iy >= height) return;
    const o = (iy * width + ix) * 4;
    const inv = 1 - a;
    d[o] = Math.round(d[o] * inv + r * a);
    d[o + 1] = Math.round(d[o + 1] * inv + g * a);
    d[o + 2] = Math.round(d[o + 2] * inv + b * a);
    d[o + 3] = 255;
  };

  const fillRect = (x, y, w, h, color) => {
    const x0 = clamp(Math.round(x), 0, width - 1);
    const y0 = clamp(Math.round(y), 0, height - 1);
    const x1 = clamp(Math.round(x + w - 1), 0, width - 1);
    const y1 = clamp(Math.round(y + h - 1), 0, height - 1);
    for (let yy = y0; yy <= y1; yy += 1) {
      for (let xx = x0; xx <= x1; xx += 1) {
        blendPixel(xx, yy, color[0], color[1], color[2], color[3]);
      }
    }
  };

  const drawLine = (x0, y0, x1, y1, color, dash = 0, gap = 0) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
    const period = dash > 0 ? dash + gap : 0;
    for (let s = 0; s <= steps; s += 1) {
      if (period > 0 && s % period >= dash) continue;
      blendPixel(x0 + (dx * s) / steps, y0 + (dy * s) / steps, color[0], color[1], color[2], color[3]);
    }
  };

  const drawRectOutline = (x, y, w, h, color) => {
    drawLine(x, y, x + w - 1, y, color);
    drawLine(x + w - 1, y, x + w - 1, y + h - 1, color);
    drawLine(x + w - 1, y + h - 1, x, y + h - 1, color);
    drawLine(x, y + h - 1, x, y, color);
  };

  const drawText = (text, x, y, fgColor = [255, 255, 255, 1], scale = 2, bgColorPill = null) => {
    const upper = String(text).toUpperCase();
    const charW = 6 * scale;
    const textW = Math.max(0, upper.length * charW - scale);
    const textH = 7 * scale;
    if (bgColorPill) {
      const padX = 3 * scale;
      const padY = 2 * scale;
      fillRect(x - padX, y - padY, textW + padX * 2, textH + padY * 2, bgColorPill);
    }
    for (let ci = 0; ci < upper.length; ci += 1) {
      const glyph = FONT_5X7[upper[ci]] || FONT_5X7[' '];
      const gx = Math.round(x + ci * charW);
      const gy = Math.round(y);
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
    return textW;
  };

  const drawCrosshair = (cx, cy, color, arm = 5) => {
    const ix = Math.round(cx);
    const iy = Math.round(cy);
    const dark = [10, 14, 22, 0.92];
    for (let dxy = -arm; dxy <= arm; dxy += 1) {
      blendPixel(ix + dxy, iy - 1, dark[0], dark[1], dark[2], dark[3]);
      blendPixel(ix + dxy, iy + 1, dark[0], dark[1], dark[2], dark[3]);
      blendPixel(ix - 1, iy + dxy, dark[0], dark[1], dark[2], dark[3]);
      blendPixel(ix + 1, iy + dxy, dark[0], dark[1], dark[2], dark[3]);
    }
    for (let dxy = -arm; dxy <= arm; dxy += 1) {
      blendPixel(ix + dxy, iy, color[0], color[1], color[2], color[3]);
      blendPixel(ix, iy + dxy, color[0], color[1], color[2], color[3]);
    }
  };

  return { png, blendPixel, fillRect, drawLine, drawRectOutline, drawText, drawCrosshair };
}

function expandLandmarks(blueprint) {
  if (!blueprint || !Array.isArray(blueprint.landmarks)) return [];
  const points = [];
  for (const lm of blueprint.landmarks) {
    if (!lm || !lm.world) continue;
    const { x, y, z } = lm.world;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (lm.symmetric && Math.abs(x) >= 1e-6) {
      const absX = Math.abs(x);
      points.push({ id: lm.id, part: lm.part, x: absX, y, z });
      points.push({ id: lm.id, part: lm.part, x: -absX, y, z });
    } else {
      points.push({ id: lm.id, part: lm.part, x, y, z });
    }
  }
  return points;
}

function renderOverlayImage(panels, reportSummary, landmarks, outputPath) {
  const pad = 16;
  const gap = 16;
  const bannerH = 74;
  const headerH = 48;

  const cellW = Math.max(...panels.map((p) => p.evalW));
  const cellImgH = Math.max(...panels.map((p) => p.evalH));
  const cellH = headerH + cellImgH;

  const cols = 2;
  const rows = Math.ceil(panels.length / cols);
  const totalW = pad * 2 + cols * cellW + (cols - 1) * gap;
  const totalH = bannerH + pad * 2 + rows * cellH + (rows - 1) * gap;

  const surface = createPngSurface(totalW, totalH, [15, 20, 30]);
  const { blendPixel, fillRect, drawLine, drawRectOutline, drawText, drawCrosshair } = surface;

  // Top summary banner
  fillRect(0, 0, totalW, bannerH, [20, 27, 42, 1]);
  drawLine(0, bannerH - 1, totalW, bannerH - 1, [56, 72, 102, 1]);

  const titleText = `OVERLAY VERIFY: ${reportSummary.target}`;
  const titleW = drawText(titleText, pad, 14, [241, 245, 249, 1], 2);

  let badgeText = reportSummary.silhouetteGoalReached ? '[GOAL OK]' : '[WIP]';
  let badgeBg = reportSummary.silhouetteGoalReached ? [22, 163, 74, 0.95] : [71, 85, 105, 0.95];
  if (reportSummary.baseline) {
    badgeText = `[${reportSummary.baseline.verdict}]`;
    if (reportSummary.baseline.verdict === 'REJECT') badgeBg = [220, 38, 38, 0.95];
    else if (reportSummary.baseline.verdict === 'WARN') badgeBg = [217, 119, 6, 0.95];
    else badgeBg = [22, 163, 74, 0.95];
  }
  drawText(badgeText, pad + titleW + 24, 14, [255, 255, 255, 1], 2, badgeBg);

  const metaLine = `SRC: ${reportSummary.sourceLabel}  |  GOAL: IOU>=${reportSummary.goal.minIoU.toFixed(2)} ERR<=${reportSummary.goal.maxMeanContourErrorPx.toFixed(1)}PX  |  GUARD: DERR>=+${reportSummary.regression.rejectDeltaMeanErrorPx.toFixed(1)}PX OR DIOU<=${reportSummary.regression.rejectDeltaIoU.toFixed(2)}`;
  drawText(metaLine, pad + titleW + 210, 18, [148, 163, 184, 1], 1);

  // Legend row
  const legendItems = [
    ['50% REF + 50% 3D', [148, 163, 184, 1]],
    ['OVERFLOW (3D OUT)', [239, 68, 68, 1]],
    ['UNDERFLOW (MISSING)', [37, 99, 235, 1]],
    ['EXCLUDED (COLLAR)', [147, 51, 234, 1]],
    ['10% GRID', [71, 85, 105, 1]],
    ['CENTER AXIS', [217, 119, 6, 1]],
    ['LM HELMET', [16, 185, 129, 1]],
    ['LM HORN', [250, 204, 21, 1]],
  ];
  let lx = pad;
  const ly = 47;
  for (const [label, col] of legendItems) {
    fillRect(lx, ly, 12, 12, col);
    const w = drawText(label, lx + 17, ly + 2, [226, 232, 240, 1], 1);
    lx += 17 + w + 20;
  }

  const backdrop = [236, 239, 244];

  panels.forEach((p, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cellX = pad + col * (cellW + gap);
    const cellY = bannerH + pad + row * (cellH + gap);

    // Panel container
    fillRect(cellX, cellY, cellW, cellH, [26, 34, 52, 1]);
    drawRectOutline(cellX, cellY, cellW, cellH, [56, 72, 102, 1]);

    // Panel header
    fillRect(cellX, cellY, cellW, headerH, [30, 41, 59, 1]);
    drawLine(cellX, cellY + headerH - 1, cellX + cellW - 1, cellY + headerH - 1, [71, 85, 105, 1]);

    const m = p.metrics;
    const statusInfo = p.baselineComp && p.baselineComp.status !== 'NO_BASELINE'
      ? {
          text: `[${p.baselineComp.status}]`,
          bg:
            p.baselineComp.status === 'REJECT'
              ? [220, 38, 38, 0.95]
              : p.baselineComp.status === 'WARN'
                ? [217, 119, 6, 0.95]
                : p.baselineComp.status === 'IMPROVED'
                  ? [22, 163, 74, 0.95]
                  : [71, 85, 105, 0.95],
        }
      : {
          text: p.goalMet ? '[PASS]' : '[WIP]',
          bg: p.goalMet ? [22, 163, 74, 0.95] : [71, 85, 105, 0.95],
        };

    const headLine1 = `${p.viewName.toUpperCase()}  IOU=${(m.iou * 100).toFixed(1)}%  ERR=${m.meanContourErrorPx.toFixed(1)}PX`;
    const hw = drawText(headLine1, cellX + 10, cellY + 9, [248, 250, 252, 1], 2);
    drawText(statusInfo.text, cellX + 10 + hw + 18, cellY + 9, [255, 255, 255, 1], 2, statusInfo.bg);

    let headLine2 = `MAX=${m.maxContourErrorPx.toFixed(1)}PX  P95=${m.p95ContourErrorPx.toFixed(1)}PX  OVF=${(m.overflowRatio * 100).toFixed(1)}%  UDF=${(m.underflowRatio * 100).toFixed(1)}%  MM=${m.meanContourErrorMm.toFixed(1)}`;
    if (p.baselineComp && p.baselineComp.deltaIoU !== null) {
      const sI = p.baselineComp.deltaIoU >= 0 ? '+' : '';
      const sE = p.baselineComp.deltaMeanErrorPx >= 0 ? '+' : '';
      headLine2 += `  |  DIOU=${sI}${(p.baselineComp.deltaIoU * 100).toFixed(1)}% DERR=${sE}${p.baselineComp.deltaMeanErrorPx.toFixed(1)}PX`;
    }
    drawText(headLine2, cellX + 10, cellY + 32, [148, 163, 184, 1], 1);

    // Center image inside cell
    const imgOx = cellX + Math.floor((cellW - p.evalW) / 2);
    const imgOy = cellY + headerH + Math.floor((cellImgH - p.evalH) / 2);

    // 1. Base 50% ref + 50% render (over neutral light gray where render is transparent)
    const { evalW: w, evalH: h, refRgba, renRgba, refMask, renMask, excludedMask } = p;
    for (let y = 0; y < h; y += 1) {
      const rowOff = y * w;
      for (let x = 0; x < w; x += 1) {
        const i = rowOff + x;
        const po = i * 4;
        const ra = renRgba[po + 3] / 255;
        const rr = renRgba[po] * ra + backdrop[0] * (1 - ra);
        const rg = renRgba[po + 1] * ra + backdrop[1] * (1 - ra);
        const rb = renRgba[po + 2] * ra + backdrop[2] * (1 - ra);

        const mr = Math.round(refRgba[po] * 0.5 + rr * 0.5);
        const mg = Math.round(refRgba[po + 1] * 0.5 + rg * 0.5);
        const mb = Math.round(refRgba[po + 2] * 0.5 + rb * 0.5);
        blendPixel(imgOx + x, imgOy + y, mr, mg, mb, 1);
      }
    }

    // 2. Excluded region subtle purple hatch + diff highlights (overflow red / underflow blue)
    for (let y = 0; y < h; y += 1) {
      const rowOff = y * w;
      const inYRange = y >= p.evalYTop && y <= p.evalYBottom;
      for (let x = 0; x < w; x += 1) {
        const i = rowOff + x;
        if (excludedMask[i] === 1) {
          const hatch = (x + y) % 10 < 2;
          blendPixel(imgOx + x, imgOy + y, 147, 51, 234, hatch ? 0.24 : 0.11);
          continue;
        }
        if (!inYRange) continue;
        const rf = refMask[i] === 1;
        const rn = renMask[i] === 1;
        if (rn && !rf) {
          const isEdge =
            x === 0 ||
            x === w - 1 ||
            y === 0 ||
            y === h - 1 ||
            !(renMask[i - 1] === 1 && refMask[i - 1] === 0) ||
            !(renMask[i + 1] === 1 && refMask[i + 1] === 0) ||
            !(renMask[i - w] === 1 && refMask[i - w] === 0) ||
            !(renMask[i + w] === 1 && refMask[i + w] === 0);
          blendPixel(imgOx + x, imgOy + y, isEdge ? 220 : 239, isEdge ? 38 : 68, isEdge ? 38 : 68, isEdge ? 0.92 : 0.34);
        } else if (rf && !rn) {
          const isEdge =
            x === 0 ||
            x === w - 1 ||
            y === 0 ||
            y === h - 1 ||
            !(refMask[i - 1] === 1 && renMask[i - 1] === 0) ||
            !(refMask[i + 1] === 1 && renMask[i + 1] === 0) ||
            !(refMask[i - w] === 1 && renMask[i - w] === 0) ||
            !(refMask[i + w] === 1 && renMask[i + w] === 0);
          blendPixel(imgOx + x, imgOy + y, isEdge ? 29 : 37, isEdge ? 78 : 99, isEdge ? 216 : 235, isEdge ? 0.92 : 0.34);
        }
      }
    }

    // 3. 10% measurement grid and vertical center axis
    const span = p.evalYBottom - p.evalYTop;
    const step = span / 10;
    for (let k = 0; k <= 10; k += 1) {
      const gy = Math.round(imgOy + p.evalYBottom - k * step);
      const isBound = k === 0 || k === 10;
      const lineColor = isBound ? [15, 23, 42, 0.72] : [30, 41, 59, 0.28];
      drawLine(imgOx, gy, imgOx + w - 1, gy, lineColor, isBound ? 0 : 4, isBound ? 0 : 4);
      if (k % 2 === 0) {
        const wy = (p.worldRange.yMin + (k / 10) * (p.worldRange.yMax - p.worldRange.yMin)).toFixed(3);
        const label = isBound || k === 5 ? `${k * 10}% (${wy})` : `${k * 10}%`;
        drawText(label, imgOx + 6, clamp(gy - 10, imgOy + 2, imgOy + h - 10), [248, 250, 252, 1], 1, [15, 23, 42, 0.78]);
      }
    }

    for (let mStep = -6; mStep <= 6; mStep += 1) {
      if (mStep === 0) continue;
      const gx = Math.round(imgOx + p.evalCenterRefPx + mStep * step);
      if (gx < imgOx || gx >= imgOx + w) continue;
      drawLine(gx, imgOy + p.evalYTop, gx, imgOy + p.evalYBottom, [30, 41, 59, 0.22], 4, 4);
    }
    const cx = Math.round(imgOx + p.evalCenterRefPx);
    if (cx >= imgOx && cx < imgOx + w) {
      drawLine(cx, imgOy, cx, imgOy + h - 1, [217, 119, 6, 0.92], 7, 5);
    }

    // 4. Projected 3D landmark crosshair markers
    const { right: camR, up: camU } = p.cameraBasis;
    const { left, right, top, bottom } = p.frustum;
    const [tx, ty, tz] = p.target;
    const fw = right - left;
    const fh = top - bottom;
    for (const lm of landmarks) {
      const dx = lm.x - tx;
      const dy = lm.y - ty;
      const dz = lm.z - tz;
      const u = dx * camR[0] + dy * camR[1] + dz * camR[2];
      const v = dx * camU[0] + dy * camU[1] + dz * camU[2];
      const px = imgOx + ((u - left) / fw) * w;
      const py = imgOy + ((top - v) / fh) * h;
      if (px < imgOx || px >= imgOx + w || py < imgOy || py >= imgOy + h) continue;
      const color =
        lm.part === 'gold_horn'
          ? [250, 204, 21, 1]
          : lm.part === 'helmet_core'
            ? [16, 185, 129, 1]
            : [236, 72, 153, 1];
      drawCrosshair(px, py, color, 5);
    }
  });

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, PNG.sync.write(surface.png));
}

// =============================================================================
// Main
// =============================================================================

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const repoRoot = process.cwd();
  const configAbsPath = path.resolve(repoRoot, args.configPath);
  const config = JSON.parse(fs.readFileSync(configAbsPath, 'utf8'));

  if (!config.target || !config.views || !config.worldRange) {
    throw new Error('Verify config missing required fields: target, worldRange, views');
  }

  const outReportRel = args.outReportPath || config.outputReportPath;
  const outOverlayRel = args.outOverlayPath || config.outputOverlayPath;
  if (!outReportRel || !outOverlayRel) {
    throw new Error('Output paths (outputReportPath / outputOverlayPath) must be specified');
  }
  const outReportAbs = path.resolve(repoRoot, outReportRel);
  const outOverlayAbs = path.resolve(repoRoot, outOverlayRel);

  const thresholds = {
    primaryViews: config.thresholds?.primaryViews ?? DEFAULT_THRESHOLDS.primaryViews,
    goal: { ...DEFAULT_THRESHOLDS.goal, ...(config.thresholds?.goal || {}) },
    regression: { ...DEFAULT_THRESHOLDS.regression, ...(config.thresholds?.regression || {}) },
  };

  let baselineJson = null;
  if (args.baselinePath) {
    const baselineAbs = path.resolve(repoRoot, args.baselinePath);
    baselineJson = JSON.parse(fs.readFileSync(baselineAbs, 'utf8'));
  }

  let landmarkBlueprint = null;
  if (config.landmarksPath) {
    const lmAbs = path.resolve(repoRoot, config.landmarksPath);
    if (fs.existsSync(lmAbs)) {
      landmarkBlueprint = JSON.parse(fs.readFileSync(lmAbs, 'utf8'));
    }
  }
  const expandedLandmarks = expandLandmarks(landmarkBlueprint);

  const worldRange = config.worldRange;
  if (worldRange.yMax <= worldRange.yMin) {
    throw new Error(`Invalid worldRange: yMax (${worldRange.yMax}) must be > yMin (${worldRange.yMin})`);
  }
  const targetSpanPx = config.evalScale?.targetSpanPx ?? null;

  // Load reference images (cached) and extract masks at native resolution
  const imageCache = new Map();
  const getCachedImage = (relPath) => {
    const abs = path.resolve(repoRoot, relPath);
    if (!imageCache.has(abs)) {
      imageCache.set(abs, loadImage(abs));
    }
    return imageCache.get(abs);
  };

  const configuredViewNames = [
    ...VIEW_ORDER.filter((v) => Boolean(config.views[v])),
    ...Object.keys(config.views).filter((v) => !VIEW_ORDER.includes(v)),
  ];
  if (configuredViewNames.length === 0) {
    throw new Error('No views configured in verify config');
  }

  const bgConfig = config.background || {};
  const preparedViews = [];

  for (const viewName of configuredViewNames) {
    const vc = config.views[viewName];
    const refImg = getCachedImage(vc.imagePath);
    const bgRgb =
      bgConfig.autoDetectCorners || !Array.isArray(bgConfig.rgb)
        ? detectBackgroundRgb(refImg)
        : bgConfig.rgb;
    const crop = clampRect(resolveRect(vc.crop, refImg.width, refImg.height), refImg.width, refImg.height);
    const measureYRange = resolveYRange(vc.measureYRange, refImg.height, crop);
    if (!measureYRange) {
      throw new Error(`View "${viewName}" is missing measureYRange`);
    }
    const centerRefPx = Number.isFinite(vc.centerRefPx) ? vc.centerRefPx : crop.x + crop.width / 2;
    const extracted = extractViewMask(refImg, crop, bgRgb, bgConfig);
    const excludeRegions = (vc.excludeRegions || []).map((reg) => resolveExcludeRegion(reg, refImg, crop));
    const excludedNative = buildExcludedMask(crop, excludeRegions);
    const nativeMask = new Uint8Array(extracted.fg);
    for (let i = 0; i < nativeMask.length; i += 1) {
      if (excludedNative[i] === 1) nativeMask[i] = 0;
    }

    const { rawSpanPx, worldHeight, targetY, frustum } = computeOrthoFrustum(
      crop,
      measureYRange,
      centerRefPx,
      worldRange,
    );
    const scale = targetSpanPx ? targetSpanPx / rawSpanPx : 1;
    const isExactScale = Math.abs(scale - 1) < 1e-4;
    const evalW = isExactScale ? crop.width : Math.max(1, Math.round(crop.width * scale));
    const evalH = isExactScale ? crop.height : Math.max(1, Math.round(crop.height * scale));
    const evalYTop = isExactScale
      ? measureYRange.top - crop.y
      : clamp(Math.round((measureYRange.top - crop.y) * scale), 0, evalH - 1);
    const evalYBottom = isExactScale
      ? measureYRange.bottom - crop.y
      : clamp(Math.round((measureYRange.bottom - crop.y) * scale), evalYTop, evalH - 1);
    const evalCenterRefPx = (centerRefPx - crop.x) * (isExactScale ? 1 : scale);

    const refNativeRgba = cropRgba(refImg, crop);
    const refRgba = isExactScale
      ? refNativeRgba
      : resampleRgbaBilinear(refNativeRgba, crop.width, crop.height, evalW, evalH);
    const refMask = isExactScale
      ? nativeMask
      : resampleMaskArea(nativeMask, crop.width, crop.height, evalW, evalH);
    const excludedMask = isExactScale
      ? excludedNative
      : resampleMaskArea(excludedNative, crop.width, crop.height, evalW, evalH);

    const cameraCfg = vc.camera || { azimuthDeg: 0, elevationDeg: 0 };
    const azimuthDeg = Number.isFinite(cameraCfg.azimuthDeg) ? cameraCfg.azimuthDeg : 0;
    const elevationDeg = Number.isFinite(cameraCfg.elevationDeg) ? cameraCfg.elevationDeg : 0;

    preparedViews.push({
      viewName,
      imagePath: vc.imagePath,
      crop,
      measureYRange,
      centerRefPx,
      rawSpanPx,
      scale: round(scale, 4),
      evalW,
      evalH,
      evalYTop,
      evalYBottom,
      evalSpanPx: evalYBottom - evalYTop,
      evalCenterRefPx,
      worldRange,
      worldHeight,
      target: [0, targetY, 0],
      frustum,
      azimuthDeg,
      elevationDeg,
      cameraBasis: computeCameraBasis(azimuthDeg, elevationDeg),
      refRgba,
      refMask,
      excludedMask,
      guidelinePixelsRemoved: extracted.guidelinePixelsRemoved,
      discardedSpeckCount: extracted.discardedSpeckCount,
    });
  }

  // Ensure built app is ready & capture all views via headless Chrome
  ensureDistFresh(repoRoot, args.noBuild);
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}/glb-lab/`;
  const captureUrl = `${baseUrl}?mode=capture`;
  const viteBin = resolveViteBin(repoRoot);
  const previewProc = spawn(
    viteBin.cmd,
    [...viteBin.prefixArgs, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: repoRoot,
      stdio: 'ignore',
      shell: false,
    },
  );

  const consoleErrors = [];
  const pageErrors = [];
  let browser = null;
  let sourceInfo = null;
  const renderedByView = new Map();

  try {
    await waitForServer(baseUrl, 15000);
    const chromeExec = findChromeExecutable(args.chromePath);
    browser = await puppeteer.launch({
      executablePath: chromeExec,
      headless: 'new',
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
      ],
    });

    const page = await browser.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      pageErrors.push(String(err));
    });

    await page.goto(captureUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(
      () => Boolean(window.__GLB_LAB_CAPTURE__ && window.__GLB_LAB_CAPTURE__.ready === true),
      { timeout: 20000 },
    );

    if (args.glbPath) {
      const glbAbs = path.resolve(repoRoot, args.glbPath);
      const glbB64 = fs.readFileSync(glbAbs).toString('base64');
      sourceInfo = await page.evaluate(
        (b64, fileName) => window.__GLB_LAB_CAPTURE__.loadGlbBase64(b64, fileName),
        glbB64,
        path.basename(glbAbs),
      );
    } else {
      const builtinSource = config.model?.builtinSource || 'omegamon';
      sourceInfo = await page.evaluate(
        (src) => window.__GLB_LAB_CAPTURE__.setBuiltinSource(src),
        builtinSource,
      );
    }

    for (const pv of preparedViews) {
      await page.setViewport({ width: pv.evalW, height: pv.evalH, deviceScaleFactor: 1 });
      const dataUrl = await page.evaluate((viewCfg) => {
        const api = window.__GLB_LAB_CAPTURE__;
        api.configureView(viewCfg);
        return api.capturePngDataUrl();
      }, {
        width: pv.evalW,
        height: pv.evalH,
        azimuthDeg: pv.azimuthDeg,
        elevationDeg: pv.elevationDeg,
        target: pv.target,
        frustum: pv.frustum,
        cameraDistance: 4.0,
        isolateNode: config.model?.isolateNode ?? null,
        subdivLevel: config.model?.subdivLevel ?? 2,
        lightingPreset: config.model?.lightingPreset ?? 'studio',
        clay: Boolean(config.model?.clay),
        background: 'transparent',
      });

      const prefix = 'data:image/png;base64,';
      if (!dataUrl.startsWith(prefix)) {
        throw new Error(`Unexpected PNG capture output for view "${pv.viewName}"`);
      }
      const pngBuf = Buffer.from(dataUrl.slice(prefix.length), 'base64');
      const pngDecoded = PNG.sync.read(pngBuf);
      if (pngDecoded.width !== pv.evalW || pngDecoded.height !== pv.evalH) {
        throw new Error(
          `Captured size mismatch for "${pv.viewName}": got ${pngDecoded.width}x${pngDecoded.height}, expected ${pv.evalW}x${pv.evalH}`,
        );
      }
      renderedByView.set(pv.viewName, new Uint8Array(pngDecoded.data));
    }
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    await stopProcess(previewProc);
  }

  // Evaluate metrics per view
  const viewsReport = {};
  const panels = [];
  for (const pv of preparedViews) {
    const renRgba = renderedByView.get(pv.viewName);
    const renMask = new Uint8Array(pv.evalW * pv.evalH);
    for (let i = 0; i < renMask.length; i += 1) {
      if (renRgba[i * 4 + 3] >= 16) renMask[i] = 1;
    }

    const metrics = computeViewMetrics(
      pv.refMask,
      renMask,
      pv.excludedMask,
      pv.evalW,
      pv.evalH,
      pv.evalYTop,
      pv.evalYBottom,
      pv.worldHeight,
      pv.evalSpanPx,
    );
    const goalMet =
      metrics.iou >= thresholds.goal.minIoU &&
      metrics.meanContourErrorPx <= thresholds.goal.maxMeanContourErrorPx;

    viewsReport[pv.viewName] = {
      imagePath: pv.imagePath,
      evalSize: { width: pv.evalW, height: pv.evalH, scale: pv.scale, spanPx: pv.evalSpanPx },
      camera: {
        azimuthDeg: pv.azimuthDeg,
        elevationDeg: pv.elevationDeg,
        target: pv.target,
        frustum: {
          left: round(pv.frustum.left, 5),
          right: round(pv.frustum.right, 5),
          top: round(pv.frustum.top, 5),
          bottom: round(pv.frustum.bottom, 5),
        },
      },
      goalMet,
      metrics,
    };

    panels.push({
      ...pv,
      renRgba,
      renMask,
      metrics,
      goalMet,
      baselineComp: null,
    });
  }

  const silhouetteGoalReached = thresholds.primaryViews.every(
    (vName) => viewsReport[vName] && viewsReport[vName].goalMet === true,
  );

  let baselineSummary = null;
  if (baselineJson) {
    const evalRes = evaluateBaselineComparison(viewsReport, baselineJson, thresholds.regression);
    baselineSummary = {
      baselinePath: args.baselinePath,
      verdict: evalRes.verdict,
      rejectedViews: evalRes.rejectedViews,
      warnedViews: evalRes.warnedViews,
      comparisons: evalRes.comparisons,
    };
    for (const p of panels) {
      p.baselineComp = evalRes.comparisons[p.viewName] || null;
      viewsReport[p.viewName].baselineComparison = p.baselineComp;
    }
  }

  const sourceLabel = args.glbPath
    ? path.basename(args.glbPath)
    : `BUILTIN:${config.model?.builtinSource || 'omegamon'}`;

  const report = {
    schemaVersion: '1.0.0',
    generator: 'scripts/verify-overlay.mjs',
    generatedAt: new Date().toISOString(),
    target: config.target,
    configPath: args.configPath,
    landmarksPath: config.landmarksPath || null,
    model: {
      ...sourceInfo,
      isolateNode: config.model?.isolateNode ?? null,
      subdivLevel: config.model?.subdivLevel ?? 2,
      lightingPreset: config.model?.lightingPreset ?? 'studio',
      clay: Boolean(config.model?.clay),
    },
    worldRange,
    thresholds,
    silhouetteGoalReached,
    recommendation: silhouetteGoalReached
      ? 'Primary views reached the silhouette goal; stop 2D turnaround matching and proceed to 3D visual finishing.'
      : 'Continue adjusting geometry/landmarks on views that have not reached the goal.',
    baseline: baselineSummary,
    errors: {
      consoleErrors,
      pageErrors,
    },
    outputs: {
      reportPath: outReportRel,
      overlayPath: outOverlayRel,
    },
    views: viewsReport,
  };

  fs.mkdirSync(path.dirname(outReportAbs), { recursive: true });
  fs.writeFileSync(outReportAbs, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  renderOverlayImage(
    panels,
    {
      target: config.target,
      sourceLabel,
      silhouetteGoalReached,
      goal: thresholds.goal,
      regression: thresholds.regression,
      baseline: baselineSummary,
    },
    expandedLandmarks,
    outOverlayAbs,
  );

  // Console summary
  console.log(`[verify-overlay] target=${config.target} source=${sourceLabel}`);
  for (const pv of preparedViews) {
    const v = viewsReport[pv.viewName];
    const m = v.metrics;
    const tag = v.goalMet ? 'PASS' : 'WIP';
    let line = `  ${pv.viewName.padEnd(9)} IoU=${(m.iou * 100).toFixed(1)}%  meanErr=${m.meanContourErrorPx.toFixed(2)}px (${m.meanContourErrorMm.toFixed(2)}mm)  maxErr=${m.maxContourErrorPx.toFixed(1)}px  ovf=${(m.overflowRatio * 100).toFixed(1)}%  udf=${(m.underflowRatio * 100).toFixed(1)}%  [${tag}]`;
    if (v.baselineComparison && v.baselineComparison.deltaIoU !== null) {
      const sI = v.baselineComparison.deltaIoU >= 0 ? '+' : '';
      const sE = v.baselineComparison.deltaMeanErrorPx >= 0 ? '+' : '';
      line += `  delta(IoU=${sI}${(v.baselineComparison.deltaIoU * 100).toFixed(1)}%, err=${sE}${v.baselineComparison.deltaMeanErrorPx.toFixed(2)}px -> ${v.baselineComparison.status})`;
    }
    console.log(line);
  }
  console.log(`  silhouetteGoalReached=${silhouetteGoalReached}`);
  if (baselineSummary) {
    console.log(`  baselineVerdict=${baselineSummary.verdict}`);
    if (baselineSummary.verdict === 'REJECT') {
      for (const rv of baselineSummary.rejectedViews) {
        console.warn(
          `  [REJECT WARNING] view="${rv.view}" regressed significantly: deltaMeanErrorPx=${rv.deltaMeanErrorPx >= 0 ? '+' : ''}${rv.deltaMeanErrorPx}, deltaIoU=${rv.deltaIoU >= 0 ? '+' : ''}${rv.deltaIoU}`,
        );
      }
    } else if (baselineSummary.verdict === 'WARN') {
      for (const wv of baselineSummary.warnedViews) {
        console.warn(
          `  [WARN] view="${wv.view}" shifted slightly worse: deltaMeanErrorPx=${wv.deltaMeanErrorPx >= 0 ? '+' : ''}${wv.deltaMeanErrorPx}, deltaIoU=${wv.deltaIoU >= 0 ? '+' : ''}${wv.deltaIoU}`,
        );
      }
    }
  }
  if (consoleErrors.length > 0 || pageErrors.length > 0) {
    console.warn(`  browserErrors: console=${consoleErrors.length}, page=${pageErrors.length}`);
    for (const e of consoleErrors) console.warn(`    console.error: ${e}`);
    for (const e of pageErrors) console.warn(`    pageerror: ${e}`);
  }
  console.log(`  wrote report:  ${outReportRel}`);
  console.log(`  wrote overlay: ${outOverlayRel}`);

  if (args.failOnReject && baselineSummary && baselineSummary.verdict === 'REJECT') {
    process.exit(2);
  }
}

main().catch((err) => {
  console.error('[verify-overlay] ERROR:', err);
  process.exit(1);
});
