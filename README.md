# glb-lab

PCのC++ビルド環境を使わず、スマートフォン・タブレット・PCのブラウザだけで完結する最小構成の「球体GLB生成 + 最小3Dビューワ」です（GaleFang本体・ORBISとは独立）。

## 主な機能

- 初期表示でUV球（足元 `y=0`、基本PBRマテリアル `MeshStandardMaterial`）を生成して表示
- 「GLBをダウンロード」ボタンで `sphere.glb` をバイナリGLB形式で保存
- ドラッグ&ドロップまたはファイル選択で任意の `.glb` を読み込んで再表示
- 最小HUD: OrbitControls、グリッド表示切替、ワイヤーフレーム表示切替、クレイ表示切替、頭部4アングル（正面 / 斜め45° / 側面 / 背面）、視点リセット、メッシュ / マテリアル一覧、ノード数・`minY` 表示
- オメガモン比率確認用ブロックモデル（`OMEGAMON_DIMS` 定義、全高 `2.00`、足底 `y=0.00`、`+Z` 前方、右腕 `-X` ガルルキャノン / 青肩球体、左腕 `+X` グレイソード / 金肩球体、頭部＋首元は一体メッシュ化＋凹型眼窩＋球体眼球）への切替と `omegamon-blockout.glb` 書き出し

## ディレクトリ構成

- `src/builders/sphere.ts`: 最小のUV球ビルダー
- `src/builders/omegamonHead.ts`: オメガモン頭部＋首元の一体メッシュビルダー（法線制御・連続UV・凹型3D眼窩・球体眼球・3本ツノ・牙・5段テープ首元）
- `src/builders/omegamonParts.ts`: オメガモン比率確認用ブロックモデル（`OMEGAMON_DIMS`、GaleFang互換 `armor_*` / `cape_*` 共有マテリアルと頭部・胴体・脚部・左右武装・マントの Group/Node 階層）
- `src/glb/exporter.ts`: `GLTFExporter` を用いたGLB書き出しとモバイル向けダウンロード処理
- `src/glb/loader.ts`: `GLTFLoader` を用いたGLB/GLTF読み込み処理
- `src/viewer/SceneViewer.ts`: Three.js + `OrbitControls` + `RoomEnvironment` の最小ビューワ
- `src/viewer/inspect.ts`: メッシュ / マテリアル / バウンディング情報抽出とリソース解放
- `src/main.ts`: UIイベント接続とHUD更新

## 開発・ビルド

```bash
npm install
npm run dev
npm run build
```

`npm run build` は `tsc --noEmit && vite build` を実行し、`dist/` に静的ファイルを出力します。
