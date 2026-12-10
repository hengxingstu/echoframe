package com.echoframe.app;

import android.media.AudioManager;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Register native MediaPlayer + TTS plugin BEFORE super.onCreate() so JS sees it immediately
        registerPlugin(EchoFrameAudioPlugin.class);
        super.onCreate(savedInstanceState);

        // Route hardware volume keys directly to media stream
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
    }
}
