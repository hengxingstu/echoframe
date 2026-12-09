# EchoFrame（回声帧）

> 一款基于 **Electron** 的跨平台外语视频逐句精听与字幕交互学习桌面应用（当前为 v0.2 零 AI 即开即用桌面版，采用 MIT 开源许可）。

- **Echo（回声）**：逐句精听、单句循环、影子跟读，让原声在脑中反复回响。
- **Frame（帧）**：点击任意字幕句子或单个单词，即刻精准跳转至对应视频画面帧并回放。

## 核心功能（零 AI 介入 · 桌面端即开即用）

- **真正的桌面端即开即用体验**
  - **一键打开 / 拖放自动配对字幕**：点击右上角「打开本地视频」（`Ctrl/Cmd+O`）或直接将本地 `.mp4` / `.webm` / `.mov` / `.mkv` 拖入窗口，自动扫描并加载同目录同名 `.srt` / `.vtt` / `.ass` 双语字幕（支持 `.en.srt` + `.zh.srt` 自动对齐合并）。
  - **自动记住学习进度与遮罩条位置**：自动保存每个视频的播放进度、倍速、字幕模式与遮罩条尺寸/位置，下次打开应用自动恢复上次学习现场，并在「文件 -> 最近学习」中随时切换历史视频。
  - **首次启动自带交互示例**：无需提前准备素材，打开即可体验完整精听交互。
- **句级与词级精准定位回放**
  - 点击台本时间戳或中文行：跳转并重播整句。
  - 点击任意英文单词：按字符与停顿权重估算词级时间（带 `120ms` 防截断提前量），跳转至该词发声处回放并聚焦右侧释义。
  - 支持单句循环（`L`）、句末自动暂停、倍速调节（`0.6x–1.5x`）与带句段刻度的进度条。
- **右侧语境生词辅助滚动区**
  - 本地离线核心词库 + 基础词频过滤 + 简单英语词形还原，自动提取当前语境生词。
  - 支持 `当前语境` / `本片生词` / `生词本` 切换，随视频播放联动置顶当前句生词；支持点击词卡回跳原画面、编辑自定义释义、单词发音、收藏持久化与一键导出 CSV。
- **字幕管理与可拖拽遮罩条**
  - 支持软字幕切换（`双语` / `仅英文` / `仅中文` / `隐藏字幕`）与台本盲听模糊模式，台本自动跟随仅在台本框内部平滑滚动，不拉动视频视角。
  - **可拖拽、可缩放视频遮罩条（`M`）**：专门用于遮挡视频内嵌硬字幕，支持 `纯黑（100% 不透明）` / `毛玻璃模糊` / `半透明` 三种风格，按住 `Alt` 或点击“按住偷看”可临时查看。

## 下载即开即用安装包（GitHub Releases / Actions）

本仓库已配置 GitHub Actions 自动构建工作流（[`.github/workflows/build.yml`](./.github/workflows/build.yml)），发布版本标签（如 `v0.2.0`）或在 Actions 页面手动点击 **Run workflow** 即可自动产出：

- **Windows**：免安装绿色单文件便携版（`EchoFrame-*-win-portable.exe`，双击即用）与安装版（`EchoFrame-*-win-setup.exe`）
- **macOS**：`.dmg` / `.zip`
- **Linux**：`.AppImage`

## 本地开发与自行打包

确保本机已安装 [Node.js](https://nodejs.org/) (v18+)：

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
# Windows（绿色便携版 .exe + 安装版 .exe）
npm run dist:win

# macOS（.dmg + .zip）
npm run dist:mac

# Linux（.AppImage）
npm run dist:linux
```

## 快捷键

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
│   └── build.yml     # GitHub Actions 跨平台自动打包（Win/Mac/Linux）
├── build/
│   ├── icon.svg      # 矢量应用图标
│   └── icon.png      # 512x512 桌面端应用图标
├── electron/
│   ├── main.js       # Electron 主进程（原生菜单、最近学习、自动续播、自动匹配字幕）
│   └── preload.js    # 安全上下文隔离桥接（contextBridge + webUtils）
├── index.html        # 主界面结构
├── styles.css        # 浅色 / 深色双主题样式系统
├── lexicon.js        # SRT/VTT/ASS 解析器、词级时间估算与离线生词引擎
├── demo-data.js      # 内置英语访谈示例数据
├── app.js            # 播放同步、句/词定位、拖拽遮罩条、进度记忆与生词管理逻辑
├── package.json      # Electron 运行与打包配置
└── LICENSE           # MIT 开源许可
```

## License

本项目采用 [MIT License](./LICENSE) 开源许可。
