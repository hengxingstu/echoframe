package com.echoframe.app;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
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
import java.util.Locale;

@CapacitorPlugin(name = "EchoFrameAudio")
public class EchoFrameAudioPlugin extends Plugin {
    private final Object mediaLock = new Object();
    private MediaPlayer mediaPlayer;
    private String loadedAssetPath;
    private boolean mediaPrepared = false;
    private boolean isMuted = false;
    private float currentRate = 1.0f;
    private float appliedRate = 1.0f;

    private final Object ttsLock = new Object();
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;

    @Override
    public void load() {
        super.load();
        tts = new TextToSpeech(getContext(), status -> {
            synchronized (ttsLock) {
                if (status != TextToSpeech.SUCCESS || tts == null) {
                    ttsReady = false;
                    return;
                }
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
                tts.setAudioAttributes(attrs);

                int res = tts.setLanguage(Locale.US);
                if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                    res = tts.setLanguage(Locale.UK);
                }
                if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                    res = tts.setLanguage(Locale.ENGLISH);
                }
                ttsReady = res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED;
            }
        });
    }

    private void requestMediaAudioFocus() {
        try {
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
                AudioFocusRequest req = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(attrs)
                    .build();
                am.requestAudioFocus(req);
            }
        } catch (Exception ignored) {
            // AudioFocus is best-effort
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

    private void ensureLoadedLocked(String assetName) throws IOException {
        String normalized = assetName.startsWith("public/") ? assetName : "public/" + assetName;
        if (mediaPlayer != null && mediaPrepared && normalized.equals(loadedAssetPath)) {
            return;
        }
        releasePlayerLocked();

        MediaPlayer mp = new MediaPlayer();
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build();
        mp.setAudioAttributes(attrs);

        try {
            AssetFileDescriptor afd = getContext().getAssets().openFd(normalized);
            try {
                mp.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
            } finally {
                afd.close();
            }
        } catch (IOException compressedAssetErr) {
            // Fallback: extract asset to cache file if compressed in APK
            File cached = new File(getContext().getCacheDir(), new File(normalized).getName());
            try (InputStream in = getContext().getAssets().open(normalized);
                 FileOutputStream out = new FileOutputStream(cached)) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                }
            }
            mp.setDataSource(cached.getAbsolutePath());
        }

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
                // Keep playing at current rate if device does not support speed change
            }
        }
    }

    @PluginMethod
    public void playAsset(PluginCall call) {
        String asset = call.getString("asset", "demo-audio.mp3");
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
                    mediaPlayer.seekTo(target);
                }
                mediaPlayer.start();
                applyRateLocked(rate);

                JSObject ret = new JSObject();
                ret.put("playing", true);
                ret.put("durationMs", mediaPlayer.getDuration());
                ret.put("positionMs", mediaPlayer.getCurrentPosition());
                call.resolve(ret);
            } catch (Exception e) {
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
                    mediaPlayer.seekTo(target);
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
            } else {
                ret.put("ready", false);
                ret.put("playing", false);
                ret.put("positionMs", 0);
                ret.put("durationMs", 0);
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
                tts.stop();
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
                tts.stop();
                tts.shutdown();
                tts = null;
            }
        }
        super.handleOnDestroy();
    }
}
