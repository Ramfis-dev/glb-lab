import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface LoadedGlbResult {
  root: THREE.Group;
  fileName: string;
  byteLength: number;
}

const GLB_MAGIC = [0x67, 0x6c, 0x54, 0x46] as const; // "glTF"

function hasGlbMagicHeader(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 4) return false;
  const header = new Uint8Array(buffer, 0, 4);
  return GLB_MAGIC.every((byte, index) => header[index] === byte);
}

function hasSupportedExtension(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return lower.endsWith('.glb') || lower.endsWith('.gltf');
}

function normalizeExportName(fileName: string): string {
  const trimmed = fileName.trim();
  if (!trimmed) return 'imported.glb';
  if (trimmed.toLowerCase().endsWith('.glb')) return trimmed;
  return `${trimmed.replace(/\.gltf$/i, '')}.glb`;
}

/**
 * File オブジェクト（ドラッグ&ドロップまたはファイル選択）から GLB/GLTF を読み込む。
 */
export async function loadGlbFromFile(file: File): Promise<LoadedGlbResult> {
  const buffer = await file.arrayBuffer();
  if (!hasGlbMagicHeader(buffer) && !hasSupportedExtension(file.name)) {
    throw new Error('GLB形式のファイルを選択してください');
  }

  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(buffer, '');

  const sceneRoot = gltf.scene;
  sceneRoot.name = sceneRoot.name || file.name.replace(/\.[^.]+$/, '') || 'ImportedGLB';
  sceneRoot.userData = {
    ...sceneRoot.userData,
    exportFileName: normalizeExportName(file.name),
    sourceKind: 'imported',
  };

  sceneRoot.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  return {
    root: sceneRoot,
    fileName: file.name,
    byteLength: buffer.byteLength,
  };
}
