package com.oleg.curingchamber;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ChamberSpeechPlugin.class);
        registerPlugin(ChamberFilesPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            private boolean handlingBack;

            @Override
            public void handleOnBackPressed() {
                if (handlingBack) return;
                handlingBack = true;
                WebView webView = getBridge().getWebView();
                webView.evaluateJavascript(
                    "window.handleCuringChamberBack ? window.handleCuringChamberBack() : null",
                    result -> {
                        handlingBack = false;
                        if ("true".equals(result)) return;
                        if ("null".equals(result) && webView.canGoBack()) {
                            webView.goBack();
                        } else {
                            finish();
                        }
                    }
                );
            }
        });
    }
}
