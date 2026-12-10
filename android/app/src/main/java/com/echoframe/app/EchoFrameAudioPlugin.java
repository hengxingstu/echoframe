package com.echoframe.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.Build;
import android.speech.tts.TextToSpeech;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONObject;

@CapacitorPlugin(name = "EchoFrameAudio")
public class EchoFrameAudioPlugin extends Plugin {
    private static final String COURSE_MEDIA_DIR = "echoframe_courses";

    private final Object ttsLock = new Object();
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private float currentRate = 1.0f;

    private final AudioManager.OnAudioFocusChangeListener focusChangeListener = focusChange -> {
        // Keep media playback uninterrupted on transient ducks; system handles volume ducking
    };
    private AudioFocusRequest audioFocusRequest;

    public static void onHostActivityPause(Context ctx) {
        EchoFrameMediaService.onHostActivityPause(ctx);
    }

    public static void onHostActivityResume() {
        EchoFrameMediaService.onHostActivityResume();
    }

    @Override
    public void load() {
        super.load();

        // Bridge lock-screen MediaSession commands & background resume sync directly to JS
        EchoFrameMediaService.setEventListener(new EchoFrameMediaService.ServiceEventListener() {
            @Override
            public void onMediaCommand(String command, long positionMs, int cueIndex, boolean playing) {
                JSObject payload = new JSObject();
                payload.put("command", command);
                payload.put("positionMs", positionMs);
                payload.put("cueIndex", cueIndex);
                payload.put("playing", playing);
                notifyListeners("mediaCommand", payload);
            }

            @Override
            public void onBackgroundSync(long positionMs, int cueIndex, boolean playing, float rate, String courseId, boolean handoffEnded) {
                JSObject payload = new JSObject();
                payload.put("positionMs", positionMs);
                payload.put("cueIndex", cueIndex);
                payload.put("playing", playing);
                payload.put("rate", rate);
                payload.put("courseId", courseId != null ? courseId : "");
                payload.put("handoffEnded", handoffEnded);
                notifyListeners("backgroundSync", payload);
            }
        });

        // Defensive init: never allow TTS binding issues on OEM ROMs to block plugin registration
        try {
            tts = new TextToSpeech(getContext(), status -> {
                synchronized (ttsLock) {
                    if (status != TextToSpeech.SUCCESS || tts == null) {
                        ttsReady = false;
                        return;
                    }
                    try {
                        AudioAttributes attrs = buildMediaAttributes();
                        tts.setAudioAttributes(attrs);
                        int res = tts.setLanguage(Locale.US);
                        if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                            res = tts.setLanguage(Locale.UK);
                        }
                        if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                            res = tts.setLanguage(Locale.ENGLISH);
                        }
                        ttsReady = res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED;
                    } catch (Throwable ignored) {
                        ttsReady = false;
                    }
                }
            });
        } catch (Throwable ignored) {
            ttsReady = false;
        }
    }

    private AudioAttributes buildMediaAttributes() {
        return new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .build();
    }

    private int requestMediaAudioFocus() {
        try {
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return AudioManager.AUDIOFOCUS_REQUEST_FAILED;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (audioFocusRequest == null) {
                    audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(buildMediaAttributes())
                        .setAcceptsDelayedFocusGain(true)
                        .setWillPauseWhenDucked(false)
                        .setOnAudioFocusChangeListener(focusChangeListener)
                        .build();
                }
                return am.requestAudioFocus(audioFocusRequest);
            }
        } catch (Throwable ignored) {
            // AudioFocus is best-effort
        }
        return AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }

    private void populateAudioInfo(JSObject target) {
        try {
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            int vol = am.getStreamVolume(AudioManager.STREAM_MUSIC);
            int maxVol = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            boolean muted = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && am.isStreamMute(AudioManager.STREAM_MUSIC);
            target.put("streamVolume", vol);
            target.put("maxVolume", maxVol);
            target.put("isMuted", muted);
            target.put("ringerMode", am.getRingerMode());
            target.put("audioMode", am.getMode());

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                AudioDeviceInfo[] devices = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
                List<String> names = new ArrayList<>();
                for (AudioDeviceInfo d : devices) {
                    int t = d.getType();
                    if (t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                        if (!names.contains("扬声器")) names.add("扬声器");
                    } else if (t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || t == AudioDeviceInfo.TYPE_BLE_HEADSET) {
                        if (!names.contains("蓝牙音频")) names.add("蓝牙音频");
                    } else if (t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == AudioDeviceInfo.TYPE_WIRED_HEADSET || t == AudioDeviceInfo.TYPE_USB_HEADSET) {
                        if (!names.contains("有线/USB耳机")) names.add("有线/USB耳机");
                    }
                }
                target.put("outputs", String.join("+", names));
            }
        } catch (Throwable ignored) {
            // Best-effort diagnostics
        }
    }

    private File getCourseMediaFile(String courseId, boolean temp) {
        String safe = (courseId != null ? courseId : "default").replaceAll("[^a-zA-Z0-9._-]", "_");
        File dir = new File(getContext().getFilesDir(), COURSE_MEDIA_DIR);
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return new File(dir, safe + (temp ? ".media.tmp" : ".media"));
    }

    private long getSafeLong(PluginCall call, String key, long defaultValue) {
        JSObject data = call.getData();
        if (data == null || !data.has(key) || data.isNull(key)) {
            return defaultValue;
        }
        Object val = data.opt(key);
        if (val instanceof Number) {
            return Math.round(((Number) val).doubleValue());
        }
        try {
            return Long.parseLong(String.valueOf(val));
        } catch (Throwable ignored) {
            return defaultValue;
        }
    }

    // ---- Lock-Screen MediaSession & Background Handoff API ----

    @PluginMethod
    public void updateMediaSession(PluginCall call) {
        String courseId = call.getString("courseId", "");
        String title = call.getString("title", "EchoFrame 回声帧");
        long positionMs = getSafeLong(call, "positionMs", 0L);
        long durationMs = getSafeLong(call, "durationMs", 0L);
        boolean playing = Boolean.TRUE.equals(call.getBoolean("playing", false));
        float rate = call.getFloat("rate", currentRate);
        boolean loopCue = Boolean.TRUE.equals(call.getBoolean("loopCue", false));
        boolean useNativeAudio = Boolean.TRUE.equals(call.getBoolean("useNativeAudio", false));
        currentRate = rate;

        EchoFrameMediaService.CueItem[] cueArray = null;
        JSArray rawCues = call.getArray("cues");
        if (rawCues != null) {
            int len = rawCues.length();
            cueArray = new EchoFrameMediaService.CueItem[len];
            for (int i = 0; i < len; i++) {
                JSONObject obj = rawCues.optJSONObject(i);
                if (obj != null) {
                    cueArray[i] = new EchoFrameMediaService.CueItem(
                        obj.optLong("s", 0L),
                        obj.optLong("e", 0L),
                        obj.optString("en", ""),
                        obj.optString("zh", "")
                    );
                } else {
                    cueArray[i] = new EchoFrameMediaService.CueItem(0L, 0L, "", "");
                }
            }
        }

        File cached = getCourseMediaFile(courseId, false);
        String localMediaPath = (cached.exists() && cached.length() > 1024) ? cached.getAbsolutePath() : "";

        EchoFrameMediaService.updateSessionMetadata(
            getContext(),
            courseId,
            title,
            positionMs,
            durationMs,
            playing,
            rate,
            loopCue,
            useNativeAudio,
            localMediaPath,
            cueArray
        );
        call.resolve();
    }

    @PluginMethod
    public void syncPlaybackHeartbeat(PluginCall call) {
        long positionMs = getSafeLong(call, "positionMs", 0L);
        long durationMs = getSafeLong(call, "durationMs", 0L);
        boolean playing = Boolean.TRUE.equals(call.getBoolean("playing", false));
        float rate = call.getFloat("rate", currentRate);
        int cueIndex = call.getInt("cueIndex", -1);
        currentRate = rate;
        EchoFrameMediaService.updateHeartbeat(positionMs, durationMs, playing, rate, cueIndex);
        call.resolve();
    }

    @PluginMethod
    public void hasCachedMedia(PluginCall call) {
        String courseId = call.getString("courseId", "");
        File f = getCourseMediaFile(courseId, false);
        boolean exists = f.exists() && f.length() > 1024;
        JSObject ret = new JSObject();
        ret.put("cached", exists);
        ret.put("size", exists ? f.length() : 0L);
        ret.put("path", exists ? f.getAbsolutePath() : "");
        if (exists) {
            EchoFrameMediaService.setCachedMediaPath(courseId, f.getAbsolutePath());
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void beginMediaCache(PluginCall call) {
        String courseId = call.getString("courseId", "");
        try {
            File tmp = getCourseMediaFile(courseId, true);
            if (tmp.exists()) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
            call.resolve();
        } catch (Throwable e) {
            call.reject("beginMediaCache failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void appendMediaChunk(PluginCall call) {
        String courseId = call.getString("courseId", "");
        String dataBase64 = call.getString("dataBase64", "");
        if (dataBase64 == null || dataBase64.isEmpty()) {
            call.resolve();
            return;
        }
        try {
            byte[] bytes = Base64.decode(dataBase64, Base64.DEFAULT);
            File tmp = getCourseMediaFile(courseId, true);
            try (FileOutputStream out = new FileOutputStream(tmp, true)) {
                out.write(bytes);
            }
            call.resolve();
        } catch (Throwable e) {
            call.reject("appendMediaChunk failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void finishMediaCache(PluginCall call) {
        String courseId = call.getString("courseId", "");
        try {
            File tmp = getCourseMediaFile(courseId, true);
            File target = getCourseMediaFile(courseId, false);
            if (!tmp.exists() || tmp.length() <= 0) {
                call.reject("finishMediaCache: empty temp file");
                return;
            }
            if (target.exists()) {
                //noinspection ResultOfMethodCallIgnored
                target.delete();
            }
            if (!tmp.renameTo(target)) {
                call.reject("finishMediaCache: rename failed");
                return;
            }
            EchoFrameMediaService.setCachedMediaPath(courseId, target.getAbsolutePath());
            JSObject ret = new JSObject();
            ret.put("cached", true);
            ret.put("size", target.length());
            ret.put("path", target.getAbsolutePath());
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("finishMediaCache failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void deleteCachedMedia(PluginCall call) {
        String courseId = call.getString("courseId", "");
        try {
            File target = getCourseMediaFile(courseId, false);
            File tmp = getCourseMediaFile(courseId, true);
            if (target.exists()) {
                //noinspection ResultOfMethodCallIgnored
                target.delete();
            }
            if (tmp.exists()) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        } catch (Throwable ignored) {
            // Best-effort cleanup
        }
        call.resolve();
    }

    @PluginMethod
    public void getBackgroundState(PluginCall call) {
        Object[] st = EchoFrameMediaService.getNativeStatus();
        JSObject ret = new JSObject();
        ret.put("ready", (Boolean) st[0]);
        ret.put("playing", (Boolean) st[1]);
        ret.put("positionMs", (Integer) st[2]);
        ret.put("durationMs", (Integer) st[3]);
        ret.put("lastError", (String) st[5]);
        ret.put("inBackgroundHandoff", (Boolean) st[6]);
        ret.put("courseId", (String) st[7]);
        call.resolve(ret);
    }

    // ---- Existing Diagnostics, Beep, Bundled Asset Playback & TTS API ----

    @PluginMethod
    public void requestAudioFocus(PluginCall call) {
        int focusResult = requestMediaAudioFocus();
        JSObject ret = new JSObject();
        ret.put("granted", focusResult == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
        populateAudioInfo(ret);
        call.resolve(ret);
    }

    @PluginMethod
    public void getAudioDiagnostics(PluginCall call) {
        JSObject ret = new JSObject();
        populateAudioInfo(ret);
        Object[] st = EchoFrameMediaService.getNativeStatus();
        ret.put("mediaReady", (Boolean) st[0]);
        ret.put("mediaPlaying", (Boolean) st[1]);
        ret.put("positionMs", (Integer) st[2]);
        ret.put("durationMs", (Integer) st[3]);
        ret.put("loadedAsset", (String) st[4]);
        ret.put("lastError", (String) st[5]);
        ret.put("ttsReady", ttsReady);
        call.resolve(ret);
    }

    @PluginMethod
    public void testBeep(PluginCall call) {
        requestMediaAudioFocus();
        JSObject ret = new JSObject();
        populateAudioInfo(ret);
        try {
            final int sampleRate = 44100;
            final int durationMs = 360;
            final int numSamples = (sampleRate * durationMs) / 1000;
            final short[] pcm = new short[numSamples];
            final int half = numSamples / 2;
            for (int i = 0; i < numSamples; i++) {
                double freq = (i < half) ? 523.25 : 659.25; // C5 -> E5 pleasant chime
                int localIdx = (i < half) ? i : (i - half);
                int segLen = (i < half) ? half : (numSamples - half);
                double env = 1.0;
                if (localIdx < 400) env = localIdx / 400.0;
                else if (segLen - localIdx < 800) env = Math.max(0.0, (segLen - localIdx) / 800.0);
                double sample = Math.sin(2.0 * Math.PI * freq * i / sampleRate) * 0.45 * env;
                pcm[i] = (short) (sample * Short.MAX_VALUE);
            }

            int bufferBytes = pcm.length * 2;
            AudioTrack track = new AudioTrack.Builder()
                .setAudioAttributes(buildMediaAttributes())
                .setAudioFormat(
                    new AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(sampleRate)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build()
                )
                .setBufferSizeInBytes(bufferBytes)
                .setTransferMode(AudioTrack.MODE_STATIC)
                .build();

            track.write(pcm, 0, pcm.length);
            track.setVolume(1.0f);
            track.play();

            new Thread(() -> {
                try {
                    Thread.sleep(durationMs + 140L);
                } catch (InterruptedException ignored) {
                    // Ignore
                } finally {
                    try {
                        track.stop();
                    } catch (Exception ignored) {
                        // Ignore
                    }
                    try {
                        track.release();
                    } catch (Exception ignored) {
                        // Ignore
                    }
                }
            }).start();

            ret.put("played", true);
            call.resolve(ret);
        } catch (Throwable e) {
            ret.put("played", false);
            ret.put("error", e.getMessage());
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void playAsset(PluginCall call) {
        String asset = call.getString("asset", "jensen-audio.mp3");
        int positionMs = call.getInt("positionMs", -1);
        float rate = call.getFloat("rate", currentRate);
        Boolean muted = call.getBoolean("muted");
        currentRate = rate;

        try {
            int[] res = EchoFrameMediaService.playBundledAsset(getContext(), asset, positionMs, rate, muted);
            JSObject ret = new JSObject();
            ret.put("playing", res[0] == 1);
            ret.put("durationMs", res[1]);
            ret.put("positionMs", res[2]);
            populateAudioInfo(ret);
            call.resolve(ret);
        } catch (IOException | RuntimeException e) {
            call.reject("Native MediaPlayer failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void pauseAsset(PluginCall call) {
        EchoFrameMediaService.pauseNativePlayback();
        call.resolve();
    }

    @PluginMethod
    public void seekAsset(PluginCall call) {
        int positionMs = call.getInt("positionMs", 0);
        EchoFrameMediaService.seekNativePlayback(positionMs);
        call.resolve();
    }

    @PluginMethod
    public void setAssetRate(PluginCall call) {
        float rate = call.getFloat("rate", 1.0f);
        currentRate = rate;
        EchoFrameMediaService.setNativeRate(rate);
        call.resolve();
    }

    @PluginMethod
    public void setAssetMuted(PluginCall call) {
        boolean muted = Boolean.TRUE.equals(call.getBoolean("muted", false));
        EchoFrameMediaService.setNativeMuted(muted);
        call.resolve();
    }

    @PluginMethod
    public void getAssetStatus(PluginCall call) {
        Object[] st = EchoFrameMediaService.getNativeStatus();
        JSObject ret = new JSObject();
        ret.put("ready", (Boolean) st[0]);
        ret.put("playing", (Boolean) st[1]);
        ret.put("positionMs", (Integer) st[2]);
        ret.put("durationMs", (Integer) st[3]);
        ret.put("lastError", (String) st[5]);
        call.resolve(ret);
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        float rate = call.getFloat("rate", 1.0f);
        JSObject ret = new JSObject();

        if (text == null || text.trim().isEmpty()) {
            ret.put("spoken", false);
            call.resolve(ret);
            return;
        }

        synchronized (ttsLock) {
            if (!ttsReady || tts == null) {
                ret.put("spoken", false);
                call.resolve(ret);
                return;
            }
            requestMediaAudioFocus();
            float clamped = Math.max(0.5f, Math.min(2.0f, rate));
            tts.setSpeechRate(clamped);
            int res = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "ef_" + System.currentTimeMillis());
            ret.put("spoken", res == TextToSpeech.SUCCESS);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void stopSpeech(PluginCall call) {
        synchronized (ttsLock) {
            if (tts != null) {
                try {
                    tts.stop();
                } catch (Exception ignored) {
                    // Ignore
                }
            }
        }
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        EchoFrameMediaService.setEventListener(null);
        synchronized (ttsLock) {
            ttsReady = false;
            if (tts != null) {
                try {
                    tts.stop();
                    tts.shutdown();
                } catch (Exception ignored) {
                    // Ignore
                }
                tts = null;
            }
        }
        super.handleOnDestroy();
    }
}
