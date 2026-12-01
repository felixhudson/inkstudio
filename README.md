# Ink Studio

A free, open source desktop app for digital painting, comics, and drawing together live.

[Website](https://praisesora.github.io/inkstudio/) · [Download](https://github.com/praisesora/inkstudio/releases/latest) · [Changelog](./CHANGELOG.md) · [Discord](https://discord.gg/37dYhgBePe) · [X (Twitter)](https://x.com/inkstudio_app) · [Issues](https://github.com/praisesora/inkstudio/issues) · [Privacy](./PRIVACY.md) · [License](./LICENSE)

![Ink Studio workspace](./docs/images/01-workspace.webp)

## Download

Grab the latest Windows installer (with built-in automatic updates) from the [website](https://praisesora.github.io/inkstudio/) or [GitHub Releases](https://github.com/praisesora/inkstudio/releases). macOS and Linux builds can be compiled from source using the steps below.

No subscriptions, no login, and no AI tools. Everything runs offline on your computer.

## Highlights

- **Real paint mixing & Brush Studio**: Pigment color mixing across brushes, smudge, blur, and gradients (blue and yellow actually make green), 3D impasto texture, Dual and Ribbon brushes, 26 Decoration brushes, rotating brush outlines, custom brush groups, and a live test scratchpad. Imports Clip Studio Paint `.sut` brushes and saves/loads `.inkb` files.
- **Color & values**: Interactive 3D Color Sphere that can float anywhere over your canvas, 1-click B&W Value Check (`Shift+Y`), live Color / B&W Split View in the Navigator (`Alt+Shift+Y`), Color Wheel, Sliders, Color Sets (`.cls` & `.png` palette import), and a built-in PureRef-style References board with automatic palette extraction.
- **Drawing & editing**: Responsive Wintab and Windows Ink stylus support with stabilization, QuickShape, Enclose and Fill, Paint Unfilled Area, live Lasso Fill, multi-layer Liquify, Puppet Warp (`Ctrl+Shift+T`), Cage Transform, Mesh Warp, rotatable Gradient Meshes, interactive on-canvas crop & resize, Retouch tools (Smudge, Blur, Dodge, Burn, Clone), editable Vector layers, Tone Curves, Levels, Gradient Maps, Color Balance, and Filters.
- **Comics, manga & perspective**: Panel border folders, resizable speech bubbles, horizontal and vertical text, screentones, manga effect lines, straight and 1/2/3-point perspective rulers with brush snapping, plus 9:16 Webtoon preview and chapter slice export.
- **3D reference**: Drag and drop `.glb`, `.gltf`, or `.obj` models or add built-in 3D shapes (Cube, Sphere, Capsule, Cylinder, Pyramid), pose the 3D mannequin, adjust lights and ground shadows, sync camera angles to perspective rulers, or bake clean lineart and tones.
- **Animation & time-lapse**: Frame-by-frame cel animation timeline with onion skinning, plus an in-app Time-lapse Studio with live preview player, custom capture areas, watermarks, and a local recording library.
- **Draw together live**: Start a shared canvas with a short P2P room code (`INK-XXXX-XXXXXX`), over local Wi-Fi, or with a web link so friends can join right from their browser (up to 16 people). Includes live cursors, room chat, Host/Editor/Viewer roles, layer locking, follow-peer view, and sharing brushes live.
- **Flexible workspace & Appearance Studio**: Choose from six calibrated dark and light look presets (`Graphite Atelier`, `Obsidian OLED`, `Studio Neutral 18%`, `Warm Paper Light`, `Daylight Crisp`, `Sumi Sepia`), tune OKLCH surface brightness/contrast/warmth, chrome style (`Flat`, `Hairline`, `Islands`), and pigment accents live, switch between `Default Illustration`, `Photoshop Studio`, `Clip Studio`, `Manga Studio`, and `Minimalist Tablet` layouts, or jump into Focus Mode (`Tab`) with floating Atelier HUDs. Detach any panel into a floating window, pin favorite brushes to Quick Brushes (`Shift+B`), scale the interface (`60%` to `200%`), customize any shortcut in Settings (`Ctrl+,`), and rely on automatic crash recovery.

## Screenshots

| Warm Paper Light & Islands Chrome | Appearance Studio (Themes & OKLCH Dials) |
| :---: | :---: |
| ![Warm Paper Light workspace](./docs/images/02-light-theme.webp) | ![Appearance Studio](./docs/images/03-appearance-studio.webp) |

| Focus Mode (Atelier HUD) | Sumi Sepia Atelier (Clip Studio Layout) |
| :---: | :---: |
| ![Focus Mode Atelier HUD](./docs/images/04-focus-mode.webp) | ![Sumi Sepia Atelier](./docs/images/05-sumi-sepia.webp) |

| Brush Studio (Impasto & Pigment) | 3D Color Sphere & Value Split |
| :---: | :---: |
| ![Brush Studio](./docs/images/06-brush-studio.webp) | ![3D Color Sphere and Value Split](./docs/images/07-color-sphere.webp) |

| Manga Studio (Daylight Crisp & Screentone) | Collaborative Drawing |
| :---: | :---: |
| ![Manga Studio](./docs/images/08-manga-studio.webp) | ![Collaborative Drawing](./docs/images/09-collab.webp) |

| 3D Reference Studio | Animation Timeline & Onion Skin |
| :---: | :---: |
| ![3D Reference](./docs/images/10-3d-reference.webp) | ![Animation Timeline](./docs/images/11-animation.webp) |

## File Formats

| Action | Formats |
| --- | --- |
| Open | `.ink`, `.psd`, `.psb`, `.clip`, `.csp`, `.lip`, `.png`, `.jpg`, `.webp`, `.gif`, `.bmp`, `.svg` |
| Save | `.ink`, `.psd`, `.psb`, `.png`, `.jpg`, `.webp` |
| Brushes | `.inkb` (import & export), `.sut` (Clip Studio Paint import) |
| 3D & Export | `.glb`, `.gltf`, `.obj`, Webtoon `.zip`, `.gif`, `.apng`, `.webm`, `.mp4` |

## Building from Source

Built with Tauri v2, Rust, React, TypeScript, and WebGL.

Requirements: [Node.js 22+](https://nodejs.org/), [Rust (stable)](https://www.rust-lang.org/tools/install), and [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS.

```bash
npm install
npm run tauri dev     # run desktop app in dev mode
npm run tauri build   # build release installer
```

Run tests with `npm test` and `cargo test --manifest-path src-tauri/Cargo.toml`.

## License

Ink Studio is licensed under [GPL-3.0](./LICENSE). Copyright (c) 2026 Sora.
