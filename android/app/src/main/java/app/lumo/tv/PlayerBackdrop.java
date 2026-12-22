package app.lumo.tv;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import android.util.LruCache;
import android.widget.ImageView;

import java.io.IOException;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import okhttp3.Call;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

final class PlayerBackdrop {
    static final LruCache<String, String> pending = new LruCache<>(1);
    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ImageView view;
    private Call call;
    private boolean closed;

    PlayerBackdrop(ImageView view, String session, OkHttpClient client) {
        this.view = view;
        String src = session == null ? null : pending.remove(session);
        if (src == null) return;
        if (src.startsWith("https://") || src.startsWith("http://")) {
            try {
                call = client.newCall(new Request.Builder().url(src).build());
            } catch (IllegalArgumentException ignored) { return; }
        }
        worker.execute(() -> {
            try {
                byte[] bytes;
                if (call != null) {
                    try (Response response = call.execute()) {
                        if (!response.isSuccessful() || response.body() == null) return;
                        var source = response.body().source();
                        if (source.request(6 * 1024 * 1024)) return;
                        bytes = source.readByteArray();
                    }
                } else if (src.startsWith("data:image/") && src.length() < 8000000) {
                    bytes = Base64.decode(src.substring(src.indexOf(',') + 1), Base64.DEFAULT);
                } else return;
                // Enough for a TV screen without allocating an original-size image.
                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
                opts.inJustDecodeBounds = false;
                opts.inSampleSize = 1;
                while (Math.max(opts.outWidth, opts.outHeight) / opts.inSampleSize > 1280) opts.inSampleSize *= 2;
                Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
                view.post(() -> {
                    if (closed) return;
                    view.setAlpha(0f);
                    view.setImageBitmap(bitmap);
                    view.animate().alpha(1).setDuration(250);
                });
            } catch (IOException | IllegalArgumentException ignored) {
                // Artwork is optional and must never block playback.
            }
        });
    }

    void close() {
        closed = true;
        if (call != null) call.cancel();
        view.setImageDrawable(null);
    }
}
