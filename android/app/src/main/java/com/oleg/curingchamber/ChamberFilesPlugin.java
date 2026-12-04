package com.oleg.curingchamber;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

@CapacitorPlugin(name = "ChamberFiles")
public class ChamberFilesPlugin extends Plugin {
    @PluginMethod
    public void saveCsv(PluginCall call) {
        String name = call.getString("name");
        String csv = call.getString("csv");
        if (!validate(call, name, csv)) return;
        openSavePicker(call, name, "text/csv");
    }

    @PluginMethod
    public void saveWorkbook(PluginCall call) {
        String name = call.getString("name");
        String workbook = call.getString("base64");
        if (name == null || !name.matches("[a-zA-Z0-9_-]{1,80}\\.xlsx") ||
            workbook == null || workbook.isEmpty() || workbook.length() > 8_000_000) {
            call.reject("Invalid or oversized Excel export.");
            return;
        }
        openSavePicker(call, name, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    }

    private void openSavePicker(PluginCall call, String name, String mimeType) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mimeType)
            .putExtra(Intent.EXTRA_TITLE, name);
        getActivity().runOnUiThread(() -> {
            try {
                startActivityForResult(call, intent, "writeDocument");
            } catch (RuntimeException error) {
                call.reject("Could not open Android’s save-file picker.");
            }
        });
    }

    @PluginMethod
    public void shareCsv(PluginCall call) {
        String name = call.getString("name");
        String csv = call.getString("csv");
        if (!validate(call, name, csv)) return;
        try {
            Path file = Files.createTempDirectory(getContext().getCacheDir().toPath(), "csv-").resolve(name);
            Files.write(file, csv.getBytes(StandardCharsets.UTF_8));
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file.toFile());
            Intent share = new Intent(Intent.ACTION_SEND)
                .setType("text/csv")
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            share.setClipData(ClipData.newRawUri(name, uri));
            getActivity().runOnUiThread(() -> {
                try {
                    getActivity().startActivity(Intent.createChooser(share, "Share CSV"));
                    call.resolve();
                } catch (RuntimeException error) {
                    call.reject("Could not open Android sharing.");
                }
            });
        } catch (IOException | RuntimeException error) {
            call.reject("Could not prepare the CSV for sharing.");
        }
    }

    private boolean validate(PluginCall call, String name, String csv) {
        if (name != null && name.matches("[a-zA-Z0-9_-]{1,80}\\.csv") &&
            csv != null && !csv.isEmpty() && csv.length() <= 2_000_000) return true;
        call.reject("Invalid CSV export.");
        return false;
    }

    @ActivityCallback
    private void writeDocument(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        Uri destination = data != null ? data.getData() : null;
        if (result.getResultCode() != Activity.RESULT_OK || destination == null) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        getBridge().execute(() -> {
            try {
                String workbook = call.getString("base64");
                byte[] contents = workbook == null
                    ? call.getString("csv").getBytes(StandardCharsets.UTF_8)
                    : Base64.decode(workbook, Base64.NO_WRAP);
                try (OutputStream output = getContext().getContentResolver().openOutputStream(destination, "w")) {
                    if (output == null) throw new IOException("Destination unavailable");
                    output.write(contents);
                }
                call.resolve(new JSObject().put("saved", true));
            } catch (IOException | SecurityException | IllegalArgumentException error) {
                call.reject("Could not write the file.");
            }
        });
    }
}
