package com.mitzvotplus.app;

import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import java.util.Locale;

/**
 * Bottom navigation above the Android system buttons (owner's report, 03.12.2026).
 * Capacitor's SystemBars plugin hands the insets to the page (CSS variable or env()), but an inset
 * injected before the page has loaded is lost, and some WebViews report env() as 0. Here the activity
 * measures how far the WebView itself reaches under the navigation buttons and gives the page
 * --nav-overlap; index.css takes the larger of the two. When the WebView is already padded above the
 * buttons (older WebViews) the overlap is 0, so nothing is added twice.
 */
public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) return;
        webView.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> injectNavOverlap());
    }

    @Override
    public void onResume() {
        super.onResume();
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) return;
        // The page may still be loading: measure again once it has had time to start.
        webView.postDelayed(this::injectNavOverlap, 500);
        webView.postDelayed(this::injectNavOverlap, 2000);
        webView.postDelayed(this::injectNavOverlap, 5000);
    }

    private void injectNavOverlap() {
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) return;
        View decor = getWindow().getDecorView();
        WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(decor);
        if (insets == null) return;
        Insets nav = insets.getInsets(WindowInsetsCompat.Type.navigationBars());
        int[] loc = new int[2];
        webView.getLocationOnScreen(loc);
        int webBottom = loc[1] + webView.getHeight();
        int navTop = decor.getHeight() - nav.bottom;
        int overlapPx = Math.max(0, Math.min(nav.bottom, webBottom - navTop));
        float density = getResources().getDisplayMetrics().density;
        int overlapDp = Math.round(overlapPx / density);
        String js = String.format(
            Locale.US,
            "try{document.documentElement.style.setProperty('--nav-overlap','%dpx')}catch(e){}",
            overlapDp
        );
        webView.evaluateJavascript(js, null);
    }
}
