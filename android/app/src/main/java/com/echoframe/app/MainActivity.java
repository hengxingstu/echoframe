package com.echoframe.app;

import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final String PREFS_META = "echoframe_app_meta";
    private static final String KEY_LAST_VERSION_CODE = "last_version_code";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Register native MediaPlayer + AudioTrack + TTS plugin BEFORE super.onCreate() so JS sees it immediately
        registerPlugin(EchoFrameAudioPlugin.class);
        super.onCreate(savedInstanceState);

        // Route hardware volume keys directly to media stream
        setVolumeControlStream(AudioManager.STREAM_MUSIC);

        // Ensure WebView media playback requires no extra gesture, allows local media access,
        // and clears stale HTTP disk cache automatically on overwrite upgrades (preserving localStorage)
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            WebSettings ws = webView.getSettings();
            ws.setMediaPlaybackRequiresUserGesture(false);
            ws.setAllowFileAccess(true);
            ws.setAllowContentAccess(true);
            clearWebViewCacheOnUpgrade(webView);
        }
    }

    private void clearWebViewCacheOnUpgrade(WebView webView) {
        try {
            PackageInfo pInfo = getPackageManager().getPackageInfo(getPackageName(), 0);
            long currentVersion = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? pInfo.getLongVersionCode()
                : getLegacyVersionCode(pInfo);
            SharedPreferences prefs = getSharedPreferences(PREFS_META, MODE_PRIVATE);
            long lastVersion = prefs.getLong(KEY_LAST_VERSION_CODE, -1L);
            if (lastVersion != currentVersion) {
                webView.clearCache(true);
                prefs.edit().putLong(KEY_LAST_VERSION_CODE, currentVersion).apply();
            }
        } catch (Throwable ignored) {
            // Best-effort cache cleanup
        }
    }

    @SuppressWarnings("deprecation")
    private long getLegacyVersionCode(PackageInfo pInfo) {
        return pInfo.versionCode;
    }
}
