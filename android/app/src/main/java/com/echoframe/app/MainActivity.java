package com.echoframe.app;

import android.Manifest;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final String PREFS_META = "echoframe_app_meta";
    private static final String KEY_LAST_VERSION_CODE = "last_version_code";
    private static final String KEY_NOTIF_PROMPTED = "notif_perm_prompted";
    private static final int REQ_POST_NOTIFICATIONS = 4109;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Register native MediaPlayer + Lock-Screen MediaService + AudioTrack + TTS plugin BEFORE super.onCreate()
        registerPlugin(EchoFrameAudioPlugin.class);
        super.onCreate(savedInstanceState);

        // Route hardware volume keys directly to media stream
        setVolumeControlStream(AudioManager.STREAM_MUSIC);

        // Request POST_NOTIFICATIONS once on Android 13+ so system lock-screen media widget displays cleanly
        requestNotificationPermissionIfNeeded();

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

    @Override
    public void onPause() {
        // Hand off playback to native ForegroundService BEFORE super.onPause() pauses WebView
        EchoFrameAudioPlugin.onHostActivityPause(this);
        super.onPause();
    }

    @Override
    public void onResume() {
        super.onResume();
        // Sync foreground WebView back to the exact live position from native MediaService
        EchoFrameAudioPlugin.onHostActivityResume();
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        try {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
                return;
            }
            SharedPreferences prefs = getSharedPreferences(PREFS_META, MODE_PRIVATE);
            if (!prefs.getBoolean(KEY_NOTIF_PROMPTED, false)) {
                prefs.edit().putBoolean(KEY_NOTIF_PROMPTED, true).apply();
                requestPermissions(new String[]{ Manifest.permission.POST_NOTIFICATIONS }, REQ_POST_NOTIFICATIONS);
            }
        } catch (Throwable ignored) {
            // Best-effort permission request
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
