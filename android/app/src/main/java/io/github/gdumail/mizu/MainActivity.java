package io.github.gdumail.mizu;

import android.content.res.Configuration;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.view.Display;
import android.view.DisplayCutout;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.WebView;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Immersive, edge-to-edge game view.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        hideSystemBars();
        // let the soundtrack start on the title screen without waiting for a tap
        getBridge().getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
        publishCutoutSoon();
        preferFastestRefresh();
    }

    /**
     * Ask for the screen's fastest refresh rate (90, 120 Hz...) at the current resolution: many
     * phones keep apps they don't know at 60 Hz otherwise. The game can still hold 60 itself.
     */
    private void preferFastestRefresh() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        Display d = getWindowManager().getDefaultDisplay();
        Display.Mode cur = d.getMode(), best = cur;
        for (Display.Mode m : d.getSupportedModes()) {
            if (m.getPhysicalWidth() == cur.getPhysicalWidth() && m.getPhysicalHeight() == cur.getPhysicalHeight()
                    && m.getRefreshRate() > best.getRefreshRate()) best = m;
        }
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.preferredDisplayModeId = best.getModeId();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) lp.preferredRefreshRate = best.getRefreshRate();
        getWindow().setAttributes(lp);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) { hideSystemBars(); publishCutoutSoon(); }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        publishCutoutSoon();
    }

    private void hideSystemBars() {
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        c.hide(WindowInsetsCompat.Type.systemBars());
    }

    /** The page may still be loading: tell it a few times. */
    private void publishCutoutSoon() {
        View decor = getWindow().getDecorView();
        for (int ms : new int[] { 300, 1200, 3000 }) decor.postDelayed(this::publishCutout, ms);
    }

    /**
     * How far the camera cutout reaches down into each top corner, in CSS pixels (0 when that
     * corner is free, as with a centred punch-hole camera). The page uses it to place the HUD as
     * high as it can go, instead of the full-width safe area.
     */
    private void publishCutout() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return;
        View decor = getWindow().getDecorView();
        WindowInsets insets = decor.getRootWindowInsets();
        int w = decor.getWidth();
        if (insets == null || w <= 0) return;
        float d = getResources().getDisplayMetrics().density;
        float left = 0, right = 0;
        DisplayCutout cut = insets.getDisplayCutout();
        if (cut != null) {
            for (Rect b : cut.getBoundingRects()) {
                if (b.top > b.height()) continue;              // only cutouts along the top edge
                if (b.left < w * 0.3f) left = Math.max(left, b.bottom / d);
                if (b.right > w * 0.7f) right = Math.max(right, b.bottom / d);
            }
        }
        WebView web = getBridge() != null ? getBridge().getWebView() : null;
        if (web == null) return;
        final String js = "(function(s){s.setProperty('--cut-l','" + left + "px');s.setProperty('--cut-r','" + right + "px');})(document.documentElement.style)";
        web.post(() -> web.evaluateJavascript(js, null));
    }
}
