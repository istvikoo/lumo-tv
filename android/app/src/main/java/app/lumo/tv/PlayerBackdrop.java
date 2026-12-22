package app.lumo.tv;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import android.util.LruCache;
import android.widget.ImageView;

import java.io.IOException;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

final class PlayerBackdrop {
    static final LruCache<String, String> pending = new LruCache<>(1);
    // The web screen asks for its picture early. The player then opens with it already drawn.
    private static final LruCache<String, Bitmap> ready = new LruCache<>(1);
    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private static final OkHttpClient client = new OkHttpClient.Builder()
        .callTimeout(15, java.util.concurrent.TimeUnit.SECONDS).build();
    private final ImageView view;
    private boolean closed;

    PlayerBackdrop(ImageView view, String session) {
        this.view = view;
        String src = session == null ? null : pending.remove(session);
        if (src == null) return;
        Bitmap bitmap = ready.get(src);
        if (bitmap != null) {
            view.setImageBitmap(bitmap);
            return;
        }
        prepare(src, () -> view.post(() -> {
            Bitmap late = ready.get(src);
            if (closed || late == null) return;
            view.setAlpha(0f);
            view.setImageBitmap(late);
            view.animate().alpha(1).setDuration(250);
        }));
    }

    static void prepare(String src, Runnable done) {
        worker.execute(() -> {
            try {
                if (ready.get(src) == null) {
                    Bitmap bitmap = load(src);
                    if (bitmap != null) ready.put(src, bitmap);
                }
            } catch (IOException | IllegalArgumentException ignored) {
                // Artwork is optional and must never block playback.
            }
            done.run();
        });
    }

    private static Bitmap load(String src) throws IOException {
        byte[] bytes;
        if (src.startsWith("https://") || src.startsWith("http://")) {
            try (Response response = client.newCall(new Request.Builder().url(src).build()).execute()) {
                if (!response.isSuccessful() || response.body() == null) return null;
                var source = response.body().source();
                if (source.request(6 * 1024 * 1024)) return null;
                bytes = source.readByteArray();
            }
        } else if (src.startsWith("data:image/") && src.length() < 8000000) {
            bytes = Base64.decode(src.substring(src.indexOf(',') + 1), Base64.DEFAULT);
        } else return null;
        // Enough for a TV screen without allocating an original-size image.
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
        opts.inJustDecodeBounds = false;
        opts.inSampleSize = 1;
        while (Math.max(opts.outWidth, opts.outHeight) / opts.inSampleSize > 1280) opts.inSampleSize *= 2;
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
    }

    void close() {
        closed = true;
        view.setImageDrawable(null);
    }
}
