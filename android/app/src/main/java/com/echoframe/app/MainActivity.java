package com.echoframe.app;

import android.media.AudioAttributes;
import android.media.AudioManager;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import java.util.Locale;

public class MainActivity extends BridgeActivity {
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private final Object ttsLock = new Object();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Route hardware volume keys directly to media stream
        setVolumeControlStream(AudioManager.STREAM_MUSIC);

        // Allow seamless JS-driven audio/video playback & expose native Android TTS
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            WebSettings settings = webView.getSettings();
            if (settings != null) {
                settings.setMediaPlaybackRequiresUserGesture(false);
            }
            webView.addJavascriptInterface(new AndroidTtsBridge(), "EchoFrameAndroidTTS");
        }

        tts = new TextToSpeech(this, status -> {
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
                    res = tts.setLanguage(Locale.ENGLISH);
                }
                ttsReady = res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED;
            }
        });
    }

    @Override
    public void onDestroy() {
        synchronized (ttsLock) {
            ttsReady = false;
            if (tts != null) {
                tts.stop();
                tts.shutdown();
                tts = null;
            }
        }
        super.onDestroy();
    }

    private final class AndroidTtsBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            synchronized (ttsLock) {
                return ttsReady && tts != null;
            }
        }

        @JavascriptInterface
        public boolean speak(String text, float rate) {
            if (text == null || text.trim().isEmpty()) {
                return false;
            }
            synchronized (ttsLock) {
                if (!ttsReady || tts == null) {
                    return false;
                }
                float clamped = Math.max(0.5f, Math.min(2.0f, rate));
                tts.setSpeechRate(clamped);
                String utteranceId = "ef_" + System.currentTimeMillis();
                int result = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId);
                return result == TextToSpeech.SUCCESS;
            }
        }

        @JavascriptInterface
        public void stop() {
            synchronized (ttsLock) {
                if (tts != null) {
                    tts.stop();
                }
            }
        }
    }
}
