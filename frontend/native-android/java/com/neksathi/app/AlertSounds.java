package com.neksathi.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.media.AudioAttributes;
import android.media.MediaMetadataRetriever;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.OpenableColumns;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * The customer's own alert sound: a file they pick on their phone (a song, a
 * recording, any audio). It is copied to the phone's Notifications/Nek Sathi
 * folder (Android 10+) or the app's own folder (older Android), long MP3 / WAV
 * files are cut to the first 30 seconds, and a notification channel is made
 * that plays it. The server then sends that vehicle's / tag's / zone's alerts
 * to this channel, so the alert rings with the customer's sound even when the
 * app is closed. Also plays a sound for a preview or while the app is open.
 */
final class AlertSounds {
    static final long MAX_BYTES = 20L * 1024 * 1024;   // bigger files are refused
    static final long KEEP_MS = 30_000L;                // longer MP3 / WAV are cut to this

    static final class TooBig extends Exception { }

    static final class Saved {
        Uri uri;
        String channel;
        String title;
        boolean cut;
    }

    private AlertSounds() { }

    private static String displayName(ContentResolver cr, Uri src) {
        try (Cursor c = cr.query(src, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String n = c.getString(0);
                if (n != null && !n.trim().isEmpty()) return n.trim();
            }
        } catch (Exception ignored) { }
        String last = src.getLastPathSegment();
        return last != null ? last : "My sound";
    }

    private static long size(ContentResolver cr, Uri src) {
        try (Cursor c = cr.query(src, new String[]{OpenableColumns.SIZE}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getLong(0);
        } catch (Exception ignored) { }
        return -1;
    }

    private static long durationMs(Context ctx, Uri src) {
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(ctx, src);
            String d = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            return d != null ? Long.parseLong(d) : -1;
        } catch (Exception e) {
            return -1;
        } finally {
            try { r.release(); } catch (Exception ignored) { }
        }
    }

    private static String extOf(String name) {
        int i = name.lastIndexOf('.');
        return i >= 0 && i < name.length() - 1 ? name.substring(i + 1).toLowerCase(Locale.ROOT) : "";
    }

    // Some file managers say "application/octet-stream": go by the file's extension then.
    private static String audioMime(String mime, String ext) {
        if (mime != null && mime.startsWith("audio/")) return mime;
        switch (ext) {
            case "m4a": case "mp4": return "audio/mp4";
            case "aac": return "audio/aac";
            case "ogg": case "opus": return "audio/ogg";
            case "wav": return "audio/x-wav";
            case "amr": return "audio/amr";
            case "flac": return "audio/flac";
            case "3gp": return "audio/3gpp";
            default: return "audio/mpeg";
        }
    }

    private static String extFor(String mime, String ext) {
        if (!ext.isEmpty() && ext.length() <= 5) return "." + ext;
        if (mime.contains("mp4")) return ".m4a";
        if (mime.contains("ogg")) return ".ogg";
        if (mime.contains("wav")) return ".wav";
        if (mime.contains("aac")) return ".aac";
        return ".mp3";
    }

    // Size of the ID3 tag (title, cover photo…) at the start of an MP3.
    private static long id3Size(ContentResolver cr, Uri src) {
        try (InputStream in = cr.openInputStream(src)) {
            byte[] b = new byte[10];
            if (in == null || in.read(b) != 10) return 0;
            if (b[0] != 'I' || b[1] != 'D' || b[2] != '3') return 0;
            long s = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
            return s + 10 + ((b[5] & 0x10) != 0 ? 10 : 0);
        } catch (Exception e) {
            return 0;
        }
    }

    // How many bytes to keep so a long MP3 / WAV plays about 30 seconds.
    // -1 = keep the whole file (short sound, or a format that cannot be cut).
    private static long keepBytes(ContentResolver cr, Uri src, String mime, long size, long durMs) {
        if (size <= 0 || durMs <= KEEP_MS + 3000) return -1;
        boolean mp3 = mime.contains("mpeg") || mime.contains("mp3");
        boolean wav = mime.contains("wav");
        if (!mp3 && !wav) return -1;
        long head = mp3 ? id3Size(cr, src) : 44;
        long audio = size - head;
        if (audio <= 0) return -1;
        return head + audio * KEEP_MS / durMs;
    }

    private static void copy(ContentResolver cr, Uri src, OutputStream os, long limit) throws IOException {
        if (os == null) throw new IOException("cannot write the sound");
        try (InputStream in = cr.openInputStream(src); OutputStream out = os) {
            if (in == null) throw new IOException("cannot read the sound");
            byte[] buf = new byte[64 * 1024];
            long left = limit > 0 ? limit : Long.MAX_VALUE;
            long total = 0;
            int n;
            while (left > 0 && (n = in.read(buf, 0, (int) Math.min(buf.length, left))) > 0) {
                out.write(buf, 0, n);
                left -= n;
                total += n;
                if (total > MAX_BYTES) throw new IOException("too big");
            }
        }
    }

    private static String shortHash(String s) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-1").digest(s.getBytes("UTF-8"));
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 6; i++) sb.append(String.format(Locale.ROOT, "%02x", d[i]));
            return sb.toString();
        } catch (Exception e) {
            return Long.toHexString(System.nanoTime());
        }
    }

    /** Copy the picked file into a place the phone's notification system can play from. */
    static Saved save(Context ctx, Uri src) throws Exception {
        ContentResolver cr = ctx.getContentResolver();
        String title = displayName(cr, src);
        String ext = extOf(title);
        String mime = audioMime(cr.getType(src), ext);
        long size = size(cr, src);
        if (size > MAX_BYTES) throw new TooBig();
        long keep = keepBytes(cr, src, mime, size, durationMs(ctx, src));
        String file = "nek_" + System.currentTimeMillis() + extFor(mime, ext);
        Uri out;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.Audio.Media.DISPLAY_NAME, file);
            cv.put(MediaStore.Audio.Media.MIME_TYPE, mime);
            cv.put(MediaStore.Audio.Media.RELATIVE_PATH, Environment.DIRECTORY_NOTIFICATIONS + "/Nek Sathi");
            cv.put(MediaStore.Audio.Media.IS_NOTIFICATION, 1);
            cv.put(MediaStore.Audio.Media.IS_MUSIC, 0);
            cv.put(MediaStore.Audio.Media.IS_PENDING, 1);
            out = cr.insert(MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), cv);
            if (out == null) throw new IOException("could not save the sound");
            try {
                copy(cr, src, cr.openOutputStream(out), keep);
            } catch (Exception e) {
                try { cr.delete(out, null, null); } catch (Exception ignored) { }
                throw e;
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.Audio.Media.IS_PENDING, 0);
            cr.update(out, done, null, null);
        } else {
            File dir = ctx.getExternalFilesDir(Environment.DIRECTORY_NOTIFICATIONS);
            if (dir == null) throw new IOException("no storage");
            if (!dir.exists() && !dir.mkdirs()) throw new IOException("no storage");
            File f = new File(dir, file);
            copy(cr, src, new FileOutputStream(f), keep);
            out = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", f);
            // The notification sound is played by the system UI: let it read the file.
            ctx.grantUriPermission("com.android.systemui", out, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        }
        Saved s = new Saved();
        s.uri = out;
        s.title = title.length() > 80 ? title.substring(0, 80) : title;
        s.cut = keep > 0;
        s.channel = "nek_cus_" + shortHash(out.toString() + "|" + System.nanoTime());
        return s;
    }

    /** A high-importance, lock-screen-visible channel that rings with this sound. */
    static void makeChannel(Context ctx, String id, Uri sound, String title) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        String name = "Alert · " + (title.length() > 40 ? title.substring(0, 40) : title);
        NotificationChannel ch = new NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Nek Sathi alerts with your own sound");
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        ch.enableVibration(true);
        ch.enableLights(true);
        ch.setSound(sound, new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build());
        nm.createNotificationChannel(ch);
    }

    /** The sound of one of our channels (null if the channel is not on this phone). */
    static Uri channelSound(Context ctx, String id) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        NotificationChannel ch = nm != null ? nm.getNotificationChannel(id) : null;
        return ch != null ? ch.getSound() : null;
    }

    // ----------------------------------------------------------- playing a sound
    private static MediaPlayer player;
    private static final Handler HANDLER = new Handler(Looper.getMainLooper());

    /** Play once (a preview, or an alert while the app is open), at most maxMs. */
    static synchronized void play(Context ctx, Uri uri, boolean alert, long maxMs) {
        stop();
        MediaPlayer p = new MediaPlayer();
        try {
            p.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(alert ? AudioAttributes.USAGE_NOTIFICATION : AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
            p.setDataSource(ctx.getApplicationContext(), uri);
            p.setOnCompletionListener(x -> stop());
            p.prepare();
            p.start();
            player = p;
            HANDLER.postDelayed(AlertSounds::stop, Math.max(1000, maxMs));
        } catch (Exception e) {
            try { p.release(); } catch (Exception ignored) { }
        }
    }

    static synchronized void stop() {
        HANDLER.removeCallbacksAndMessages(null);
        if (player != null) {
            try { player.stop(); } catch (Exception ignored) { }
            try { player.release(); } catch (Exception ignored) { }
            player = null;
        }
    }
}
