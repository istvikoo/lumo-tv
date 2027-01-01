package app.lumo.tv;

import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import com.getcapacitor.JSArray;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ResultReceiver;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Opens a stream URL in an external video player (VLC, MX Player, Vimu, ...) and resolves
 * when the player is closed, with whatever it tells about where the user stopped:
 *   { code, player, position?, duration? (ms), endBy? }
 * "position" (ms, optional) in the call = where to start; 0 = from the beginning, whatever the player remembers.
 * Not every player answers; src/releases.ts playedEnough() decides what it means.
 *  - MX Player / Just Player: "position", "duration", "end_by" (need "return_result")
 *  - Vimu: the same extras; code 1 = played to the end, 0 = stopped, 4 = error
 *  - VLC: "extra_position", "extra_duration"
 */
@androidx.annotation.OptIn(markerClass = androidx.media3.common.util.UnstableApi.class)
@CapacitorPlugin(name = "ExternalPlayer")
public class ExternalPlayerPlugin extends Plugin {

    private static final String VLC = "org.videolan.vlc";
    private static final String VIMU = "net.gtvbox.videoplayer";
    private static final String LUMO = "lumo";

    /**
     * The window to name for a player. MX Player answers for http links only when it is started by
     * its class (its API page), VLC on Android 13+ as well; none = by the package alone.
     */
    private static String playerClass(String pkg) {
        switch (pkg) {
            case VLC: return "org.videolan.vlc.gui.video.VideoPlayerActivity";
            case "com.mxtech.videoplayer.ad": return "com.mxtech.videoplayer.ad.ActivityScreen";
            case "com.mxtech.videoplayer.pro": return "com.mxtech.videoplayer.ActivityScreen";
            default: return null;
        }
    }

    private ComponentName playerWindow(String pkg) {
        String cls = playerClass(pkg);
        if (cls == null) return null;
        ComponentName name = new ComponentName(pkg, cls);
        try {
            ActivityInfo info = getContext().getPackageManager().getActivityInfo(name, 0);
            return info.exported ? name : null;
        } catch (PackageManager.NameNotFoundException e) {
            return null; // another version: let the package decide
        }
    }

    private static void putStart(Intent intent, String player, int ms) {
        if (VIMU.equals(player)) {
            intent.putExtra("startfrom", ms);
            intent.putExtra("forceresume", false); // or Vimu asks about its own place
            return;
        }
        intent.putExtra("from_start", ms == 0); // VLC
        if (VLC.equals(player)) intent.putExtra("position", (long) ms);
        else intent.putExtra("position", ms); // MX Player, Just Player
        intent.putExtra("startfrom", ms); // Vimu picked in the "open with" window
    }

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("Порожнє посилання");
            return;
        }
        String title = call.getString("title", "");
        String pkg = call.getString("package", "");
        if (LUMO.equals(pkg)) {
            openEmbedded(call, url, title);
            return;
        }
        boolean chosen = pkg != null && !pkg.isEmpty();

        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(Uri.parse(url), "video/*");
        // No FLAG_ACTIVITY_NEW_TASK: with it Android cancels the result right away.
        intent.putExtra("title", title);          // MX Player, Just Player, Vimu
        intent.putExtra("forcename", title);      // Vimu
        intent.putExtra("android.intent.extra.TITLE", title);
        intent.putExtra("return_result", true);   // MX Player, Just Player: send the position back

        // who will really open it (decides how to read the answer)
        String player = chosen ? pkg : defaultPlayer(intent);
        call.getData().put("player", player);
        Integer from = call.getInt("position");
        if (from != null) putStart(intent, player, from);

        if (chosen) {
            intent.setPackage(pkg);
            intent.setComponent(playerWindow(pkg));
        }

        try {
            startActivityForResult(call, intent, "playerResult");
        } catch (ActivityNotFoundException e) {
            if (chosen) {
                // chosen player is not installed → let Android offer any player
                intent.setPackage(null);
                intent.setComponent(null);
                call.getData().put("player", defaultPlayer(intent));
                try {
                    startActivityForResult(call, intent, "playerResult");
                    return;
                } catch (ActivityNotFoundException ignored) { }
            }
            call.reject("Не знайдено відеоплеєра. Встанови VLC або MX Player.");
        }
    }

    // The activity supplies a return channel when it starts. Keep the latest
    // snapshot for recreation, and reject results from a previous playback.
    private String episodeSession;
    private ResultReceiver episodeReceiver;
    private Bundle latestEpisodes;

    static Bundle episodeData(PluginCall call) {
        var menu = call.getData().optJSONObject("episodes");
        if (menu == null) return null;
        var labels = menu.optJSONArray("labels");
        var seasons = menu.optJSONArray("seasons");
        var titles = menu.optJSONArray("names");
        var seen = menu.optJSONArray("watched");
        int index = menu.optInt("index", -1);
        if (labels == null || index < 0 || index >= labels.length()) return null;
        String[] names = new String[labels.length()];
        int[] numbers = new int[names.length];
        String[] episodeNames = new String[names.length];
        boolean[] watched = new boolean[names.length];
        for (int i = 0; i < names.length; i++) {
            names[i] = labels.optString(i);
            numbers[i] = seasons == null ? 1 : seasons.optInt(i, 1);
            episodeNames[i] = titles == null ? "" : titles.optString(i);
            watched[i] = seen != null && seen.optBoolean(i);
        }
        Bundle data = new Bundle();
        data.putStringArray("episodes", names);
        data.putIntArray("seasons", numbers);
        data.putStringArray("names", episodeNames);
        data.putBooleanArray("watched", watched);
        data.putInt("episodeIndex", index);
        data.putBoolean("autoNext", menu.optBoolean("autoNext"));
        data.putBoolean("previous", menu.optBoolean("previous"));
        data.putBoolean("searching", menu.optBoolean("searching"));
        return data;
    }

    @PluginMethod
    public void updateEpisodes(PluginCall call) {
        Bundle data = episodeData(call);
        getActivity().runOnUiThread(() -> {
            if (data != null && call.getString("session", "").equals(episodeSession)) {
                latestEpisodes = data;
                if (episodeReceiver != null) episodeReceiver.send(0, data);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void landscape(PluginCall call) {
        boolean on = call.getBoolean("on", false);
        getActivity().runOnUiThread(() -> turn(on));
        call.resolve();
    }

    private void turn(boolean landscape) {
        if (getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK)) return;
        getActivity().setRequestedOrientation(landscape
            ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
    }

    @PluginMethod
    public void prepareArtwork(PluginCall call) {
        LumoPlayerActivity.warmUp(getContext().getApplicationContext());
        PlayerBackdrop.prepare(call.getString("url", ""), call::resolve);
    }

    @PluginMethod
    public void warmIndex(PluginCall call) {
        LumoPlayerActivity.warmIndex(call.getString("url", ""), call.getData().optLong("fileBytes", 0),
            call.getBoolean("start", false));
        call.resolve();
    }

    private void openEmbedded(PluginCall call, String url, String title) {
        Intent intent = new Intent(getContext(), LumoPlayerActivity.class);
        intent.setData(Uri.parse(url));
        intent.putExtra("title", title);
        intent.putExtra("heading", call.getString("heading"));
        intent.putExtra("subtitle", call.getString("subtitle"));
        intent.putExtra("loadingStats", call.getString("loadingStats"));
        Object position = call.getData().opt("position");
        intent.putExtra("position", position instanceof Number ? ((Number) position).longValue() : 0L);
        int series = call.getInt("series", 0);
        intent.putExtra("series", series);
        Bundle episodes = episodeData(call);
        if (episodes != null) intent.putExtras(episodes);
        intent.putExtra("locale", call.getString("locale", "uk-UA"));
        intent.putExtra("trackLanguage", call.getString("trackLanguage", ""));
        call.getData().put("player", LUMO);
        String session = call.getString("session", "");
        intent.putExtra("fileBytes", call.getData().optLong("fileBytes", 0));
        // Proxy artwork may be a large data URL. Keep it out of Binder and saved plugin state.
        String art = call.getString("artwork", "");
        call.getData().remove("artwork");
        if (!art.isEmpty()) {
            PlayerBackdrop.pending.put(session, art);
            intent.putExtra("artSession", session);
        }
        intent.putExtra("receiver", new ResultReceiver(new Handler(Looper.getMainLooper())) {
            @Override
            protected void onReceiveResult(int code, Bundle data) {
                if (data == null) return;
                if (code == 1) {
                    if (!session.equals(episodeSession)) latestEpisodes = null;
                    episodeSession = session;
                    episodeReceiver = data.getParcelable("episodeReceiver");
                    if (episodeReceiver != null && latestEpisodes != null) episodeReceiver.send(0, latestEpisodes);
                    return;
                }
                JSObject progress = new JSObject();
                progress.put("menuOpened", data.getBoolean("menuOpened"));
                progress.put("playing", data.getBoolean("playing"));
                progress.put("prepareNext", data.getBoolean("prepareNext"));
                progress.put("session", session);
                putNumber(progress, "position", data, "position");
                putNumber(progress, "duration", data, "duration");
                notifyListeners("progress", progress);
            }
        });
        try {
            startActivityForResult(call, intent, "playerResult");
            // The player opens on the same picture. A window animation would show the seam.
            getActivity().overridePendingTransition(0, 0);
        } catch (ActivityNotFoundException e) {
            call.reject("Не вдалося відкрити плеєр");
        }
    }

    /**
     * Video players installed on this device: whatever opens a video link, like the stream from
     * TorrServer. Settings offer only these (the user disliked a list of players that aren't there).
     */
    @PluginMethod
    public void listPlayers(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        Intent probe = new Intent(Intent.ACTION_VIEW);
        probe.setDataAndType(Uri.parse("http://127.0.0.1/stream/video.mkv?play"), "video/*");
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PackageManager.MATCH_ALL : 0;
        List<ResolveInfo> found = pm.queryIntentActivities(probe, flags);
        Set<String> seen = new LinkedHashSet<>();
        JSArray list = new JSArray();
        JSObject embedded = new JSObject();
        embedded.put("pkg", LUMO);
        embedded.put("name", "Lumo Player (Beta)");
        list.put(embedded);
        String own = getContext().getPackageName();
        for (ResolveInfo ri : found) {
            if (ri.activityInfo == null) continue;
            String pkg = ri.activityInfo.packageName;
            // the stub Android TV shows in place of its "open with" window: not a player
            if (pkg.equals(own) || pkg.equals("android") || pkg.contains("frameworkpackagestubs") || !seen.add(pkg)) continue;
            JSObject p = new JSObject();
            p.put("pkg", pkg);
            CharSequence label = ri.activityInfo.applicationInfo != null ? pm.getApplicationLabel(ri.activityInfo.applicationInfo) : null;
            p.put("name", label != null ? label.toString() : pkg);
            list.put(p);
        }
        JSObject ret = new JSObject();
        ret.put("players", list);
        call.resolve(ret);
    }

    private String defaultPlayer(Intent intent) {
        ResolveInfo ri = getContext().getPackageManager().resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY);
        return ri != null && ri.activityInfo != null ? ri.activityInfo.packageName : "";
    }

    @ActivityCallback
    private void playerResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        ret.put("code", result.getResultCode());
        ret.put("player", call.getString("player", ""));
        Intent data = result.getData();
        Bundle ex = data != null ? data.getExtras() : null;
        if (LUMO.equals(call.getString("player", ""))) {
            if (call.getString("session", "").equals(episodeSession)) {
                episodeSession = null;
                latestEpisodes = null;
                episodeReceiver = null;
            }
            // Before the page is seen again. The next episode opens the player at once.
            if (ex == null || !ex.containsKey("episodeName")) turn(false);
            if (ex != null && ex.containsKey("episodeName")) ret.put("episodeName", ex.getString("episodeName"));
            if (ex != null && ex.containsKey("episodeIndex")) ret.put("episodeIndex", ex.getInt("episodeIndex"));
            if (ex != null && ex.getString("journal") != null) ret.put("journal", ex.getString("journal"));
            ret.put("started", ex != null && ex.getBoolean("started"));
            if (ex != null && ex.getBoolean("error")) {
                ret.put("endBy", "error");
                // Reaches the Lumo log together with the rest of the result.
                if (ex.getString("errorName") != null) ret.put("errorName", ex.getString("errorName"));
            }
            else if (ex != null && ex.getBoolean("ended")) ret.put("endBy", "playback_completion");
        }
        if (ex != null) {
            putNumber(ret, "position", ex, "position", "extra_position");
            putNumber(ret, "duration", ex, "duration", "extra_duration");
            Object endBy = ex.get("end_by"); // MX Player: "user" / "playback_completion"
            if (endBy != null) ret.put("endBy", endBy.toString());
        }
        call.resolve(ret);
    }

    private static void putNumber(JSObject ret, String name, Bundle ex, String... keys) {
        for (String key : keys) {
            Object v = ex.get(key);
            if (v instanceof Number) {
                ret.put(name, ((Number) v).longValue());
                return;
            }
        }
    }
}
