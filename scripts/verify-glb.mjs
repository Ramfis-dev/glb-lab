#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function getLatestMtimeMs(targetPath) {
  if (!fs.existsSync(targetPath)) return 0;
  const stat = fs.statSync(targetPath);
  if (!stat.isDirectory()) return stat.mtimeMs;
  let latest = stat.mtimeMs;
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    const mtime = getLatestMtimeMs(path.join(targetPath, entry.name));
    if (mtime > latest) latest = mtime;
  }
  return latest;
}

function resolveViteBin() {
  const localVite = path.join(repoRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  if (fs.existsSync(localVite)) {
    return { cmd: process.execPath, prefixArgs: [localVite] };
  }
  return { cmd: 'npx', prefixArgs: ['vite'] };
}

function ensureDistFresh() {
  const distIndex = path.join(repoRoot, 'dist', 'index.html');
  const distMtime = fs.existsSync(distIndex) ? fs.statSync(distIndex).mtimeMs : 0;
  const srcMtime = Math.max(
    getLatestMtimeMs(path.join(repoRoot, 'src')),
    getLatestMtimeMs(path.join(repoRoot, 'index.html')),
    getLatestMtimeMs(path.join(repoRoot, 'vite.config.ts')),
  );
  if (distMtime === 0 || srcMtime > distMtime) {
    console.log('[verify-glb] dist/ is missing or stale; running vite build...');
    const viteBin = resolveViteBin();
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

function findChromeExecutable() {
  const candidates = [];
  if (process.env.CHROME_PATH) candidates.push(process.env.CHROME_PATH);
  if (process.env.PUPPETEER_EXECUTABLE_PATH) candidates.push(process.env.PUPPETEER_EXECUTABLE_PATH);
  candidates.push(
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/opt/google/chrome/chrome',
  );
  const pwDir = '/opt/ms-playwright';
  if (fs.existsSync(pwDir)) {
    for (const entry of fs.readdirSync(pwDir)) {
      if (!entry.startsWith('chromium-')) continue;
      candidates.push(path.join(pwDir, entry, 'chrome-linux64', 'chrome'));
      candidates.push(path.join(pwDir, entry, 'chrome-linux', 'chrome'));
    }
  }
  for (const cand of candidates) {
    if (cand && fs.existsSync(cand)) return cand;
  }
  throw new Error('Chrome/Chromium executable not found.');
}

async function main() {
  const maxHeadTriangles = 4000;
  ensureDistFresh();

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}/glb-lab/`;
  const captureUrl = `${baseUrl}?mode=capture`;
  const viteBin = resolveViteBin();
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

  try {
    await waitForServer(baseUrl, 15000);
    browser = await puppeteer.launch({
      executablePath: findChromeExecutable(),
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

    await page.evaluate(() => window.__GLB_LAB_CAPTURE__.setBuiltinSource('omegamon'));
    const liveMeta = await page.evaluate((maxTris) => {
      const api = window.__GLB_LAB_CAPTURE__;
      return api.auditActiveModel(maxTris);
    }, maxHeadTriangles);
    const liveHeadMeta = await page.evaluate(() => window.__GLB_LAB_CAPTURE__.getHeadTopologyMeta());

    const glbBase64 = await page.evaluate(() => window.__GLB_LAB_CAPTURE__.exportGlbBase64());
    const byteLength = Buffer.from(glbBase64, 'base64').byteLength;

    await page.evaluate(
      (b64) => window.__GLB_LAB_CAPTURE__.loadGlbBase64(b64, 'omegamon-verify.glb'),
      glbBase64,
    );
    const reloadedAudit = await page.evaluate(
      (maxTris) => window.__GLB_LAB_CAPTURE__.auditActiveModel(maxTris),
      maxHeadTriangles,
    );

    const checks = [
      { name: 'consoleErrors === 0', ok: consoleErrors.length === 0, val: consoleErrors.length },
      { name: 'pageErrors === 0', ok: pageErrors.length === 0, val: pageErrors.length },
      {
        name: 'helmet watertight (live)',
        ok: Boolean(liveHeadMeta?.helmetWatertight),
        val: liveHeadMeta
          ? `boundary=${liveHeadMeta.helmetBoundaryEdges}, nonManifold=${liveHeadMeta.helmetNonManifoldEdges}, winding=${liveHeadMeta.helmetWindingMismatches}, vol=${liveHeadMeta.helmetSignedVolume}, symErr=${liveHeadMeta.helmetMaxSymmetryError}`
          : 'missing',
      },
      {
        name: 'reloaded minY === 0.000',
        ok: Math.abs(reloadedAudit.minY) < 0.0005,
        val: reloadedAudit.minY.toFixed(6),
      },
      {
        name: 'reloaded maxY === 2.000',
        ok: Math.abs(reloadedAudit.maxY - 2.0) < 0.0005,
        val: reloadedAudit.maxY.toFixed(6),
      },
      {
        name: 'negativeScaleCount === 0',
        ok: reloadedAudit.negativeScaleCount === 0 && reloadedAudit.negativeDeterminantCount === 0,
        val: `scale=${reloadedAudit.negativeScaleCount}, det=${reloadedAudit.negativeDeterminantCount}`,
      },
      {
        name: 'headTriangleCount <= 4000',
        ok: reloadedAudit.headTriangleCount <= maxHeadTriangles,
        val: `${reloadedAudit.headTriangleCount}/${maxHeadTriangles}`,
      },
      {
        name: 'required head parts present',
        ok: reloadedAudit.headMissingParts.length === 0,
        val: reloadedAudit.headMissingParts.length === 0 ? 'all 6 present' : `missing: ${reloadedAudit.headMissingParts.join(',')}`,
      },
      {
        name: 'invertedNormalTriangles === 0',
        ok: reloadedAudit.invertedNormalTriangles === 0,
        val: reloadedAudit.invertedNormalTriangles,
      },
      {
        name: 'all head part signedVolume > 0',
        ok: reloadedAudit.headPartAudits.every((p) => p.signedVolume > 0),
        val: reloadedAudit.headPartAudits.map((p) => `${p.name}:${p.signedVolume.toFixed(6)}`).join(', '),
      },
      {
        name: 'headSymmetryErrors === 0',
        ok: reloadedAudit.headSymmetryErrors === 0,
        val: `errors=${reloadedAudit.headSymmetryErrors}, maxErr=${reloadedAudit.headMaxSymmetryError.toFixed(6)}`,
      },
      {
        name: 'materialNamingErrors === 0',
        ok: reloadedAudit.materialNamingErrors.length === 0,
        val: reloadedAudit.materialNamingErrors.length === 0 ? reloadedAudit.materialNames.join(', ') : reloadedAudit.materialNamingErrors.join(', '),
      },
      {
        name: 'clayMaterialCount === 0',
        ok: reloadedAudit.clayMaterialCount === 0,
        val: reloadedAudit.clayMaterialCount,
      },
    ];

    console.log(`[verify-glb] GLB size=${(byteLength / 1024).toFixed(1)} KB (live head tris=${liveMeta.headTriangleCount}, reloaded head tris=${reloadedAudit.headTriangleCount})`);
    console.log('  Head parts:');
    for (const p of reloadedAudit.headPartAudits) {
      console.log(`    - ${p.name.padEnd(16)} tris=${String(p.triangles).padStart(4)}  vol=${p.signedVolume.toFixed(6)}  invNorm=${p.invertedNormalTriangles}`);
      if (p.invertedSamples?.length) {
        console.log(`      inverted samples: ${JSON.stringify(p.invertedSamples)}`);
      }
    }
    for (const c of checks) {
      console.log(`  [${c.ok ? 'PASS' : 'FAIL'}] ${c.name}: ${c.val}`);
    }
    if (consoleErrors.length > 0) console.error('Console errors:', consoleErrors);
    if (pageErrors.length > 0) console.error('Page errors:', pageErrors);

    const allOk = checks.every((c) => c.ok) && reloadedAudit.passed;
    if (!allOk) {
      process.exitCode = 1;
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    await stopProcess(previewProc);
  }
}

main().catch((err) => {
  console.error('[verify-glb] ERROR:', err);
  process.exit(1);
});
