package com.charcuteriehub.app;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ChamberOAuth")
public class ChamberOAuthPlugin extends Plugin {
    static final String RETURN_SCHEME = "com.charcuteriehub.app";

    @PluginMethod
    public void getReturnTarget(PluginCall call) {
        call.resolve(new JSObject().put("target", "android-charcuterie-hub"));
    }

    @Override
    public void load() {
        handleReturn(getActivity().getIntent().getData());
    }

    @PluginMethod
    public void openEwelink(PluginCall call) {
        Uri url = Uri.parse(call.getString("url", ""));
        if (!"https".equals(url.getScheme()) || !"c2ccdn.coolkit.cc".equals(url.getHost())
                || url.getUserInfo() != null || url.getPort() != -1
                || !"/oauth/index.html".equals(url.getPath())) {
            call.reject("Invalid eWeLink sign-in link.");
            return;
        }

        getActivity().runOnUiThread(() -> {
            try {
                ((MainActivity) getActivity()).openEwelinkAuthTab(url);
                call.resolve();
            } catch (RuntimeException error) {
                call.reject("Could not open the eWeLink sign-in tab.", error);
            }
        });
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        handleReturn(intent.getData());
    }

    void handleTabClosed() {
        notifyListeners("ewelinkTabClosed", new JSObject());
    }

    void handleReturn(Uri uri) {
        if (uri == null || !RETURN_SCHEME.equals(uri.getScheme()) || !"oauth".equals(uri.getHost())
                || !"/ewelink".equals(uri.getPath())) return;
        String state = uri.getQueryParameter("state");
        if (state == null || !state.matches("(?i)[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")) return;
        JSObject result = new JSObject();
        result.put("state", state);
        notifyListeners("ewelinkReturn", result, true);
    }
}
