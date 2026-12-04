package com.oleg.curingchamber;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "ChamberFiles")
public class ChamberFilesPlugin extends Plugin {
    @PluginMethod
    public void saveCsv(PluginCall call) {
        String name = call.getString("name");
        String csv = call.getString("csv");
        if (name == null || !name.matches("[a-zA-Z0-9_-]{1,80}\\.csv") ||
            csv == null || csv.isEmpty() || csv.length() > 2_000_000) {
            call.reject("Invalid CSV export.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("text/csv")
            .putExtra(Intent.EXTRA_TITLE, name);
        getActivity().runOnUiThread(() -> {
            try {
                startActivityForResult(call, intent, "writeCsv");
            } catch (RuntimeException error) {
                call.reject("Could not open Android’s save-file picker.");
            }
        });
    }

    @ActivityCallback
    private void writeCsv(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        Uri destination = data != null ? data.getData() : null;
        if (result.getResultCode() != Activity.RESULT_OK || destination == null) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        getBridge().execute(() -> {
            try {
                try (OutputStream output = getContext().getContentResolver().openOutputStream(destination, "w")) {
                    if (output == null) throw new IOException("Destination unavailable");
                    output.write(call.getString("csv").getBytes(StandardCharsets.UTF_8));
                }
                call.resolve(new JSObject().put("saved", true));
            } catch (IOException | SecurityException error) {
                call.reject("Could not write the CSV file.");
            }
        });
    }
}
