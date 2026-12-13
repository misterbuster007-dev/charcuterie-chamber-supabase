package com.oleg.curingchamber;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.browser.auth.AuthTabIntent;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final long BACK_EXIT_WINDOW_MS = 3000;
    private final ActivityResultLauncher<Intent> ewelinkLauncher =
            AuthTabIntent.registerActivityResultLauncher(this, result -> {
                if (getBridge() == null) return;
                var plugin = getBridge().getPlugin("ChamberOAuth");
                if (plugin != null && plugin.getInstance() instanceof ChamberOAuthPlugin chamberOAuth) {
                    if (result.resultCode == AuthTabIntent.RESULT_OK) {
                        chamberOAuth.handleReturn(result.resultUri);
                    } else {
                        chamberOAuth.handleTabClosed();
                    }
                }
            });

    void openEwelinkAuthTab(Uri url) {
        new AuthTabIntent.Builder().build().launch(ewelinkLauncher, url, ChamberOAuthPlugin.RETURN_SCHEME);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ChamberSpeechPlugin.class);
        registerPlugin(ChamberFilesPlugin.class);
        registerPlugin(ChamberOAuthPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            private boolean handlingBack;
            private long exitPromptUntil;
            private Toast exitPrompt;

            @Override
            public void handleOnBackPressed() {
                if (handlingBack) return;
                handlingBack = true;
                long pressedAt = SystemClock.elapsedRealtime();
                WebView webView = getBridge().getWebView();
                webView.evaluateJavascript(
                    "window.dismissCuringChamberBackLayer ? window.dismissCuringChamberBackLayer() : null",
                    result -> {
                        handlingBack = false;
                        if ("true".equals(result)) {
                            exitPromptUntil = 0;
                            if (exitPrompt != null) exitPrompt.cancel();
                            return;
                        }
                        if (webView.canGoBack() && !"false".equals(result)) {
                            exitPromptUntil = 0;
                            webView.goBack();
                            return;
                        }
                        if (pressedAt < exitPromptUntil) {
                            exitPromptUntil = 0;
                            if (exitPrompt != null) exitPrompt.cancel();
                            if (!moveTaskToBack(true)) finish();
                            return;
                        }
                        exitPromptUntil = SystemClock.elapsedRealtime() + BACK_EXIT_WINDOW_MS;
                        exitPrompt = Toast.makeText(MainActivity.this, "Press Back again to exit", Toast.LENGTH_SHORT);
                        exitPrompt.show();
                    }
                );
            }
        });
    }
}
