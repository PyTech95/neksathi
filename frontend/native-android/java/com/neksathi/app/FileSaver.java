package com.neksathi.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/**
 * Files the app makes for the user (QR sticker PNG / PDF, business card QR,
 * payment bill, CSV): saved where the user can find them, or put in the app's
 * cache for the share sheet. The web view cannot do this itself (a download
 * link does nothing inside the app).
 */
final class FileSaver {
    static final String FOLDER = "Nek Sathi";

    private FileSaver() {}

    /** A safe file name (no folders, no characters Android refuses). */
    static String cleanName(String name, String fallback) {
        String n = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\r\\n\\t]+", "-").trim();
        if (n.isEmpty() || n.startsWith(".")) n = fallback;
        return n.length() > 120 ? n.substring(n.length() - 120) : n;
    }

    /** Base64 (plain or a data: URL) to bytes. */
    static byte[] decode(String data) {
        String b = data == null ? "" : data;
        int comma = b.indexOf(',');
        if (b.startsWith("data:") && comma > 0) b = b.substring(comma + 1);
        return Base64.decode(b, Base64.DEFAULT);
    }

    /**
     * Android 10 and newer: Downloads/Nek Sathi (shows in Files and Downloads,
     * no permission needed). Older phones: the app's own Download folder.
     * Returns a content:// address other apps can open.
     */
    static Uri saveToDownloads(Context ctx, byte[] data, String name, String mime) throws IOException {
        if (Build.VERSION.SDK_INT >= 29) {
            ContentResolver cr = ctx.getContentResolver();
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + FOLDER);
            v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (uri == null) throw new IOException("could not create the file");
            try (OutputStream out = cr.openOutputStream(uri)) {
                if (out == null) throw new IOException("could not write the file");
                out.write(data);
            } catch (IOException e) {
                try { cr.delete(uri, null, null); } catch (Exception ignored) { }
                throw e;
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            cr.update(uri, done, null, null);
            return uri;
        }
        File dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) dir = new File(ctx.getCacheDir(), "downloads");
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("no storage");
        File f = unique(dir, name);
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(data);
        }
        return FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", f);
    }

    /** A copy in the app's cache, for the share sheet. */
    static Uri cacheForShare(Context ctx, byte[] data, String name) throws IOException {
        File dir = new File(ctx.getCacheDir(), "share");
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("no storage");
        File f = new File(dir, name);
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(data);
        }
        return FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", f);
    }

    static String folderLabel() {
        return Build.VERSION.SDK_INT >= 29 ? Environment.DIRECTORY_DOWNLOADS + "/" + FOLDER : FOLDER;
    }

    private static File unique(File dir, String name) {
        File f = new File(dir, name);
        if (!f.exists()) return f;
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int i = 1; i < 500; i++) {
            f = new File(dir, base + " (" + i + ")" + ext);
            if (!f.exists()) return f;
        }
        return new File(dir, base + "-" + System.currentTimeMillis() + ext);
    }
}
