import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

interface WireframeSnapshot {
  material: THREE.Material & { wireframe: boolean };
  wireframe: boolean;
}

function hasWireframeFlag(
  material: THREE.Material,
): material is THREE.Material & { wireframe: boolean } {
  return 'wireframe' in material && typeof material.wireframe === 'boolean';
}

function captureAndDisableWireframe(root: THREE.Object3D): WireframeSnapshot[] {
  const snapshots: WireframeSnapshot[] = [];
  const seen = new Set<THREE.Material>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of materials) {
      if (!mat || seen.has(mat) || !hasWireframeFlag(mat)) continue;
      seen.add(mat);
      snapshots.push({ material: mat, wireframe: mat.wireframe });
      mat.wireframe = false;
    }
  });

  return snapshots;
}

/**
 * Three.js の Object3D をバイナリ GLB (model/gltf-binary) の Blob に変換する。
 * ビューワ側のワイヤーフレーム表示状態がGLBに混入しないよう一時的に無効化する。
 */
export async function exportObjectToGlb(object: THREE.Object3D): Promise<Blob> {
  const exporter = new GLTFExporter();
  const snapshots = captureAndDisableWireframe(object);

  try {
    const result = await exporter.parseAsync(object, { binary: true });
    if (!(result instanceof ArrayBuffer)) {
      throw new Error('GLBバイナリの生成に失敗しました');
    }
    return new Blob([result], { type: 'model/gltf-binary' });
  } finally {
    for (const snap of snapshots) {
      snap.material.wireframe = snap.wireframe;
    }
  }
}

/**
 * iOS / iPadOS Safari を含むモバイルブラウザで安定動作するよう
 * Object URL の解放を遅延させてダウンロードを実行する。
 */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);

  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
