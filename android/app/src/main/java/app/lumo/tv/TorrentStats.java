package app.lumo.tv;

import android.content.Context;
import android.os.SystemClock;
import android.text.TextUtils;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import org.json.JSONArray;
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
    private volatile long receivedAt, aheadBytes = -1;
    private long received = -1;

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
        HttpUrl endpoint = stream.newBuilder().encodedPath(path.substring(0, index) + "/cache")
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
                        // The cache state includes the same torrent status as /torrents.
                        JSONObject cache = new JSONObject(result.body().string());
                        stats = cache.optJSONObject("Torrent");
                        if (stats == null) throw new JSONException("No torrent status");
                        stats.put("ahead", ahead(cache));
                        // TorrServer leaves zero values out of its answer.
                        for (String field : new String[]{"download_speed", "upload_speed", "active_peers", "connected_seeders"})
                            if (!stats.has(field)) stats.put(field, 0);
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
            if (stats != null) {
                stats.remove("file_stats");
                // loaded_size shrinks when the server evicts pieces. This counter only grows.
                long bytes = stats.optLong("bytes_read_useful_data", 0);
                if (received >= 0 && bytes != received) receivedAt = SystemClock.elapsedRealtime();
                received = bytes;
            }
            aheadBytes = stats == null ? -1 : stats.optLong("ahead", -1);
            latest = stats;
        }
    }

    synchronized void close() {
        closed = true;
        latest = null;
        if (pending != null) pending.cancel();
        pending = null;
    }

    /** The swarm has delivered data within the last 20 seconds. */
    boolean alive() {
        long at = receivedAt;
        return at > 0 && SystemClock.elapsedRealtime() - at < 20000;
    }

    /** Data the server already holds past the piece being read. -1 = unknown. */
    long aheadBytes() { return aheadBytes; }

    private static long ahead(JSONObject cache) {
        JSONArray readers = cache.optJSONArray("Readers");
        JSONObject pieces = cache.optJSONObject("Pieces");
        // With several readers there is no telling which one is ours.
        if (readers == null || readers.length() != 1 || pieces == null) return -1;
        Set<Integer> complete = new HashSet<>();
        for (Iterator<String> ids = pieces.keys(); ids.hasNext(); ) {
            JSONObject piece = pieces.optJSONObject(ids.next());
            if (piece != null && piece.optBoolean("Completed")) complete.add(piece.optInt("Id"));
        }
        int next = readers.optJSONObject(0).optInt("Reader") + 1, first = next;
        while (complete.contains(next)) next++;
        return (next - first) * cache.optLong("PiecesLength");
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
        return stats == null ? "" : speeds(stats);
    }

    /** -1 = unknown */
    long peers() {
        JSONObject stats = latest;
        return stats == null ? -1 : stats.optLong("active_peers", -1);
    }

    List<String[]> rows() {
        List<String[]> rows = new ArrayList<>();
        JSONObject stats = latest;
        if (stats == null) return rows;
        long peers = stats.optLong("active_peers", -1), seeds = stats.optLong("connected_seeders", -1);
        if (peers >= 0 || seeds >= 0) rows.add(new String[]{localized.getString(R.string.torrent_peers_seeds),
            (peers < 0 ? "—" : peers) + " · " + (seeds < 0 ? "—" : seeds)});
        double loaded = stats.optDouble("loaded_size", -1) / 1073741824, total = stats.optDouble("torrent_size", -1) / 1073741824;
        if (loaded >= 0) rows.add(new String[]{localized.getString(R.string.torrent_loaded),
            total > 0 ? localized.getString(R.string.torrent_of, loaded, total) : localized.getString(R.string.torrent_size, loaded)});
        else if (total > 0) rows.add(new String[]{localized.getString(R.string.torrent_total), localized.getString(R.string.torrent_size, total)});
        double upload = stats.optDouble("upload_speed", -1);
        if (upload >= 0) rows.add(new String[]{localized.getString(R.string.torrent_upload),
            localized.getString(R.string.torrent_upload_speed, upload / 1048576)});
        return rows;
    }

    private String speeds(JSONObject stats) {
        List<String> fields = new ArrayList<>();
        addSpeed(fields, stats, "download_speed", R.string.torrent_download_speed);
        addNumber(fields, stats, "active_peers", R.string.torrent_peers);
        return TextUtils.join("     ", fields);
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
