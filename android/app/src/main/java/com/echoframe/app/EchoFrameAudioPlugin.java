package com.echoframe.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.os.Build;
import android.speech.tts.TextToSpeech;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

@CapacitorPlugin(name = "EchoFrameAudio")
public class EchoFrameAudioPlugin extends Plugin {
    private static final String CACHE_PREFIX = "ef_v6_";

    private final Object mediaLock = new Object();
    private MediaPlayer mediaPlayer;
    private String loadedAssetPath;
    private boolean mediaPrepared = false;
    private boolean isMuted = false;
    private float currentRate = 1.0f;
    private float appliedRate = 1.0f;
    private volatile String lastMediaError = "";

    private final Object ttsLock = new Object();
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;

    private final AudioManager.OnAudioFocusChangeListener focusChangeListener = focusChange -> {
        // Keep media playback uninterrupted on transient ducks; system handles volume ducking
    };
    private AudioFocusRequest audioFocusRequest;

    @Override
    public void load() {
        super.load();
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

    private void abandonMediaAudioFocus() {
        try {
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
                am.abandonAudioFocusRequest(audioFocusRequest);
            }
        } catch (Throwable ignored) {
            // Ignore abandon errors
        }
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

    private void releasePlayerLocked() {
        mediaPrepared = false;
        loadedAssetPath = null;
        appliedRate = 1.0f;
        if (mediaPlayer != null) {
            try {
                if (mediaPlayer.isPlaying()) {
                    mediaPlayer.stop();
                }
            } catch (Exception ignored) {
                // Ignore stop errors
            }
            try {
                mediaPlayer.release();
            } catch (Exception ignored) {
                // Ignore release errors
            }
            mediaPlayer = null;
        }
    }

    private File extractAssetToCache(String normalizedAssetPath) throws IOException {
        String safeName = CACHE_PREFIX + normalizedAssetPath.replace('/', '_');
        File cached = new File(getContext().getCacheDir(), safeName);
        if (cached.exists() && cached.length() > 1024) {
            return cached;
        }
        File tmp = new File(getContext().getCacheDir(), safeName + ".tmp");
        try (InputStream in = getContext().getAssets().open(normalizedAssetPath);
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

    private void ensureLoadedLocked(String assetName) throws IOException {
        String normalized = assetName.startsWith("public/") ? assetName : "public/" + assetName;
        if (mediaPlayer != null && mediaPrepared && normalized.equals(loadedAssetPath)) {
            return;
        }
        releasePlayerLocked();
        lastMediaError = "";

        // Always extract to a local cache file so MediaPlayer uses a clean filesystem path
        // (avoids APK AssetFileDescriptor offset/alignment quirks across OEM ROMs)
        File cachedFile = extractAssetToCache(normalized);

        MediaPlayer mp = new MediaPlayer();
        mp.setAudioAttributes(buildMediaAttributes());
        mp.setOnErrorListener((player, what, extra) -> {
            lastMediaError = "MediaPlayer error (" + what + ", " + extra + ")";
            synchronized (mediaLock) {
                mediaPrepared = false;
            }
            return true;
        });
        mp.setDataSource(cachedFile.getAbsolutePath());
        mp.prepare();

        float vol = isMuted ? 0.0f : 1.0f;
        mp.setVolume(vol, vol);
        mediaPlayer = mp;
        loadedAssetPath = normalized;
        mediaPrepared = true;
        appliedRate = 1.0f;
    }

    private void applyRateLocked(float rate) {
        currentRate = Math.max(0.5f, Math.min(2.0f, rate));
        if (mediaPlayer == null || !mediaPrepared) {
            return;
        }
        if (Math.abs(currentRate - appliedRate) < 0.01f) {
            return;
        }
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
                // Keep playing at current rate if device rejects playback params
            }
        }
    }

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
        synchronized (mediaLock) {
            ret.put("mediaReady", mediaPrepared);
            ret.put("mediaPlaying", mediaPlayer != null && mediaPrepared && mediaPlayer.isPlaying());
            ret.put("positionMs", mediaPlayer != null && mediaPrepared ? mediaPlayer.getCurrentPosition() : 0);
            ret.put("durationMs", mediaPlayer != null && mediaPrepared ? mediaPlayer.getDuration() : 0);
            ret.put("loadedAsset", loadedAssetPath != null ? loadedAssetPath : "");
            ret.put("lastError", lastMediaError);
        }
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

        synchronized (mediaLock) {
            try {
                if (muted != null) {
                    isMuted = muted;
                }
                ensureLoadedLocked(asset);
                requestMediaAudioFocus();
                float vol = isMuted ? 0.0f : 1.0f;
                mediaPlayer.setVolume(vol, vol);
                if (positionMs >= 0) {
                    int dur = Math.max(0, mediaPlayer.getDuration());
                    int target = Math.max(0, Math.min(dur, positionMs));
                    int cur = mediaPlayer.getCurrentPosition();
                    if (Math.abs(cur - target) > 140) {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            mediaPlayer.seekTo(target, MediaPlayer.SEEK_CLOSEST);
                        } else {
                            mediaPlayer.seekTo(target);
                        }
                    }
                }
                if (!mediaPlayer.isPlaying()) {
                    mediaPlayer.start();
                }
                applyRateLocked(rate);

                JSObject ret = new JSObject();
                ret.put("playing", mediaPlayer.isPlaying());
                ret.put("durationMs", mediaPlayer.getDuration());
                ret.put("positionMs", mediaPlayer.getCurrentPosition());
                populateAudioInfo(ret);
                call.resolve(ret);
            } catch (Throwable e) {
                lastMediaError = String.valueOf(e.getMessage());
                call.reject("Native MediaPlayer failed: " + e.getMessage());
            }
        }
    }

    @PluginMethod
    public void pauseAsset(PluginCall call) {
        synchronized (mediaLock) {
            if (mediaPlayer != null && mediaPrepared) {
                try {
                    if (mediaPlayer.isPlaying()) {
                        mediaPlayer.pause();
                    }
                } catch (Exception ignored) {
                    // Ignore pause error
                }
            }
            abandonMediaAudioFocus();
        }
        call.resolve();
    }

    @PluginMethod
    public void seekAsset(PluginCall call) {
        int positionMs = call.getInt("positionMs", 0);
        synchronized (mediaLock) {
            if (mediaPlayer != null && mediaPrepared) {
                int dur = Math.max(0, mediaPlayer.getDuration());
                int target = Math.max(0, Math.min(dur, positionMs));
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        mediaPlayer.seekTo(target, MediaPlayer.SEEK_CLOSEST);
                    } else {
                        mediaPlayer.seekTo(target);
                    }
                } catch (Exception ignored) {
                    // Ignore seek error
                }
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void setAssetRate(PluginCall call) {
        float rate = call.getFloat("rate", 1.0f);
        synchronized (mediaLock) {
            applyRateLocked(rate);
        }
        call.resolve();
    }

    @PluginMethod
    public void setAssetMuted(PluginCall call) {
        boolean muted = Boolean.TRUE.equals(call.getBoolean("muted", false));
        synchronized (mediaLock) {
            isMuted = muted;
            if (mediaPlayer != null && mediaPrepared) {
                float vol = isMuted ? 0.0f : 1.0f;
                mediaPlayer.setVolume(vol, vol);
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void getAssetStatus(PluginCall call) {
        JSObject ret = new JSObject();
        synchronized (mediaLock) {
            if (mediaPlayer != null && mediaPrepared) {
                ret.put("ready", true);
                ret.put("playing", mediaPlayer.isPlaying());
                ret.put("positionMs", mediaPlayer.getCurrentPosition());
                ret.put("durationMs", mediaPlayer.getDuration());
                ret.put("lastError", lastMediaError);
            } else {
                ret.put("ready", false);
                ret.put("playing", false);
                ret.put("positionMs", 0);
                ret.put("durationMs", 0);
                ret.put("lastError", lastMediaError);
            }
        }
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
        synchronized (mediaLock) {
            releasePlayerLocked();
        }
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
