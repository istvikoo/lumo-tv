package app.lumo.tv;

import android.content.Context;
import android.os.SystemClock;
import android.text.TextUtils;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import org.json.JSONException;
import org.json.JSONObject;

/** Poll the same TorrServer that serves the selected file. */
final class TorrentStats {
    private final Context localized;
    private final OkHttpClient client;
    private final Request request;
    private Call pending;
    private boolean closed;
    private long lastRefresh = Long.MIN_VALUE / 2;
    private volatile JSONObject latest;

    TorrentStats(Context localized, OkHttpClient client, HttpUrl stream, String auth) {
        this.localized = localized;
        this.client = client;
        request = statsRequest(stream, auth);
    }

    private static Request statsRequest(HttpUrl stream, String auth) {
        String hash = stream.queryParameter("link");
        String path = stream.encodedPath();
        int index = path.endsWith("/stream") ? path.length() - 7 : path.lastIndexOf("/stream/");
        if (index < 0 || hash == null || hash.isEmpty()) return null;
        HttpUrl endpoint = stream.newBuilder().encodedPath(path.substring(0, index) + "/torrents")
            .query(null).fragment(null).build();
        try {
            JSONObject json = new JSONObject().put("action", "get").put("hash", hash);
            Request.Builder builder = new Request.Builder().url(endpoint)
                .post(RequestBody.create(json.toString(), MediaType.get("application/json")));
            if (auth != null && !auth.isEmpty()) builder.header("Authorization", auth);
            return builder.build();
        } catch (JSONException e) {
            return null;
        }
    }

    synchronized void refresh(long intervalMs) {
        long now = SystemClock.elapsedRealtime();
        if (closed || request == null || pending != null || now - lastRefresh < intervalMs) return;
        lastRefresh = now;
        pending = client.newCall(request);
        pending.timeout().timeout(6, TimeUnit.SECONDS);
        pending.enqueue(new Callback() {
            @Override public void onFailure(Call call, IOException e) { finish(call, null); }
            @Override public void onResponse(Call call, Response response) {
                JSONObject stats = null;
                try (Response result = response) {
                    if (result.isSuccessful() && result.body() != null) {
                        stats = new JSONObject(result.body().string());
                    }
                } catch (IOException | JSONException ignored) { }
                finish(call, stats);
            }
        });
    }

    private synchronized void finish(Call call, JSONObject stats) {
        if (pending != call) return;
        pending = null;
        if (!closed) {
            // Large season packs may include thousands of file entries.
            if (stats != null) stats.remove("file_stats");
            latest = stats;
        }
    }

    synchronized void close() {
        closed = true;
        latest = null;
        if (pending != null) pending.cancel();
        pending = null;
    }

    float downloadMbps() {
        JSONObject stats = latest;
        double bytes = stats == null ? -1 : stats.optDouble("download_speed", -1);
        return bytes >= 0 ? (float)(bytes * 8 / 1_000_000) : Float.NaN;
    }

    /** Nobody to download from yet. */
    boolean searching() {
        JSONObject stats = latest;
        return stats != null && stats.optLong("active_peers", -1) == 0 && stats.optDouble("download_speed", 0) <= 0;
    }

    String summary() {
        JSONObject stats = latest;
        return stats == null ? "" : speeds(stats, false);
    }

    String report() {
        JSONObject stats = latest;
        if (stats == null) return "";
        List<String> lines = new ArrayList<>();
        String speeds = speeds(stats, true);
        if (!speeds.isEmpty()) lines.add(speeds);
        List<String> peers = new ArrayList<>();
        addNumber(peers, stats, "active_peers", R.string.torrent_peers);
        addNumber(peers, stats, "connected_seeders", R.string.torrent_seeds);
        if (!peers.isEmpty()) lines.add(TextUtils.join("   ", peers));
        double loaded = stats.optDouble("loaded_size", -1);
        double total = stats.optDouble("torrent_size", -1);
        if (loaded >= 0 && total > 0) {
            lines.add(localized.getString(R.string.torrent_loaded_total, loaded / 1073741824, total / 1073741824));
        } else if (loaded >= 0) {
            lines.add(localized.getString(R.string.torrent_loaded, loaded / 1073741824));
        } else if (total > 0) {
            lines.add(localized.getString(R.string.torrent_total, total / 1073741824));
        }
        return TextUtils.join("\n", lines);
    }

    private String speeds(JSONObject stats, boolean report) {
        List<String> fields = new ArrayList<>();
        addSpeed(fields, stats, "download_speed", R.string.torrent_download_speed);
        if (report) addSpeed(fields, stats, "upload_speed", R.string.torrent_upload_speed);
        else addNumber(fields, stats, "active_peers", R.string.torrent_peers);
        return TextUtils.join("   ", fields);
    }

    private void addSpeed(List<String> fields, JSONObject stats, String field, int label) {
        double speed = stats.optDouble(field, -1);
        if (speed >= 0) fields.add(localized.getString(label, speed / 1048576));
    }

    private void addNumber(List<String> fields, JSONObject stats, String field, int label) {
        long number = stats.optLong(field, -1);
        if (number >= 0) fields.add(localized.getString(label, number));
    }
}
