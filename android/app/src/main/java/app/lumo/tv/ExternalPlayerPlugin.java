package app.lumo.tv;

import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Bundle;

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
 * Not every player answers; src/releases.ts playedEnough() decides what it means.
 *  - MX Player / Just Player: "position", "duration", "end_by" (need "return_result")
 *  - Vimu: the same extras; code 1 = played to the end, 0 = stopped, 4 = error
 *  - VLC: "extra_position", "extra_duration"
 */
@CapacitorPlugin(name = "ExternalPlayer")
public class ExternalPlayerPlugin extends Plugin {

    private static final String VLC = "org.videolan.vlc";

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("Порожнє посилання");
            return;
        }
        String title = call.getString("title", "");
        String pkg = call.getString("package", "");
        boolean chosen = pkg != null && !pkg.isEmpty();

        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(Uri.parse(url), "video/*");
        // No FLAG_ACTIVITY_NEW_TASK: with it Android cancels the result right away.
        intent.putExtra("title", title);          // MX Player, Just Player, Vimu
        intent.putExtra("forcename", title);      // Vimu
        intent.putExtra("android.intent.extra.TITLE", title);
        intent.putExtra("return_result", true);   // MX Player, Just Player: send the position back

        // who will really open it (decides how to read the answer)
        call.getData().put("player", chosen ? pkg : defaultPlayer(intent));

        if (chosen) {
            intent.setPackage(pkg);
            if (VLC.equals(pkg)) {
                intent.setComponent(new ComponentName(pkg, "org.videolan.vlc.gui.video.VideoPlayerActivity"));
            }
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
