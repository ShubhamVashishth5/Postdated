package app.postdated;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;

import androidx.activity.result.ActivityResult;
import androidx.core.content.IntentCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * Files in and out of the app.
 *
 * In: a file opened with "Open with Postdated" (ACTION_VIEW) or shared to the app
 * (ACTION_SEND) is held until the web layer takes it. The web layer reads its bytes
 * straight from the content URI through Capacitor's local server, without base64.
 *
 * Out: saveAs lets the user pick where to save a file the web layer wrote to the cache.
 */
@CapacitorPlugin(name = "PostdatedFiles")
public class PostdatedFilesPlugin extends Plugin {

    private JSObject pending;

    @Override
    public void load() {
        receive(getActivity().getIntent(), false);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        receive(intent, true);
    }

    private void receive(Intent intent, boolean notify) {
        if (intent == null) return;
        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(intent.getAction())) {
            uri = intent.getData();
        } else if (Intent.ACTION_SEND.equals(intent.getAction())) {
            uri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
        }
        if (uri == null) return;

        synchronized (this) {
            pending = describe(uri);
        }
        // Handled; don't hand the same file over again if the activity is recreated.
        intent.setAction(Intent.ACTION_MAIN);
        if (notify) notifyListeners("fileReceived", new JSObject());
    }

    private JSObject describe(Uri uri) {
        String name = null;
        long size = -1;
        try (Cursor c = getContext().getContentResolver()
                .query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int nameIndex = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int sizeIndex = c.getColumnIndex(OpenableColumns.SIZE);
                if (nameIndex >= 0) name = c.getString(nameIndex);
                if (sizeIndex >= 0 && !c.isNull(sizeIndex)) size = c.getLong(sizeIndex);
            }
        } catch (Exception ignored) {
            // Some providers don't support queries; fall back to the URI.
        }
        if (name == null) name = uri.getLastPathSegment();

        JSObject file = new JSObject();
        file.put("uri", uri.toString());
        file.put("name", name != null ? name : "file");
        file.put("size", size);
        file.put("mimeType", getContext().getContentResolver().getType(uri));
        return file;
    }

    /** Returns { file?: { uri, name, size, mimeType } } and forgets it. */
    @PluginMethod
    public void takePendingFile(PluginCall call) {
        JSObject result = new JSObject();
        synchronized (this) {
            if (pending != null) result.put("file", pending);
            pending = null;
        }
        call.resolve(result);
    }

    /** { path: file:// URI inside the app cache, name, mimeType } -> { saved: boolean } */
    @PluginMethod
    public void saveAs(PluginCall call) {
        String name = call.getString("name");
        if (name == null || cacheFile(call.getString("path")) == null) {
            call.reject("Nothing to save");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(call.getString("mimeType", "application/octet-stream"));
        intent.putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, intent, "saveAsResult");
    }

    @ActivityCallback
    private void saveAsResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            JSObject r = new JSObject();
            r.put("saved", false);
            call.resolve(r);
            return;
        }
        Uri target = data.getData();
        File source = cacheFile(call.getString("path"));
        getBridge().execute(() -> {
            try (InputStream in = new FileInputStream(source);
                 OutputStream out = getContext().getContentResolver().openOutputStream(target, "wt")) {
                if (out == null) throw new IOException("Couldn't open the destination");
                byte[] buffer = new byte[1 << 16];
                int n;
                while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
                JSObject r = new JSObject();
                r.put("saved", true);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Couldn't save the file", e);
            }
        });
    }

    /** Only files under the app's cache directory may be saved out. */
    private File cacheFile(String fileUri) {
        if (fileUri == null) return null;
        try {
            File file = new File(Uri.parse(fileUri).getPath()).getCanonicalFile();
            File cache = getContext().getCacheDir().getCanonicalFile();
            if (file.getPath().startsWith(cache.getPath() + File.separator) && file.isFile()) return file;
        } catch (IOException ignored) {
            // fall through
        }
        return null;
    }
}
