package com.echoframe.app;

import android.media.AudioManager;
import android.os.Bundle;
import android.webkit.WebSettings;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Register native MediaPlayer + AudioTrack + TTS plugin BEFORE super.onCreate() so JS sees it immediately
        registerPlugin(EchoFrameAudioPlugin.class);
        super.onCreate(savedInstanceState);

        // Route hardware volume keys directly to media stream
        setVolumeControlStream(AudioManager.STREAM_MUSIC);

        // Ensure WebView media playback requires no extra gesture and allows local media access
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebSettings ws = getBridge().getWebView().getSettings();
            ws.setMediaPlaybackRequiresUserGesture(false);
            ws.setAllowFileAccess(true);
            ws.setAllowContentAccess(true);
        }
    }
}
