package com.oleg.curingchamber;

import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;
import java.util.UUID;

@CapacitorPlugin(name = "ChamberSpeech")
public class ChamberSpeechPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private TextToSpeech engine;
    private PluginCall pending;
    private String utterance;
    private boolean ready;
    private boolean failed;

    @Override
    public void load() {
        main.post(() -> engine = new TextToSpeech(getContext(), status -> main.post(() -> {
            if (engine == null) return;
            ready = status == TextToSpeech.SUCCESS
                && engine.setLanguage(Locale.US) >= TextToSpeech.LANG_AVAILABLE;
            failed = !ready;
            if (ready) {
                engine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) {}
                    @Override public void onDone(String id) { main.post(() -> finish(id, null)); }
                    @Override public void onError(String id) { main.post(() -> finish(id, "Could not play the spoken reply.")); }
                });
            }
            if (pending != null) startPending();
        })));
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text");
        if (text == null || text.trim().isEmpty() || text.length() > 1500) {
            call.reject("A short reply is required.");
            return;
        }
        main.post(() -> {
            cancelPending();
            pending = call;
            utterance = UUID.randomUUID().toString();
            String id = utterance;
            main.postDelayed(() -> {
                if (!id.equals(utterance)) return;
                if (engine != null) engine.stop();
                finish(id, "Spoken reply timed out.");
            }, 30000);
            startPending();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        main.post(() -> {
            cancelPending();
            call.resolve();
        });
    }

    private void startPending() {
        if (failed || (ready && engine.speak(pending.getString("text"), TextToSpeech.QUEUE_FLUSH, null, utterance) == TextToSpeech.ERROR)) {
            finish(utterance, "Android text-to-speech is unavailable.");
        }
    }

    private void finish(String id, String error) {
        if (pending == null || !id.equals(utterance)) return;
        PluginCall call = pending;
        pending = null;
        utterance = null;
        if (error == null) call.resolve();
        else call.reject(error);
    }

    private void cancelPending() {
        if (engine != null) engine.stop();
        if (pending != null) finish(utterance, null);
    }

    @Override
    protected void handleOnDestroy() {
        main.post(() -> {
            cancelPending();
            if (engine != null) engine.shutdown();
            engine = null;
        });
    }
}
