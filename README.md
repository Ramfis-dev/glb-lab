# glb-lab

PCのC++ビルド環境を使わず、スマートフォン・タブレット・PCのブラウザだけで完結する最小構成の「球体GLB生成 + 最小3Dビューワ」です（GaleFang本体・ORBISとは独立）。

## 主な機能

- 初期表示でUV球（足元 `y=0`、基本PBRマテリアル `MeshStandardMaterial`）を生成して表示
- 「GLBをダウンロード」ボタンで `sphere.glb` をバイナリGLB形式で保存
- ドラッグ&ドロップまたはファイル選択で任意の `.glb` を読み込んで再表示
- 最小HUD: OrbitControls、グリッド表示切替、ワイヤーフレーム表示切替、視点リセット、メッシュ / マテリアル一覧、ノード数・`minY` 表示
- 将来のオメガモン展開向けスタブ（`HeadGroup` / `TorsoGroup` / `LeftWeaponGroup` / `RightWeaponGroup` / `CapeGroup`）を切替プレースホルダとして同梱（初期状態は未有効）

## ディレクトリ構成

- `src/builders/sphere.ts`: 最小のUV球ビルダー
- `src/builders/omegamonParts.ts`: 将来の拡張用スタブ（頭部・胴体・左右武装・マントの Group/Node 階層）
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
