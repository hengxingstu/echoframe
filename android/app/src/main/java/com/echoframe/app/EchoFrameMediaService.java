package com.echoframe.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;

/**
 * Foreground mediaPlayback service for EchoFrame.
 *
 * Responsibilities:
 * 1. Keeps audio playing seamlessly after the screen is locked (both bundled audio assets and
 *    cached user-imported course media files via native Android MediaPlayer + PARTIAL_WAKE_LOCK).
 * 2. Publishes a standard Android MediaSession + Notification.MediaStyle widget on the lock screen
 *    and notification shade that STRICTLY exposes only 3 controls:
 *    Previous Sentence (上一句), Play/Pause (播放/暂停), and Next Sentence (下一句) — no seek bar.
 * 3. Handles seamless background handoff when the host Activity pauses (screen lock / app switch)
 *    and exact millisecond sync when the user unlocks and returns to EchoFrame.
 */
public class EchoFrameMediaService extends Service {
    public static final String ACTION_PREV_CUE = "com.echoframe.app.ACTION_PREV_CUE";
    public static final String ACTION_TOGGLE_PLAY = "com.echoframe.app.ACTION_TOGGLE_PLAY";
    public static final String ACTION_NEXT_CUE = "com.echoframe.app.ACTION_NEXT_CUE";
    public static final String ACTION_SYNC_STATE = "com.echoframe.app.ACTION_SYNC_STATE";

    private static final String CHANNEL_ID = "echoframe_media_playback";
    private static final int NOTIFICATION_ID = 4108;
    private static final String CACHE_PREFIX = "ef_v6_";

    // Strictly allow ONLY Play, Pause, Play/Pause, Previous Sentence, Next Sentence on lock screen.
    // Intentionally omit ACTION_SEEK_TO / ACTION_FAST_FORWARD / ACTION_REWIND / ACTION_STOP.
    private static final long LOCK_SCREEN_ACTIONS =
        PlaybackState.ACTION_PLAY
        | PlaybackState.ACTION_PAUSE
        | PlaybackState.ACTION_PLAY_PAUSE
        | PlaybackState.ACTION_SKIP_TO_PREVIOUS
        | PlaybackState.ACTION_SKIP_TO_NEXT;

    public interface ServiceEventListener {
        void onMediaCommand(String command, long positionMs, int cueIndex, boolean playing);
        void onBackgroundSync(long positionMs, int cueIndex, boolean playing, float rate, String courseId, boolean handoffEnded);
    }

    public static final class CueItem {
        public final long startMs;
        public final long endMs;
        public final String en;
        public final String zh;

        public CueItem(long startMs, long endMs, String en, String zh) {
            this.startMs = startMs;
            this.endMs = endMs;
            this.en = en != null ? en : "";
            this.zh = zh != null ? zh : "";
        }
    }

    private static final Object LOCK = new Object();
    private static volatile EchoFrameMediaService instance;
    private static volatile ServiceEventListener eventListener;

    // Shared playback/course state (survives before Service.onCreate finishes)
    private static String courseId = "";
    private static String courseTitle = "EchoFrame 回声帧";
    private static CueItem[] cues = new CueItem[0];
    private static int currentCueIndex = 0;
    private static boolean loopCue = false;
    private static boolean useNativeAudio = false; // true for built-in jensen-audio.mp3
    private static String cachedMediaPath = "";    // local file path for user-imported course video/audio
    private static boolean activityInForeground = true;

    // Mirror state when WebView <video> is playing in foreground
    private static boolean mirrorPlaying = false;
    private static long mirrorPosMs = 0L;
    private static long mirrorPosElapsedMs = 0L;
    private static long courseDurationMs = 0L;
    private static float currentRate = 1.0f;
    private static boolean inBackgroundHandoff = false;

    // Native MediaPlayer state
    private static MediaPlayer mediaPlayer;
    private static String loadedSourceKey = null;
    private static boolean mediaPrepared = false;
    private static boolean isMuted = false;
    private static float appliedRate = 1.0f;
    private static long pendingSeekTargetMs = -1L;
    private static volatile String lastMediaError = "";
    private static boolean resumeOnFocusGain = false;

    private MediaSession mediaSession;
    private NotificationManager notificationManager;
    private AudioFocusRequest audioFocusRequest;
    private Bitmap appIconBitmap;
    private boolean isForegroundActive = false;
    private boolean noisyReceiverRegistered = false;
    private long lastPeriodicRefreshMs = 0L;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private final Runnable tickerRunnable = new Runnable() {
        @Override
        public void run() {
            boolean keepTicking = false;
            int prevCue;
            int nextCue = -1;
            boolean needRefresh = false;

            synchronized (LOCK) {
                if (mediaPlayer != null && mediaPrepared && mediaPlayer.isPlaying()) {
                    keepTicking = true;
                    long posMs = readStableMediaPosLocked();
                    prevCue = currentCueIndex;

                    if (loopCue && cues.length > 0 && prevCue >= 0 && prevCue < cues.length) {
                        CueItem active = cues[prevCue];
                        if (active.endMs > active.startMs + 200 && posMs >= active.endMs - 40) {
                            seekMediaPlayerLocked((int) active.startMs);
                            posMs = active.startMs;
                            needRefresh = true;
                        }
                    }

                    nextCue = findCueIndexLocked(posMs);
                    if (nextCue != prevCue) {
                        currentCueIndex = nextCue;
                        needRefresh = true;
                    }
                    mirrorPosMs = posMs;
                    mirrorPosElapsedMs = SystemClock.elapsedRealtime();
                }
            }

            long nowElapsed = SystemClock.elapsedRealtime();
            if (keepTicking && !needRefresh && nowElapsed - lastPeriodicRefreshMs > 3000L) {
                needRefresh = true;
            }
            if (needRefresh) {
                lastPeriodicRefreshMs = nowElapsed;
                refreshNotificationAndSession();
            }
            if (keepTicking) {
                mainHandler.postDelayed(this, 420L);
            }
        }
    };

    private final BroadcastReceiver becomingNoisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                handleUserPause();
            }
        }
    };

    private final AudioManager.OnAudioFocusChangeListener focusChangeListener = focusChange -> {
        if (focusChange == AudioManager.AUDIOFOCUS_LOSS) {
            resumeOnFocusGain = false;
            handleUserPause();
        } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            synchronized (LOCK) {
                resumeOnFocusGain = mediaPlayer != null && mediaPrepared && mediaPlayer.isPlaying();
            }
            if (resumeOnFocusGain) {
                handleUserPause();
            }
        } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
            synchronized (LOCK) {
                if (mediaPlayer != null && mediaPrepared && !isMuted) {
                    try {
                        mediaPlayer.setVolume(0.25f, 0.25f);
                    } catch (Exception ignored) {
                        // Ignore ducking error
                    }
                }
            }
        } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
            boolean shouldResume;
            synchronized (LOCK) {
                if (mediaPlayer != null && mediaPrepared) {
                    float vol = isMuted ? 0.0f : 1.0f;
                    try {
                        mediaPlayer.setVolume(vol, vol);
                    } catch (Exception ignored) {
                        // Ignore restore error
                    }
                }
                shouldResume = resumeOnFocusGain;
                resumeOnFocusGain = false;
            }
            if (shouldResume) {
                handleUserPlay();
            }
        }
    };

    public static void setEventListener(ServiceEventListener listener) {
        eventListener = listener;
    }

    public static void ensureStarted(Context ctx) {
        if (ctx == null) return;
        Context appCtx = ctx.getApplicationContext();
        Intent intent = new Intent(appCtx, EchoFrameMediaService.class);
        intent.setAction(ACTION_SYNC_STATE);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                appCtx.startForegroundService(intent);
            } else {
                appCtx.startService(intent);
            }
        } catch (Throwable ignored) {
            // Fallback to regular startService if foreground promotion is temporarily restricted
            try {
                appCtx.startService(intent);
            } catch (Throwable ignored2) {
                // Best-effort
            }
        }
    }

    public static void updateSessionMetadata(
        Context ctx,
        String newCourseId,
        String newTitle,
        long positionMs,
        long durationMs,
        boolean playing,
        float rate,
        boolean loop,
        boolean nativeMode,
        String localMediaPath,
        CueItem[] newCues
    ) {
        boolean shouldStartService = false;
        synchronized (LOCK) {
            if (newCourseId != null) courseId = newCourseId;
            if (newTitle != null && !newTitle.trim().isEmpty()) courseTitle = newTitle.trim();
            if (newCues != null) cues = newCues;
            if (durationMs > 0L) courseDurationMs = durationMs;
            loopCue = loop;
            useNativeAudio = nativeMode;
            if (localMediaPath != null) cachedMediaPath = localMediaPath;
            currentRate = Math.max(0.5f, Math.min(2.0f, rate));

            if (!inBackgroundHandoff) {
                mirrorPlaying = playing;
                mirrorPosMs = Math.max(0L, positionMs);
                mirrorPosElapsedMs = SystemClock.elapsedRealtime();
                currentCueIndex = findCueIndexLocked(mirrorPosMs);
            }

            if (playing) {
                shouldStartService = true;
            }
        }

        if (shouldStartService && activityInForeground) {
            ensureStarted(ctx);
        }
        EchoFrameMediaService svc = instance;
        if (svc != null) {
            svc.refreshNotificationAndSession();
        }
    }

    public static void updateHeartbeat(long positionMs, long durationMs, boolean playing, float rate, int cueIndex) {
        boolean cueChanged = false;
        boolean playingChanged = false;
        boolean durationChanged = false;
        synchronized (LOCK) {
            if (inBackgroundHandoff) return;
            playingChanged = (mirrorPlaying != playing);
            if (durationMs > 0L && Math.abs(durationMs - courseDurationMs) > 500L) {
                courseDurationMs = durationMs;
                durationChanged = true;
            }
            mirrorPlaying = playing;
            mirrorPosMs = Math.max(0L, positionMs);
            mirrorPosElapsedMs = SystemClock.elapsedRealtime();
            currentRate = Math.max(0.5f, Math.min(2.0f, rate));
            int resolvedCue = cueIndex >= 0 ? cueIndex : findCueIndexLocked(mirrorPosMs);
            if (resolvedCue != currentCueIndex) {
                currentCueIndex = resolvedCue;
                cueChanged = true;
            }
        }
        EchoFrameMediaService svc = instance;
        if (svc != null && (cueChanged || playingChanged || durationChanged)) {
            svc.refreshNotificationAndSession();
        }
    }

    public static void setCachedMediaPath(String forCourseId, String filePath) {
        synchronized (LOCK) {
            if (forCourseId != null && forCourseId.equals(courseId)) {
                cachedMediaPath = filePath != null ? filePath : "";
            }
        }
    }

    public static void onHostActivityPause(Context ctx) {
        boolean needHandoff = false;
        String handoffPath = null;
        long targetMs = 0L;
        float rate = 1.0f;

        synchronized (LOCK) {
            activityInForeground = false;
            if (!useNativeAudio && mirrorPlaying && cachedMediaPath != null && !cachedMediaPath.isEmpty()) {
                File f = new File(cachedMediaPath);
                if (f.exists() && f.length() > 1024) {
                    needHandoff = true;
                    handoffPath = cachedMediaPath;
                    long elapsed = Math.max(0L, SystemClock.elapsedRealtime() - mirrorPosElapsedMs);
                    targetMs = mirrorPosMs + Math.round(elapsed * currentRate);
                    if (courseDurationMs > 0L && targetMs > courseDurationMs) {
                        targetMs = Math.max(0L, courseDurationMs - 200L);
                    }
                    rate = currentRate;
                    inBackgroundHandoff = true;
                }
            }
        }

        if (needHandoff) {
            EchoFrameMediaService svc = instance;
            if (svc != null) {
                svc.startBackgroundFilePlayback(handoffPath, targetMs, rate);
            } else {
                // Start service synchronously if somehow not yet created (rare since startPlayback starts it)
                ensureStarted(ctx);
                final String finalPath = handoffPath;
                final long finalPos = targetMs;
                final float finalRate = rate;
                new Handler(Looper.getMainLooper()).postDelayed(() -> {
                    EchoFrameMediaService s = instance;
                    if (s != null) {
                        synchronized (LOCK) {
                            if (!activityInForeground && inBackgroundHandoff) {
                                s.startBackgroundFilePlayback(finalPath, finalPos, finalRate);
                            }
                        }
                    }
                }, 120L);
            }
        }
    }

    public static void onHostActivityResume() {
        boolean shouldEmitSync = false;
        boolean handoffEnded = false;
        long posMs = 0L;
        int cueIdx = 0;
        boolean playing = false;
        float rate = 1.0f;
        String cid = "";

        EchoFrameMediaService svc = instance;
        synchronized (LOCK) {
            activityInForeground = true;
            cid = courseId;
            rate = currentRate;

            if (inBackgroundHandoff) {
                handoffEnded = true;
                shouldEmitSync = true;
                if (mediaPlayer != null && mediaPrepared) {
                    playing = mediaPlayer.isPlaying();
                    posMs = readStableMediaPosLocked();
                    try {
                        if (playing) {
                            mediaPlayer.pause();
                        }
                    } catch (Exception ignored) {
                        // Ignore pause error
                    }
                } else {
                    playing = false;
                    posMs = mirrorPosMs;
                }
                pendingSeekTargetMs = -1L;
                inBackgroundHandoff = false;
                mirrorPlaying = playing;
                mirrorPosMs = posMs;
                mirrorPosElapsedMs = SystemClock.elapsedRealtime();
                cueIdx = findCueIndexLocked(posMs);
                currentCueIndex = cueIdx;
            } else if (useNativeAudio && mediaPlayer != null && mediaPrepared) {
                shouldEmitSync = true;
                playing = mediaPlayer.isPlaying();
                posMs = readStableMediaPosLocked();
                cueIdx = findCueIndexLocked(posMs);
                currentCueIndex = cueIdx;
                mirrorPlaying = playing;
                mirrorPosMs = posMs;
                mirrorPosElapsedMs = SystemClock.elapsedRealtime();
            }
        }

        if (handoffEnded && svc != null) {
            svc.abandonMediaAudioFocus();
            svc.stopTicker();
            svc.refreshNotificationAndSession();
        }

        if (shouldEmitSync) {
            ServiceEventListener l = eventListener;
            if (l != null) {
                l.onBackgroundSync(posMs, cueIdx, playing, rate, cid, handoffEnded);
            }
        }
    }

    // ---- Native Asset Playback Bridge (used by EchoFrameAudioPlugin for bundled audio) ----

    public static int[] playBundledAsset(Context ctx, String assetName, int positionMs, float rate, Boolean muted) throws IOException {
        ensureStarted(ctx);
        synchronized (LOCK) {
            if (muted != null) {
                isMuted = muted;
            }
            useNativeAudio = true;
            inBackgroundHandoff = false;
            ensureAssetLoadedLocked(ctx.getApplicationContext(), assetName);
            EchoFrameMediaService svc = instance;
            if (svc != null) {
                svc.requestMediaAudioFocus();
            } else {
                requestFocusStatic(ctx.getApplicationContext());
            }

            float vol = isMuted ? 0.0f : 1.0f;
            mediaPlayer.setVolume(vol, vol);

            if (positionMs >= 0) {
                int dur = Math.max(0, mediaPlayer.getDuration());
                int target = Math.max(0, Math.min(dur, positionMs));
                int cur = mediaPlayer.getCurrentPosition();
                if (Math.abs(cur - target) > 140) {
                    seekMediaPlayerLocked(target);
                }
            }

            if (!mediaPlayer.isPlaying()) {
                mediaPlayer.start();
            }
            applyRateLocked(rate);

            int pos = mediaPlayer.getCurrentPosition();
            int dur = mediaPlayer.getDuration();
            mirrorPlaying = mediaPlayer.isPlaying();
            mirrorPosMs = pos;
            mirrorPosElapsedMs = SystemClock.elapsedRealtime();
            currentCueIndex = findCueIndexLocked(pos);

            if (svc != null) {
                svc.startTicker();
                svc.refreshNotificationAndSession();
            }
            return new int[]{ mirrorPlaying ? 1 : 0, dur, pos };
        }
    }

    public static void pauseNativePlayback() {
        EchoFrameMediaService svc = instance;
        synchronized (LOCK) {
            if (mediaPlayer != null && mediaPrepared) {
                try {
                    if (mediaPlayer.isPlaying()) {
                        mediaPlayer.pause();
                    }
                } catch (Exception ignored) {
                    // Ignore pause error
                }
            }
            mirrorPlaying = false;
            inBackgroundHandoff = false;
        }
        if (svc != null) {
            svc.abandonMediaAudioFocus();
            svc.stopTicker();
            svc.refreshNotificationAndSession();
        }
    }

    public static void seekNativePlayback(int positionMs) {
        EchoFrameMediaService svc = instance;
        synchronized (LOCK) {
            if (mediaPlayer != null && mediaPrepared) {
                int dur = Math.max(0, mediaPlayer.getDuration());
                int target = Math.max(0, Math.min(dur, positionMs));
                seekMediaPlayerLocked(target);
                mirrorPosMs = target;
                mirrorPosElapsedMs = SystemClock.elapsedRealtime();
                currentCueIndex = findCueIndexLocked(target);
            }
        }
        if (svc != null) {
            svc.refreshNotificationAndSession();
        }
    }

    public static void setNativeRate(float rate) {
        synchronized (LOCK) {
            applyRateLocked(rate);
        }
    }

    public static void setNativeMuted(boolean muted) {
        synchronized (LOCK) {
            isMuted = muted;
            if (mediaPlayer != null && mediaPrepared) {
                float vol = isMuted ? 0.0f : 1.0f;
                try {
                    mediaPlayer.setVolume(vol, vol);
                } catch (Exception ignored) {
                    // Ignore volume error
                }
            }
        }
    }

    public static Object[] getNativeStatus() {
        synchronized (LOCK) {
            boolean ready = mediaPlayer != null && mediaPrepared;
            boolean playing = ready && mediaPlayer.isPlaying();
            int pos = ready ? mediaPlayer.getCurrentPosition() : (int) mirrorPosMs;
            int dur = ready ? mediaPlayer.getDuration() : 0;
            return new Object[]{
                ready,
                playing,
                pos,
                dur,
                loadedSourceKey != null ? loadedSourceKey : "",
                lastMediaError,
                inBackgroundHandoff,
                courseId
            };
        }
    }

    // ---- Service Lifecycle ----

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        notificationManager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        createNotificationChannel();
        appIconBitmap = BitmapFactory.decodeResource(getResources(), R.mipmap.ic_launcher);
        initMediaSession();
        registerBecomingNoisyReceiver();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_PREV_CUE.equals(action)) {
            handleUserSkip(-1);
        } else if (ACTION_NEXT_CUE.equals(action)) {
            handleUserSkip(1);
        } else if (ACTION_TOGGLE_PLAY.equals(action)) {
            if (isCurrentlyPlaying()) {
                handleUserPause();
            } else {
                handleUserPlay();
            }
        } else {
            refreshNotificationAndSession();
        }
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        if (!isCurrentlyPlaying()) {
            stopSelf();
        }
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        stopTicker();
        unregisterBecomingNoisyReceiver();
        abandonMediaAudioFocus();
        synchronized (LOCK) {
            releasePlayerLocked();
            inBackgroundHandoff = false;
            mirrorPlaying = false;
        }
        if (mediaSession != null) {
            try {
                mediaSession.setActive(false);
                mediaSession.release();
            } catch (Exception ignored) {
                // Ignore
            }
            mediaSession = null;
        }
        if (instance == this) {
            instance = null;
        }
        super.onDestroy();
    }

    // ---- MediaSession & Lock-Screen Controls ----

    private void initMediaSession() {
        mediaSession = new MediaSession(this, "EchoFrameMediaSession");
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() {
                handleUserPlay();
            }

            @Override
            public void onPause() {
                handleUserPause();
            }

            @Override
            public void onSkipToPrevious() {
                handleUserSkip(-1);
            }

            @Override
            public void onSkipToNext() {
                handleUserSkip(1);
            }

            @Override
            public void onSeekTo(long pos) {
                // Strictly disabled: lock screen shows playback progress read-only and never allows seeking.
                // Immediately republish real PlaybackState so any OEM lock-screen bar snaps back.
                refreshNotificationAndSession();
            }
        });
        mediaSession.setActive(true);
    }

    private boolean isCurrentlyPlaying() {
        synchronized (LOCK) {
            if (mediaPlayer != null && mediaPrepared && (useNativeAudio || inBackgroundHandoff)) {
                return mediaPlayer.isPlaying();
            }
            return mirrorPlaying;
        }
    }

    private void startBackgroundFilePlayback(String filePath, long positionMs, float rate) {
        synchronized (LOCK) {
            try {
                ensureFileLoadedLocked(getApplicationContext(), filePath);
                requestMediaAudioFocus();
                mediaPlayer.setVolume(1.0f, 1.0f);
                int dur = Math.max(0, mediaPlayer.getDuration());
                if (dur > 0) courseDurationMs = dur;
                int target = dur > 0 ? Math.max(0, Math.min(dur, (int) positionMs)) : Math.max(0, (int) positionMs);
                seekMediaPlayerLocked(target);
                mediaPlayer.start();
                applyRateLocked(rate);
                inBackgroundHandoff = true;
                mirrorPlaying = true;
                mirrorPosMs = target;
                mirrorPosElapsedMs = SystemClock.elapsedRealtime();
                currentCueIndex = findCueIndexLocked(target);
            } catch (Throwable e) {
                lastMediaError = String.valueOf(e.getMessage());
                inBackgroundHandoff = false;
                return;
            }
        }
        startTicker();
        refreshNotificationAndSession();
    }

    private void handleUserPlay() {
        boolean handledNatively = false;
        long posMs = 0L;
        int cueIdx = 0;

        synchronized (LOCK) {
            // Case 1: Native audio mode (built-in demo) or already in background handoff
            if (mediaPlayer != null && mediaPrepared && (useNativeAudio || inBackgroundHandoff)) {
                requestMediaAudioFocus();
                float vol = isMuted ? 0.0f : 1.0f;
                mediaPlayer.setVolume(vol, vol);
                if (!mediaPlayer.isPlaying()) {
                    mediaPlayer.start();
                }
                applyRateLocked(currentRate);
                mirrorPlaying = true;
                posMs = readStableMediaPosLocked();
                mirrorPosMs = posMs;
                mirrorPosElapsedMs = SystemClock.elapsedRealtime();
                cueIdx = findCueIndexLocked(posMs);
                currentCueIndex = cueIdx;
                handledNatively = true;
            } else if (!activityInForeground && cachedMediaPath != null && !cachedMediaPath.isEmpty()) {
                // Case 2: Screen is locked while paused on a user-imported course — start native playback directly!
                File f = new File(cachedMediaPath);
                if (f.exists() && f.length() > 1024) {
                    try {
                        ensureFileLoadedLocked(getApplicationContext(), cachedMediaPath);
                        requestMediaAudioFocus();
                        mediaPlayer.setVolume(1.0f, 1.0f);
                        int dur = Math.max(0, mediaPlayer.getDuration());
                        if (dur > 0) courseDurationMs = dur;
                        int target = dur > 0 ? Math.max(0, Math.min(dur, (int) mirrorPosMs)) : Math.max(0, (int) mirrorPosMs);
                        seekMediaPlayerLocked(target);
                        mediaPlayer.start();
                        applyRateLocked(currentRate);
                        inBackgroundHandoff = true;
                        mirrorPlaying = true;
                        posMs = target;
                        mirrorPosMs = target;
                        mirrorPosElapsedMs = SystemClock.elapsedRealtime();
                        cueIdx = findCueIndexLocked(target);
                        currentCueIndex = cueIdx;
                        handledNatively = true;
                    } catch (Throwable e) {
                        lastMediaError = String.valueOf(e.getMessage());
                    }
                }
            } else {
                posMs = mirrorPosMs;
                cueIdx = currentCueIndex;
            }
        }

        if (handledNatively) {
            startTicker();
            refreshNotificationAndSession();
        }
        ServiceEventListener l = eventListener;
        if (l != null) {
            l.onMediaCommand("play", posMs, cueIdx, true);
        }
    }

    private void handleUserPause() {
        long posMs = 0L;
        int cueIdx = 0;

        synchronized (LOCK) {
            if (mediaPlayer != null && mediaPrepared && (useNativeAudio || inBackgroundHandoff)) {
                try {
                    if (mediaPlayer.isPlaying()) {
                        mediaPlayer.pause();
                    }
                } catch (Exception ignored) {
                    // Ignore pause error
                }
                posMs = readStableMediaPosLocked();
                mirrorPosMs = posMs;
                mirrorPosElapsedMs = SystemClock.elapsedRealtime();
                cueIdx = findCueIndexLocked(posMs);
                currentCueIndex = cueIdx;
            } else {
                long elapsed = mirrorPlaying ? Math.max(0L, SystemClock.elapsedRealtime() - mirrorPosElapsedMs) : 0L;
                posMs = mirrorPosMs + Math.round(elapsed * currentRate);
                mirrorPosMs = posMs;
                mirrorPosElapsedMs = SystemClock.elapsedRealtime();
                cueIdx = findCueIndexLocked(posMs);
                currentCueIndex = cueIdx;
            }
            mirrorPlaying = false;
        }

        stopTicker();
        abandonMediaAudioFocus();
        refreshNotificationAndSession();

        ServiceEventListener l = eventListener;
        if (l != null) {
            l.onMediaCommand("pause", posMs, cueIdx, false);
        }
    }

    private void handleUserSkip(int delta) {
        boolean handledNatively = false;
        long targetMs;
        int targetCue;
        boolean playingNow = false;

        synchronized (LOCK) {
            long curPos;
            if (mediaPlayer != null && mediaPrepared && (useNativeAudio || inBackgroundHandoff)) {
                curPos = readStableMediaPosLocked();
            } else if (mirrorPlaying) {
                curPos = mirrorPosMs + Math.round(Math.max(0L, SystemClock.elapsedRealtime() - mirrorPosElapsedMs) * currentRate);
            } else {
                curPos = mirrorPosMs;
            }

            if (cues.length > 0) {
                int curIdx = findCueIndexLocked(curPos);
                targetCue = Math.max(0, Math.min(cues.length - 1, curIdx + delta));
                targetMs = cues[targetCue].startMs;
            } else {
                targetCue = 0;
                targetMs = Math.max(0L, curPos + (delta * 5000L));
            }

            currentCueIndex = targetCue;
            mirrorPosMs = targetMs;
            mirrorPosElapsedMs = SystemClock.elapsedRealtime();

            // If playing natively OR screen is locked on a cached user course, seek & play natively right away
            if (mediaPlayer != null && mediaPrepared && (useNativeAudio || inBackgroundHandoff)) {
                int dur = Math.max(0, mediaPlayer.getDuration());
                if (dur > 0) courseDurationMs = dur;
                int clamped = dur > 0 ? Math.max(0, Math.min(dur, (int) targetMs)) : (int) targetMs;
                seekMediaPlayerLocked(clamped);
                requestMediaAudioFocus();
                if (!mediaPlayer.isPlaying()) {
                    mediaPlayer.start();
                }
                applyRateLocked(currentRate);
                mirrorPlaying = true;
                playingNow = true;
                handledNatively = true;
            } else if (!activityInForeground && cachedMediaPath != null && !cachedMediaPath.isEmpty()) {
                File f = new File(cachedMediaPath);
                if (f.exists() && f.length() > 1024) {
                    try {
                        ensureFileLoadedLocked(getApplicationContext(), cachedMediaPath);
                        requestMediaAudioFocus();
                        mediaPlayer.setVolume(1.0f, 1.0f);
                        int dur = Math.max(0, mediaPlayer.getDuration());
                        if (dur > 0) courseDurationMs = dur;
                        int clamped = dur > 0 ? Math.max(0, Math.min(dur, (int) targetMs)) : (int) targetMs;
                        seekMediaPlayerLocked(clamped);
                        mediaPlayer.start();
                        applyRateLocked(currentRate);
                        inBackgroundHandoff = true;
                        mirrorPlaying = true;
                        playingNow = true;
                        handledNatively = true;
                    } catch (Throwable e) {
                        lastMediaError = String.valueOf(e.getMessage());
                    }
                }
            }
        }

        if (handledNatively) {
            startTicker();
        }
        refreshNotificationAndSession();

        ServiceEventListener l = eventListener;
        if (l != null) {
            l.onMediaCommand(delta < 0 ? "prev" : "next", targetMs, targetCue, playingNow || mirrorPlaying);
        }
    }

    // ---- Notification & MediaSession Synchronization ----

    private void refreshNotificationAndSession() {
        mainHandler.post(() -> {
            if (mediaSession == null) return;

            final boolean playing;
            final String titleText;
            final String subtitleText;
            final String albumText;
            final float rate;
            final long posMs;
            final long durMs;

            synchronized (LOCK) {
                if (mediaPlayer != null && mediaPrepared && (useNativeAudio || inBackgroundHandoff)) {
                    playing = mediaPlayer.isPlaying();
                    int mpDur = mediaPlayer.getDuration();
                    if (mpDur > 0) courseDurationMs = mpDur;
                    posMs = readStableMediaPosLocked();
                } else {
                    playing = mirrorPlaying;
                    long elapsed = playing ? Math.max(0L, SystemClock.elapsedRealtime() - mirrorPosElapsedMs) : 0L;
                    posMs = Math.max(0L, mirrorPosMs + Math.round(elapsed * currentRate));
                }
                durMs = courseDurationMs > 0L
                    ? courseDurationMs
                    : (cues.length > 0 ? cues[cues.length - 1].endMs : 0L);
                rate = currentRate;
                albumText = courseTitle;

                if (cues.length > 0 && currentCueIndex >= 0 && currentCueIndex < cues.length) {
                    CueItem c = cues[currentCueIndex];
                    String idxTag = "(" + (currentCueIndex + 1) + "/" + cues.length + ") ";
                    titleText = !c.en.isEmpty() ? c.en : (idxTag + courseTitle);
                    subtitleText = !c.zh.isEmpty() ? (idxTag + c.zh) : (idxTag + courseTitle);
                } else {
                    titleText = courseTitle;
                    subtitleText = "EchoFrame 回声帧 · 逐句精听";
                }
            }

            long clampedPosMs = durMs > 0L ? Math.max(0L, Math.min(durMs, posMs)) : Math.max(0L, posMs);

            // Include METADATA_KEY_DURATION + real posMs so lock screen displays live playback progress,
            // while omitting PlaybackState.ACTION_SEEK_TO so the progress bar is strictly read-only (non-draggable).
            MediaMetadata.Builder metaBuilder = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, titleText)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, subtitleText)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, albumText);
            if (durMs > 0L) {
                metaBuilder.putLong(MediaMetadata.METADATA_KEY_DURATION, durMs);
            }
            if (appIconBitmap != null) {
                metaBuilder.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, appIconBitmap);
            }
            mediaSession.setMetadata(metaBuilder.build());

            PlaybackState stateObj = new PlaybackState.Builder()
                .setActions(LOCK_SCREEN_ACTIONS)
                .setState(
                    playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                    clampedPosMs,
                    playing ? rate : 0.0f
                )
                .build();
            mediaSession.setPlaybackState(stateObj);
            if (!mediaSession.isActive()) {
                mediaSession.setActive(true);
            }

            Notification notification = buildNotification(titleText, subtitleText, playing);
            if (playing) {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        startForeground(
                            NOTIFICATION_ID,
                            notification,
                            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                        );
                    } else {
                        startForeground(NOTIFICATION_ID, notification);
                    }
                    isForegroundActive = true;
                } catch (Throwable ignored) {
                    // Best-effort foreground promotion
                    if (notificationManager != null) {
                        try {
                            notificationManager.notify(NOTIFICATION_ID, notification);
                        } catch (Throwable ignored2) {
                            // Ignore notification permission missing
                        }
                    }
                }
            } else {
                if (isForegroundActive) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                        stopForeground(STOP_FOREGROUND_DETACH);
                    } else {
                        stopForegroundLegacy();
                    }
                    isForegroundActive = false;
                }
                if (notificationManager != null) {
                    try {
                        notificationManager.notify(NOTIFICATION_ID, notification);
                    } catch (Throwable ignored) {
                        // Ignore if notification permission not granted yet
                    }
                }
            }
        });
    }

    @SuppressWarnings("deprecation")
    private void stopForegroundLegacy() {
        stopForeground(false);
    }

    private Notification buildNotification(String title, String subtitle, boolean playing) {
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : createLegacyNotificationBuilder();

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPending = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        PendingIntent prevPending = buildServicePendingIntent(ACTION_PREV_CUE, 1);
        PendingIntent togglePending = buildServicePendingIntent(ACTION_TOGGLE_PLAY, 2);
        PendingIntent nextPending = buildServicePendingIntent(ACTION_NEXT_CUE, 3);

        Notification.Action prevAction = new Notification.Action.Builder(
            Icon.createWithResource(this, android.R.drawable.ic_media_previous),
            "上一句",
            prevPending
        ).build();

        Notification.Action toggleAction = new Notification.Action.Builder(
            Icon.createWithResource(
                this,
                playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play
            ),
            playing ? "暂停" : "播放",
            togglePending
        ).build();

        Notification.Action nextAction = new Notification.Action.Builder(
            Icon.createWithResource(this, android.R.drawable.ic_media_next),
            "下一句",
            nextPending
        ).build();

        Notification.MediaStyle mediaStyle = new Notification.MediaStyle()
            .setMediaSession(mediaSession.getSessionToken())
            .setShowActionsInCompactView(0, 1, 2);

        builder
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(subtitle)
            .setContentIntent(contentPending)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setOngoing(playing)
            .addAction(prevAction)
            .addAction(toggleAction)
            .addAction(nextAction)
            .setStyle(mediaStyle);

        if (appIconBitmap != null) {
            builder.setLargeIcon(appIconBitmap);
        }

        return builder.build();
    }

    @SuppressWarnings("deprecation")
    private Notification.Builder createLegacyNotificationBuilder() {
        return new Notification.Builder(this);
    }

    private PendingIntent buildServicePendingIntent(String action, int requestCode) {
        Intent intent = new Intent(this, EchoFrameMediaService.class);
        intent.setAction(action);
        return PendingIntent.getService(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && notificationManager != null) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "EchoFrame 后台听音控制",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("锁屏与后台继续播放，支持上一句 / 播放暂停 / 下一句");
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            channel.setShowBadge(false);
            notificationManager.createNotificationChannel(channel);
        }
    }

    // ---- MediaPlayer & AudioFocus Helpers ----

    private static AudioAttributes buildMediaAttributes() {
        return new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .build();
    }

    private void requestMediaAudioFocus() {
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (audioFocusRequest == null) {
                    audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(buildMediaAttributes())
                        .setAcceptsDelayedFocusGain(true)
                        .setWillPauseWhenDucked(false)
                        .setOnAudioFocusChangeListener(focusChangeListener)
                        .build();
                }
                am.requestAudioFocus(audioFocusRequest);
            }
        } catch (Throwable ignored) {
            // Best-effort
        }
    }

    private static void requestFocusStatic(Context ctx) {
        try {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                AudioFocusRequest req = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(buildMediaAttributes())
                    .setAcceptsDelayedFocusGain(true)
                    .setWillPauseWhenDucked(false)
                    .build();
                am.requestAudioFocus(req);
            }
        } catch (Throwable ignored) {
            // Best-effort
        }
    }

    private void abandonMediaAudioFocus() {
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
                am.abandonAudioFocusRequest(audioFocusRequest);
            }
        } catch (Throwable ignored) {
            // Best-effort
        }
    }

    private static void releasePlayerLocked() {
        mediaPrepared = false;
        loadedSourceKey = null;
        appliedRate = 1.0f;
        if (mediaPlayer != null) {
            try {
                if (mediaPlayer.isPlaying()) {
                    mediaPlayer.stop();
                }
            } catch (Exception ignored) {
                // Ignore
            }
            try {
                mediaPlayer.release();
            } catch (Exception ignored) {
                // Ignore
            }
            mediaPlayer = null;
        }
    }

    private static File extractAssetToCache(Context ctx, String normalizedAssetPath) throws IOException {
        String safeName = CACHE_PREFIX + normalizedAssetPath.replace('/', '_');
        File cached = new File(ctx.getCacheDir(), safeName);
        if (cached.exists() && cached.length() > 1024) {
            return cached;
        }
        File tmp = new File(ctx.getCacheDir(), safeName + ".tmp");
        try (InputStream in = ctx.getAssets().open(normalizedAssetPath);
             FileOutputStream out = new FileOutputStream(tmp)) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
            }
            out.flush();
        }
        if (cached.exists()) {
            //noinspection ResultOfMethodCallIgnored
            cached.delete();
        }
        if (!tmp.renameTo(cached)) {
            return tmp;
        }
        return cached;
    }

    private static void ensureAssetLoadedLocked(Context ctx, String assetName) throws IOException {
        String normalized = assetName.startsWith("public/") ? assetName : "public/" + assetName;
        String sourceKey = "asset:" + normalized;
        if (mediaPlayer != null && mediaPrepared && sourceKey.equals(loadedSourceKey)) {
            return;
        }
        File cachedFile = extractAssetToCache(ctx, normalized);
        loadMediaFileLocked(ctx, cachedFile.getAbsolutePath(), sourceKey);
    }

    private static void ensureFileLoadedLocked(Context ctx, String filePath) throws IOException {
        String sourceKey = "file:" + filePath;
        if (mediaPlayer != null && mediaPrepared && sourceKey.equals(loadedSourceKey)) {
            return;
        }
        loadMediaFileLocked(ctx, filePath, sourceKey);
    }

    private static void loadMediaFileLocked(Context ctx, String absolutePath, String sourceKey) throws IOException {
        releasePlayerLocked();
        lastMediaError = "";

        MediaPlayer mp = new MediaPlayer();
        mp.setAudioAttributes(buildMediaAttributes());
        mp.setWakeMode(ctx, PowerManager.PARTIAL_WAKE_LOCK);
        mp.setOnErrorListener((player, what, extra) -> {
            lastMediaError = "MediaPlayer error (" + what + ", " + extra + ")";
            synchronized (LOCK) {
                mediaPrepared = false;
                mirrorPlaying = false;
            }
            EchoFrameMediaService svc = instance;
            if (svc != null) {
                svc.stopTicker();
                svc.refreshNotificationAndSession();
            }
            return true;
        });
        mp.setOnCompletionListener(player -> {
            long dur;
            int cueIdx;
            synchronized (LOCK) {
                mirrorPlaying = false;
                dur = mediaPrepared ? player.getDuration() : mirrorPosMs;
                mirrorPosMs = dur;
                mirrorPosElapsedMs = SystemClock.elapsedRealtime();
                cueIdx = findCueIndexLocked(dur);
                currentCueIndex = cueIdx;
            }
            EchoFrameMediaService svc = instance;
            if (svc != null) {
                svc.stopTicker();
                svc.abandonMediaAudioFocus();
                svc.refreshNotificationAndSession();
            }
            ServiceEventListener l = eventListener;
            if (l != null) {
                l.onMediaCommand("pause", dur, cueIdx, false);
            }
        });
        mp.setOnSeekCompleteListener(player -> {
            synchronized (LOCK) {
                pendingSeekTargetMs = -1L;
                if (mediaPrepared) {
                    long settled = Math.max(0L, player.getCurrentPosition());
                    mirrorPosMs = settled;
                    mirrorPosElapsedMs = SystemClock.elapsedRealtime();
                    currentCueIndex = findCueIndexLocked(settled);
                }
            }
            EchoFrameMediaService svc = instance;
            if (svc != null) {
                svc.refreshNotificationAndSession();
            }
        });
        mp.setDataSource(absolutePath);
        mp.prepare();

        int dur = mp.getDuration();
        if (dur > 0) {
            courseDurationMs = dur;
        }
        float vol = isMuted ? 0.0f : 1.0f;
        mp.setVolume(vol, vol);
        mediaPlayer = mp;
        loadedSourceKey = sourceKey;
        mediaPrepared = true;
        appliedRate = 1.0f;
        pendingSeekTargetMs = -1L;
    }

    private static long readStableMediaPosLocked() {
        if (mediaPlayer == null || !mediaPrepared) {
            return Math.max(0L, mirrorPosMs);
        }
        long raw = Math.max(0L, mediaPlayer.getCurrentPosition());
        if (pendingSeekTargetMs >= 0L) {
            if (Math.abs(raw - pendingSeekTargetMs) <= 1500L) {
                pendingSeekTargetMs = -1L;
                return raw;
            }
            return pendingSeekTargetMs;
        }
        return raw;
    }

    private static void seekMediaPlayerLocked(int targetMs) {
        if (mediaPlayer == null || !mediaPrepared) return;
        pendingSeekTargetMs = Math.max(0L, targetMs);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                mediaPlayer.seekTo(targetMs, MediaPlayer.SEEK_CLOSEST);
            } else {
                mediaPlayer.seekTo(targetMs);
            }
        } catch (Exception ignored) {
            pendingSeekTargetMs = -1L;
        }
    }

    private static void applyRateLocked(float rate) {
        currentRate = Math.max(0.5f, Math.min(2.0f, rate));
        if (mediaPlayer == null || !mediaPrepared) return;
        if (Math.abs(currentRate - appliedRate) < 0.01f) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                boolean wasPlaying = mediaPlayer.isPlaying();
                PlaybackParams params = mediaPlayer.getPlaybackParams();
                params.setSpeed(currentRate);
                mediaPlayer.setPlaybackParams(params);
                appliedRate = currentRate;
                if (!wasPlaying && mediaPlayer.isPlaying()) {
                    mediaPlayer.pause();
                }
            } catch (Exception ignored) {
                // Keep playing at current rate
            }
        }
    }

    private static int findCueIndexLocked(long posMs) {
        if (cues.length == 0) return 0;
        int found = 0;
        for (int i = 0; i < cues.length; i++) {
            if (posMs + 150 >= cues[i].startMs) {
                found = i;
            } else {
                break;
            }
        }
        return found;
    }

    private void startTicker() {
        mainHandler.removeCallbacks(tickerRunnable);
        mainHandler.postDelayed(tickerRunnable, 420L);
    }

    private void stopTicker() {
        mainHandler.removeCallbacks(tickerRunnable);
    }

    private void registerBecomingNoisyReceiver() {
        if (noisyReceiverRegistered) return;
        IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(becomingNoisyReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(becomingNoisyReceiver, filter);
            }
            noisyReceiverRegistered = true;
        } catch (Throwable ignored) {
            // Ignore
        }
    }

    private void unregisterBecomingNoisyReceiver() {
        if (!noisyReceiverRegistered) return;
        try {
            unregisterReceiver(becomingNoisyReceiver);
        } catch (Throwable ignored) {
            // Ignore
        }
        noisyReceiverRegistered = false;
    }
}
