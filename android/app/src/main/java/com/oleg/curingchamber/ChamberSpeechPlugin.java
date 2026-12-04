package com.oleg.curingchamber;

import android.Manifest;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.Locale;
import java.util.UUID;

@CapacitorPlugin(
    name = "ChamberSpeech",
    permissions = @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
)
public class ChamberSpeechPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private TextToSpeech engine;
    private PluginCall pending;
    private String utterance;
    private boolean ready;
    private boolean failed;
    private SpeechRecognizer recognizer;
    private PluginCall listening;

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
            if (listening != null) finishListening(listening, "", null);
            call.resolve();
        });
    }

    @PluginMethod
    public void listen(PluginCall call) {
        main.post(() -> {
            if (listening != null) finishListening(listening, "", null);
            listening = call;
            if (getPermissionState("microphone") == PermissionState.GRANTED) {
                startListening(call, true);
            } else {
                requestPermissionForAlias("microphone", call, "microphonePermission");
            }
        });
    }

    @PermissionCallback
    private void microphonePermission(PluginCall call) {
        main.post(() -> {
            if (listening != call) return;
            if (getPermissionState("microphone") == PermissionState.GRANTED) startListening(call, true);
            else finishListening(call, null, "Allow microphone access in Android settings.");
        });
    }

    private void startListening(PluginCall call, boolean preferOffline) {
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            finishListening(call, null, "Android speech recognition is unavailable. Try keyboard dictation.");
            return;
        }
        try {
            SpeechRecognizer active = SpeechRecognizer.createSpeechRecognizer(getContext());
            recognizer = active;
            active.setRecognitionListener(new RecognitionListener() {
                @Override public void onReadyForSpeech(Bundle params) {}
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float rmsdB) {}
                @Override public void onBufferReceived(byte[] buffer) {}
                @Override public void onEndOfSpeech() {}
                @Override public void onPartialResults(Bundle partialResults) {}
                @Override public void onEvent(int eventType, Bundle params) {}
                @Override public void onResults(Bundle results) {
                    if (recognizer != active) return;
                    ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    finishListening(call, matches == null || matches.isEmpty() ? "" : matches.get(0), null);
                }
                @Override public void onError(int error) {
                    if (recognizer != active) return;
                    if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                        finishListening(call, "", null);
                    } else if (error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED || error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE) {
                        if (preferOffline) {
                            recognizer = null;
                            active.destroy();
                            main.post(() -> {
                                if (listening == call) startListening(call, false);
                            });
                        } else {
                            finishListening(call, null, "Android couldn't load US English speech recognition. Check your device's speech language settings.");
                        }
                    } else {
                        finishListening(call, null, "Android speech recognition could not complete (" + error + ").");
                    }
                }
            });
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
                .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, preferOffline)
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            active.startListening(intent);
            main.postDelayed(() -> {
                if (recognizer == active) finishListening(call, "", null);
            }, 20000);
        } catch (RuntimeException error) {
            finishListening(call, null, "Could not start Android speech recognition.");
        }
    }

    private void finishListening(PluginCall call, String text, String error) {
        if (listening != call) return;
        listening = null;
        if (recognizer != null) {
            recognizer.cancel();
            recognizer.destroy();
            recognizer = null;
        }
        if (error != null) {
            call.reject(error);
        } else {
            JSObject result = new JSObject();
            result.put("text", text);
            call.resolve(result);
        }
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
            if (listening != null) finishListening(listening, "", null);
            if (engine != null) engine.shutdown();
            engine = null;
        });
    }
}
