package dev.cmwang.mibandpulse;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * Saves a file where the user picks, with the system's own file picker (no storage permission).
 *
 * The bytes go to a private temporary file first: Capacitor keeps the arguments of a call that opens
 * another screen in the activity's saved state, which crashes above about 1 MB.
 */
@CapacitorPlugin(name = "PulseFiles")
public class PulseFilesPlugin extends Plugin {

    private File stagedFile() {
        return new File(getContext().getCacheDir(), "pulse-export.tmp");
    }

    @PluginMethod
    public void stage(PluginCall call) {
        String data = call.getString("data");
        if (data == null) {
            call.reject("Missing data.");
            return;
        }
        try (OutputStream out = new FileOutputStream(stagedFile())) {
            out.write(Base64.decode(data, Base64.DEFAULT));
        } catch (IOException | IllegalArgumentException ex) {
            stagedFile().delete();
            call.reject("Could not prepare the file.", ex);
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void save(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/gzip")
            .putExtra(Intent.EXTRA_TITLE, call.getString("name", "backup.json.gz"));
        startActivityForResult(call, intent, "onPicked");
    }

    @ActivityCallback
    private void onPicked(PluginCall call, ActivityResult result) {
        Uri target = result.getData() == null ? null : result.getData().getData();
        boolean picked = result.getResultCode() == Activity.RESULT_OK && target != null;
        if (!picked) {
            finish(call, false, null);
            return;
        }
        // The chosen place can be a cloud drive, so don't write on the main thread.
        new Thread(() -> {
            try (
                InputStream in = new FileInputStream(stagedFile());
                OutputStream out = getContext().getContentResolver().openOutputStream(target, "wt")
            ) {
                if (out == null) throw new IOException("The chosen place cannot be written to.");
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                out.flush();
            } catch (IOException | SecurityException ex) {
                finish(call, false, ex);
                return;
            }
            finish(call, true, null);
        }).start();
    }

    private void finish(PluginCall call, boolean saved, Exception error) {
        stagedFile().delete();
        if (call == null) return;
        if (error != null) {
            call.reject("Could not save the file.", error);
            return;
        }
        JSObject ret = new JSObject();
        ret.put("saved", saved);
        call.resolve(ret);
    }
}
