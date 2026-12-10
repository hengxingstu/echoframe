# EchoFrame（回声帧）

> 一款跨平台外语视频逐句精听与字幕交互学习应用：**桌面端（Electron）** + **安卓手机端（Capacitor Android）** 共用同一套代码，采用 MIT 开源许可。

- **Echo（回声）**：逐句精听、单句循环、影子跟读，让原声在脑中反复回响。
- **Frame（帧）**：点击任意字幕句子或单个单词，即刻精准跳转至对应视频画面帧并回放。

## 核心功能（v0.3 · 零 AI 介入 · 桌面与安卓双端即开即用）

- **桌面端即开即用（Windows / macOS / Linux · Electron）**
  - 点击右上角「打开本地视频」（`Ctrl/Cmd+O`）或直接将本地 `.mp4` / `.webm` / `.mov` / `.mkv` 拖入窗口，自动匹配同目录 `.srt` / `.vtt` / `.ass` 双语字幕（支持 `.en.srt` + `.zh.srt` 自动对齐合并）。
  - 自动记住每个视频的播放进度、倍速、字幕模式与遮罩条位置/大小，下次打开自动续播；支持「文件 -> 最近学习」快速切换。
- **安卓手机端精听适配（Android · Capacitor）**
  - **视频顶部吸顶固定 + 下方「逐句台本 / 语境生词」双标签切换**，单手刷词、点句时不拉走视频画面。
  - 放宽安卓文件选择器过滤限制，避免系统文件管理器无法勾选 `.srt`/`.vtt` 字幕；触屏大按钮版「按住偷看」与遮罩条拖拽/缩放，支持横竖屏切换不丢进度。
- **句级与词级精准定位回放**
  - 点击时间戳或中文行重播整句；点击任意英文单词按词长与停顿权重估算词级时间（带 `120ms` 防截断提前量）跳转回放并聚焦右侧释义。
  - 支持单句循环（`L`）、句末自动暂停、倍速调节（`0.6x–1.5x`）与带句段刻度的进度条。
- **语境生词辅助滚动区**
  - 本地离线核心词库 + 基础词频过滤 + 简单英语词形还原，支持 `当前语境` / `本片生词` / `生词本` 切换、回跳原画面、编辑自定义释义、单词发音、收藏持久化与一键导出 CSV。
- **字幕管理与可拖拽遮罩条**
  - 支持软字幕切换（`双语` / `仅英文` / `仅中文` / `隐藏字幕`）与台本盲听模糊模式。
  - **可拖拽、可缩放视频遮罩条（`M`）**：专门遮挡视频内嵌硬字幕，支持 `纯黑（100% 不透明）` / `毛玻璃模糊` / `半透明` 三种风格与按住偷看。

## 下载即开即用成品（GitHub Releases）

本仓库已配置 GitHub Actions 跨平台自动构建流水线（[`.github/workflows/build.yml`](./.github/workflows/build.yml)），发布版本标签（如 `v0.3.0`）或在 Actions 页面手动点击 **Run workflow** 即可自动产出并上传至 Releases：

- **Android 安卓手机**：`EchoFrame-*-android.apk`（直接下载安装到安卓手机）
- **Windows**：`EchoFrame-*-win-portable.exe`（免安装绿色单文件，双击即用）与 `EchoFrame-*-win-setup.exe`（标准安装版）
- **macOS**：`.dmg` / `.zip`
- **Linux**：`.AppImage`

## 本地开发与自行打包

确保本机已安装 [Node.js](https://nodejs.org/) (v18+)；如需本地构建安卓 APK，还需安装 JDK 21 与 Android SDK：

```bash
# 1. 克隆并安装依赖
git clone https://github.com/hengxingstu/echoframe.git
cd echoframe
npm install

# 2. 启动 Electron 桌面应用
npm start
```

### 打包各平台安装包

```bash
# Android (.apk，产物在 android/app/build/outputs/apk/debug/app-debug.apk)
npm run android:apk

# Windows（绿色便携版 .exe + 安装版 .exe）
npm run dist:win

# macOS（.dmg + .zip）
npm run dist:mac

# Linux（.AppImage）
npm run dist:linux
```

## 快捷键（桌面端）

| 快捷键 | 功能 |
| :--- | :--- |
| `Ctrl/Cmd + O` | 打开本地视频（自动匹配同目录双语字幕） |
| `Ctrl/Cmd + Shift + O` | 手动加载外挂字幕文件 |
| `Space` | 播放 / 暂停 |
| `←` / `→` | 上一句 / 下一句并回放 |
| `R` | 重播当前句 |
| `L` | 开启 / 关闭单句循环 |
| `M` | 开启 / 关闭字幕遮罩条 |
| `Alt`（按住） | 临时偷看被遮罩条遮挡的字幕 |
| `S` | 循环切换外挂软字幕显示模式 |

## 项目结构

```text
echoframe/
├── .github/workflows/
│   └── build.yml           # GitHub Actions 四端自动打包（Win / Mac / Linux / Android APK）
├── android/                # Capacitor 原生安卓工程（Gradle + 自适应图标）
├── build/
│   ├── icon.svg            # 矢量应用图标
│   └── icon.png            # 512x512 应用图标
├── electron/
│   ├── main.js             # Electron 主进程（原生菜单、最近学习、自动续播、字幕匹配）
│   └── preload.js          # 安全上下文隔离桥接
├── scripts/
│   └── prepare-web.js      # 同步前端静态资源到 www/ 供 Capacitor 打包
├── capacitor.config.json   # Capacitor 安卓配置
├── index.html / styles.css / lexicon.js / demo-data.js / app.js
├── package.json
└── LICENSE                 # MIT 开源许可
```

## License

本项目采用 [MIT License](./LICENSE) 开源许可。
