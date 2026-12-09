const { app, BrowserWindow, dialog, ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const VIDEO_EXTENSIONS = ["mp4", "webm", "mov", "m4v", "mkv", "ogg", "mp3", "wav", "m4a"];
const SUBTITLE_EXTENSIONS = ["srt", "vtt", "ass", "ssa"];

/**
 * Scan the same directory as the selected video for matching bilingual or EN/ZH subtitle files.
 */
function findMatchingSubtitles(videoPath) {
  const dir = path.dirname(videoPath);
  const stem = path.basename(videoPath, path.extname(videoPath));

  const tryRead = (candidatePath) => {
    try {
      if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
        return {
          name: path.basename(candidatePath),
          path: candidatePath,
          text: fs.readFileSync(candidatePath, "utf8")
        };
      }
    } catch {
      return null;
    }
    return null;
  };

  // 1. Exact stem match (e.g., interview.srt / interview.vtt / interview.ass)
  for (const ext of SUBTITLE_EXTENSIONS) {
    const exact = tryRead(path.join(dir, `${stem}.${ext}`));
    if (exact) return { primary: exact, secondaryZh: null };
  }

  // 2. Bilingual suffix variants (e.g., interview.en.srt + interview.zh.srt)
  const enTags = [".en", ".eng", ".en-US", ".en-GB", ".bilingual", ".bi"];
  const zhTags = [".zh", ".zh-CN", ".zh-Hans", ".chs", ".cn"];

  let primary = null;
  let secondaryZh = null;

  for (const tag of enTags) {
    for (const ext of SUBTITLE_EXTENSIONS) {
      const hit = tryRead(path.join(dir, `${stem}${tag}.${ext}`));
      if (hit) {
        primary = hit;
        break;
      }
    }
    if (primary) break;
  }

  for (const tag of zhTags) {
    for (const ext of SUBTITLE_EXTENSIONS) {
      const hit = tryRead(path.join(dir, `${stem}${tag}.${ext}`));
      if (hit) {
        secondaryZh = hit;
        break;
      }
    }
    if (secondaryZh) break;
  }

  if (!primary && secondaryZh) {
    primary = secondaryZh;
    secondaryZh = null;
  }

  return { primary, secondaryZh };
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 620,
    title: "EchoFrame 回声帧",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.loadFile(path.join(__dirname, "..", "index.html"));

  if (process.argv.includes("--dev")) {
    win.webContents.openDevTools({ mode: "detach" });
  }
}

ipcMain.handle("dialog:openVideoWithAutoSub", async () => {
  const res = await dialog.showOpenDialog({
    title: "选择本地英语视频（自动匹配同目录双语字幕）",
    properties: ["openFile"],
    filters: [
      { name: "视频 / 音频文件", extensions: VIDEO_EXTENSIONS },
      { name: "所有文件", extensions: ["*"] }
    ]
  });

  if (res.canceled || !res.filePaths.length) return null;

  const videoPath = res.filePaths[0];
  const matched = findMatchingSubtitles(videoPath);

  return {
    title: path.basename(videoPath),
    videoPath,
    videoUrl: pathToFileURL(videoPath).href,
    primarySub: matched.primary,
    secondaryZhSub: matched.secondaryZh
  };
});

ipcMain.handle("dialog:openSubtitleFile", async () => {
  const res = await dialog.showOpenDialog({
    title: "选择字幕文件 (.srt / .vtt / .ass)",
    properties: ["openFile"],
    filters: [
      { name: "字幕文件", extensions: SUBTITLE_EXTENSIONS },
      { name: "所有文件", extensions: ["*"] }
    ]
  });

  if (res.canceled || !res.filePaths.length) return null;

  const subPath = res.filePaths[0];
  return {
    name: path.basename(subPath),
    path: subPath,
    text: fs.readFileSync(subPath, "utf8")
  };
});

app.whenReady().then(() => {
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
