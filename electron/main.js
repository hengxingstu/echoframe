const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const VIDEO_EXTENSIONS = ["mp4", "webm", "mov", "m4v", "mkv", "ogg", "mp3", "wav", "m4a"];
const SUBTITLE_EXTENSIONS = ["srt", "vtt", "ass", "ssa"];
const MAX_RECENT_FILES = 8;

let mainWindow = null;

function getStateFilePath() {
  return path.join(app.getPath("userData"), "echoframe-state.json");
}

function readPersistedState() {
  try {
    const p = getStateFilePath();
    if (!fs.existsSync(p)) {
      return { lastVideoPath: null, recentFiles: [], progressByPath: {} };
    }
    const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
    return {
      lastVideoPath: parsed.lastVideoPath || null,
      recentFiles: Array.isArray(parsed.recentFiles) ? parsed.recentFiles : [],
      progressByPath: parsed.progressByPath && typeof parsed.progressByPath === "object" ? parsed.progressByPath : {}
    };
  } catch {
    return { lastVideoPath: null, recentFiles: [], progressByPath: {} };
  }
}

function writePersistedState(state) {
  try {
    const p = getStateFilePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(state, null, 2), "utf8");
  } catch {
    // Ignore disk write errors
  }
}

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

  for (const ext of SUBTITLE_EXTENSIONS) {
    const exact = tryRead(path.join(dir, `${stem}.${ext}`));
    if (exact) return { primary: exact, secondaryZh: null };
  }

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

function loadVideoPayload(videoPath) {
  if (!videoPath || !fs.existsSync(videoPath) || !fs.statSync(videoPath).isFile()) {
    return null;
  }

  const matched = findMatchingSubtitles(videoPath);
  const persisted = readPersistedState();
  const title = path.basename(videoPath);
  const savedProgress = persisted.progressByPath[videoPath] || null;

  // Update recent files list
  const existing = persisted.recentFiles.filter((r) => r.path !== videoPath);
  persisted.recentFiles = [
    {
      title,
      path: videoPath,
      lastTime: savedProgress?.time || 0,
      updatedAt: Date.now()
    },
    ...existing
  ].slice(0, MAX_RECENT_FILES);
  persisted.lastVideoPath = videoPath;
  writePersistedState(persisted);
  buildAppMenu();

  return {
    title,
    videoPath,
    videoUrl: pathToFileURL(videoPath).href,
    primarySub: matched.primary,
    secondaryZhSub: matched.secondaryZh,
    savedProgress,
    recentFiles: persisted.recentFiles
  };
}

function sendMenuAction(channel, payload = null) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function buildAppMenu() {
  const persisted = readPersistedState();
  const recentSubmenu = persisted.recentFiles.length
    ? [
        ...persisted.recentFiles.map((item) => ({
          label: item.title,
          click: () => sendMenuAction("menu:open-recent", item.path)
        })),
        { type: "separator" },
        {
          label: "清空最近记录",
          click: () => {
            const next = readPersistedState();
            next.recentFiles = [];
            next.lastVideoPath = null;
            writePersistedState(next);
            buildAppMenu();
            sendMenuAction("menu:recent-updated", []);
          }
        }
      ]
    : [{ label: "暂无最近打开的视频", enabled: false }];

  const isMac = process.platform === "darwin";
  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about", label: "关于 EchoFrame" },
              { type: "separator" },
              { role: "hide", label: "隐藏" },
              { role: "hideOthers", label: "隐藏其他" },
              { role: "unhide", label: "全部显示" },
              { type: "separator" },
              { role: "quit", label: "退出 EchoFrame" }
            ]
          }
        ]
      : []),
    {
      label: "文件",
      submenu: [
        {
          label: "打开本地视频（自动匹配字幕）…",
          accelerator: "CmdOrCtrl+O",
          click: () => sendMenuAction("menu:open-video")
        },
        {
          label: "加载外挂字幕文件…",
          accelerator: "CmdOrCtrl+Shift+O",
          click: () => sendMenuAction("menu:open-subtitle")
        },
        {
          label: "最近学习",
          submenu: recentSubmenu
        },
        { type: "separator" },
        {
          label: "恢复内置英语访谈示例",
          click: () => sendMenuAction("menu:reset-demo")
        },
        ...(isMac ? [] : [{ type: "separator" }, { role: "quit", label: "退出" }])
      ]
    },
    {
      label: "视图",
      submenu: [
        { role: "reload", label: "重新加载" },
        { role: "togglefullscreen", label: "切换全屏" },
        { type: "separator" },
        { role: "zoomIn", label: "放大界面" },
        { role: "zoomOut", label: "缩小界面" },
        { role: "resetZoom", label: "重置缩放" },
        { type: "separator" },
        { role: "toggleDevTools", label: "开发者工具" }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const iconPath = path.join(__dirname, "..", "build", "icon.png");

  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 900,
    minHeight: 620,
    title: "EchoFrame 回声帧",
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: "#14161a",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.once("ready-to-show", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  mainWindow.loadFile(path.join(__dirname, "..", "index.html"));

  if (process.argv.includes("--dev")) {
    mainWindow.webContents.openDevTools({ mode: "detach" });
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

// IPC Handlers
ipcMain.handle("desktop:getInitialState", () => {
  const persisted = readPersistedState();
  let lastSession = null;
  if (persisted.lastVideoPath && fs.existsSync(persisted.lastVideoPath)) {
    lastSession = loadVideoPayload(persisted.lastVideoPath);
  }
  return {
    recentFiles: persisted.recentFiles.filter((r) => fs.existsSync(r.path)),
    lastSession
  };
});

ipcMain.handle("desktop:openVideoWithAutoSub", async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: "选择本地英语视频（自动匹配同目录双语字幕）",
    properties: ["openFile"],
    filters: [
      { name: "视频 / 音频文件", extensions: VIDEO_EXTENSIONS },
      { name: "所有文件", extensions: ["*"] }
    ]
  });

  if (res.canceled || !res.filePaths.length) return null;
  return loadVideoPayload(res.filePaths[0]);
});

ipcMain.handle("desktop:openVideoByPath", (_event, videoPath) => {
  return loadVideoPayload(videoPath);
});

ipcMain.handle("desktop:openSubtitleFile", async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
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

ipcMain.handle("desktop:saveSessionProgress", (_event, payload) => {
  if (!payload || !payload.videoPath) return false;
  const persisted = readPersistedState();
  persisted.progressByPath[payload.videoPath] = {
    time: Number(payload.time) || 0,
    rate: Number(payload.rate) || 1,
    subMode: payload.subMode || "both",
    maskEnabled: Boolean(payload.maskEnabled),
    maskStyle: payload.maskStyle || "solid",
    maskRect: payload.maskRect || null,
    updatedAt: Date.now()
  };
  persisted.recentFiles = persisted.recentFiles.map((r) =>
    r.path === payload.videoPath ? { ...r, lastTime: Number(payload.time) || 0 } : r
  );
  writePersistedState(persisted);
  return true;
});

ipcMain.handle("desktop:clearLastSession", () => {
  const persisted = readPersistedState();
  persisted.lastVideoPath = null;
  writePersistedState(persisted);
  return true;
});

async function fetchJsonWithTimeout(url, timeoutMs = 5500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "EchoFrame/0.4.0" }
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOnlineWordDefinition(rawWord) {
  const clean = String(rawWord || "").trim().toLowerCase().replace(/^[^a-z]+|[^a-z'-]+$/gi, "");
  if (!clean) return { found: false };

  let ipa = "";
  let pos = "";
  let meaning = "";
  let source = "";

  // 1. Youdao jsonapi_s (rich Chinese meanings + IPA + web translations)
  const yd = await fetchJsonWithTimeout(
    `https://dict.youdao.com/jsonapi_s?doctype=json&jsonversion=4&q=${encodeURIComponent(clean)}`
  );
  if (yd) {
    const simpleWord = yd.simple?.word?.[0] || {};
    const ecWord = Array.isArray(yd.ec?.word) ? yd.ec.word[0] : (yd.ec?.word || {});
    const rawPhone = ecWord.usphone || ecWord.ukphone || simpleWord.usphone || simpleWord.ukphone || "";
    if (rawPhone) ipa = `/${rawPhone}/`;

    const trs = Array.isArray(ecWord.trs) ? ecWord.trs : [];
    const parts = [];
    for (const item of trs) {
      if (item && typeof item.tran === "string" && item.tran.trim()) {
        if (!pos && item.pos) pos = String(item.pos).trim();
        parts.push(item.pos ? `${item.pos} ${item.tran.trim()}` : item.tran.trim());
      } else if (item?.tr?.[0]?.l?.i?.[0]) {
        parts.push(String(item.tr[0].l.i[0]).trim());
      }
      if (parts.length >= 3) break;
    }
    if (parts.length) {
      meaning = parts.join("；");
      source = "有道在线词典";
    } else {
      // Fallback to Youdao web translations for tech / finance / slang words
      const webList = yd.web_trans?.["web-translation"]?.[0]?.trans || [];
      const webVals = webList
        .map((t) => String(t?.value || "").trim())
        .filter(Boolean)
        .slice(0, 3);
      if (webVals.length) {
        meaning = webVals.join("；");
        source = "有道网络释义";
      }
    }
  }

  // 2. Youdao suggest fallback (catches derived stems like hyperscaler -> hyperscale)
  if (!meaning) {
    const sug = await fetchJsonWithTimeout(
      `https://dict.youdao.com/suggest?num=3&ver=3.0&doctype=json&cache=false&le=en&q=${encodeURIComponent(clean)}`
    );
    const entry = sug?.data?.entries?.[0];
    if (entry && entry.explain) {
      meaning = String(entry.explain).trim();
      source = "有道在线词典";
    }
  }

  // 3. Free Dictionary API fallback (for English meaning and/or missing IPA)
  if (!meaning || !ipa) {
    const fd = await fetchJsonWithTimeout(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(clean)}`
    );
    const first = Array.isArray(fd) ? fd[0] : null;
    if (first) {
      if (!ipa) {
        const ph = first.phonetic || (first.phonetics || []).find((p) => p?.text)?.text || "";
        if (ph) ipa = ph.startsWith("/") ? ph : `/${ph}/`;
      }
      if (!meaning) {
        const m0 = first.meanings?.[0];
        const def = m0?.definitions?.[0]?.definition;
        if (def) {
          pos = pos || m0.partOfSpeech || "";
          meaning = def;
          source = "Free Dictionary";
        }
      }
    }
  }

  return {
    found: Boolean(meaning),
    word: clean,
    ipa,
    pos,
    meaning,
    source
  };
}

ipcMain.handle("desktop:lookupOnlineWord", async (_event, word) => {
  return fetchOnlineWordDefinition(word);
});

ipcMain.handle("desktop:openExternal", (_event, url) => {
  if (typeof url === "string" && /^https?:\/\//i.test(url)) {
    return shell.openExternal(url);
  }
  return false;
});

// Handle single-instance lock & file open from CLI args
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      const maybeFile = argv.find((arg) => /\.(mp4|webm|mov|m4v|mkv|ogg|mp3|wav|m4a)$/i.test(arg) && fs.existsSync(arg));
      if (maybeFile) sendMenuAction("menu:open-recent", maybeFile);
    }
  });

  app.whenReady().then(() => {
    buildAppMenu();
    createWindow();

    // Smoke-test mode for automated verification
    if (process.argv.includes("--smoke-test")) {
      mainWindow.webContents.once("did-finish-load", async () => {
        try {
          const check = await mainWindow.webContents.executeJavaScript(`({
            title: document.title,
            hasDesktopBridge: Boolean(window.echoframeDesktop && window.echoframeDesktop.isElectron),
            cueCount: document.querySelectorAll('.cue-row').length,
            vocabCount: document.querySelectorAll('.vocab-card').length,
            desktopBtnVisible: getComputedStyle(document.getElementById('desktopOpenVideoBtn')).display !== 'none'
          })`);
          console.log("ELECTRON_SMOKE_OK", JSON.stringify(check));
          app.exit(0);
        } catch (err) {
          console.error("ELECTRON_SMOKE_FAIL", err);
          app.exit(1);
        }
      });
    }

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
