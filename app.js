/**
 * EchoFrame — Application Controller
 * Pure client-side interactive video & bilingual subtitle learning workspace.
 * Zero AI dependency.
 */

(() => {
  const Core = window.EchoFrameCore;
  const Demo = window.EchoFrameDemo;

  const STORAGE_SAVED_KEY = "echoframe_saved_words_v1";
  const STORAGE_KNOWN_KEY = "echoframe_known_words_v1";
  const STORAGE_NOTES_KEY = "echoframe_custom_notes_v1";
  const STORAGE_THEME_KEY = "echoframe_theme_v1";
  const STORAGE_LEVEL_KEY = "echoframe_vocab_level_v1";
  const STORAGE_ONLINE_CACHE_KEY = "echoframe_online_dict_cache_v1";
  const STORAGE_SYNC_CONFIG_KEY = "echoframe_gist_sync_config_v1";
  const STORAGE_SYNC_LOG_KEY = "echoframe_sync_log_v1";
  const SYNC_GIST_FILENAME = "echoframe-vocab-sync.json";
  const STORAGE_COURSES_KEY = "echoframe_courses_meta_v1";
  const STORAGE_LAST_PROGRESS_KEY = "echoframe_last_progress_v1";
  const BUILTIN_COURSE_ID = "builtin_jensen";
  const MAX_SAVED_COURSES = 20;

  // Application State
  const state = {
    title: "",
    isDemo: true,
    duration: 60.8,
    currentTime: 0,
    isPlaying: false,
    playbackRate: 1,
    cues: [],
    vocabList: [],
    vocabKeySet: new Set(),
    activeCueIndex: 0,
    activeWordIndex: -1,
    selectedWordKey: null,
    subMode: "both", // both | en | zh | none
    loopCue: false,
    autoPause: false,
    autoScroll: true,
    blindList: false,
    maskEnabled: false,
    maskStyle: "solid", // solid | blur | tint
    maskPeeking: false,
    demoVoiceEnabled: true,
    demoHardSub: false,
    vocabTab: "context", // context | all | saved | known
    vocabQuery: "",
    vocabLevel: localStorage.getItem(STORAGE_LEVEL_KEY) || "all",
    vocabRenderLimit: 120,
    savedWords: loadJsonSet(STORAGE_SAVED_KEY),
    knownWords: loadJsonSet(STORAGE_KNOWN_KEY),
    customNotes: loadJsonObj(STORAGE_NOTES_KEY),
    onlineDictCache: loadJsonObj(STORAGE_ONLINE_CACHE_KEY),
    onlineLookupPending: new Set(),
    syncConfig: loadJsonObj(STORAGE_SYNC_CONFIG_KEY),
    syncLog: loadJsonObj(STORAGE_SYNC_LOG_KEY),
    syncTimer: null,
    isSyncing: false,
    courses: loadJsonArray(STORAGE_COURSES_KEY),
    activeCourseId: null,
    isSwitchingCourse: false,
    sessionVideoBlobs: new Map(),
    nativeMediaCacheJobs: new Map(),
    pendingResumeTime: null,
    objectUrl: null,
    videoBlobUrl: null,
    videoBlobPromise: null,
    nativeAudioAsset: null,
    androidAudioMode: "native", // native | webview
    demoAudioUrl: null,
    demoAudioBlobUrl: null,
    demoAudioReady: false,
    demoClockMode: "timer", // native | audio | timer
    nativePollTs: 0,
    nativeVideoSyncTs: 0,
    lastMediaSessionCourseKey: "",
    lastHeartbeatTs: 0,
    lastHeartbeatCue: -1,
    volumeWarnedOnce: false,
    clipStopTimer: null,
    playRequestSeq: 0,
    rafId: null,
    lastFrameTs: 0,
    lastSpokenCueId: -1,
    toastTimer: null
  };

  function getNativeAndroidAudio() {
    const cap = window.Capacitor;
    if (cap && cap.Plugins && cap.Plugins.EchoFrameAudio) {
      return cap.Plugins.EchoFrameAudio;
    }
    return null;
  }

  function isCapacitorNative() {
    return Boolean(
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === "function" &&
      window.Capacitor.isNativePlatform()
    );
  }

  function shouldUseNativeVideoAudio() {
    return Boolean(
      !state.isDemo &&
      getNativeAndroidAudio() &&
      state.nativeAudioAsset &&
      state.androidAudioMode === "native"
    );
  }

  // Convert Uint8Array to base64 safely in chunks (avoids call-stack overflow on large buffers)
  function uint8ToBase64(bytes) {
    const step = 0x8000;
    const parts = [];
    for (let i = 0; i < bytes.length; i += step) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + step)));
    }
    return btoa(parts.join(""));
  }

  // Stream a user-imported video/audio Blob to Android native storage once per course
  // so EchoFrameMediaService can continue playing audio natively after screen lock.
  async function cacheCourseMediaToNative(courseId, blob) {
    const nativeAudio = getNativeAndroidAudio();
    if (!courseId || !blob || !nativeAudio || typeof nativeAudio.appendMediaChunk !== "function") {
      return false;
    }
    if (state.nativeMediaCacheJobs.has(courseId)) {
      return state.nativeMediaCacheJobs.get(courseId);
    }

    const job = (async () => {
      try {
        if (typeof nativeAudio.hasCachedMedia === "function") {
          const check = await nativeAudio.hasCachedMedia({ courseId });
          if (check && check.cached && (check.size === blob.size || check.size > 1024)) {
            return true;
          }
        }
        await nativeAudio.beginMediaCache({ courseId });
        const chunkSize = 1536 * 1024; // 1.5 MB chunks keep peak WebView memory low
        for (let offset = 0; offset < blob.size; offset += chunkSize) {
          const slice = blob.slice(offset, Math.min(blob.size, offset + chunkSize));
          const buf = await slice.arrayBuffer();
          const b64 = uint8ToBase64(new Uint8Array(buf));
          await nativeAudio.appendMediaChunk({ courseId, dataBase64: b64 });
        }
        await nativeAudio.finishMediaCache({ courseId });
        return true;
      } catch {
        return false;
      } finally {
        state.nativeMediaCacheJobs.delete(courseId);
      }
    })();

    state.nativeMediaCacheJobs.set(courseId, job);
    return job;
  }

  function syncDesktopBrowserMediaSession() {
    if (isCapacitorNative() || typeof navigator === "undefined" || !("mediaSession" in navigator)) {
      return;
    }
    try {
      const cue = state.cues[state.activeCueIndex];
      const titleText = cue?.en || state.title || "EchoFrame 回声帧";
      const artistText = cue?.zh || state.title || "逐句精听";
      if (typeof MediaMetadata !== "undefined") {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: titleText,
          artist: artistText,
          album: state.title || "EchoFrame"
        });
      }
      navigator.mediaSession.playbackState = state.isPlaying ? "playing" : "paused";
      navigator.mediaSession.setActionHandler("play", () => { if (!state.isPlaying) startPlayback(); });
      navigator.mediaSession.setActionHandler("pause", () => { if (state.isPlaying) pausePlayback(); });
      navigator.mediaSession.setActionHandler("previoustrack", () => {
        if (state.cues.length) seekToCue(Math.max(0, state.activeCueIndex - 1), true);
      });
      navigator.mediaSession.setActionHandler("nexttrack", () => {
        if (state.cues.length) seekToCue(Math.min(state.cues.length - 1, state.activeCueIndex + 1), true);
      });
      // Disable seek/scrub handlers so media controls stay strictly sentence-based
      navigator.mediaSession.setActionHandler("seekto", null);
      navigator.mediaSession.setActionHandler("seekbackward", null);
      navigator.mediaSession.setActionHandler("seekforward", null);
    } catch {
      // Best-effort browser MediaSession
    }
  }

  function getLiveMediaPositionSec() {
    if (state.pendingResumeTime !== null && state.pendingResumeTime > 0.4) {
      return state.pendingResumeTime;
    }
    if (
      !state.isDemo &&
      state.objectUrl &&
      el.videoPlayer &&
      el.videoPlayer.readyState >= 1 &&
      Number.isFinite(el.videoPlayer.currentTime) &&
      (state.isPlaying || el.videoPlayer.currentTime > 0.05)
    ) {
      return el.videoPlayer.currentTime;
    }
    return state.currentTime || 0;
  }

  function syncNativeMediaSession({ includeCues = false } = {}) {
    syncDesktopBrowserMediaSession();
    const nativeAudio = getNativeAndroidAudio();
    if (!nativeAudio || typeof nativeAudio.updateMediaSession !== "function") return;

    const cid = state.activeCourseId || BUILTIN_COURSE_ID;
    const courseKey = `${cid}:${state.cues.length}`;
    const sendCues = includeCues || courseKey !== state.lastMediaSessionCourseKey;
    if (sendCues) {
      state.lastMediaSessionCourseKey = courseKey;
    }

    const durSec =
      !state.isDemo &&
      state.objectUrl &&
      el.videoPlayer &&
      Number.isFinite(el.videoPlayer.duration) &&
      el.videoPlayer.duration > 0
        ? el.videoPlayer.duration
        : (state.duration || 0);

    const payload = {
      courseId: cid,
      title: state.title || "EchoFrame 回声帧",
      positionMs: Math.round(getLiveMediaPositionSec() * 1000),
      durationMs: Math.round(durSec * 1000),
      playing: Boolean(state.isPlaying),
      rate: state.playbackRate || 1,
      loopCue: Boolean(state.loopCue),
      useNativeAudio: shouldUseNativeVideoAudio()
    };
    if (sendCues) {
      payload.cues = state.cues.map((c) => ({
        s: Math.round((c.start || 0) * 1000),
        e: Math.round((c.end || 0) * 1000),
        en: c.en || "",
        zh: c.zh || ""
      }));
    }
    nativeAudio.updateMediaSession(payload).catch(() => {});
  }

  function sendNativePlaybackHeartbeat(force = false) {
    const nativeAudio = getNativeAndroidAudio();
    if (!nativeAudio || typeof nativeAudio.syncPlaybackHeartbeat !== "function") return;
    const now = performance.now();
    const cueChanged = state.activeCueIndex !== state.lastHeartbeatCue;
    if (!force && !cueChanged && now - state.lastHeartbeatTs < 500) return;
    state.lastHeartbeatTs = now;
    state.lastHeartbeatCue = state.activeCueIndex;

    const durSec =
      !state.isDemo &&
      state.objectUrl &&
      el.videoPlayer &&
      Number.isFinite(el.videoPlayer.duration) &&
      el.videoPlayer.duration > 0
        ? el.videoPlayer.duration
        : (state.duration || 0);

    nativeAudio
      .syncPlaybackHeartbeat({
        positionMs: Math.round(getLiveMediaPositionSec() * 1000),
        durationMs: Math.round(durSec * 1000),
        playing: Boolean(state.isPlaying),
        rate: state.playbackRate || 1,
        cueIndex: state.activeCueIndex
      })
      .catch(() => {});
  }

  function bindNativeMediaListeners() {
    const nativeAudio = getNativeAndroidAudio();
    if (!nativeAudio || typeof nativeAudio.addListener !== "function") return;

    nativeAudio.addListener("mediaCommand", (evt) => {
      const cmd = evt?.command;
      const posSec = typeof evt?.positionMs === "number" ? evt.positionMs / 1000 : state.currentTime;
      const playing = Boolean(evt?.playing);
      if (!cmd) return;

      if (cmd === "prev" || cmd === "next") {
        if (shouldUseNativeVideoAudio() || document.visibilityState === "hidden") {
          state.currentTime = Math.max(0, Math.min(state.duration, posSec));
          if (!state.isDemo && state.objectUrl && el.videoPlayer.readyState >= 1) {
            try {
              el.videoPlayer.currentTime = state.currentTime;
            } catch {
              // Ignore seek while hidden
            }
          }
          syncUiToTime(state.currentTime, true);
          persistActiveCourseProgress(true);
        } else if (state.cues.length) {
          const delta = cmd === "prev" ? -1 : 1;
          const targetIdx = Math.max(0, Math.min(state.cues.length - 1, state.activeCueIndex + delta));
          seekToCue(targetIdx, true);
        } else {
          const delta = cmd === "prev" ? -5 : 5;
          seekTo(state.currentTime + delta, { autoplay: true });
        }
      } else if (cmd === "play") {
        if (document.visibilityState !== "hidden" && !state.isPlaying) {
          startPlayback();
        } else {
          state.isPlaying = true;
          el.playPauseBtn.textContent = "⏸ 暂停";
        }
      } else if (cmd === "pause") {
        if (typeof evt?.positionMs === "number") {
          state.currentTime = Math.max(0, Math.min(state.duration, posSec));
          syncUiToTime(state.currentTime, false);
        }
        if (state.isPlaying || !playing) {
          pausePlayback();
        }
      }
    });

    nativeAudio.addListener("backgroundSync", (evt) => {
      if (!evt) return;
      const posSec = Math.max(0, Math.min(state.duration || 999999, (evt.positionMs || 0) / 1000));
      const playing = Boolean(evt.playing);
      const handoffEnded = Boolean(evt.handoffEnded);

      state.pendingResumeTime = null;
      state.currentTime = posSec;
      if (!state.isDemo && state.objectUrl) {
        if (el.videoPlayer.readyState >= 1) {
          try {
            el.videoPlayer.currentTime = posSec;
          } catch {
            state.pendingResumeTime = posSec;
          }
        } else {
          state.pendingResumeTime = posSec;
        }
      }
      syncUiToTime(posSec, true);
      persistActiveCourseProgress(true);

      if (handoffEnded) {
        if (playing) {
          // Smoothly resume foreground WebView <video> from the exact background MediaPlayer millisecond
          state.isPlaying = false;
          startPlayback();
        } else if (state.isPlaying) {
          pausePlayback();
        }
      } else if (shouldUseNativeVideoAudio()) {
        if (playing) {
          state.isPlaying = true;
          el.playPauseBtn.textContent = "⏸ 暂停";
          el.videoPlayer.muted = true;
          el.videoPlayer.playbackRate = state.playbackRate;
          const p = el.videoPlayer.play();
          if (p && typeof p.catch === "function") p.catch(() => {});
          runVideoSyncLoop();
        } else if (state.isPlaying) {
          pausePlayback();
        }
      }
    });
  }

  // DOM References
  const el = {
    sourcePill: document.getElementById("sourcePill"),
    openCoursesBtn: document.getElementById("openCoursesBtn"),
    coursesCountBadge: document.getElementById("coursesCountBadge"),
    recentCoursesBar: document.getElementById("recentCoursesBar"),
    recentCoursesStrip: document.getElementById("recentCoursesStrip"),
    coursesModal: document.getElementById("coursesModal"),
    closeCoursesBtn: document.getElementById("closeCoursesBtn"),
    coursesModalList: document.getElementById("coursesModalList"),
    coursesRestoreBuiltinBtn: document.getElementById("coursesRestoreBuiltinBtn"),
    coursesImportNewBtn: document.getElementById("coursesImportNewBtn"),
    videoStage: document.getElementById("videoStage"),
    videoPlayer: document.getElementById("videoPlayer"),
    demoAudio: document.getElementById("demoAudio"),
    demoCanvas: document.getElementById("demoCanvas"),
    subtitleOverlay: document.getElementById("subtitleOverlay"),
    overlayEn: document.getElementById("overlayEn"),
    overlayZh: document.getElementById("overlayZh"),
    maskBar: document.getElementById("maskBar"),
    maskPeekBtn: document.getElementById("maskPeekBtn"),
    maskCloseBtn: document.getElementById("maskCloseBtn"),
    maskResizeHandle: document.getElementById("maskResizeHandle"),
    jumpToast: document.getElementById("jumpToast"),
    timelineWrap: document.getElementById("timelineWrap"),
    timelineProgress: document.getElementById("timelineProgress"),
    timelineLoopBand: document.getElementById("timelineLoopBand"),
    timelineMarkers: document.getElementById("timelineMarkers"),
    timelineThumb: document.getElementById("timelineThumb"),
    prevCueBtn: document.getElementById("prevCueBtn"),
    playPauseBtn: document.getElementById("playPauseBtn"),
    replayCueBtn: document.getElementById("replayCueBtn"),
    nextCueBtn: document.getElementById("nextCueBtn"),
    timecode: document.getElementById("timecode"),
    loopCueBtn: document.getElementById("loopCueBtn"),
    autoPauseBtn: document.getElementById("autoPauseBtn"),
    demoVoiceBtn: document.getElementById("demoVoiceBtn"),
    androidAudioModeBtn: document.getElementById("androidAudioModeBtn"),
    androidAudioTestBtn: document.getElementById("androidAudioTestBtn"),
    speedSelect: document.getElementById("speedSelect"),
    subModeGroup: document.getElementById("subModeGroup"),
    maskToggleBtn: document.getElementById("maskToggleBtn"),
    blindListBtn: document.getElementById("blindListBtn"),
    demoHardSubBtn: document.getElementById("demoHardSubBtn"),
    autoScrollBtn: document.getElementById("autoScrollBtn"),
    cueCountBadge: document.getElementById("cueCountBadge"),
    transcriptList: document.getElementById("transcriptList"),
    vocabCountBadge: document.getElementById("vocabCountBadge"),
    vocabTabs: document.getElementById("vocabTabs"),
    vocabLevelSelect: document.getElementById("vocabLevelSelect"),
    vocabSearchInput: document.getElementById("vocabSearchInput"),
    vocabScroll: document.getElementById("vocabScroll"),
    exportVocabBtn: document.getElementById("exportVocabBtn"),
    openUploadBtn: document.getElementById("openUploadBtn"),
    uploadModal: document.getElementById("uploadModal"),
    closeUploadBtn: document.getElementById("closeUploadBtn"),
    cancelUploadBtn: document.getElementById("cancelUploadBtn"),
    applyUploadBtn: document.getElementById("applyUploadBtn"),
    resetDemoBtn: document.getElementById("resetDemoBtn"),
    videoFileInput: document.getElementById("videoFileInput"),
    subFileInput: document.getElementById("subFileInput"),
    zhSubFileInput: document.getElementById("zhSubFileInput"),
    pasteSubTextarea: document.getElementById("pasteSubTextarea"),
    copyPromptABtn: document.getElementById("copyPromptABtn"),
    copyPromptBBtn: document.getElementById("copyPromptBBtn"),
    aiPromptPreviewA: document.getElementById("aiPromptPreviewA"),
    aiPromptPreviewB: document.getElementById("aiPromptPreviewB"),
    themeToggleBtn: document.getElementById("themeToggleBtn"),
    openSyncBtn: document.getElementById("openSyncBtn"),
    syncStatusDot: document.getElementById("syncStatusDot"),
    syncModal: document.getElementById("syncModal"),
    closeSyncBtn: document.getElementById("closeSyncBtn"),
    syncSavedCount: document.getElementById("syncSavedCount"),
    syncKnownCount: document.getElementById("syncKnownCount"),
    syncLevelText: document.getElementById("syncLevelText"),
    syncTokenInput: document.getElementById("syncTokenInput"),
    syncGistIdInput: document.getElementById("syncGistIdInput"),
    syncAutoToggle: document.getElementById("syncAutoToggle"),
    syncStatusBox: document.getElementById("syncStatusBox"),
    openGithubTokenHelpBtn: document.getElementById("openGithubTokenHelpBtn"),
    exportSyncJsonBtn: document.getElementById("exportSyncJsonBtn"),
    importSyncJsonBtn: document.getElementById("importSyncJsonBtn"),
    importSyncJsonInput: document.getElementById("importSyncJsonInput"),
    saveSyncConfigBtn: document.getElementById("saveSyncConfigBtn"),
    syncNowBtn: document.getElementById("syncNowBtn"),
    openHelpBtn: document.getElementById("openHelpBtn"),
    helpModal: document.getElementById("helpModal"),
    closeHelpBtn: document.getElementById("closeHelpBtn")
  };

  // ===== PC Floating Scrollbar (Plan A) Scroll-Activity Reveal =====
  function initSleekScrollbars() {
    const scrollContainers = document.querySelectorAll(
      ".transcript-list, .vocab-scroll, .modal-body, .courses-modal-list, .paste-sub-textarea, .prompt-preview-box"
    );
    scrollContainers.forEach((box) => {
      let timer = null;
      box.addEventListener(
        "scroll",
        () => {
          box.classList.add("is-scrolling");
          clearTimeout(timer);
          timer = setTimeout(() => box.classList.remove("is-scrolling"), 750);
        },
        { passive: true }
      );
    });
  }

  // ===== Online Dictionary Lookup + Persistent Offline Cache =====
  function saveOnlineDictCache() {
    try {
      const keys = Object.keys(state.onlineDictCache);
      if (keys.length > 2000) {
        keys
          .sort((a, b) => (state.onlineDictCache[a]?.updatedAt || 0) - (state.onlineDictCache[b]?.updatedAt || 0))
          .slice(0, keys.length - 1800)
          .forEach((k) => delete state.onlineDictCache[k]);
      }
      localStorage.setItem(STORAGE_ONLINE_CACHE_KEY, JSON.stringify(state.onlineDictCache));
    } catch {
      // Ignore quota error
    }
  }

  async function fetchOnlineWordFromBestChannel(cleanWord) {
    // 1. Electron Desktop main process (CORS-free Youdao + Free Dictionary)
    if (window.echoframeDesktop && typeof window.echoframeDesktop.lookupOnlineWord === "function") {
      try {
        return await window.echoframeDesktop.lookupOnlineWord(cleanWord);
      } catch {
        // Fall through
      }
    }
    // 2. Capacitor Android native Java plugin (CORS-free Youdao + Free Dictionary)
    const nativeAudio = getNativeAndroidAudio();
    if (nativeAudio && typeof nativeAudio.lookupOnlineWord === "function") {
      try {
        return await nativeAudio.lookupOnlineWord({ word: cleanWord });
      } catch {
        // Fall through
      }
    }
    // 3. Browser fallback (Free Dictionary API natively allows CORS)
    try {
      const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cleanWord)}`);
      if (!res.ok) return { found: false };
      const arr = await res.json();
      const first = Array.isArray(arr) ? arr[0] : null;
      if (!first) return { found: false };
      const rawPh = first.phonetic || (first.phonetics || []).find((p) => p?.text)?.text || "";
      const ipa = rawPh ? (rawPh.startsWith("/") ? rawPh : `/${rawPh}/`) : "";
      const m0 = first.meanings?.[0];
      const def = m0?.definitions?.[0]?.definition || "";
      return {
        found: Boolean(def),
        word: cleanWord,
        ipa,
        pos: m0?.partOfSpeech || "",
        meaning: def,
        source: "Free Dictionary"
      };
    } catch {
      return { found: false };
    }
  }

  async function lookupWordOnline(rawWord, { silent = false, focusAfter = false } = {}) {
    const clean = Core.normalizeWord(rawWord || "");
    if (!clean || clean.length < 2) return null;

    if (state.onlineDictCache[clean]?.meaning) {
      return state.onlineDictCache[clean];
    }
    if (state.onlineLookupPending.has(clean)) {
      return null;
    }

    state.onlineLookupPending.add(clean);
    renderVocabSidebar(focusAfter ? clean : null);

    try {
      const result = await fetchOnlineWordFromBestChannel(clean);
      if (result && result.found && result.meaning) {
        const entry = {
          ipa: result.ipa || "",
          pos: result.pos || "",
          meaning: result.meaning,
          source: result.source || "在线词典",
          updatedAt: Date.now()
        };
        state.onlineDictCache[clean] = entry;
        saveOnlineDictCache();

        // Update matching card in state.vocabList (or add standalone card if searched directly)
        let existing = state.vocabList.find((v) => v.key === clean);
        if (existing) {
          if (entry.ipa && !existing.ipa) existing.ipa = entry.ipa;
          if (entry.pos && (!existing.pos || existing.pos === "word" || existing.pos === "vocab")) {
            existing.pos = entry.pos;
          }
          existing.meaning = entry.meaning;
          existing.source = entry.source;
          existing.inDict = true;
        } else {
          state.vocabList.unshift({
            key: clean,
            word: clean,
            surface: clean,
            ipa: entry.ipa,
            pos: entry.pos || "word",
            meaning: entry.meaning,
            tag: "",
            source: entry.source,
            inDict: true,
            occurrences: [],
            cueIds: [],
            firstTime: state.currentTime || 0
          });
        }
        if (!silent) {
          showToast(`已通过「${entry.source}」查到 "${clean}" 并永久缓存离线`);
        }
        return entry;
      }
      if (!silent) {
        showToast(`在线词库暂未查到 "${clean}"，可点击释义区手动添加笔记`);
      }
      return null;
    } finally {
      state.onlineLookupPending.delete(clean);
      renderVocabSidebar(focusAfter ? clean : null);
    }
  }

  // ===== GitHub Gist Private Sync (Word-Level Timestamp Merge) + JSON Backup =====
  function ensureSyncLogStructure() {
    if (!state.syncLog || typeof state.syncLog !== "object") state.syncLog = {};
    if (!state.syncLog.words || typeof state.syncLog.words !== "object") state.syncLog.words = {};
    if (!state.syncLog.notesTs || typeof state.syncLog.notesTs !== "object") state.syncLog.notesTs = {};
    if (typeof state.syncLog.levelTs !== "number") state.syncLog.levelTs = 0;

    // Backfill pre-v0.4.0 local words with baseline ts=1 so they merge cleanly with remote
    state.knownWords.forEach((k) => {
      if (!state.syncLog.words[k]) state.syncLog.words[k] = { status: "known", ts: 1 };
    });
    state.savedWords.forEach((k) => {
      if (!state.knownWords.has(k) && !state.syncLog.words[k]) {
        state.syncLog.words[k] = { status: "saved", ts: 1 };
      }
    });
    Object.keys(state.customNotes || {}).forEach((k) => {
      if (!state.syncLog.notesTs[k]) state.syncLog.notesTs[k] = 1;
    });
  }

  function saveSyncLog() {
    try {
      localStorage.setItem(STORAGE_SYNC_LOG_KEY, JSON.stringify(state.syncLog));
    } catch {
      // Ignore storage error
    }
  }

  function saveSyncConfig() {
    try {
      localStorage.setItem(STORAGE_SYNC_CONFIG_KEY, JSON.stringify(state.syncConfig));
    } catch {
      // Ignore storage error
    }
    updateSyncStatusUi();
  }

  function recordWordSyncState(wordKey, status) {
    if (!wordKey) return;
    ensureSyncLogStructure();
    state.syncLog.words[wordKey] = { status, ts: Date.now() };
    saveSyncLog();
    scheduleAutoSync();
  }

  function recordNoteSyncTs(wordKey) {
    if (!wordKey) return;
    ensureSyncLogStructure();
    state.syncLog.notesTs[wordKey] = Date.now();
    saveSyncLog();
    scheduleAutoSync();
  }

  function recordLevelSyncTs() {
    ensureSyncLogStructure();
    state.syncLog.levelTs = Date.now();
    saveSyncLog();
    scheduleAutoSync();
  }

  function scheduleAutoSync() {
    if (!state.syncConfig?.token || state.syncConfig.autoSync === false) return;
    clearTimeout(state.syncTimer);
    state.syncTimer = setTimeout(() => {
      syncWithGitHubGist({ silent: true });
    }, 4000);
  }

  function buildLocalSyncPayload() {
    ensureSyncLogStructure();
    const words = {};
    Object.entries(state.syncLog.words).forEach(([k, entry]) => {
      if (entry && entry.status && typeof entry.ts === "number") {
        words[k] = { status: entry.status, ts: entry.ts };
      }
    });
    // Ensure current Sets are reflected even if mutated elsewhere
    state.knownWords.forEach((k) => {
      if (!words[k] || words[k].status !== "known") {
        words[k] = { status: "known", ts: words[k]?.ts || Date.now() };
      }
    });
    state.savedWords.forEach((k) => {
      if (!state.knownWords.has(k) && (!words[k] || words[k].status !== "saved")) {
        words[k] = { status: "saved", ts: words[k]?.ts || Date.now() };
      }
    });

    const notes = {};
    Object.keys(state.syncLog.notesTs).forEach((k) => {
      const meaning = state.customNotes[k]?.meaning || "";
      notes[k] = {
        meaning,
        ts: state.syncLog.notesTs[k] || 1
      };
    });
    Object.entries(state.customNotes || {}).forEach(([k, v]) => {
      if (!notes[k]) {
        notes[k] = { meaning: v?.meaning || "", ts: 1 };
      }
    });

    return {
      schemaVersion: 1,
      app: "EchoFrame",
      updatedAt: Date.now(),
      vocabLevel: state.vocabLevel || "all",
      levelTs: state.syncLog.levelTs || 0,
      savedWords: Array.from(state.savedWords).sort(),
      knownWords: Array.from(state.knownWords).sort(),
      words,
      notes
    };
  }

  function mergeSyncPayloadIntoLocal(remote) {
    if (!remote || typeof remote !== "object") {
      return { changedLocal: false, remoteDiffers: true };
    }
    const local = buildLocalSyncPayload();
    const mergedWords = { ...local.words };

    // Normalize remote word map (also supports legacy plain savedWords/knownWords arrays)
    const remoteWords = remote.words && typeof remote.words === "object" ? { ...remote.words } : {};
    if (Array.isArray(remote.knownWords)) {
      remote.knownWords.forEach((k) => {
        if (!remoteWords[k]) remoteWords[k] = { status: "known", ts: Number(remote.updatedAt) || 2 };
      });
    }
    if (Array.isArray(remote.savedWords)) {
      remote.savedWords.forEach((k) => {
        if (!remoteWords[k]) remoteWords[k] = { status: "saved", ts: Number(remote.updatedAt) || 2 };
      });
    }

    const statusRank = { known: 3, saved: 2, none: 1 };
    let changedLocal = false;

    Object.entries(remoteWords).forEach(([k, rEntry]) => {
      if (!rEntry || !rEntry.status) return;
      const lEntry = mergedWords[k];
      const rTs = Number(rEntry.ts) || 0;
      const lTs = lEntry ? Number(lEntry.ts) || 0 : -1;
      if (
        !lEntry ||
        rTs > lTs ||
        (rTs === lTs && (statusRank[rEntry.status] || 0) > (statusRank[lEntry.status] || 0))
      ) {
        mergedWords[k] = { status: rEntry.status, ts: rTs };
        changedLocal = true;
      }
    });

    // Merge custom notes by newest timestamp
    const mergedNotes = { ...local.notes };
    const remoteNotes = remote.notes && typeof remote.notes === "object" ? remote.notes : {};
    Object.entries(remoteNotes).forEach(([k, rNote]) => {
      if (!rNote || typeof rNote !== "object") return;
      const lNote = mergedNotes[k];
      const rTs = Number(rNote.ts) || 0;
      const lTs = lNote ? Number(lNote.ts) || 0 : -1;
      if (!lNote || rTs > lTs) {
        mergedNotes[k] = { meaning: String(rNote.meaning || ""), ts: rTs };
        changedLocal = true;
      }
    });

    // Merge English proficiency level by newest timestamp
    const remoteLevelTs = Number(remote.levelTs) || 0;
    if (remote.vocabLevel && remoteLevelTs > (local.levelTs || 0)) {
      state.vocabLevel = remote.vocabLevel;
      state.syncLog.levelTs = remoteLevelTs;
      try {
        localStorage.setItem(STORAGE_LEVEL_KEY, state.vocabLevel);
      } catch {
        // Ignore
      }
      if (el.vocabLevelSelect) {
        el.vocabLevelSelect.value = state.vocabLevel;
      }
      changedLocal = true;
    }

    // Apply merged words & notes to live app state
    const nextSaved = new Set();
    const nextKnown = new Set();
    Object.entries(mergedWords).forEach(([k, entry]) => {
      if (entry.status === "known") nextKnown.add(k);
      else if (entry.status === "saved") nextSaved.add(k);
    });

    const nextNotes = {};
    const nextNotesTs = {};
    Object.entries(mergedNotes).forEach(([k, entry]) => {
      nextNotesTs[k] = entry.ts || 1;
      if (entry.meaning && entry.meaning.trim()) {
        nextNotes[k] = { meaning: entry.meaning.trim() };
      }
    });

    state.savedWords = nextSaved;
    state.knownWords = nextKnown;
    state.customNotes = nextNotes;
    state.syncLog.words = mergedWords;
    state.syncLog.notesTs = nextNotesTs;

    persistUserData();
    saveSyncLog();
    if (changedLocal) {
      rebuildVocabulary({ updateUnderlines: true });
    }
    return { changedLocal };
  }

  function updateSyncStatusUi(message = null, tone = "") {
    if (el.syncSavedCount) el.syncSavedCount.textContent = String(state.savedWords.size);
    if (el.syncKnownCount) el.syncKnownCount.textContent = String(state.knownWords.size);
    if (el.syncLevelText) {
      const meta = (Core.VOCAB_LEVELS || []).find((l) => l.id === state.vocabLevel);
      el.syncLevelText.textContent = meta ? meta.shortLabel : "全部生词";
    }

    const hasToken = Boolean((state.syncConfig?.token || "").trim());
    if (el.syncStatusDot) {
      el.syncStatusDot.className = "sync-dot";
      if (state.isSyncing) el.syncStatusDot.classList.add("syncing");
      else if (tone === "err") el.syncStatusDot.classList.add("error");
      else if (hasToken && state.syncConfig?.lastSyncAt) el.syncStatusDot.classList.add("connected");
    }

    if (el.syncStatusBox && message !== null) {
      el.syncStatusBox.textContent = message;
      el.syncStatusBox.className = `sync-status-box${tone ? " " + tone : ""}`;
    } else if (el.syncStatusBox && !el.syncStatusBox.dataset.customMsg) {
      if (hasToken && state.syncConfig?.lastSyncAt) {
        const dt = new Date(state.syncConfig.lastSyncAt).toLocaleString();
        el.syncStatusBox.textContent = `已绑定私密 Gist（${state.syncConfig.gistId || "自动匹配"}）· 上次同步：${dt}`;
        el.syncStatusBox.className = "sync-status-box ok";
      } else if (hasToken) {
        el.syncStatusBox.textContent = "已保存 Token，点击「立即合并同步」自动查找或创建私密 Gist。";
        el.syncStatusBox.className = "sync-status-box";
      } else {
        el.syncStatusBox.textContent = "未配置 Token。填写 GitHub Token 后即可多端私密同步，或使用左下角 JSON 离线迁移。";
        el.syncStatusBox.className = "sync-status-box";
      }
    }
  }

  async function githubApiRequest(path, token, { method = "GET", body = null } = {}) {
    const res = await fetch(`https://api.github.com${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        if (errJson?.message) detail = `${res.status}: ${errJson.message}`;
      } catch {
        // Ignore
      }
      throw new Error(detail);
    }
    return res.json();
  }

  async function syncWithGitHubGist({ silent = false } = {}) {
    const token = (state.syncConfig?.token || "").trim();
    if (!token) {
      if (!silent) {
        updateSyncStatusUi("请先填写 GitHub Personal Access Token（勾选 gist 权限）", "err");
        showToast("请先填写 GitHub Token");
      }
      return false;
    }
    if (state.isSyncing) return false;

    state.isSyncing = true;
    updateSyncStatusUi("正在连接 GitHub Gist 拉取并合并生词本与熟词本…", "");

    try {
      let gistId = (state.syncConfig?.gistId || "").trim();
      let remoteGist = null;

      // Auto-discover existing EchoFrame private Gist if gistId is blank
      if (!gistId) {
        const list = await githubApiRequest("/gists?per_page=100", token);
        const found = Array.isArray(list)
          ? list.find((g) => g?.files && g.files[SYNC_GIST_FILENAME])
          : null;
        if (found && found.id) {
          gistId = found.id;
          state.syncConfig.gistId = gistId;
          if (el.syncGistIdInput) el.syncGistIdInput.value = gistId;
        }
      }

      if (gistId) {
        try {
          remoteGist = await githubApiRequest(`/gists/${encodeURIComponent(gistId)}`, token);
        } catch (err) {
          if (/404/.test(String(err?.message || ""))) {
            gistId = "";
            state.syncConfig.gistId = "";
          } else {
            throw err;
          }
        }
      }

      if (remoteGist && remoteGist.files && remoteGist.files[SYNC_GIST_FILENAME]) {
        const fileObj = remoteGist.files[SYNC_GIST_FILENAME];
        let contentStr = fileObj.content || "";
        if (fileObj.truncated && fileObj.raw_url) {
          const rawRes = await fetch(fileObj.raw_url);
          if (rawRes.ok) contentStr = await rawRes.text();
        }
        if (contentStr.trim()) {
          try {
            const remoteData = JSON.parse(contentStr);
            mergeSyncPayloadIntoLocal(remoteData);
          } catch {
            // Ignore malformed remote JSON and overwrite with clean merged payload
          }
        }
      }

      const mergedPayload = buildLocalSyncPayload();
      const serialized = JSON.stringify(mergedPayload, null, 2);

      if (gistId) {
        await githubApiRequest(`/gists/${encodeURIComponent(gistId)}`, token, {
          method: "PATCH",
          body: {
            description: "EchoFrame Private Vocabulary Sync (Saved & Known Words)",
            files: {
              [SYNC_GIST_FILENAME]: { content: serialized }
            }
          }
        });
      } else {
        const created = await githubApiRequest("/gists", token, {
          method: "POST",
          body: {
            description: "EchoFrame Private Vocabulary Sync (Saved & Known Words)",
            public: false,
            files: {
              [SYNC_GIST_FILENAME]: { content: serialized }
            }
          }
        });
        gistId = created.id;
        state.syncConfig.gistId = gistId;
        if (el.syncGistIdInput) el.syncGistIdInput.value = gistId;
      }

      state.syncConfig.lastSyncAt = Date.now();
      state.isSyncing = false;
      saveSyncConfig();

      const dt = new Date(state.syncConfig.lastSyncAt).toLocaleTimeString();
      updateSyncStatusUi(
        `同步成功（${dt}）· 生词本 ${state.savedWords.size} 词 · 熟词本 ${state.knownWords.size} 词 · 私密 Gist: ${gistId.slice(0, 10)}…`,
        "ok"
      );
      if (!silent) {
        showToast(`云同步完成：生词 ${state.savedWords.size} · 熟词 ${state.knownWords.size}`);
      }
      return true;
    } catch (err) {
      state.isSyncing = false;
      const errMsg = String(err?.message || "网络异常");
      updateSyncStatusUi(`同步失败：${errMsg}（请检查 Token 是否勾选了 gist 权限及网络连通性）`, "err");
      if (!silent) {
        showToast(`云同步失败：${errMsg}`, 3800);
      }
      return false;
    }
  }

  function exportSyncArchiveJson() {
    const payload = buildLocalSyncPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = SYNC_GIST_FILENAME;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`已导出学习档案 JSON（生词 ${state.savedWords.size} · 熟词 ${state.knownWords.size}）`);
  }

  async function importSyncArchiveJson(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      mergeSyncPayloadIntoLocal(data);
      updateSyncStatusUi(
        `已从本地 JSON 合并：生词本 ${state.savedWords.size} 词 · 熟词本 ${state.knownWords.size} 词`,
        "ok"
      );
      showToast(`导入合并成功：生词 ${state.savedWords.size} · 熟词 ${state.knownWords.size}`);
      scheduleAutoSync();
    } catch {
      showToast("JSON 档案格式无效，请选择 EchoFrame 导出的 .json 文件", 3600);
    }
  }

  const AI_SUBTITLE_PROMPTS = {
    A: `请逐字听写这段视频/音频中的英文对话，并翻译成自然流畅的中文，严格按标准 SRT 双语字幕格式输出（用于英语精听软件 EchoFrame 导入）。

必须严格遵守以下格式规范：
1. 仅输出纯 SRT 内容，不要添加任何开场白、解释或总结。
2. 时间轴格式必须严格为 HH:MM:SS,mmm --> HH:MM:SS,mmm，按时间递增且不得重叠。
3. 断句适合精听跟读：每条字幕控制在 1 个完整意群或短句（约 2~6 秒，8~18 个英文词），不要把长段落塞进同一条。
4. 每条字幕固定为两行正文，且用空行分隔下一条：
   - 第一行：纯英文原文（严禁混入中文或括号注释）。如果能区分说话人，请在英文开头使用英文名加英文冒号和空格，如 "Host: " 或 "Jensen Huang: "（长度不超过 18 字符）。
   - 第二行：对应的地道中文翻译（保留口语感，不要机翻腔）。
5. 英文保留正常标点符号（逗号、句号、问号等），不要使用 HTML/ASS 样式标签。

输出示例：
1
00:00:00,000 --> 00:00:03,200
Host: I had one other related question which is about distillation,
我还有一个相关问题，关于蒸馏，

2
00:00:13,800 --> 00:00:16,200
Jensen Huang: People distill my products every single day.
人们每天都在蒸馏我的产品。`,
    B: `请把下面这份英文 SRT 字幕改造成 EchoFrame 精听软件可用的中英双语 SRT。

严格要求：
1. 保持每一条的序号和原始时间轴（HH:MM:SS,mmm --> HH:MM:SS,mmm）一字不改。
2. 每条保留原英文在第一行（仅修正明显拼写错误，不要删改词序，不要加中文注释），紧跟第二行添加自然地道的中文翻译。
3. 如果某条英文原本被拆成了两行，合并成单行英文，再在下一行写中文。
4. 仅输出最终的纯 SRT 文本，不要任何额外说明。

以下是原始英文 SRT：
（把原 SRT 内容粘贴在这里）`
  };

  async function copyTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall back to execCommand on restricted WebViews
      }
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  function loadJsonSet(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? new Set(JSON.parse(raw)) : new Set();
    } catch {
      return new Set();
    }
  }

  function loadJsonObj(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function loadJsonArray(key) {
    try {
      const raw = localStorage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  // IndexedDB store for persisting imported video Blobs across app restarts (Android & Web)
  const CourseVideoDB = (() => {
    const DB_NAME = "echoframe_courses_v1";
    const STORE_NAME = "videos";
    let dbPromise = null;

    function openDb() {
      if (dbPromise) return dbPromise;
      if (typeof indexedDB === "undefined") return Promise.resolve(null);
      dbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              db.createObjectStore(STORE_NAME);
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
      return dbPromise;
    }

    async function save(id, blob) {
      if (!id || !blob) return false;
      const db = await openDb();
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readwrite");
          tx.objectStore(STORE_NAME).put(blob, id);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch {
          resolve(false);
        }
      });
    }

    async function load(id) {
      if (!id) return null;
      const db = await openDb();
      if (!db) return null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readonly");
          const req = tx.objectStore(STORE_NAME).get(id);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    }

    async function remove(id) {
      if (!id) return;
      const db = await openDb();
      if (!db) return;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readwrite");
          tx.objectStore(STORE_NAME).delete(id);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }

    return { save, load, remove };
  })();

  function serializeCuesForStorage(cues) {
    return (cues || []).map((c) => ({
      start: c.start,
      end: c.end,
      speaker: c.speaker || "",
      en: c.en || "",
      zh: c.zh || ""
    }));
  }

  function hydrateStoredCues(rawCues) {
    return (rawCues || []).map((c, idx) => ({
      id: idx,
      start: c.start,
      end: c.end,
      speaker: c.speaker || "",
      en: c.en || "",
      zh: c.zh || "",
      words: Core.computeWordTimings(c.en || "", c.start, c.end)
    }));
  }

  function saveLastProgressSnapshot(course) {
    if (!course || !course.id) return;
    try {
      localStorage.setItem(
        STORAGE_LAST_PROGRESS_KEY,
        JSON.stringify({
          courseId: course.id,
          currentTime: Number((course.currentTime || 0).toFixed(2)),
          duration: Number((course.duration || 0).toFixed(2)),
          playbackRate: course.playbackRate || 1,
          subMode: course.subMode || "both",
          updatedAt: course.updatedAt || Date.now()
        })
      );
    } catch {
      // Ignore storage failure
    }
  }

  function hydrateLastProgressSnapshot() {
    const snap = loadJsonObj(STORAGE_LAST_PROGRESS_KEY);
    if (!snap || !snap.courseId || !state.courses.length) return;
    const idx = state.courses.findIndex((c) => c.id === snap.courseId);
    if (idx === -1) return;
    const course = state.courses[idx];
    const snapTime = Number(snap.currentTime) || 0;
    const courseTime = Number(course.currentTime) || 0;
    const snapTs = Number(snap.updatedAt) || 0;
    const courseTs = Number(course.updatedAt) || 0;
    if (snapTs >= courseTs || (snapTime > 0.4 && courseTime <= 0.4)) {
      course.currentTime = snapTime;
      if (Number(snap.duration) > 0) course.duration = Number(snap.duration);
      if (snap.playbackRate) course.playbackRate = snap.playbackRate;
      if (snap.subMode) course.subMode = snap.subMode;
      course.updatedAt = Math.max(snapTs, courseTs);
    }
    if (idx > 0) {
      state.courses.splice(idx, 1);
      state.courses.unshift(course);
    }
  }

  function saveCoursesMeta() {
    try {
      localStorage.setItem(STORAGE_COURSES_KEY, JSON.stringify(state.courses));
      return true;
    } catch {
      // If localStorage quota is tight (e.g. multiple 2000+ cue courses), trim oldest non-active courses until save succeeds
      while (state.courses.length > 1) {
        let dropIdx = state.courses.length - 1;
        if (state.courses[dropIdx]?.id === state.activeCourseId) {
          dropIdx -= 1;
        }
        if (dropIdx < 0) break;
        const [dropped] = state.courses.splice(dropIdx, 1);
        if (dropped && dropped.id !== BUILTIN_COURSE_ID) {
          CourseVideoDB.remove(dropped.id);
        }
        try {
          localStorage.setItem(STORAGE_COURSES_KEY, JSON.stringify(state.courses));
          return true;
        } catch {
          // Continue trimming
        }
      }
      return false;
    }
  }

  function getCourseProgressPct(course) {
    const dur = Number(course?.duration) || 0;
    const cur = Number(course?.currentTime) || 0;
    if (dur <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round((cur / dur) * 100)));
  }

  function registerOrUpdateCourse({
    id = null,
    title,
    sourceType = "idb-blob", // builtin | desktop-path | idb-blob | sub-only
    desktopVideoPath = null,
    videoBlob = null,
    cues = [],
    duration = 60,
    hasBurnedInSubs = false,
    currentTime = 0,
    playbackRate = state.playbackRate,
    subMode = state.subMode
  }) {
    const now = Date.now();
    let courseId = id;
    if (!courseId && sourceType === "desktop-path" && desktopVideoPath) {
      const existing = state.courses.find((c) => c.desktopVideoPath === desktopVideoPath);
      if (existing) courseId = existing.id;
    }
    if (!courseId && title) {
      const existing = state.courses.find((c) => c.title === title && c.sourceType === sourceType);
      if (existing) courseId = existing.id;
    }
    if (!courseId) {
      courseId = `course_${now}_${Math.random().toString(36).slice(2, 7)}`;
    }

    const prevIdx = state.courses.findIndex((c) => c.id === courseId);
    const prev = prevIdx >= 0 ? state.courses[prevIdx] : null;
    const record = {
      id: courseId,
      title: title || prev?.title || "未命名课程",
      sourceType,
      desktopVideoPath: desktopVideoPath ?? prev?.desktopVideoPath ?? null,
      hasVideo: sourceType === "builtin" || sourceType === "desktop-path" || Boolean(videoBlob) || Boolean(prev?.hasVideo),
      hasBurnedInSubs: Boolean(hasBurnedInSubs),
      duration: duration || prev?.duration || 60,
      currentTime: Number.isFinite(currentTime) ? currentTime : (prev?.currentTime || 0),
      playbackRate: playbackRate || prev?.playbackRate || 1,
      subMode: subMode || prev?.subMode || (hasBurnedInSubs ? "none" : "both"),
      cueCount: cues.length,
      cues: serializeCuesForStorage(cues),
      updatedAt: now
    };

    if (prevIdx >= 0) {
      state.courses.splice(prevIdx, 1);
    }
    state.courses.unshift(record);

    while (state.courses.length > MAX_SAVED_COURSES) {
      const removed = state.courses.pop();
      if (removed && removed.id !== BUILTIN_COURSE_ID) {
        state.sessionVideoBlobs.delete(removed.id);
        CourseVideoDB.remove(removed.id);
        const nativeAudio = getNativeAndroidAudio();
        if (nativeAudio && typeof nativeAudio.deleteCachedMedia === "function") {
          nativeAudio.deleteCachedMedia({ courseId: removed.id }).catch(() => {});
        }
      }
    }

    if (videoBlob) {
      state.sessionVideoBlobs.set(courseId, videoBlob);
      CourseVideoDB.save(courseId, videoBlob).then((ok) => {
        if (!ok && state.activeCourseId === courseId) {
          showToast("视频较大未能写入离线缓存，本次打开期间可正常切换课程", 3600);
        }
      });
      // Mirror to Android native disk in background so lock-screen playback continues seamlessly
      cacheCourseMediaToNative(courseId, videoBlob);
    }

    state.activeCourseId = courseId;
    saveLastProgressSnapshot(record);
    saveCoursesMeta();
    renderCoursesUI();
    syncNativeMediaSession({ includeCues: true });
    return record;
  }

  function persistActiveCourseProgress(shouldRender = false) {
    if (!state.activeCourseId || state.isSwitchingCourse) return;
    const course = state.courses.find((c) => c.id === state.activeCourseId);
    if (!course) return;

    let effectiveTime = Number(state.currentTime) || 0;
    if (state.pendingResumeTime !== null && state.pendingResumeTime > 0.4) {
      effectiveTime = state.pendingResumeTime;
    } else if (
      !state.isDemo &&
      state.objectUrl &&
      el.videoPlayer &&
      el.videoPlayer.readyState >= 1 &&
      Number.isFinite(el.videoPlayer.currentTime) &&
      (state.isPlaying || el.videoPlayer.currentTime > 0.05 || effectiveTime <= 0.4)
    ) {
      effectiveTime = el.videoPlayer.currentTime;
    }

    course.currentTime = Number(effectiveTime.toFixed(2));
    if (Number.isFinite(state.duration) && state.duration > 0) {
      course.duration = Number(state.duration.toFixed(2));
    }
    course.playbackRate = state.playbackRate;
    course.subMode = state.subMode;
    course.updatedAt = Date.now();
    saveLastProgressSnapshot(course);
    saveCoursesMeta();
    if (shouldRender) {
      renderCoursesUI();
    }
  }

  function flushPendingResumeSeek() {
    if (state.pendingResumeTime === null || state.pendingResumeTime <= 0.4) return false;
    const maxDur =
      !state.isDemo &&
      state.objectUrl &&
      Number.isFinite(el.videoPlayer.duration) &&
      el.videoPlayer.duration > 0
        ? el.videoPlayer.duration
        : state.duration;
    const resumeAt = maxDur > 0.5
      ? Math.min(state.pendingResumeTime, Math.max(0, maxDur - 0.5))
      : state.pendingResumeTime;

    if (state.isDemo || !state.objectUrl) {
      state.currentTime = resumeAt;
      state.pendingResumeTime = null;
      syncUiToTime(resumeAt, true);
      drawDemoCanvas();
      return true;
    }

    state.currentTime = resumeAt;
    syncUiToTime(resumeAt, true);

    if (el.videoPlayer.readyState < 1) {
      return false;
    }

    try {
      if (Math.abs(el.videoPlayer.currentTime - resumeAt) > 0.5) {
        el.videoPlayer.currentTime = resumeAt;
      }
    } catch {
      return false;
    }

    if (shouldUseNativeVideoAudio()) {
      const nativeAudio = getNativeAndroidAudio();
      if (nativeAudio && typeof nativeAudio.seekAsset === "function") {
        nativeAudio.seekAsset({ positionMs: Math.round(resumeAt * 1000) }).catch(() => {});
      }
    }

    // Verify seek actually moved the media clock (Android WebView sometimes ignores seek during early loadedmetadata)
    if (Math.abs(el.videoPlayer.currentTime - resumeAt) <= 1.2) {
      state.pendingResumeTime = null;
      return true;
    }
    return false;
  }

  function applyPendingCourseResume(course) {
    if (!course) return;
    if (course.playbackRate && course.playbackRate !== state.playbackRate) {
      state.playbackRate = course.playbackRate;
      el.speedSelect.value = String(course.playbackRate);
      if (!state.isDemo && state.objectUrl) {
        el.videoPlayer.playbackRate = course.playbackRate;
      }
    }
    if (course.subMode) {
      setSubtitleMode(course.subMode);
    }
    const targetTime = Number(course.currentTime) || 0;
    const dur = Number(course.duration) || state.duration || 0;
    const validResume = targetTime > 0.4 && (dur <= 0 || targetTime < dur - 0.5);
    if (validResume) {
      state.pendingResumeTime = targetTime;
      state.currentTime = targetTime;
      syncUiToTime(targetTime, true);
      flushPendingResumeSeek();
    } else {
      state.pendingResumeTime = null;
    }
  }

  async function openCourseById(courseId, { silent = false } = {}) {
    const course = state.courses.find((c) => c.id === courseId);
    if (!course) return false;

    // Persist previous active course BEFORE switching
    if (state.activeCourseId && state.activeCourseId !== courseId) {
      persistActiveCourseProgress(false);
    }

    // Snapshot target course's saved resume state BEFORE loadProject() resets playback state
    const resumeSnapshot = {
      currentTime: Number(course.currentTime) || 0,
      duration: Number(course.duration) || 0,
      playbackRate: course.playbackRate || 1,
      subMode: course.subMode || null
    };

    // Move opened course to top of recent list
    const idx = state.courses.findIndex((c) => c.id === courseId);
    if (idx > 0) {
      state.courses.splice(idx, 1);
      state.courses.unshift(course);
    }

    const finalizeOpen = () => {
      state.activeCourseId = course.id;
      course.currentTime = resumeSnapshot.currentTime;
      course.updatedAt = Date.now();
      applyPendingCourseResume(resumeSnapshot);
      saveLastProgressSnapshot(course);
      saveCoursesMeta();
      renderCoursesUI();
      syncNativeMediaSession({ includeCues: true });
      if (el.coursesModal) el.coursesModal.classList.add("hidden");
      if (!silent) {
        const resumeNote = resumeSnapshot.currentTime > 0.4
          ? ` · 恢复至 ${Core.formatTime(resumeSnapshot.currentTime, true)}`
          : "";
        showToast(`已切换课程：${course.title}${resumeNote}`);
      }
    };

    state.isSwitchingCourse = true;
    try {
      if (course.sourceType === "builtin") {
        const sample = Demo.buildBilibiliSampleProject();
        const cues = course.cues && course.cues.length ? hydrateStoredCues(course.cues) : sample.cues;
        state.desktopVideoPath = null;
        loadProject({
          ...sample,
          cues
        });
        finalizeOpen();
        return true;
      }

      if (course.sourceType === "desktop-path" && course.desktopVideoPath && window.echoframeDesktop?.openVideoByPath) {
        const picked = await window.echoframeDesktop.openVideoByPath(course.desktopVideoPath);
        if (!picked) {
          showToast("该本地视频文件已移动或删除，可点右侧 ✕ 移除此课程", 3800);
          return false;
        }
        const cues = course.cues && course.cues.length
          ? hydrateStoredCues(course.cues)
          : (picked.primarySub?.text ? Core.parseSubtitles(picked.primarySub.text) : []);
        state.desktopVideoPath = picked.videoPath;
        loadProject({
          title: course.title || picked.title,
          isDemo: false,
          duration: course.duration || (cues.length ? cues[cues.length - 1].end : 60),
          cues,
          videoObjectUrl: picked.videoUrl,
          hasBurnedInSubs: course.hasBurnedInSubs
        });
        finalizeOpen();
        return true;
      }

      const cues = hydrateStoredCues(course.cues);
      let videoUrl = null;
      if (course.hasVideo) {
        let blob = state.sessionVideoBlobs.get(course.id) || null;
        if (!blob) {
          blob = await CourseVideoDB.load(course.id);
          if (blob) state.sessionVideoBlobs.set(course.id, blob);
        }
        if (blob) {
          videoUrl = URL.createObjectURL(blob);
          // Warm Android native media cache for already-imported courses so lock-screen playback works immediately
          cacheCourseMediaToNative(course.id, blob);
        } else if (!silent) {
          showToast("原视频未缓存离线副本，已恢复该课程的字幕与进度（可重新选视频关联）", 4200);
        }
      }

      state.desktopVideoPath = null;
      loadProject({
        title: course.title,
        isDemo: !videoUrl,
        duration: course.duration || (cues.length ? cues[cues.length - 1].end : 60),
        cues,
        videoObjectUrl: videoUrl,
        hasBurnedInSubs: course.hasBurnedInSubs
      });
      finalizeOpen();
      return true;
    } finally {
      state.isSwitchingCourse = false;
    }
  }

  function deleteCourseById(courseId) {
    const idx = state.courses.findIndex((c) => c.id === courseId);
    if (idx === -1) return;
    const [removed] = state.courses.splice(idx, 1);
    const wasActive = state.activeCourseId === courseId;

    state.sessionVideoBlobs.delete(courseId);
    CourseVideoDB.remove(courseId);
    const nativeAudio = getNativeAndroidAudio();
    if (nativeAudio && typeof nativeAudio.deleteCachedMedia === "function") {
      nativeAudio.deleteCachedMedia({ courseId }).catch(() => {});
    }
    saveCoursesMeta();

    if (wasActive) {
      state.activeCourseId = null;
      pausePlayback();
      if (state.courses.length > 0) {
        openCourseById(state.courses[0].id, { silent: true });
      } else {
        // Keep workspace usable by displaying built-in interview without re-adding to deleted list unless user restores it
        loadProject(Demo.buildBilibiliSampleProject());
      }
    }

    renderCoursesUI();
    showToast(`已删除课程：${removed.title}`);
  }

  function getCourseSourceLabel(course) {
    if (course.sourceType === "builtin") return "内置实例";
    if (course.sourceType === "desktop-path") return "本地视频";
    if (course.hasVideo) return "本地缓存";
    return "纯字幕";
  }

  function renderCoursesUI() {
    const count = state.courses.length;
    if (el.coursesCountBadge) {
      el.coursesCountBadge.textContent = String(count);
    }

    // 1. Render quick horizontal strip below header
    if (el.recentCoursesBar && el.recentCoursesStrip) {
      el.recentCoursesBar.classList.toggle("hidden", count === 0);
      el.recentCoursesStrip.innerHTML = "";
      state.courses.forEach((course) => {
        const isActive = course.id === state.activeCourseId;
        const pct = getCourseProgressPct(course);

        const chip = document.createElement("div");
        chip.className = `course-chip${isActive ? " active" : ""}`;
        chip.title = `${course.title} · ${Core.formatTime(course.currentTime || 0)} / ${Core.formatTime(course.duration || 0)} (${pct}%)`;
        chip.addEventListener("click", () => {
          if (course.id !== state.activeCourseId) {
            openCourseById(course.id);
          }
        });

        const main = document.createElement("div");
        main.className = "course-chip-main";

        const titleSpan = document.createElement("span");
        titleSpan.className = "course-chip-title";
        titleSpan.textContent = course.title;

        const pctSpan = document.createElement("span");
        pctSpan.className = "course-chip-pct";
        pctSpan.textContent = course.currentTime > 0.4 ? `${Core.formatTime(course.currentTime)} · ${pct}%` : `${course.cueCount || 0}句`;

        main.appendChild(titleSpan);
        main.appendChild(pctSpan);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "course-chip-del";
        delBtn.textContent = "✕";
        delBtn.title = `删除课程：${course.title}`;
        delBtn.setAttribute("aria-label", `删除课程 ${course.title}`);
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          deleteCourseById(course.id);
        });

        const bar = document.createElement("div");
        bar.className = "course-chip-bar";
        const fill = document.createElement("div");
        fill.className = "course-chip-bar-fill";
        fill.style.width = `${pct}%`;
        bar.appendChild(fill);

        chip.appendChild(main);
        chip.appendChild(delBtn);
        chip.appendChild(bar);
        el.recentCoursesStrip.appendChild(chip);
      });
    }

    // 2. Render full vertical Courses modal list
    if (el.coursesModalList) {
      el.coursesModalList.innerHTML = "";
      if (!count) {
        el.coursesModalList.innerHTML = `<div class="vocab-empty">还没有保存的课程。导入任意视频或字幕后会自动保存为一个课程并记录播放进度。</div>`;
        return;
      }

      state.courses.forEach((course) => {
        const isActive = course.id === state.activeCourseId;
        const pct = getCourseProgressPct(course);

        const card = document.createElement("div");
        card.className = `course-card${isActive ? " active" : ""}`;
        card.addEventListener("click", () => {
          openCourseById(course.id);
        });

        const info = document.createElement("div");
        info.className = "course-card-info";

        const top = document.createElement("div");
        top.className = "course-card-top";

        const titleEl = document.createElement("span");
        titleEl.className = "course-card-title";
        titleEl.textContent = course.title;

        const sourceTag = document.createElement("span");
        sourceTag.className = "course-card-tag";
        sourceTag.textContent = getCourseSourceLabel(course);

        top.appendChild(titleEl);
        top.appendChild(sourceTag);

        if (isActive) {
          const activeTag = document.createElement("span");
          activeTag.className = "course-card-tag is-active-tag";
          activeTag.textContent = "当前学习";
          top.appendChild(activeTag);
        }

        const meta = document.createElement("div");
        meta.className = "course-card-meta";
        meta.textContent = `进度 ${Core.formatTime(course.currentTime || 0, true)} / ${Core.formatTime(course.duration || 0, true)} (${pct}%) · ${course.cueCount || 0} 句字幕 · ${course.playbackRate || 1}x`;

        const progress = document.createElement("div");
        progress.className = "course-card-progress";
        const progressFill = document.createElement("div");
        progressFill.className = "course-card-progress-fill";
        progressFill.style.width = `${pct}%`;
        progress.appendChild(progressFill);

        info.appendChild(top);
        info.appendChild(meta);
        info.appendChild(progress);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "course-card-del";
        delBtn.textContent = "✕";
        delBtn.title = `删除课程：${course.title}`;
        delBtn.setAttribute("aria-label", `删除课程 ${course.title}`);
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          deleteCourseById(course.id);
        });

        card.appendChild(info);
        card.appendChild(delBtn);
        el.coursesModalList.appendChild(card);
      });
    }
  }

  function persistUserData() {
    try {
      localStorage.setItem(STORAGE_SAVED_KEY, JSON.stringify(Array.from(state.savedWords)));
      localStorage.setItem(STORAGE_KNOWN_KEY, JSON.stringify(Array.from(state.knownWords)));
      localStorage.setItem(STORAGE_NOTES_KEY, JSON.stringify(state.customNotes));
    } catch {
      // Ignore storage quota errors
    }
  }

  function showToast(msg, durationMs = 2200) {
    el.jumpToast.textContent = msg;
    el.jumpToast.classList.add("visible");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      el.jumpToast.classList.remove("visible");
    }, durationMs);
  }

  function warnIfDeviceVolumeMuted(audioInfo) {
    if (!audioInfo) return;
    if (audioInfo.isMuted || audioInfo.streamVolume === 0) {
      showToast("检测到手机媒体音量为 0 或已静音，请按侧边音量+键调大媒体音量", 4500);
      state.volumeWarnedOnce = true;
    }
  }

  function syncAndroidAudioButtons() {
    const isAndroid = isCapacitorNative();
    if (el.androidAudioTestBtn) {
      el.androidAudioTestBtn.style.display = isAndroid ? "" : "none";
    }
    if (el.androidAudioModeBtn) {
      const showMode = isAndroid && Boolean(state.nativeAudioAsset);
      el.androidAudioModeBtn.style.display = showMode ? "" : "none";
      const isNative = state.androidAudioMode === "native";
      el.androidAudioModeBtn.textContent = isNative ? "原生音频" : "网页原声";
      el.androidAudioModeBtn.classList.toggle("active", isNative);
    }
  }

  function cancelSpeech() {
    const nativeAudio = getNativeAndroidAudio();
    if (nativeAudio && typeof nativeAudio.stopSpeech === "function") {
      nativeAudio.stopSpeech().catch(() => {});
    }
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  async function speakText(text, rate = 1, { isUserAction = false, fallbackOcc = null } = {}) {
    if (!text) return;
    const clampedRate = Math.max(0.5, Math.min(2, rate));

    const nativeAudio = getNativeAndroidAudio();
    if (nativeAudio && typeof nativeAudio.speak === "function") {
      try {
        const res = await nativeAudio.speak({ text, rate: clampedRate });
        if (res && res.spoken) return;
      } catch {
        // Fall through
      }
    }

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "en-US";
      utter.rate = clampedRate;
      window.speechSynthesis.speak(utter);
      return;
    }

    // On Android devices without an English TTS pack installed, play the word's original audio clip
    if (isUserAction && fallbackOcc && Number.isInteger(fallbackOcc.cueId)) {
      showToast(`使用原片朗读 "${text}"`);
      seekToWord(fallbackOcc.cueId, fallbackOcc.wordIndex);
      clearTimeout(state.clipStopTimer);
      state.clipStopTimer = setTimeout(() => {
        if (state.isPlaying) pausePlayback();
      }, 1450);
      return;
    }

    if (isUserAction) {
      showToast("设备未安装英文语音包，可点击 ▶ 听原片发音");
    }
  }

  function speakDemoFromWord(cue, wordIndex = 0) {
    if (!state.isDemo || !state.demoVoiceEnabled || !cue) return;
    const sliceText = (cue.words || [])
      .slice(wordIndex)
      .map((w) => w.text)
      .join(" ");
    if (sliceText) {
      speakText(sliceText, state.playbackRate);
    }
  }

  // Fetch demo audio into an in-memory Blob URL so HTML5 <audio> never hits HTTP Range quirks
  async function preloadDemoAudioBlob(url) {
    if (!url || !el.demoAudio) return;
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = await resp.arrayBuffer();
      if (state.demoAudioUrl !== url) return; // Project changed while loading
      if (state.demoAudioBlobUrl) {
        URL.revokeObjectURL(state.demoAudioBlobUrl);
      }
      state.demoAudioBlobUrl = URL.createObjectURL(new Blob([buf], { type: "audio/mpeg" }));
      el.demoAudio.src = state.demoAudioBlobUrl;
      el.demoAudio.muted = !state.demoVoiceEnabled;
      el.demoAudio.volume = 1;
      el.demoAudio.playbackRate = state.playbackRate;
      el.demoAudio.load();
    } catch {
      if (state.demoAudioUrl === url) {
        el.demoAudio.src = url;
        el.demoAudio.load();
      }
    }
  }

  // Fetch bundled MP4 into an in-memory Blob URL on Capacitor Android so <video> never hits WebViewLocalServer Range bugs
  function preloadVideoBlob(url) {
    const targetUrl = url;
    const promise = fetch(targetUrl)
      .then((resp) => {
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        return resp.arrayBuffer();
      })
      .then((buf) => {
        if (state.objectUrl !== targetUrl) return null; // Project changed while loading
        if (state.videoBlobUrl) {
          URL.revokeObjectURL(state.videoBlobUrl);
        }
        const blobUrl = URL.createObjectURL(new Blob([buf], { type: "video/mp4" }));
        state.videoBlobUrl = blobUrl;
        el.videoPlayer.src = blobUrl;
        el.videoPlayer.muted = shouldUseNativeVideoAudio();
        el.videoPlayer.volume = 1;
        el.videoPlayer.playbackRate = state.playbackRate;
        el.videoPlayer.load();
        return blobUrl;
      })
      .catch((err) => {
        if (state.objectUrl === targetUrl) {
          el.videoPlayer.src = targetUrl;
          el.videoPlayer.load();
          showToast(`视频预加载回退：${err?.message || "直接加载"}`, 3200);
        }
        return null;
      });
    state.videoBlobPromise = promise;
    return promise;
  }

  // Load project data (Real Video, Bilibili Instance, or Built-in Demo)
  function loadProject({
    title,
    isDemo,
    duration,
    cues,
    videoObjectUrl = null,
    demoAudioUrl = null,
    nativeAudioAsset = null,
    hasBurnedInSubs = false
  }) {
    pausePlayback({ persist: false });
    if (state.objectUrl && state.objectUrl !== videoObjectUrl && state.objectUrl.startsWith("blob:")) {
      URL.revokeObjectURL(state.objectUrl);
    }
    if (state.videoBlobUrl) {
      URL.revokeObjectURL(state.videoBlobUrl);
      state.videoBlobUrl = null;
    }
    state.videoBlobPromise = null;

    if (state.demoAudioBlobUrl) {
      URL.revokeObjectURL(state.demoAudioBlobUrl);
      state.demoAudioBlobUrl = null;
    }

    state.title = title;
    state.isDemo = isDemo;
    state.cues = cues;
    state.duration = duration || (cues.length ? cues[cues.length - 1].end : 60);
    state.currentTime = 0;
    state.activeCueIndex = cues.length ? 0 : -1;
    state.activeWordIndex = -1;
    state.selectedWordKey = null;
    state.lastSpokenCueId = -1;
    state.objectUrl = videoObjectUrl;
    state.nativeAudioAsset = !isDemo ? nativeAudioAsset : null;
    state.demoAudioUrl = isDemo ? demoAudioUrl : null;
    state.demoAudioReady = false;
    state.demoClockMode = "timer";
    state.nativeVideoSyncTs = 0;

    el.sourcePill.textContent = title;
    el.demoVoiceBtn.style.display = isDemo ? "" : "none";
    el.demoHardSubBtn.style.display = isDemo ? "" : "none";
    syncAndroidAudioButtons();

    if (el.demoAudio) {
      el.demoAudio.pause();
      el.demoAudio.removeAttribute("src");
      if (isDemo && demoAudioUrl && !getNativeAndroidAudio()) {
        preloadDemoAudioBlob(demoAudioUrl);
      }
    }

    if (isDemo || !videoObjectUrl) {
      el.videoPlayer.classList.add("hidden");
      el.videoPlayer.removeAttribute("src");
      el.demoCanvas.classList.remove("hidden");
      setSubtitleMode("both");
    } else {
      el.demoCanvas.classList.add("hidden");
      el.videoPlayer.classList.remove("hidden");
      el.videoPlayer.muted = shouldUseNativeVideoAudio();
      el.videoPlayer.volume = 1;
      el.videoPlayer.playbackRate = state.playbackRate;
      if (isCapacitorNative() && !videoObjectUrl.startsWith("blob:")) {
        preloadVideoBlob(videoObjectUrl);
      } else {
        el.videoPlayer.src = videoObjectUrl;
        el.videoPlayer.load();
      }
      // Avoid double-overlapping subtitles when the source video already has burned-in subtitles
      setSubtitleMode(hasBurnedInSubs ? "none" : "both");
    }

    rebuildVocabulary();
    renderTimelineMarkers();
    renderTranscript();
    syncUiToTime(0, true);
    drawDemoCanvas();
  }

  function refreshVocabUnderlines() {
    el.transcriptList.querySelectorAll(".word-token").forEach((node) => {
      const clean = Core.normalizeWord(node.textContent || "");
      node.classList.toggle("is-vocab", Boolean(clean && state.vocabKeySet.has(clean)));
    });
    el.overlayEn.querySelectorAll(".overlay-word").forEach((node) => {
      const clean = Core.normalizeWord(node.textContent || "");
      node.classList.toggle("is-vocab", Boolean(clean && state.vocabKeySet.has(clean)));
    });
  }

  function rebuildVocabulary({ updateUnderlines = false } = {}) {
    state.vocabList = Core.extractVocabulary(
      state.cues,
      state.customNotes,
      state.savedWords,
      state.knownWords,
      state.vocabLevel,
      state.onlineDictCache
    );
    state.vocabKeySet = new Set();
    state.vocabList.forEach((v) => {
      state.vocabKeySet.add(v.key);
      v.occurrences.forEach((o) => state.vocabKeySet.add(Core.normalizeWord(o.surface)));
    });
    if (updateUnderlines) {
      refreshVocabUnderlines();
    }
    renderVocabSidebar();
  }

  function runVideoSyncLoop() {
    if (state.rafId) cancelAnimationFrame(state.rafId);
    const tick = () => {
      if (!state.isPlaying || state.isDemo) return;
      handleVideoTimeUpdate();
      state.rafId = requestAnimationFrame(tick);
    };
    state.rafId = requestAnimationFrame(tick);
  }

  // Playback Controls
  function startPlayback(fromWordIndex = null) {
    clearTimeout(state.clipStopTimer);

    if (state.currentTime >= state.duration - 0.05) {
      state.currentTime = 0;
      if (!state.isDemo && state.objectUrl) el.videoPlayer.currentTime = 0;
      if (state.isDemo && state.demoAudioUrl && el.demoAudio && el.demoAudio.src) {
        try { el.demoAudio.currentTime = 0; } catch {}
      }
    }

    state.isPlaying = true;
    const reqSeq = ++state.playRequestSeq;
    el.playPauseBtn.textContent = "⏸ 暂停";
    syncNativeMediaSession();

    if (!state.isDemo && state.objectUrl) {
      const startRealVideo = () => {
        if (!state.isPlaying || state.isDemo || reqSeq !== state.playRequestSeq) return;
        const nativeAudio = getNativeAndroidAudio();
        const useNativeAudio = shouldUseNativeVideoAudio();

        el.videoPlayer.muted = useNativeAudio;
        el.videoPlayer.volume = 1;
        el.videoPlayer.playbackRate = state.playbackRate;
        const desiredTime =
          state.pendingResumeTime !== null && state.pendingResumeTime > 0.4
            ? state.pendingResumeTime
            : state.currentTime;
        if (Math.abs(el.videoPlayer.currentTime - desiredTime) > 0.12) {
          try {
            el.videoPlayer.currentTime = desiredTime;
            state.currentTime = desiredTime;
            if (Math.abs(el.videoPlayer.currentTime - desiredTime) <= 1.2) {
              state.pendingResumeTime = null;
            }
          } catch {
            // Ignore seek before metadata ready
          }
        } else if (state.pendingResumeTime !== null) {
          state.pendingResumeTime = null;
        }

        if (useNativeAudio && nativeAudio && typeof nativeAudio.playAsset === "function") {
          cancelSpeech();
          state.nativeVideoSyncTs = performance.now();
          nativeAudio
            .playAsset({
              asset: state.nativeAudioAsset,
              positionMs: Math.round(state.currentTime * 1000),
              rate: state.playbackRate,
              muted: false
            })
            .then((res) => {
              if (!state.isPlaying || !shouldUseNativeVideoAudio() || reqSeq !== state.playRequestSeq) {
                nativeAudio.pauseAsset().catch(() => {});
                return;
              }
              warnIfDeviceVolumeMuted(res);
            })
            .catch((err) => {
              if (reqSeq !== state.playRequestSeq) return;
              // Never swallow audio failure: surface diagnostics and automatically fall back to WebView video sound
              state.androidAudioMode = "webview";
              syncAndroidAudioButtons();
              el.videoPlayer.muted = false;
              el.videoPlayer.volume = 1;
              showToast(`原生音频异常，已切换网页原声：${err?.message || "未知错误"}`, 4200);
            });
        } else if (nativeAudio) {
          // Do NOT call nativeAudio.requestAudioFocus() when WebView <video> plays its own audio!
          // Acquiring focus from the Java plugin steals Android AudioFocus from Chromium WebView and causes
          // "The play() request was interrupted because a pause was requested by the browser."
          if (typeof nativeAudio.pauseAsset === "function") {
            nativeAudio.pauseAsset().catch(() => {});
          }
          if (!state.volumeWarnedOnce && typeof nativeAudio.getAudioDiagnostics === "function") {
            nativeAudio
              .getAudioDiagnostics()
              .then((res) => warnIfDeviceVolumeMuted(res))
              .catch(() => {});
          }
        }

        const attemptVideoPlay = (allowAbortRetry = true) => {
          if (!state.isPlaying || state.isDemo || reqSeq !== state.playRequestSeq) return;
          // If already playing (e.g. seeking between sentences while playing), no redundant play() needed
          if (!el.videoPlayer.paused && !el.videoPlayer.ended) {
            runVideoSyncLoop();
            return;
          }
          const playPromise = el.videoPlayer.play();
          if (playPromise && typeof playPromise.then === "function") {
            playPromise
              .then(() => {
                if (state.isPlaying && reqSeq === state.playRequestSeq) {
                  runVideoSyncLoop();
                }
              })
              .catch((err) => {
                if (reqSeq !== state.playRequestSeq || !state.isPlaying) return;
                const isInterrupted =
                  err?.name === "AbortError" ||
                  /interrupted/i.test(String(err?.message || ""));
                if (isInterrupted) {
                  // Transient seek/focus interruption: silently retry once after the browser settles
                  if (allowAbortRetry) {
                    setTimeout(() => attemptVideoPlay(false), 90);
                  }
                  return;
                }
                if (useNativeAudio && nativeAudio && typeof nativeAudio.pauseAsset === "function") {
                  nativeAudio.pauseAsset().catch(() => {});
                }
                state.isPlaying = false;
                el.playPauseBtn.textContent = "▶ 播放";
                showToast(`无法播放视频：${err?.message || "请确认编码格式"}`, 4000);
              });
          } else {
            runVideoSyncLoop();
          }
        };

        attemptVideoPlay(true);
      };

      if (state.videoBlobPromise && !state.videoBlobUrl) {
        state.videoBlobPromise.finally(startRealVideo);
      } else {
        startRealVideo();
      }
      return;
    }

    const startFallbackTimerDemo = () => {
      if (!state.isPlaying || !state.isDemo) return;
      state.demoClockMode = "timer";
      state.lastFrameTs = performance.now();
      const cue = state.cues[state.activeCueIndex];
      if (cue) {
        state.lastSpokenCueId = cue.id;
        speakDemoFromWord(cue, fromWordIndex ?? Math.max(0, state.activeWordIndex));
      }
      runDemoLoop("timer");
    };

    // Tier 1 (Android Capacitor): Play demo MP3 directly via native Android MediaPlayer
    const nativeAudio = getNativeAndroidAudio();
    if (state.demoAudioUrl && nativeAudio && typeof nativeAudio.playAsset === "function") {
      cancelSpeech();
      const assetName = state.demoAudioUrl.replace(/^\.\//, "");
      nativeAudio
        .playAsset({
          asset: assetName,
          positionMs: Math.round(state.currentTime * 1000),
          rate: state.playbackRate,
          muted: !state.demoVoiceEnabled
        })
        .then((res) => {
          if (!state.isPlaying || !state.isDemo) {
            nativeAudio.pauseAsset().catch(() => {});
            return;
          }
          warnIfDeviceVolumeMuted(res);
          if (res && res.durationMs > 0) {
            state.duration = Math.max(state.duration, res.durationMs / 1000);
          }
          state.demoClockMode = "native";
          state.lastFrameTs = performance.now();
          state.nativePollTs = 0;
          runDemoLoop("native");
        })
        .catch((err) => {
          showToast(`原生音频失败，回退网页音频：${err?.message || ""}`, 3500);
          startWebDemoAudio(startFallbackTimerDemo);
        });
      return;
    }

    // Tier 2 (Desktop / Browser): Play Blob-backed HTML5 <audio>
    startWebDemoAudio(startFallbackTimerDemo);
  }

  function startWebDemoAudio(onFallback) {
    if (!state.demoAudioUrl || !el.demoAudio) {
      onFallback();
      return;
    }
    cancelSpeech();
    if (!el.demoAudio.src) {
      el.demoAudio.src = state.demoAudioBlobUrl || state.demoAudioUrl;
    }
    el.demoAudio.muted = !state.demoVoiceEnabled;
    el.demoAudio.volume = 1;
    el.demoAudio.playbackRate = state.playbackRate;
    if (Math.abs(el.demoAudio.currentTime - state.currentTime) > 0.12) {
      try {
        el.demoAudio.currentTime = state.currentTime;
      } catch {
        // Ignore seek errors before metadata loads
      }
    }
    const audioPromise = el.demoAudio.play();
    if (audioPromise && typeof audioPromise.then === "function") {
      audioPromise
        .then(() => {
          if (state.isPlaying) {
            state.demoAudioReady = true;
            state.demoClockMode = "audio";
            runDemoLoop("audio");
          }
        })
        .catch(() => {
          state.demoAudioReady = false;
          onFallback();
        });
    } else {
      state.demoAudioReady = true;
      state.demoClockMode = "audio";
      runDemoLoop("audio");
    }
  }

  function pausePlayback(opts = null) {
    const shouldPersist =
      opts && typeof opts === "object" && "persist" in opts ? Boolean(opts.persist) : true;
    clearTimeout(state.clipStopTimer);
    state.playRequestSeq += 1;

    // Capture the most accurate media clock before pausing
    if (
      !state.isDemo &&
      state.objectUrl &&
      el.videoPlayer &&
      el.videoPlayer.readyState >= 1 &&
      state.pendingResumeTime === null &&
      Number.isFinite(el.videoPlayer.currentTime) &&
      (state.isPlaying || el.videoPlayer.currentTime > 0.05)
    ) {
      state.currentTime = el.videoPlayer.currentTime;
    }

    state.isPlaying = false;
    el.playPauseBtn.textContent = "▶ 播放";
    cancelSpeech();

    const nativeAudio = getNativeAndroidAudio();
    if (nativeAudio && typeof nativeAudio.pauseAsset === "function") {
      nativeAudio.pauseAsset().catch(() => {});
    }
    if (!state.isDemo && state.objectUrl) {
      el.videoPlayer.pause();
    }
    if (el.demoAudio) {
      el.demoAudio.pause();
    }
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    drawDemoCanvas();
    if (shouldPersist) {
      persistActiveCourseProgress(true);
      syncNativeMediaSession();
    }
  }

  function togglePlayback() {
    if (state.isPlaying) pausePlayback();
    else startPlayback();
  }

  function seekTo(timeSec, { autoplay = true, wordIndex = null, toast = "" } = {}) {
    clearTimeout(state.clipStopTimer);
    state.pendingResumeTime = null;
    const clamped = Math.max(0, Math.min(state.duration, timeSec));
    state.currentTime = clamped;

    if (!state.isDemo && state.objectUrl) {
      try {
        el.videoPlayer.currentTime = clamped;
      } catch {
        // Ignore seek before metadata ready
      }
      if (shouldUseNativeVideoAudio()) {
        const nativeAudio = getNativeAndroidAudio();
        if (nativeAudio && typeof nativeAudio.seekAsset === "function") {
          nativeAudio.seekAsset({ positionMs: Math.round(clamped * 1000) }).catch(() => {});
        }
      }
    } else if (state.isDemo && state.demoAudioUrl) {
      const nativeAudio = getNativeAndroidAudio();
      if (nativeAudio && typeof nativeAudio.seekAsset === "function") {
        nativeAudio.seekAsset({ positionMs: Math.round(clamped * 1000) }).catch(() => {});
      } else if (el.demoAudio && el.demoAudio.src) {
        try {
          el.demoAudio.currentTime = clamped;
        } catch {
          // Ignore seek errors before metadata loads
        }
      }
    }

    syncUiToTime(clamped, true);
    persistActiveCourseProgress(true);
    sendNativePlaybackHeartbeat(true);

    if (toast) showToast(toast);

    if (autoplay) {
      state.lastSpokenCueId = -1;
      startPlayback(wordIndex);
    } else {
      cancelSpeech();
      drawDemoCanvas();
      syncNativeMediaSession();
    }
  }

  function seekToCue(cueIndex, autoplay = true) {
    if (cueIndex < 0 || cueIndex >= state.cues.length) return;
    const cue = state.cues[cueIndex];
    seekTo(cue.start, {
      autoplay,
      wordIndex: 0,
      toast: `跳转至第 ${cueIndex + 1} 句 · ${Core.formatTime(cue.start, true)}`
    });
  }

  function seekToWord(cueIndex, wordIndex) {
    const cue = state.cues[cueIndex];
    if (!cue || !cue.words || !cue.words[wordIndex]) return;
    const wordObj = cue.words[wordIndex];

    // Pre-roll 120ms (clamped to cue start) so consonant attack isn't clipped
    const seekTime = Math.max(cue.start, wordObj.start - 0.12);
    const dictHit = Core.lookupLexicon(wordObj.clean, state.customNotes, state.onlineDictCache);
    const lookupKey = dictHit ? dictHit.lemma : wordObj.clean;
    state.selectedWordKey = lookupKey;
    const isMastered = Boolean(lookupKey && (state.knownWords.has(lookupKey) || state.knownWords.has(wordObj.clean)));

    // Ensure clicked non-mastered word is inspectable in sidebar if not already in vocabList
    if (!isMastered && wordObj.clean && !state.vocabList.some((v) => v.key === lookupKey)) {
      state.vocabList.unshift({
        key: lookupKey,
        word: lookupKey,
        surface: wordObj.text.replace(/^[^a-zA-Z]+|[^a-zA-Z'-]+$/g, ""),
        ipa: dictHit ? dictHit.ipa : "",
        pos: dictHit ? dictHit.pos : "word",
        meaning: dictHit ? dictHit.meaning : "",
        tag: dictHit ? (dictHit.tag || "") : "",
        source: dictHit ? (dictHit.source || "") : "",
        inDict: Boolean(dictHit && dictHit.meaning),
        occurrences: [{
          cueId: cueIndex,
          wordIndex,
          surface: wordObj.text,
          time: wordObj.start,
          enSentence: cue.en,
          zhSentence: cue.zh
        }],
        cueIds: [cueIndex],
        firstTime: wordObj.start
      });
    }

    const displaySurface = wordObj.text.replace(/[.,!?;:]+$/, "");
    seekTo(seekTime, {
      autoplay: true,
      wordIndex,
      toast: isMastered
        ? `定位熟词 "${displaySurface}" · ${Core.formatTime(wordObj.start, true)}`
        : `定位单词 "${displaySurface}" · ${Core.formatTime(wordObj.start, true)}`
    });

    if (!isMastered) {
      renderVocabSidebar(lookupKey);
      // Automatically fetch online definition if local 30k dict + cache missed
      if (lookupKey && (!dictHit || !dictHit.meaning)) {
        lookupWordOnline(lookupKey, { silent: true, focusAfter: true });
      }
    }
  }

  // Demo Animation Loop (native Android MediaPlayer / HTML5 <audio> / timer fallback)
  function runDemoLoop(mode = "timer") {
    if (state.rafId) cancelAnimationFrame(state.rafId);

    const tick = (now) => {
      if (!state.isPlaying || !state.isDemo) return;
      const prevCueIdx = state.activeCueIndex;
      const activeCue = state.cues[prevCueIdx];

      if (mode === "native") {
        const nativeAudio = getNativeAndroidAudio();
        const dt = Math.min(0.1, (now - state.lastFrameTs) / 1000) * state.playbackRate;
        state.lastFrameTs = now;
        let nextTime = state.currentTime + dt;

        // Periodically resync clock to native Android MediaPlayer position
        if (nativeAudio && now - state.nativePollTs > 140) {
          state.nativePollTs = now;
          nativeAudio
            .getAssetStatus()
            .then((st) => {
              if (!state.isPlaying || !state.isDemo || state.demoClockMode !== "native") return;
              if (st && st.ready) {
                const posSec = st.positionMs / 1000;
                if (!st.playing && posSec >= state.duration - 0.35) {
                  state.currentTime = state.duration;
                  syncUiToTime(state.duration, false);
                  pausePlayback();
                  return;
                }
                if (st.playing && Math.abs(posSec - state.currentTime) > 0.16) {
                  state.currentTime = posSec;
                }
              }
            })
            .catch(() => {});
        }

        if (activeCue && nextTime >= activeCue.end - 0.03) {
          if (state.loopCue) {
            state.currentTime = activeCue.start;
            if (nativeAudio) {
              nativeAudio.seekAsset({ positionMs: Math.round(activeCue.start * 1000) }).catch(() => {});
            }
            syncUiToTime(state.currentTime, false);
            drawDemoCanvas();
            state.rafId = requestAnimationFrame(tick);
            return;
          }
          if (state.autoPause) {
            state.currentTime = activeCue.end;
            syncUiToTime(state.currentTime, false);
            pausePlayback();
            showToast("句末已自动暂停 · 按 Space 继续");
            return;
          }
        }

        if (nextTime >= state.duration) {
          state.currentTime = state.duration;
          syncUiToTime(state.duration, false);
          pausePlayback();
          return;
        }

        state.currentTime = nextTime;
        syncUiToTime(nextTime, false);
        drawDemoCanvas();
        state.rafId = requestAnimationFrame(tick);
        return;
      }

      const audioActive = mode === "audio" && state.demoAudioUrl && el.demoAudio && !el.demoAudio.paused;
      if (audioActive) {
        const t = el.demoAudio.currentTime;
        if (activeCue && t >= activeCue.end - 0.03) {
          if (state.loopCue) {
            el.demoAudio.currentTime = activeCue.start;
            state.currentTime = activeCue.start;
            syncUiToTime(state.currentTime, false);
            drawDemoCanvas();
            state.rafId = requestAnimationFrame(tick);
            return;
          }
          if (state.autoPause) {
            state.currentTime = activeCue.end;
            syncUiToTime(state.currentTime, false);
            pausePlayback();
            showToast("句末已自动暂停 · 按 Space 继续");
            return;
          }
        }
        if (el.demoAudio.ended || t >= state.duration) {
          state.currentTime = state.duration;
          syncUiToTime(state.currentTime, false);
          pausePlayback();
          return;
        }
        state.currentTime = t;
        syncUiToTime(t, false);
        drawDemoCanvas();
        state.rafId = requestAnimationFrame(tick);
        return;
      }

      const dt = Math.min(0.1, (now - state.lastFrameTs) / 1000) * state.playbackRate;
      state.lastFrameTs = now;
      const nextTime = state.currentTime + dt;

      if (activeCue && nextTime >= activeCue.end) {
        if (state.loopCue) {
          state.currentTime = activeCue.start;
          state.lastSpokenCueId = activeCue.id;
          speakDemoFromWord(activeCue, 0);
          syncUiToTime(state.currentTime, false);
          drawDemoCanvas();
          state.rafId = requestAnimationFrame(tick);
          return;
        }
        if (state.autoPause) {
          state.currentTime = activeCue.end;
          syncUiToTime(state.currentTime, false);
          pausePlayback();
          showToast("句末已自动暂停 · 按 Space 继续");
          return;
        }
      }

      if (nextTime >= state.duration) {
        state.currentTime = state.duration;
        syncUiToTime(state.currentTime, false);
        pausePlayback();
        return;
      }

      state.currentTime = nextTime;
      syncUiToTime(state.currentTime, false);

      // Speak new demo cue automatically on sentence boundary in timer fallback mode
      const currentCue = state.cues[state.activeCueIndex];
      if (currentCue && currentCue.id !== state.lastSpokenCueId) {
        state.lastSpokenCueId = currentCue.id;
        speakDemoFromWord(currentCue, 0);
      }

      drawDemoCanvas();
      state.rafId = requestAnimationFrame(tick);
    };

    state.rafId = requestAnimationFrame(tick);
  }

  // Real <video> Time Update Handler
  function handleVideoTimeUpdate() {
    if (state.isDemo) return;
    const t = el.videoPlayer.currentTime;

    // While waiting for a restored course timestamp to seek on Android WebView, ignore stale 0s timeupdate events
    if (state.pendingResumeTime !== null && state.pendingResumeTime > 0.4) {
      if (Math.abs(t - state.pendingResumeTime) <= 1.2) {
        state.pendingResumeTime = null;
      } else {
        if (el.videoPlayer.readyState >= 1) {
          flushPendingResumeSeek();
        }
        return;
      }
    }

    const prevCue = state.cues[state.activeCueIndex];
    const useNativeAudio = shouldUseNativeVideoAudio();
    const nativeAudio = useNativeAudio ? getNativeAndroidAudio() : null;

    if (prevCue && state.isPlaying && t >= prevCue.end - 0.04) {
      if (state.loopCue) {
        el.videoPlayer.currentTime = prevCue.start;
        state.currentTime = prevCue.start;
        if (nativeAudio && typeof nativeAudio.seekAsset === "function") {
          nativeAudio.seekAsset({ positionMs: Math.round(prevCue.start * 1000) }).catch(() => {});
        }
        syncUiToTime(state.currentTime, false);
        return;
      }
      if (state.autoPause) {
        pausePlayback();
        showToast("句末已自动暂停 · 按 Space 继续");
        return;
      }
    }

    // Periodically keep muted <video> tightly lip-synced to Android native MediaPlayer clock
    if (useNativeAudio && state.isPlaying && nativeAudio && typeof nativeAudio.getAssetStatus === "function") {
      const now = performance.now();
      if (now - state.nativeVideoSyncTs > 320) {
        state.nativeVideoSyncTs = now;
        nativeAudio
          .getAssetStatus()
          .then((st) => {
            if (!state.isPlaying || !shouldUseNativeVideoAudio()) return;
            if (st && st.lastError) {
              state.androidAudioMode = "webview";
              syncAndroidAudioButtons();
              el.videoPlayer.muted = false;
              el.videoPlayer.volume = 1;
              showToast(`原生音频异常，已切换网页原声：${st.lastError}`, 4200);
              return;
            }
            if (st && st.ready && st.playing) {
              const nativeSec = st.positionMs / 1000;
              if (Math.abs(nativeSec - el.videoPlayer.currentTime) > 0.28) {
                el.videoPlayer.currentTime = nativeSec;
              }
            }
          })
          .catch(() => {});
      }
    }

    state.currentTime = t;
    syncUiToTime(t, false);
    if (state.isPlaying) {
      sendNativePlaybackHeartbeat(false);
    }
  }

  // Sync Active Cue, Active Word, Overlay, Timeline & Contextual Vocab
  function syncUiToTime(timeSec, forceScroll = false) {
    // Update timecode & progress bar
    const pct = state.duration > 0 ? (timeSec / state.duration) * 100 : 0;
    el.timelineProgress.style.width = `${pct}%`;
    el.timelineThumb.style.left = `${pct}%`;
    el.timecode.textContent = `${Core.formatTime(timeSec, true)} / ${Core.formatTime(state.duration, true)}`;

    // Find active cue
    let foundCueIdx = -1;
    for (let i = 0; i < state.cues.length; i++) {
      if (timeSec >= state.cues[i].start && timeSec < state.cues[i].end) {
        foundCueIdx = i;
        break;
      }
    }
    if (foundCueIdx === -1 && state.cues.length) {
      // Keep last passed cue or first cue
      for (let i = state.cues.length - 1; i >= 0; i--) {
        if (timeSec >= state.cues[i].start) {
          foundCueIdx = i;
          break;
        }
      }
      if (foundCueIdx === -1) foundCueIdx = 0;
    }

    const cueChanged = foundCueIdx !== state.activeCueIndex;
    state.activeCueIndex = foundCueIdx;

    // Update loop band on timeline
    const activeCue = state.cues[foundCueIdx];
    if (activeCue && state.loopCue && state.duration > 0) {
      el.timelineLoopBand.classList.add("active");
      el.timelineLoopBand.style.left = `${(activeCue.start / state.duration) * 100}%`;
      el.timelineLoopBand.style.width = `${((activeCue.end - activeCue.start) / state.duration) * 100}%`;
    } else {
      el.timelineLoopBand.classList.remove("active");
    }

    // Find active word inside active cue
    let foundWordIdx = -1;
    if (activeCue && activeCue.words) {
      for (let i = 0; i < activeCue.words.length; i++) {
        if (timeSec >= activeCue.words[i].start && timeSec <= activeCue.words[i].end) {
          foundWordIdx = i;
          break;
        }
      }
    }
    const wordChanged = foundWordIdx !== state.activeWordIndex;
    state.activeWordIndex = foundWordIdx;

    if (cueChanged || forceScroll) {
      renderOverlaySubtitle();
      highlightActiveTranscriptRow(forceScroll || state.autoScroll);
      if (state.vocabTab === "context") {
        renderVocabSidebar();
      }
    } else if (wordChanged) {
      updateActiveWordHighlights();
    }
  }

  function renderTimelineMarkers() {
    el.timelineMarkers.innerHTML = "";
    if (!state.duration) return;
    state.cues.forEach((cue) => {
      const tick = document.createElement("div");
      tick.className = "timeline-tick";
      tick.style.left = `${(cue.start / state.duration) * 100}%`;
      el.timelineMarkers.appendChild(tick);
    });
  }

  function renderOverlaySubtitle() {
    const cue = state.cues[state.activeCueIndex];
    if (!cue || state.subMode === "none") {
      el.subtitleOverlay.classList.add("hidden");
      return;
    }
    el.subtitleOverlay.classList.remove("hidden");

    const showEn = (state.subMode === "both" || state.subMode === "en") && cue.en;
    const showZh = (state.subMode === "both" || state.subMode === "zh") && cue.zh;

    el.overlayEn.style.display = showEn ? "" : "none";
    el.overlayZh.style.display = showZh ? "" : "none";

    if (showEn) {
      el.overlayEn.innerHTML = "";
      (cue.words || []).forEach((w, idx) => {
        const span = document.createElement("span");
        span.className = "overlay-word";
        if (state.vocabKeySet.has(w.clean)) span.classList.add("is-vocab");
        if (idx === state.activeWordIndex) span.classList.add("is-active");
        span.dataset.wordIdx = String(idx);
        span.textContent = w.text;
        span.addEventListener("click", (e) => {
          e.stopPropagation();
          seekToWord(state.activeCueIndex, idx);
        });
        el.overlayEn.appendChild(span);
      });
    }

    if (showZh) {
      el.overlayZh.textContent = cue.zh;
    }
  }

  function renderTranscript() {
    el.cueCountBadge.textContent = `${state.cues.length} 句`;
    el.transcriptList.innerHTML = "";

    if (!state.cues.length) {
      el.transcriptList.innerHTML = `<div class="vocab-empty">当前未加载字幕。点击右上角“我的课程” → “+ 导入课程 / 字幕”上传 .srt 或 .vtt 文件。</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    state.cues.forEach((cue, cueIdx) => {
      const row = document.createElement("div");
      row.className = "cue-row";
      row.dataset.cueIdx = String(cueIdx);

      const meta = document.createElement("div");
      meta.className = "cue-meta";

      const timeBtn = document.createElement("button");
      timeBtn.type = "button";
      timeBtn.className = "cue-time-btn";
      timeBtn.textContent = Core.formatTime(cue.start);
      timeBtn.title = "点击跳转并重播整句";
      timeBtn.addEventListener("click", () => seekToCue(cueIdx, true));
      meta.appendChild(timeBtn);

      if (cue.speaker) {
        const spk = document.createElement("span");
        spk.className = "cue-speaker";
        spk.textContent = cue.speaker;
        meta.appendChild(spk);
      }

      const body = document.createElement("div");
      body.className = "cue-body";

      if (cue.en) {
        const enDiv = document.createElement("div");
        enDiv.className = "cue-en";
        (cue.words || []).forEach((w, wIdx) => {
          const span = document.createElement("span");
          span.className = "word-token";
          if (state.vocabKeySet.has(w.clean)) span.classList.add("is-vocab");
          span.dataset.cueIdx = String(cueIdx);
          span.dataset.wordIdx = String(wIdx);
          span.textContent = w.text;
          span.title = `点击定位 "${w.text}" (${Core.formatTime(w.start, true)})`;
          span.addEventListener("click", (e) => {
            e.stopPropagation();
            seekToWord(cueIdx, wIdx);
          });
          enDiv.appendChild(span);
        });
        body.appendChild(enDiv);
      }

      if (cue.zh) {
        const zhDiv = document.createElement("div");
        zhDiv.className = "cue-zh";
        zhDiv.textContent = cue.zh;
        zhDiv.title = "点击整句回放";
        zhDiv.addEventListener("click", () => {
          if (state.blindList) row.classList.toggle("revealed");
          seekToCue(cueIdx, true);
        });
        body.appendChild(zhDiv);
      }

      row.appendChild(meta);
      row.appendChild(body);
      frag.appendChild(row);
    });

    el.transcriptList.appendChild(frag);
  }

  function scrollWithinContainer(container, target) {
    if (!container || !target) return;
    const cRect = container.getBoundingClientRect();
    const tRect = target.getBoundingClientRect();
    const targetTop = tRect.top - cRect.top + container.scrollTop;
    const targetBottom = targetTop + tRect.height;
    const viewTop = container.scrollTop;
    const viewBottom = viewTop + container.clientHeight;
    if (targetTop < viewTop || targetBottom > viewBottom) {
      const idealTop = targetTop - (container.clientHeight - tRect.height) / 2;
      container.scrollTo({ top: Math.max(0, idealTop), behavior: "smooth" });
    }
  }

  function highlightActiveTranscriptRow(shouldScroll) {
    const rows = el.transcriptList.querySelectorAll(".cue-row");
    rows.forEach((r) => {
      const idx = Number(r.dataset.cueIdx);
      r.classList.toggle("active", idx === state.activeCueIndex);
    });

    if (shouldScroll && state.activeCueIndex >= 0) {
      const activeRow = el.transcriptList.querySelector(`.cue-row[data-cue-idx="${state.activeCueIndex}"]`);
      if (activeRow) {
        scrollWithinContainer(el.transcriptList, activeRow);
      }
    }
    updateActiveWordHighlights();
  }

  function updateActiveWordHighlights() {
    el.overlayEn.querySelectorAll(".overlay-word").forEach((node) => {
      node.classList.toggle("is-active", Number(node.dataset.wordIdx) === state.activeWordIndex);
    });

    el.transcriptList.querySelectorAll(".word-token.is-spoken").forEach((n) => {
      n.classList.remove("is-spoken");
    });

    if (state.activeCueIndex >= 0 && state.activeWordIndex >= 0) {
      const activeToken = el.transcriptList.querySelector(
        `.word-token[data-cue-idx="${state.activeCueIndex}"][data-word-idx="${state.activeWordIndex}"]`
      );
      if (activeToken) activeToken.classList.add("is-spoken");
    }
  }

  function buildStandaloneWordItem(wordKey) {
    const inCurrent = state.vocabList.find((v) => v.key === wordKey);
    if (inCurrent) return inCurrent;
    const hit = Core.lookupLexicon(wordKey, state.customNotes, state.onlineDictCache);
    return {
      key: wordKey,
      word: wordKey,
      surface: wordKey,
      ipa: hit ? hit.ipa : "",
      pos: hit ? hit.pos : "",
      meaning: hit ? hit.meaning : "",
      tag: hit ? (hit.tag || "") : "",
      source: hit ? (hit.source || "") : "",
      inDict: Boolean(hit && hit.meaning),
      occurrences: [],
      cueIds: [],
      firstTime: 0
    };
  }

  function formatExamTagBadge(tagStr) {
    if (!tagStr) return "";
    const labels = {
      gre: "GRE",
      toefl: "TOEFL",
      ielts: "IELTS",
      cet6: "六级",
      ky: "考研",
      cet4: "四级",
      gk: "高考",
      zk: "中考"
    };
    const parts = tagStr.split(/\s+/).filter(Boolean);
    const ordered = ["gre", "ielts", "toefl", "cet6", "ky", "cet4", "gk", "zk"];
    const picked = [];
    for (const k of ordered) {
      if (parts.includes(k)) {
        picked.push(labels[k]);
        if (picked.length >= 2) break;
      }
    }
    return picked.map((t) => `<span class="vocab-tag-pill">${escapeHtml(t)}</span>`).join("");
  }

  function markWordAsKnown(wordKey, displayWord) {
    state.knownWords.add(wordKey);
    state.savedWords.delete(wordKey);
    persistUserData();
    recordWordSyncState(wordKey, "known");
    updateSyncStatusUi();
    rebuildVocabulary({ updateUnderlines: true });
    showToast(`已将 "${displayWord || wordKey}" 加入熟词本，后续不再展示`);
  }

  function removeWordFromKnown(wordKey, displayWord, { moveToSaved = false } = {}) {
    state.knownWords.delete(wordKey);
    if (moveToSaved) {
      state.savedWords.add(wordKey);
    }
    persistUserData();
    recordWordSyncState(wordKey, moveToSaved ? "saved" : "none");
    updateSyncStatusUi();
    rebuildVocabulary({ updateUnderlines: true });
    showToast(
      moveToSaved
        ? `已将 "${displayWord || wordKey}" 移至生词本`
        : `已将 "${displayWord || wordKey}" 移出熟词本`
    );
  }

  // Contextual Vocabulary Sidebar Rendering
  function renderVocabSidebar(focusKey = null) {
    const q = state.vocabQuery.trim().toLowerCase();
    let list = [];

    if (state.vocabTab === "saved") {
      list = Array.from(state.savedWords)
        .filter((k) => !state.knownWords.has(k))
        .map((k) => buildStandaloneWordItem(k));
    } else if (state.vocabTab === "known") {
      list = Array.from(state.knownWords)
        .sort()
        .map((k) => buildStandaloneWordItem(k));
    } else {
      list = state.vocabList.filter((item) => !state.knownWords.has(item.key));
    }

    if (q) {
      list = list.filter(
        (item) =>
          item.word.toLowerCase().includes(q) ||
          (item.meaning && item.meaning.toLowerCase().includes(q)) ||
          item.occurrences.some((o) => o.surface.toLowerCase().includes(q))
      );
    }

    el.vocabCountBadge.textContent = String(list.length);
    const mobileBadge = document.getElementById("mobileVocabBadge");
    if (mobileBadge) {
      const activeTotal = state.vocabList.filter((i) => !state.knownWords.has(i.key)).length;
      mobileBadge.textContent = String(activeTotal);
    }
    el.vocabScroll.innerHTML = "";

    if (!list.length) {
      let emptyMsg = "未找到匹配的生词，也可以点击左侧台本中的任意单词立即查词定位。";
      if (state.vocabTab === "saved") {
        emptyMsg = "生词本还是空的。点击任意词卡上的“☆ 收藏”即可加入（跨课程永久保留）。";
      } else if (state.vocabTab === "known") {
        emptyMsg = "熟词本还是空的。点击任意词卡上的“✓ 熟词”，以后该词将不再额外展示。";
      }
      const emptyBox = document.createElement("div");
      emptyBox.className = "vocab-empty";
      emptyBox.textContent = emptyMsg;
      el.vocabScroll.appendChild(emptyBox);

      // If user typed an English word in search box, allow instant 1-click online lookup!
      const cleanQuery = Core.normalizeWord(q);
      if (cleanQuery && /^[a-z][a-z'-]{1,36}$/i.test(cleanQuery)) {
        const isPending = state.onlineLookupPending.has(cleanQuery);
        const lookupBtn = document.createElement("button");
        lookupBtn.type = "button";
        lookupBtn.className = "btn btn-primary";
        lookupBtn.style.width = "100%";
        lookupBtn.style.marginTop = "8px";
        lookupBtn.disabled = isPending;
        lookupBtn.textContent = isPending ? `🔍 正在联网查询 “${cleanQuery}”…` : `🌐 联网查询 “${cleanQuery}”`;
        lookupBtn.addEventListener("click", async () => {
          const hit = Core.lookupLexicon(cleanQuery, state.customNotes, state.onlineDictCache);
          if (hit && hit.meaning) {
            if (!state.vocabList.some((v) => v.key === hit.lemma)) {
              state.vocabList.unshift({
                key: hit.lemma,
                word: hit.lemma,
                surface: cleanQuery,
                ipa: hit.ipa || "",
                pos: hit.pos || "",
                meaning: hit.meaning,
                tag: hit.tag || "",
                source: hit.source || "",
                inDict: true,
                occurrences: [],
                cueIds: [],
                firstTime: state.currentTime || 0
              });
            }
            if (state.vocabTab === "saved" || state.vocabTab === "known") {
              state.vocabTab = "all";
              el.vocabTabs.querySelectorAll(".vocab-tab").forEach((t) =>
                t.classList.toggle("active", t.dataset.vocabTab === "all")
              );
            }
            renderVocabSidebar(hit.lemma);
            return;
          }
          if (state.vocabTab === "saved" || state.vocabTab === "known") {
            state.vocabTab = "all";
            el.vocabTabs.querySelectorAll(".vocab-tab").forEach((t) =>
              t.classList.toggle("active", t.dataset.vocabTab === "all")
            );
          }
          await lookupWordOnline(cleanQuery, { silent: false, focusAfter: true });
        });
        el.vocabScroll.appendChild(lookupBtn);
      }
      return;
    }

    const activeCueIdx = state.activeCueIndex;
    const isKnownTab = state.vocabTab === "known";
    const limit = state.vocabRenderLimit || 120;

    const appendMoreButton = (remaining) => {
      if (remaining <= 0) return;
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "btn";
      moreBtn.style.width = "100%";
      moreBtn.textContent = `展开更多词汇（剩余 ${remaining} 词）`;
      moreBtn.addEventListener("click", () => {
        state.vocabRenderLimit += 120;
        renderVocabSidebar(focusKey);
      });
      el.vocabScroll.appendChild(moreBtn);
    };

    if (state.vocabTab === "context") {
      const currentCueItems = list.filter((item) => item.cueIds.includes(activeCueIdx));
      const nearbyItems = list.filter((item) => !item.cueIds.includes(activeCueIdx));

      if (currentCueItems.length) {
        const label = document.createElement("div");
        label.className = "vocab-section-label";
        label.innerHTML = `<span>当前句语境 · 第 ${activeCueIdx + 1} 句</span><span>${currentCueItems.length} 词</span>`;
        el.vocabScroll.appendChild(label);
        currentCueItems.forEach((item) => {
          el.vocabScroll.appendChild(createVocabCard(item, true, focusKey === item.key, false));
        });
      }

      if (nearbyItems.length) {
        const label = document.createElement("div");
        label.className = "vocab-section-label";
        label.innerHTML = `<span>上下文词汇时间轴</span><span>${nearbyItems.length} 词</span>`;
        el.vocabScroll.appendChild(label);
        const visibleNearby = nearbyItems.slice(0, limit);
        visibleNearby.forEach((item) => {
          el.vocabScroll.appendChild(createVocabCard(item, false, focusKey === item.key, false));
        });
        appendMoreButton(nearbyItems.length - visibleNearby.length);
      }
    } else {
      const visibleList = list.slice(0, limit);
      visibleList.forEach((item) => {
        const isCurrent = item.cueIds.includes(activeCueIdx);
        el.vocabScroll.appendChild(createVocabCard(item, isCurrent, focusKey === item.key, isKnownTab));
      });
      appendMoreButton(list.length - visibleList.length);
    }

    if (focusKey) {
      const focused = el.vocabScroll.querySelector(`[data-vocab-key="${CSS.escape(focusKey)}"]`);
      if (focused) scrollWithinContainer(el.vocabScroll, focused);
    }
  }

  function escapeHtml(str) {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function createVocabCard(item, isCurrentContext, isFocused, isKnownMode = false) {
    const card = document.createElement("article");
    card.className = "vocab-card";
    card.dataset.vocabKey = item.key;
    if (isCurrentContext && !isKnownMode) card.classList.add("is-current-context");
    if (isFocused) card.classList.add("is-focused");

    const bestOcc =
      item.occurrences.find((o) => o.cueId === state.activeCueIndex) || item.occurrences[0] || null;
    const isStarred = state.savedWords.has(item.key);
    const customNote = state.customNotes[item.key]?.meaning;
    const cachedOnline = state.onlineDictCache[item.key];
    const displayMeaning = customNote || item.meaning || cachedOnline?.meaning || "";
    const displayIpa = item.ipa || cachedOnline?.ipa || "";
    const displayPos = item.pos || cachedOnline?.pos || "";
    const onlineSource = !customNote && (item.source || cachedOnline?.source || "");
    const isLookingUpOnline = state.onlineLookupPending.has(item.key);
    const examBadgesHtml = formatExamTagBadge(item.tag);

    // Top line
    const top = document.createElement("div");
    top.className = "vocab-card-top";
    top.innerHTML = `
      <div>
        <div class="vocab-word-line">
          <span class="vocab-word">${escapeHtml(item.word)}</span>
          ${displayPos ? `<span class="vocab-pos">${escapeHtml(displayPos)}</span>` : ""}
          ${examBadgesHtml}
          ${onlineSource ? `<span class="vocab-source-pill">${escapeHtml(onlineSource)}</span>` : ""}
        </div>
        ${displayIpa ? `<div class="vocab-ipa">${escapeHtml(displayIpa)}</div>` : ""}
      </div>
      ${
        bestOcc
          ? `<button class="chip-btn" type="button" data-action="jump" title="跳转至该词出现的画面">▶ ${Core.formatTime(bestOcc.time)}</button>`
          : `<span style="font-size:11px;color:var(--text-muted);">${isKnownMode ? "已掌握" : "跨课程生词"}</span>`
      }
    `;

    // Meaning / editable custom note
    const meaningEl = document.createElement("div");
    meaningEl.className = `vocab-meaning${displayMeaning ? "" : " empty"}`;
    meaningEl.textContent =
      displayMeaning ||
      (isLookingUpOnline ? "🔍 正在联网查询在线词典…" : "本地词库暂未收录，可点下方「🌐 查词」或点击此处添加笔记…");
    meaningEl.title = "点击编辑或补充中文释义";
    meaningEl.style.cursor = "text";
    meaningEl.addEventListener("click", () => {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "vocab-note-input";
      input.value = displayMeaning || "";
      input.placeholder = "输入中文释义或助记笔记，按回车保存";
      meaningEl.replaceWith(input);
      input.focus();

      const commit = () => {
        const val = input.value.trim();
        if (val) {
          state.customNotes[item.key] = { ...(state.customNotes[item.key] || {}), meaning: val };
          item.meaning = val;
        } else {
          delete state.customNotes[item.key];
        }
        persistUserData();
        recordNoteSyncTs(item.key);
        renderVocabSidebar();
      };

      input.addEventListener("blur", commit);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") input.blur();
        if (e.key === "Escape") renderVocabSidebar();
      });
    });

    // Context snippet (only when word appears in current video)
    let snippet = null;
    if (bestOcc && bestOcc.enSentence) {
      snippet = document.createElement("div");
      snippet.className = "vocab-snippet";
      const safeSentence = escapeHtml(bestOcc.enSentence);
      const safeSurface = (bestOcc.surface || item.word).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(`\\b(${safeSurface})\\b`, "i");
      snippet.innerHTML = safeSentence.replace(regex, "<mark>$1</mark>");
    }

    // Footer actions
    const actions = document.createElement("div");
    actions.className = "vocab-card-actions";
    const onlineBtnHtml = !displayMeaning
      ? `<button class="chip-btn online-btn" type="button" data-action="online-lookup" ${isLookingUpOnline ? "disabled" : ""} title="联网查询有道/在线词库并永久缓存">${isLookingUpOnline ? "🔍 查询中…" : "🌐 联网查词"}</button>`
      : "";

    if (isKnownMode) {
      actions.innerHTML = `
        <div class="controls-group" style="gap:5px;">
          <button class="chip-btn" type="button" data-action="speak" title="朗读该词发音">🔊 发音</button>
          ${onlineBtnHtml}
        </div>
        <div class="controls-group" style="gap:5px;">
          <button class="chip-btn" type="button" data-action="move-saved" title="移回生词本重点复习">☆ 转生词本</button>
          <button class="chip-btn restore-btn" type="button" data-action="unknow" title="移出熟词本，恢复在字幕和语境中展示">↩ 移出熟词</button>
        </div>
      `;
    } else {
      actions.innerHTML = `
        <div class="controls-group" style="gap:5px;">
          <button class="chip-btn" type="button" data-action="speak" title="朗读该词发音">🔊 发音</button>
          ${onlineBtnHtml}
          ${bestOcc && !onlineBtnHtml ? `<span style="font-size:11px;color:var(--text-muted);">出现 ${item.occurrences.length} 次</span>` : ""}
        </div>
        <div class="controls-group" style="gap:5px;">
          <button class="chip-btn known-btn" type="button" data-action="know" title="标为已掌握熟词，后续不再额外展示">✓ 熟词</button>
          <button class="chip-btn ${isStarred ? "starred" : ""}" type="button" data-action="star">
            ${isStarred ? "★ 生词本" : "☆ 收藏"}
          </button>
        </div>
      `;
    }

    const jumpBtn = top.querySelector('[data-action="jump"]');
    if (jumpBtn && bestOcc) {
      jumpBtn.addEventListener("click", () => {
        seekToWord(bestOcc.cueId, bestOcc.wordIndex);
      });
    }

    actions.querySelector('[data-action="speak"]').addEventListener("click", () => {
      speakText(item.word, 0.92, { isUserAction: true, fallbackOcc: bestOcc });
    });

    const onlineLookupBtn = actions.querySelector('[data-action="online-lookup"]');
    if (onlineLookupBtn) {
      onlineLookupBtn.addEventListener("click", () => {
        lookupWordOnline(item.key, { silent: false, focusAfter: true });
      });
    }

    const knowBtn = actions.querySelector('[data-action="know"]');
    if (knowBtn) {
      knowBtn.addEventListener("click", () => {
        markWordAsKnown(item.key, item.word);
      });
    }

    const unknowBtn = actions.querySelector('[data-action="unknow"]');
    if (unknowBtn) {
      unknowBtn.addEventListener("click", () => {
        removeWordFromKnown(item.key, item.word, { moveToSaved: false });
      });
    }

    const moveSavedBtn = actions.querySelector('[data-action="move-saved"]');
    if (moveSavedBtn) {
      moveSavedBtn.addEventListener("click", () => {
        removeWordFromKnown(item.key, item.word, { moveToSaved: true });
      });
    }

    const starBtn = actions.querySelector('[data-action="star"]');
    if (starBtn) {
      starBtn.addEventListener("click", () => {
        const nowStarred = !state.savedWords.has(item.key);
        if (nowStarred) {
          state.savedWords.add(item.key);
          state.knownWords.delete(item.key);
        } else {
          state.savedWords.delete(item.key);
        }
        persistUserData();
        recordWordSyncState(item.key, nowStarred ? "saved" : "none");
        updateSyncStatusUi();
        renderVocabSidebar();
      });
    }

    card.appendChild(top);
    card.appendChild(meaningEl);
    if (snippet) card.appendChild(snippet);
    card.appendChild(actions);
    return card;
  }

  // Interactive Studio Interview Canvas Renderer (Built-in Demo Mode)
  function drawDemoCanvas() {
    if (!state.isDemo) return;
    const canvas = el.demoCanvas;
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    const cue = state.cues[state.activeCueIndex] || { speaker: "Maya", role: "Host", en: "", zh: "" };
    const isMaya = cue.speaker === "Maya";

    // Studio dark background with warm spotlight gradient
    const bgGrad = ctx.createLinearGradient(0, 0, w, h);
    bgGrad.addColorStop(0, "#14171d");
    bgGrad.addColorStop(0.55, "#1b2029");
    bgGrad.addColorStop(1, "#12151a");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle studio spotlight behind active speaker
    const spotX = isMaya ? w * 0.29 : w * 0.71;
    const spot = ctx.createRadialGradient(spotX, h * 0.42, 20, spotX, h * 0.42, 290);
    spot.addColorStop(0, isMaya ? "rgba(74, 144, 226, 0.22)" : "rgba(235, 168, 52, 0.22)");
    spot.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = spot;
    ctx.fillRect(0, 0, w, h);

    // Top studio header bar inside video
    ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
    ctx.fillRect(28, 24, 210, 30);
    ctx.fillStyle = state.isPlaying ? "#ef5350" : "#788296";
    ctx.beginPath();
    ctx.arc(44, 39, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(244, 242, 236, 0.88)";
    ctx.font = "600 12px Inter, sans-serif";
    ctx.fillText(state.isPlaying ? "ON AIR · STUDIO INTERVIEW" : "PAUSED · STUDIO INTERVIEW", 57, 43);

    // Timecode top-right
    ctx.fillStyle = "rgba(244, 242, 236, 0.65)";
    ctx.font = "500 13px monospace";
    ctx.textAlign = "right";
    ctx.fillText(`REC ${Core.formatTime(state.currentTime, true)}`, w - 32, 43);
    ctx.textAlign = "left";

    // Draw two speaker silhouettes / portraits in studio cards
    drawSpeakerCard(ctx, w * 0.29, h * 0.42, "Maya", "Host · Podcast", isMaya, "#5ca4f6");
    drawSpeakerCard(ctx, w * 0.71, h * 0.42, "Daniel", "Guest · Linguist", !isMaya, "#f0b44c");

    // Live audio waveform bars between speakers
    const barCount = 19;
    const centerX = w * 0.5;
    const centerY = h * 0.42;
    for (let i = 0; i < barCount; i++) {
      const offset = (i - (barCount - 1) / 2) * 8;
      const phase = state.currentTime * 11 + i * 0.65;
      const amp = state.isPlaying
        ? 8 + Math.abs(Math.sin(phase) * Math.cos(phase * 0.45)) * 34
        : 6 + Math.abs(Math.sin(i * 0.7)) * 6;
      ctx.fillStyle = isMaya ? "rgba(92, 164, 246, 0.85)" : "rgba(240, 180, 76, 0.85)";
      ctx.beginPath();
      ctx.roundRect(centerX + offset - 2, centerY - amp / 2, 4, amp, 2);
      ctx.fill();
    }

    // Optional simulated hardcoded burned-in subtitles (for testing Mask Bar!)
    if (state.demoHardSub && cue.en) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.62)";
      ctx.fillRect(60, h - 102, w - 120, 76);
      ctx.fillStyle = "#ffffff";
      ctx.font = "600 19px Inter, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(cue.en.slice(0, 78) + (cue.en.length > 78 ? "…" : ""), w / 2, h - 68);
      ctx.fillStyle = "#ffd97d";
      ctx.font = "500 16px PingFang SC, Microsoft YaHei, sans-serif";
      ctx.fillText(cue.zh || "", w / 2, h - 38);
      ctx.textAlign = "left";
    }
  }

  function drawSpeakerCard(ctx, cx, cy, name, subtitle, isActive, color) {
    ctx.save();
    // Outer ring
    ctx.beginPath();
    ctx.arc(cx, cy - 16, 56, 0, Math.PI * 2);
    ctx.fillStyle = isActive ? "rgba(255, 255, 255, 0.08)" : "rgba(255, 255, 255, 0.03)";
    ctx.fill();
    ctx.lineWidth = isActive ? 2.5 : 1;
    ctx.strokeStyle = isActive ? color : "rgba(255, 255, 255, 0.14)";
    ctx.stroke();

    // Stylized minimalist head & shoulders
    ctx.fillStyle = isActive ? "rgba(246, 244, 238, 0.9)" : "rgba(246, 244, 238, 0.42)";
    ctx.beginPath();
    ctx.arc(cx, cy - 28, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy + 16, 29, Math.PI, Math.PI * 2);
    ctx.fill();

    // Name & role
    ctx.textAlign = "center";
    ctx.fillStyle = isActive ? "#ffffff" : "rgba(255, 255, 255, 0.5)";
    ctx.font = "600 16px Inter, sans-serif";
    ctx.fillText(name, cx, cy + 68);
    ctx.fillStyle = isActive ? color : "rgba(255, 255, 255, 0.34)";
    ctx.font = "500 12px Inter, sans-serif";
    ctx.fillText(isActive ? `${subtitle} · Speaking` : subtitle, cx, cy + 88);
    ctx.restore();
  }

  // Draggable & Resizable Mask Bar Controller
  function initMaskBarInteractions() {
    let mode = null; // "drag" | "resize"
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;
    let origWidth = 0;
    let origHeight = 0;

    const onPointerDown = (e, interactionMode) => {
      if (e.target.closest("button")) return;
      e.preventDefault();
      mode = interactionMode;
      const stageRect = el.videoStage.getBoundingClientRect();
      const barRect = el.maskBar.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origLeft = barRect.left - stageRect.left;
      origTop = barRect.top - stageRect.top;
      origWidth = barRect.width;
      origHeight = barRect.height;

      // Switch from bottom-anchored to explicit top/left px coordinates
      el.maskBar.style.bottom = "auto";
      el.maskBar.style.left = `${origLeft}px`;
      el.maskBar.style.top = `${origTop}px`;
      el.maskBar.style.width = `${origWidth}px`;
      el.maskBar.style.height = `${origHeight}px`;

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
    };

    const onPointerMove = (e) => {
      if (!mode) return;
      const stageRect = el.videoStage.getBoundingClientRect();
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      if (mode === "drag") {
        const nextLeft = Math.max(0, Math.min(stageRect.width - origWidth, origLeft + dx));
        const nextTop = Math.max(0, Math.min(stageRect.height - origHeight, origTop + dy));
        el.maskBar.style.left = `${nextLeft}px`;
        el.maskBar.style.top = `${nextTop}px`;
      } else if (mode === "resize") {
        const nextW = Math.max(180, Math.min(stageRect.width - origLeft, origWidth + dx));
        const nextH = Math.max(44, Math.min(stageRect.height - origTop, origHeight + dy));
        el.maskBar.style.width = `${nextW}px`;
        el.maskBar.style.height = `${nextH}px`;
      }
    };

    const onPointerUp = () => {
      mode = null;
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };

    el.maskBar.addEventListener("pointerdown", (e) => {
      if (e.target === el.maskResizeHandle) return;
      onPointerDown(e, "drag");
    });

    el.maskResizeHandle.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      onPointerDown(e, "resize");
    });

    // Style buttons inside mask bar
    el.maskBar.querySelectorAll("[data-mask-style]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.maskStyle = btn.dataset.maskStyle;
        el.maskBar.dataset.style = state.maskStyle;
        el.maskBar.querySelectorAll("[data-mask-style]").forEach((b) => {
          b.classList.toggle("active", b === btn);
        });
      });
    });

    // Hold-to-peek
    const startPeek = () => el.maskBar.classList.add("peeking");
    const stopPeek = () => el.maskBar.classList.remove("peeking");
    el.maskPeekBtn.addEventListener("pointerdown", startPeek);
    el.maskPeekBtn.addEventListener("pointerup", stopPeek);
    el.maskPeekBtn.addEventListener("pointerleave", stopPeek);

    el.maskCloseBtn.addEventListener("click", () => toggleMaskBar(false));
  }

  function toggleMaskBar(force = null) {
    state.maskEnabled = force !== null ? force : !state.maskEnabled;
    el.maskBar.classList.toggle("hidden", !state.maskEnabled);
    el.maskToggleBtn.classList.toggle("active", state.maskEnabled);
    showToast(state.maskEnabled ? "已开启字幕遮罩条（可拖拽/缩放）" : "已关闭字幕遮罩条");
  }

  function setSubtitleMode(mode) {
    state.subMode = mode;
    el.subModeGroup.querySelectorAll("button").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.subMode === mode);
    });
    renderOverlaySubtitle();
  }

  // Timeline Scrubbing
  function initTimelineScrubbing() {
    let dragging = false;
    const seekFromEvent = (e) => {
      const rect = el.timelineWrap.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      seekTo(ratio * state.duration, { autoplay: state.isPlaying });
    };

    el.timelineWrap.addEventListener("pointerdown", (e) => {
      dragging = true;
      seekFromEvent(e);
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    const onMove = (e) => {
      if (dragging) seekFromEvent(e);
    };
    const onUp = () => {
      dragging = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }

  // Export Saved / Known Vocab as CSV
  function exportVocabCsv() {
    const isKnownExport = state.vocabTab === "known";
    let targetList = [];
    if (isKnownExport) {
      targetList = Array.from(state.knownWords)
        .sort()
        .map((k) => buildStandaloneWordItem(k));
    } else if (state.savedWords.size > 0) {
      targetList = Array.from(state.savedWords)
        .filter((k) => !state.knownWords.has(k))
        .map((k) => buildStandaloneWordItem(k));
    } else {
      targetList = state.vocabList.filter((v) => !state.knownWords.has(v.key));
    }

    if (!targetList.length) {
      showToast(isKnownExport ? "熟词本暂无可导出的词汇" : "暂无可导出的生词");
      return;
    }

    const header = ["Word", "IPA", "POS", "Meaning", "Timestamp", "Context Sentence"];
    const rows = targetList.map((v) => {
      const occ = v.occurrences[0] || { time: 0, enSentence: "" };
      const meaning = state.customNotes[v.key]?.meaning || v.meaning || "";
      const timeStr = v.occurrences.length ? Core.formatTime(occ.time) : "";
      return [v.word, v.ipa, v.pos, meaning, timeStr, occ.enSentence]
        .map((cell) => `"${String(cell || "").replace(/"/g, '""')}"`)
        .join(",");
    });

    const csv = "\uFEFF" + [header.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = isKnownExport ? "echoframe-known-words.csv" : "echoframe-vocabulary.csv";
    a.click();
    URL.revokeObjectURL(url);
    showToast(`已导出 ${targetList.length} 个${isKnownExport ? "熟词" : "生词"}为 CSV`);
  }

  // File Upload & Pasted SRT Handling
  async function applyLocalUploads() {
    const videoFile = el.videoFileInput.files[0];
    const subFile = el.subFileInput.files[0];
    const zhSubFile = el.zhSubFileInput.files[0];
    const pastedRaw = (el.pasteSubTextarea?.value || "").trim();

    if (!videoFile && !subFile && !pastedRaw) {
      showToast("请至少选择一个视频文件、字幕文件，或在下方粘贴 SRT 字幕文本");
      return;
    }

    let cues = state.cues;
    if (subFile) {
      const raw = await subFile.text();
      cues = Core.parseSubtitles(raw);
      if (zhSubFile) {
        const rawZh = await zhSubFile.text();
        const zhCues = Core.parseSubtitles(rawZh);
        cues = Core.mergeBilingualCues(cues, zhCues);
      }
    } else if (pastedRaw) {
      // Strip optional Markdown code fences (e.g. ```srt ... ```) if copied straight from an AI response
      const cleaned = pastedRaw.replace(/^```[a-zA-Z0-9_-]*\s*\n?/gm, "").replace(/\n?```\s*$/gm, "").trim();
      const parsed = Core.parseSubtitles(cleaned);
      if (!parsed.length) {
        showToast("粘贴内容未识别到有效 SRT 时间轴（需包含 00:00:00,000 --> 00:00:03,200）", 4000);
        return;
      }
      cues = parsed;
      if (zhSubFile) {
        const rawZh = await zhSubFile.text();
        const zhCues = Core.parseSubtitles(rawZh);
        cues = Core.mergeBilingualCues(cues, zhCues);
      }
    }

    const videoUrl = videoFile ? URL.createObjectURL(videoFile) : state.objectUrl;
    const nextIsDemo = videoFile ? false : (state.objectUrl ? false : state.isDemo);
    const nextDemoAudioUrl = nextIsDemo ? state.demoAudioUrl : null;
    const nextNativeAudioAsset = videoFile ? null : state.nativeAudioAsset;
    const title = videoFile
      ? videoFile.name
      : (state.objectUrl ? state.title : (subFile ? subFile.name : "粘贴双语字幕"));
    const nextDuration = !videoFile && state.objectUrl
      ? state.duration
      : (cues.length ? cues[cues.length - 1].end : 60);

    persistActiveCourseProgress(false);
    if (videoFile) {
      state.desktopVideoPath = null;
    }

    const activeCourse = state.courses.find((c) => c.id === state.activeCourseId);
    const updatingExistingCourse = !videoFile && Boolean(activeCourse);
    const nextSourceType = videoFile
      ? "idb-blob"
      : (updatingExistingCourse ? activeCourse.sourceType : (videoUrl ? "idb-blob" : "sub-only"));

    loadProject({
      title,
      isDemo: nextIsDemo,
      duration: nextDuration,
      cues,
      videoObjectUrl: videoUrl,
      demoAudioUrl: nextDemoAudioUrl,
      nativeAudioAsset: nextNativeAudioAsset,
      hasBurnedInSubs: updatingExistingCourse ? Boolean(activeCourse.hasBurnedInSubs) : false
    });

    registerOrUpdateCourse({
      id: updatingExistingCourse ? activeCourse.id : null,
      title,
      sourceType: nextSourceType,
      desktopVideoPath: updatingExistingCourse ? activeCourse.desktopVideoPath : null,
      videoBlob: videoFile || null,
      cues,
      duration: nextDuration,
      hasBurnedInSubs: updatingExistingCourse ? Boolean(activeCourse.hasBurnedInSubs) : false,
      currentTime: updatingExistingCourse ? (activeCourse.currentTime || 0) : 0
    });

    if (el.videoFileInput) el.videoFileInput.value = "";
    if (el.subFileInput) el.subFileInput.value = "";
    if (el.zhSubFileInput) el.zhSubFileInput.value = "";
    if (el.pasteSubTextarea) el.pasteSubTextarea.value = "";
    el.uploadModal.classList.add("hidden");
    showToast(`已保存为课程并加载：${title}（${cues.length} 句字幕）`);
  }

  // Event Binding
  function bindEvents() {
    el.playPauseBtn.addEventListener("click", togglePlayback);
    el.prevCueBtn.addEventListener("click", () => seekToCue(Math.max(0, state.activeCueIndex - 1), true));
    el.nextCueBtn.addEventListener("click", () =>
      seekToCue(Math.min(state.cues.length - 1, state.activeCueIndex + 1), true)
    );
    el.replayCueBtn.addEventListener("click", () => seekToCue(Math.max(0, state.activeCueIndex), true));

    el.loopCueBtn.addEventListener("click", () => {
      state.loopCue = !state.loopCue;
      el.loopCueBtn.classList.toggle("active", state.loopCue);
      syncUiToTime(state.currentTime, false);
      showToast(state.loopCue ? "已开启单句循环" : "已关闭单句循环");
    });

    el.autoPauseBtn.addEventListener("click", () => {
      state.autoPause = !state.autoPause;
      el.autoPauseBtn.classList.toggle("active", state.autoPause);
      showToast(state.autoPause ? "已开启句末自动暂停" : "已关闭句末自动暂停");
    });

    el.demoVoiceBtn.addEventListener("click", () => {
      state.demoVoiceEnabled = !state.demoVoiceEnabled;
      el.demoVoiceBtn.classList.toggle("active", state.demoVoiceEnabled);
      const nativeAudio = getNativeAndroidAudio();
      if (nativeAudio && typeof nativeAudio.setAssetMuted === "function") {
        nativeAudio.setAssetMuted({ muted: !state.demoVoiceEnabled }).catch(() => {});
      }
      if (state.demoAudioUrl && el.demoAudio) {
        el.demoAudio.muted = !state.demoVoiceEnabled;
      }
      if (!state.demoVoiceEnabled) cancelSpeech();
    });

    el.demoHardSubBtn.addEventListener("click", () => {
      state.demoHardSub = !state.demoHardSub;
      el.demoHardSubBtn.classList.toggle("active", state.demoHardSub);
      drawDemoCanvas();
      if (state.demoHardSub) {
        setSubtitleMode("none");
        toggleMaskBar(true);
        showToast("已开启模拟硬字幕 + 遮罩条，可拖动遮挡测试");
      }
    });

    if (el.androidAudioModeBtn) {
      el.androidAudioModeBtn.addEventListener("click", () => {
        state.androidAudioMode = state.androidAudioMode === "native" ? "webview" : "native";
        syncAndroidAudioButtons();
        const nativeAudio = getNativeAndroidAudio();
        const isNative = state.androidAudioMode === "native";
        if (state.isPlaying && !state.isDemo && state.objectUrl) {
          if (isNative && nativeAudio && state.nativeAudioAsset) {
            el.videoPlayer.muted = true;
            nativeAudio
              .playAsset({
                asset: state.nativeAudioAsset,
                positionMs: Math.round(el.videoPlayer.currentTime * 1000),
                rate: state.playbackRate,
                muted: false
              })
              .then((res) => warnIfDeviceVolumeMuted(res))
              .catch((err) => showToast(`原生音频切换失败：${err?.message || ""}`, 4000));
          } else {
            if (nativeAudio && typeof nativeAudio.pauseAsset === "function") {
              nativeAudio.pauseAsset().catch(() => {});
            }
            el.videoPlayer.muted = false;
            el.videoPlayer.volume = 1;
          }
        } else {
          el.videoPlayer.muted = shouldUseNativeVideoAudio();
        }
        showToast(isNative ? "已切换至：安卓原生 MediaPlayer 音频" : "已切换至：WebView 视频原声", 2600);
      });
    }

    if (el.androidAudioTestBtn) {
      el.androidAudioTestBtn.addEventListener("click", async () => {
        const nativeAudio = getNativeAndroidAudio();
        if (!nativeAudio || typeof nativeAudio.testBeep !== "function") {
          showToast("未检测到原生 EchoFrameAudio 插件，当前仅使用网页音频", 4200);
          return;
        }
        try {
          const res = await nativeAudio.testBeep();
          const diag = typeof nativeAudio.getAudioDiagnostics === "function"
            ? await nativeAudio.getAudioDiagnostics()
            : res;
          const vol = diag?.streamVolume ?? res?.streamVolume ?? "?";
          const maxVol = diag?.maxVolume ?? res?.maxVolume ?? "?";
          const outputs = diag?.outputs || res?.outputs || "默认输出";
          const mutedFlag = diag?.isMuted || res?.isMuted || vol === 0;
          if (mutedFlag) {
            showToast(`⚠️ 提示音已发但媒体音量为 0/静音（输出：${outputs}），请按音量+键`, 5500);
          } else if (res?.played) {
            const errNote = diag?.lastError ? ` · 错误:${diag.lastError}` : "";
            showToast(`🔊 已播放原生提示音 · 媒体音量 ${vol}/${maxVol} · 输出:${outputs}${errNote}`, 5000);
          } else {
            showToast(`测音失败：${res?.error || "AudioTrack 异常"}`, 4500);
          }
        } catch (err) {
          showToast(`原生测音调用失败：${err?.message || "未知错误"}`, 4500);
        }
      });
    }

    el.speedSelect.addEventListener("change", () => {
      state.playbackRate = Number(el.speedSelect.value) || 1;
      if (!state.isDemo && state.objectUrl) {
        el.videoPlayer.playbackRate = state.playbackRate;
        if (shouldUseNativeVideoAudio()) {
          const nativeAudio = getNativeAndroidAudio();
          if (nativeAudio && typeof nativeAudio.setAssetRate === "function") {
            nativeAudio.setAssetRate({ rate: state.playbackRate }).catch(() => {});
          }
        }
      }
      if (state.isDemo && state.demoAudioUrl) {
        const nativeAudio = getNativeAndroidAudio();
        if (nativeAudio && typeof nativeAudio.setAssetRate === "function") {
          nativeAudio.setAssetRate({ rate: state.playbackRate }).catch(() => {});
        }
        if (el.demoAudio) {
          el.demoAudio.playbackRate = state.playbackRate;
        }
      }
      persistActiveCourseProgress(true);
      syncNativeMediaSession();
      showToast(`倍速已设为 ${state.playbackRate}x`);
    });

    el.subModeGroup.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        setSubtitleMode(btn.dataset.subMode);
        persistActiveCourseProgress(false);
      });
    });

    el.maskToggleBtn.addEventListener("click", () => toggleMaskBar());

    el.blindListBtn.addEventListener("click", () => {
      state.blindList = !state.blindList;
      el.blindListBtn.classList.toggle("active", state.blindList);
      el.transcriptList.classList.toggle("blind-mode", state.blindList);
    });

    el.autoScrollBtn.addEventListener("click", () => {
      state.autoScroll = !state.autoScroll;
      el.autoScrollBtn.classList.toggle("active", state.autoScroll);
    });

    // Video & demo audio element native events
    el.videoPlayer.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(el.videoPlayer.duration) && el.videoPlayer.duration > 0) {
        state.duration = el.videoPlayer.duration;
        renderTimelineMarkers();
      }
      if (state.pendingResumeTime !== null && state.pendingResumeTime > 0.4) {
        flushPendingResumeSeek();
      } else {
        syncUiToTime(state.currentTime || 0, false);
      }
      persistActiveCourseProgress(true);
      syncNativeMediaSession();
    });
    el.videoPlayer.addEventListener("loadeddata", () => {
      if (state.pendingResumeTime !== null && state.pendingResumeTime > 0.4) {
        flushPendingResumeSeek();
      }
    });
    el.videoPlayer.addEventListener("canplay", () => {
      if (state.pendingResumeTime !== null && state.pendingResumeTime > 0.4) {
        flushPendingResumeSeek();
      }
    });
    el.videoPlayer.addEventListener("pause", () => {
      if (!state.isSwitchingCourse && state.pendingResumeTime === null) {
        persistActiveCourseProgress(true);
      }
    });
    el.videoPlayer.addEventListener("timeupdate", handleVideoTimeUpdate);
    el.videoPlayer.addEventListener("ended", pausePlayback);
    el.videoPlayer.addEventListener("click", togglePlayback);
    el.videoPlayer.addEventListener("error", () => {
      pausePlayback();
      showToast("该视频格式或音轨编码暂不被当前设备支持，建议使用 H.264 + AAC 的 MP4");
    });

    if (el.demoAudio) {
      el.demoAudio.addEventListener("loadedmetadata", () => {
        state.demoAudioReady = true;
      });
      el.demoAudio.addEventListener("error", () => {
        state.demoAudioReady = false;
      });
      el.demoAudio.addEventListener("ended", pausePlayback);
    }

    // Vocab tabs, English proficiency level filter & search
    el.vocabTabs.querySelectorAll(".vocab-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        state.vocabTab = tab.dataset.vocabTab;
        state.vocabRenderLimit = 120;
        el.vocabTabs.querySelectorAll(".vocab-tab").forEach((t) => t.classList.toggle("active", t === tab));
        renderVocabSidebar();
      });
    });

    if (el.vocabLevelSelect) {
      el.vocabLevelSelect.value = state.vocabLevel || "all";
      el.vocabLevelSelect.addEventListener("change", () => {
        state.vocabLevel = el.vocabLevelSelect.value || "all";
        state.vocabRenderLimit = 120;
        try {
          localStorage.setItem(STORAGE_LEVEL_KEY, state.vocabLevel);
        } catch {
          // Ignore storage error
        }
        const unfilteredCount = Core.extractVocabulary(
          state.cues,
          state.customNotes,
          state.savedWords,
          state.knownWords,
          "all",
          state.onlineDictCache
        ).length;
        rebuildVocabulary({ updateUnderlines: true });
        recordLevelSyncTs();
        updateSyncStatusUi();
        const keptCount = state.vocabList.length;
        const hiddenCount = Math.max(0, unfilteredCount - keptCount);
        const levelMeta = (Core.VOCAB_LEVELS || []).find((l) => l.id === state.vocabLevel);
        const label = levelMeta ? levelMeta.shortLabel : state.vocabLevel;
        if (state.vocabLevel === "all") {
          showToast(`已切换至「${label}」，显示全部 ${keptCount} 个生词`);
        } else {
          showToast(`已设为「${label}」，自动过滤 ${hiddenCount} 个简单词，保留 ${keptCount} 个进阶词`, 3000);
        }
      });
    }

    el.vocabSearchInput.addEventListener("input", () => {
      state.vocabQuery = el.vocabSearchInput.value;
      state.vocabRenderLimit = 120;
      renderVocabSidebar();
    });

    // Mobile Transcript / Vocab panel switcher
    const workspaceRoot = document.getElementById("workspaceRoot");
    const mobilePanelTabs = document.getElementById("mobilePanelTabs");
    if (workspaceRoot && mobilePanelTabs) {
      mobilePanelTabs.querySelectorAll(".mobile-panel-tab").forEach((btn) => {
        btn.addEventListener("click", () => {
          const panel = btn.dataset.mobileTab;
          workspaceRoot.dataset.mobilePanel = panel;
          mobilePanelTabs.querySelectorAll(".mobile-panel-tab").forEach((b) => {
            b.classList.toggle("active", b === btn);
          });
        });
      });
    }

    el.exportVocabBtn.addEventListener("click", exportVocabCsv);

    // Modals (Upload & Courses)
    if (el.openUploadBtn) {
      el.openUploadBtn.addEventListener("click", () => el.uploadModal.classList.remove("hidden"));
    }
    el.closeUploadBtn.addEventListener("click", () => el.uploadModal.classList.add("hidden"));
    el.cancelUploadBtn.addEventListener("click", () => el.uploadModal.classList.add("hidden"));
    el.applyUploadBtn.addEventListener("click", applyLocalUploads);

    const restoreBuiltinCourse = () => {
      persistActiveCourseProgress(false);
      state.desktopVideoPath = null;
      if (window.echoframeDesktop?.clearLastSession) {
        window.echoframeDesktop.clearLastSession();
      }
      const existing = state.courses.find((c) => c.id === BUILTIN_COURSE_ID);
      if (existing) {
        openCourseById(BUILTIN_COURSE_ID);
      } else {
        const sample = Demo.buildBilibiliSampleProject();
        loadProject(sample);
        registerOrUpdateCourse({
          id: BUILTIN_COURSE_ID,
          title: sample.title,
          sourceType: "builtin",
          cues: sample.cues,
          duration: sample.duration,
          hasBurnedInSubs: sample.hasBurnedInSubs,
          currentTime: 0
        });
        showToast("已恢复黄仁勋访谈实例");
      }
      el.uploadModal.classList.add("hidden");
      if (el.coursesModal) el.coursesModal.classList.add("hidden");
    };

    if (el.openCoursesBtn && el.coursesModal) {
      el.openCoursesBtn.addEventListener("click", () => {
        persistActiveCourseProgress(true);
        el.coursesModal.classList.remove("hidden");
      });
    }
    if (el.closeCoursesBtn && el.coursesModal) {
      el.closeCoursesBtn.addEventListener("click", () => el.coursesModal.classList.add("hidden"));
    }
    if (el.coursesRestoreBuiltinBtn) {
      el.coursesRestoreBuiltinBtn.addEventListener("click", restoreBuiltinCourse);
    }
    if (el.coursesImportNewBtn && el.coursesModal) {
      el.coursesImportNewBtn.addEventListener("click", () => {
        el.coursesModal.classList.add("hidden");
        el.uploadModal.classList.remove("hidden");
      });
    }

    // AI Subtitle Prompt Previews & 1-Click Copy
    if (el.aiPromptPreviewA) el.aiPromptPreviewA.textContent = AI_SUBTITLE_PROMPTS.A;
    if (el.aiPromptPreviewB) el.aiPromptPreviewB.textContent = AI_SUBTITLE_PROMPTS.B;

    const handleCopyPrompt = async (key) => {
      const promptText = AI_SUBTITLE_PROMPTS[key];
      if (!promptText) return;
      const ok = await copyTextToClipboard(promptText);
      const label = key === "A" ? "模板 A（音视频直出双语 SRT）" : "模板 B（英文 SRT 补全中文）";
      showToast(ok ? `已复制${label}，直接粘贴发给 AI 即可` : "复制失败，请展开下方全文手动复制", 3000);
    };

    if (el.copyPromptABtn) {
      el.copyPromptABtn.addEventListener("click", () => handleCopyPrompt("A"));
    }
    if (el.copyPromptBBtn) {
      el.copyPromptBBtn.addEventListener("click", () => handleCopyPrompt("B"));
    }
    el.uploadModal.querySelectorAll("[data-copy-prompt]").forEach((btn) => {
      btn.addEventListener("click", () => handleCopyPrompt(btn.dataset.copyPrompt));
    });
    el.resetDemoBtn.addEventListener("click", restoreBuiltinCourse);

    function getMaskRectPercentages() {
      const stageRect = el.videoStage.getBoundingClientRect();
      const barRect = el.maskBar.getBoundingClientRect();
      if (!stageRect.width || !stageRect.height || el.maskBar.classList.contains("hidden")) {
        return null;
      }
      return {
        leftPct: Number((((barRect.left - stageRect.left) / stageRect.width) * 100).toFixed(2)),
        topPct: Number((((barRect.top - stageRect.top) / stageRect.height) * 100).toFixed(2)),
        widthPct: Number(((barRect.width / stageRect.width) * 100).toFixed(2)),
        heightPct: Number(((barRect.height / stageRect.height) * 100).toFixed(2))
      };
    }

    function applyMaskRectPercentages(rect) {
      if (!rect) return;
      el.maskBar.style.bottom = "auto";
      el.maskBar.style.left = `${rect.leftPct}%`;
      el.maskBar.style.top = `${rect.topPct}%`;
      el.maskBar.style.width = `${rect.widthPct}%`;
      el.maskBar.style.height = `${rect.heightPct}%`;
    }

    function saveDesktopSessionProgress() {
      if (!window.echoframeDesktop?.saveSessionProgress || !state.desktopVideoPath) return;
      window.echoframeDesktop.saveSessionProgress({
        videoPath: state.desktopVideoPath,
        time: state.currentTime,
        rate: state.playbackRate,
        subMode: state.subMode,
        maskEnabled: state.maskEnabled,
        maskStyle: state.maskStyle,
        maskRect: getMaskRectPercentages()
      });
    }

    function applyDesktopVideoPayload(picked, { isAutoResume = false } = {}) {
      if (!picked) return;
      persistActiveCourseProgress(false);
      state.desktopVideoPath = picked.videoPath || null;

      let cues = [];
      if (picked.primarySub?.text) {
        cues = Core.parseSubtitles(picked.primarySub.text);
        if (picked.secondaryZhSub?.text) {
          cues = Core.mergeBilingualCues(cues, Core.parseSubtitles(picked.secondaryZhSub.text));
        }
      }

      const nextDuration = cues.length ? cues[cues.length - 1].end : 60;
      loadProject({
        title: picked.title,
        isDemo: false,
        duration: nextDuration,
        cues,
        videoObjectUrl: picked.videoUrl,
        hasBurnedInSubs: !cues.length
      });

      const saved = picked.savedProgress;
      if (saved) {
        if (saved.rate) {
          state.playbackRate = saved.rate;
          el.speedSelect.value = String(saved.rate);
          el.videoPlayer.playbackRate = saved.rate;
        }
        if (saved.subMode) {
          setSubtitleMode(saved.subMode);
        }
        if (saved.maskStyle) {
          state.maskStyle = saved.maskStyle;
          el.maskBar.dataset.style = saved.maskStyle;
          el.maskBar.querySelectorAll("[data-mask-style]").forEach((b) => {
            b.classList.toggle("active", b.dataset.maskStyle === saved.maskStyle);
          });
        }
        if (saved.maskEnabled) {
          state.maskEnabled = true;
          el.maskBar.classList.remove("hidden");
          el.maskToggleBtn.classList.add("active");
          if (saved.maskRect) applyMaskRectPercentages(saved.maskRect);
        }
        if (saved.time > 0.5) {
          state.pendingResumeTime = saved.time;
          state.currentTime = saved.time;
          syncUiToTime(saved.time, true);
          flushPendingResumeSeek();
        }
      }

      registerOrUpdateCourse({
        title: picked.title,
        sourceType: "desktop-path",
        desktopVideoPath: picked.videoPath,
        cues,
        duration: nextDuration,
        hasBurnedInSubs: !cues.length,
        currentTime: saved?.time || 0,
        playbackRate: saved?.rate || state.playbackRate,
        subMode: saved?.subMode || state.subMode
      });

      if (isAutoResume) {
        showToast(`已自动恢复上次学习：${picked.title}`);
      } else {
        showToast(
          cues.length
            ? `已保存为课程：${picked.title}（自动匹配 ${cues.length} 句字幕）`
            : `已保存为课程：${picked.title}（可按 Ctrl+Shift+O 导入字幕）`
        );
      }
    }

    // Electron native open dialog, menu hooks & session auto-save
    const desktopOpenBtn = document.getElementById("desktopOpenVideoBtn");
    if (window.echoframeDesktop?.isElectron && desktopOpenBtn) {
      desktopOpenBtn.style.display = "";
      if (el.openUploadBtn) {
        el.openUploadBtn.classList.remove("btn-primary");
      }

      const triggerDesktopOpenVideo = async () => {
        const picked = await window.echoframeDesktop.openVideoWithAutoSub();
        if (picked) applyDesktopVideoPayload(picked);
      };

      const triggerDesktopOpenSubtitle = async () => {
        const sub = await window.echoframeDesktop.openSubtitleFile();
        if (!sub?.text) return;
        const cues = Core.parseSubtitles(sub.text);
        const activeCourse = state.courses.find((c) => c.id === state.activeCourseId);
        const nextDuration = state.duration || (cues.length ? cues[cues.length - 1].end : 60);
        loadProject({
          title: state.title || sub.name,
          isDemo: state.isDemo,
          duration: nextDuration,
          cues,
          videoObjectUrl: state.objectUrl,
          hasBurnedInSubs: false
        });
        registerOrUpdateCourse({
          id: activeCourse ? activeCourse.id : null,
          title: state.title || sub.name,
          sourceType: activeCourse ? activeCourse.sourceType : (state.desktopVideoPath ? "desktop-path" : "sub-only"),
          desktopVideoPath: activeCourse ? activeCourse.desktopVideoPath : state.desktopVideoPath,
          cues,
          duration: nextDuration,
          hasBurnedInSubs: false,
          currentTime: state.currentTime
        });
        showToast(`已更新课程字幕：${sub.name}（${cues.length} 句）`);
      };

      desktopOpenBtn.addEventListener("click", triggerDesktopOpenVideo);

      window.echoframeDesktop.onMenuAction("menu:open-video", triggerDesktopOpenVideo);
      window.echoframeDesktop.onMenuAction("menu:open-subtitle", triggerDesktopOpenSubtitle);
      window.echoframeDesktop.onMenuAction("menu:open-recent", async (filePath) => {
        const picked = await window.echoframeDesktop.openVideoByPath(filePath);
        if (picked) applyDesktopVideoPayload(picked);
        else showToast("该本地视频文件已移动或删除");
      });
      window.echoframeDesktop.onMenuAction("menu:reset-demo", restoreBuiltinCourse);

      // Save Electron session progress periodically & before window close
      setInterval(() => {
        if (state.isPlaying && state.desktopVideoPath) saveDesktopSessionProgress();
      }, 2500);
      el.videoPlayer.addEventListener("pause", saveDesktopSessionProgress);
      window.addEventListener("beforeunload", saveDesktopSessionProgress);
    }

    // Universal saved-course progress auto-save (Android Capacitor + Desktop + Web)
    setInterval(() => {
      if (state.isPlaying && state.activeCourseId) {
        persistActiveCourseProgress(true);
      }
    }, 1500);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        persistActiveCourseProgress(false);
      }
    });
    window.addEventListener("pagehide", () => {
      persistActiveCourseProgress(false);
    });
    window.addEventListener("blur", () => {
      persistActiveCourseProgress(false);
    });
    document.addEventListener("pause", () => {
      persistActiveCourseProgress(false);
    });
    window.addEventListener("beforeunload", () => {
      persistActiveCourseProgress(false);
    });

    // Drag & drop local video / subtitle files directly onto the window
    window.addEventListener("dragover", (e) => {
      e.preventDefault();
    });
    window.addEventListener("drop", async (e) => {
      e.preventDefault();
      const files = Array.from(e.dataTransfer?.files || []);
      if (!files.length) return;
      const videoFile = files.find((f) => /\.(mp4|webm|mov|m4v|mkv|ogg|mp3|wav|m4a)$/i.test(f.name));
      const subFiles = files.filter((f) => /\.(srt|vtt|ass|ssa)$/i.test(f.name));
      if (!videoFile && !subFiles.length) return;

      // In Electron, resolve real OS path so dragging a video auto-pairs sibling subtitles & persists recent history
      if (videoFile && !subFiles.length && window.echoframeDesktop?.getPathForFile) {
        const realPath = window.echoframeDesktop.getPathForFile(videoFile);
        if (realPath) {
          const picked = await window.echoframeDesktop.openVideoByPath(realPath);
          if (picked) {
            applyDesktopVideoPayload(picked);
            return;
          }
        }
      }

      persistActiveCourseProgress(false);
      let cues = state.cues;
      if (subFiles.length) {
        cues = Core.parseSubtitles(await subFiles[0].text());
        if (subFiles.length > 1) {
          cues = Core.mergeBilingualCues(cues, Core.parseSubtitles(await subFiles[1].text()));
        }
      }
      const nextUrl = videoFile ? URL.createObjectURL(videoFile) : state.objectUrl;
      const nextTitle = videoFile ? videoFile.name : (state.objectUrl ? state.title : subFiles[0].name);
      const nextDuration = cues.length ? cues[cues.length - 1].end : state.duration;
      const activeCourse = state.courses.find((c) => c.id === state.activeCourseId);
      const updatingExisting = !videoFile && Boolean(activeCourse);

      if (videoFile) state.desktopVideoPath = null;
      loadProject({
        title: nextTitle,
        isDemo: !nextUrl,
        duration: nextDuration,
        cues,
        videoObjectUrl: nextUrl,
        nativeAudioAsset: videoFile ? null : state.nativeAudioAsset,
        hasBurnedInSubs: updatingExisting ? Boolean(activeCourse.hasBurnedInSubs) : false
      });
      registerOrUpdateCourse({
        id: updatingExisting ? activeCourse.id : null,
        title: nextTitle,
        sourceType: videoFile ? "idb-blob" : (updatingExisting ? activeCourse.sourceType : (nextUrl ? "idb-blob" : "sub-only")),
        desktopVideoPath: updatingExisting ? activeCourse.desktopVideoPath : null,
        videoBlob: videoFile || null,
        cues,
        duration: nextDuration,
        hasBurnedInSubs: updatingExisting ? Boolean(activeCourse.hasBurnedInSubs) : false,
        currentTime: updatingExisting ? (activeCourse.currentTime || 0) : 0
      });
      showToast(`已保存为课程并加载：${nextTitle}`);
    });

    // GitHub Gist Private Sync Modal controls
    if (el.openSyncBtn && el.syncModal) {
      el.openSyncBtn.addEventListener("click", () => {
        if (el.syncTokenInput) el.syncTokenInput.value = state.syncConfig?.token || "";
        if (el.syncGistIdInput) el.syncGistIdInput.value = state.syncConfig?.gistId || "";
        if (el.syncAutoToggle) el.syncAutoToggle.checked = state.syncConfig?.autoSync !== false;
        updateSyncStatusUi();
        el.syncModal.classList.remove("hidden");
      });
    }
    if (el.closeSyncBtn && el.syncModal) {
      el.closeSyncBtn.addEventListener("click", () => el.syncModal.classList.add("hidden"));
    }
    if (el.openGithubTokenHelpBtn) {
      el.openGithubTokenHelpBtn.addEventListener("click", () => {
        const url = "https://github.com/settings/tokens/new?scopes=gist&description=EchoFrame+Vocab+Sync";
        if (window.echoframeDesktop?.openExternal) {
          window.echoframeDesktop.openExternal(url);
        } else {
          window.open(url, "_blank", "noopener,noreferrer");
        }
      });
    }

    const captureSyncFormToConfig = () => {
      state.syncConfig = {
        ...(state.syncConfig || {}),
        token: (el.syncTokenInput?.value || "").trim(),
        gistId: (el.syncGistIdInput?.value || "").trim(),
        autoSync: el.syncAutoToggle ? Boolean(el.syncAutoToggle.checked) : true
      };
      saveSyncConfig();
    };

    if (el.saveSyncConfigBtn) {
      el.saveSyncConfigBtn.addEventListener("click", () => {
        captureSyncFormToConfig();
        showToast("云同步配置已保存在本地");
      });
    }
    if (el.syncNowBtn) {
      el.syncNowBtn.addEventListener("click", async () => {
        captureSyncFormToConfig();
        await syncWithGitHubGist({ silent: false });
      });
    }
    if (el.exportSyncJsonBtn) {
      el.exportSyncJsonBtn.addEventListener("click", exportSyncArchiveJson);
    }
    if (el.importSyncJsonBtn && el.importSyncJsonInput) {
      el.importSyncJsonBtn.addEventListener("click", () => {
        el.importSyncJsonInput.value = "";
        el.importSyncJsonInput.click();
      });
      el.importSyncJsonInput.addEventListener("change", () => {
        const f = el.importSyncJsonInput.files?.[0];
        if (f) importSyncArchiveJson(f);
      });
    }

    el.openHelpBtn.addEventListener("click", () => el.helpModal.classList.remove("hidden"));
    el.closeHelpBtn.addEventListener("click", () => el.helpModal.classList.add("hidden"));

    [el.uploadModal, el.coursesModal, el.syncModal, el.helpModal].filter(Boolean).forEach((modal) => {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) modal.classList.add("hidden");
      });
    });

    // Theme toggle
    const savedTheme = localStorage.getItem(STORAGE_THEME_KEY);
    if (savedTheme) document.documentElement.dataset.theme = savedTheme;
    el.themeToggleBtn.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      localStorage.setItem(STORAGE_THEME_KEY, next);
    });

    // Keyboard shortcuts
    window.addEventListener("keydown", (e) => {
      if (e.target.matches("input, textarea, select")) return;
      if (e.key === "Alt" && state.maskEnabled) {
        el.maskBar.classList.add("peeking");
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        togglePlayback();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        seekToCue(Math.max(0, state.activeCueIndex - 1), true);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        seekToCue(Math.min(state.cues.length - 1, state.activeCueIndex + 1), true);
      } else if (e.key.toLowerCase() === "r") {
        seekToCue(Math.max(0, state.activeCueIndex), true);
      } else if (e.key.toLowerCase() === "l") {
        el.loopCueBtn.click();
      } else if (e.key.toLowerCase() === "m") {
        toggleMaskBar();
      } else if (e.key.toLowerCase() === "s") {
        const order = ["both", "en", "zh", "none"];
        const next = order[(order.indexOf(state.subMode) + 1) % order.length];
        setSubtitleMode(next);
        persistActiveCourseProgress(false);
      }
    });

    window.addEventListener("keyup", (e) => {
      if (e.key === "Alt") {
        el.maskBar.classList.remove("peeking");
      }
    });

    // Bootstrap helper exposed to startup
    window.__echoframeApplyDesktopSession = applyDesktopVideoPayload;
  }

  // Startup: auto-resume last saved course (with playback progress); on first launch load built-in Jensen Huang course
  async function bootstrapDefaultProject() {
    if (window.echoframeDesktop?.getInitialState) {
      try {
        const initState = await window.echoframeDesktop.getInitialState();
        if (initState?.lastSession && window.__echoframeApplyDesktopSession) {
          window.__echoframeApplyDesktopSession(initState.lastSession, { isAutoResume: true });
          return;
        }
      } catch {
        // Fall through to saved courses / bundled sample video
      }
    }

    if (state.courses.length > 0) {
      const resumed = await openCourseById(state.courses[0].id, { silent: true });
      if (resumed) {
        const first = state.courses[0];
        if (first && first.currentTime > 0.4) {
          showToast(`已恢复上次课程：${first.title}（${Core.formatTime(first.currentTime, true)}）`, 2800);
        }
        return;
      }
    }

    const sample = Demo.buildBilibiliSampleProject();
    loadProject(sample);
    registerOrUpdateCourse({
      id: BUILTIN_COURSE_ID,
      title: sample.title,
      sourceType: "builtin",
      cues: sample.cues,
      duration: sample.duration,
      hasBurnedInSubs: sample.hasBurnedInSubs,
      currentTime: 0
    });
  }

  // Bootstrap
  hydrateLastProgressSnapshot();
  initTimelineScrubbing();
  initMaskBarInteractions();
  initSleekScrollbars();
  bindEvents();
  bindNativeMediaListeners();
  updateSyncStatusUi();
  renderCoursesUI();
  bootstrapDefaultProject().then(() => {
    if (state.syncConfig?.token && state.syncConfig.autoSync !== false) {
      setTimeout(() => syncWithGitHubGist({ silent: true }), 1500);
    }
  });
})();
