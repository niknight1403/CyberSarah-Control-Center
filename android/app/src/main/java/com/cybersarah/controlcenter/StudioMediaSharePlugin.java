package com.cybersarah.controlcenter;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Shares only the six branded files bundled in the local APK, never arbitrary paths or URLs. */
@CapacitorPlugin(name = "StudioMediaShare")
public class StudioMediaSharePlugin extends Plugin {
    private static final Pattern NAME = Pattern.compile("(mira|jules|nika)\\.[a-f0-9]{32}\\.(jpg|mp4)");
    private static final int MAX_BYTES = 2 * 1024 * 1024;

    @PluginMethod
    public void share(PluginCall call) {
        String filename = call.getString("assetName", "");
        Matcher match = NAME.matcher(filename);
        if (!match.matches()) {
            call.reject("Not a bundled Studio asset.");
            return;
        }

        String extension = match.group(2);
        File folder = new File(getContext().getCacheDir(), "studio-share");
        File target = new File(folder, "cybersarah-" + match.group(1) + "." + extension);
        try {
            if (!folder.isDirectory() && !folder.mkdirs() && !folder.isDirectory()) throw new IOException("Cache");
            try (InputStream source = getContext().getAssets().open("public/assets/assets/persona-media/" + filename);
                 FileOutputStream output = new FileOutputStream(target)) {
                byte[] buffer = new byte[8192];
                int total = 0;
                for (int count; (count = source.read(buffer)) != -1;) {
                    total += count;
                    if (total > MAX_BYTES) throw new IOException("Size");
                    output.write(buffer, 0, count);
                }
                if (total == 0) throw new IOException("Empty");
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", target);
            Intent share = new Intent(Intent.ACTION_SEND).setType(extension.equals("mp4") ? "video/mp4" : "image/jpeg");
            share.putExtra(Intent.EXTRA_STREAM, uri);
            share.setClipData(ClipData.newRawUri("CyberSarah Studio", uri));
            share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().runOnUiThread(() -> {
                try {
                    getActivity().startActivity(Intent.createChooser(share, "CyberSarah Studio-Datei teilen"));
                    call.resolve();
                } catch (RuntimeException error) {
                    call.reject("The Android share sheet could not open.");
                }
            });
        } catch (IOException | RuntimeException error) {
            call.reject("The bundled Studio file could not be shared.");
        }
    }
}
