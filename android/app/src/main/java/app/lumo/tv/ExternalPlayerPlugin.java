package app.lumo.tv;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Opens a stream URL in an external video player (VLC, MX Player, Kodi, ...). */
@CapacitorPlugin(name = "ExternalPlayer")
public class ExternalPlayerPlugin extends Plugin {

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("Порожнє посилання");
            return;
        }
        String title = call.getString("title", "");
        String pkg = call.getString("package", "");

        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(Uri.parse(url), "video/*");
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        // titles understood by popular players
        intent.putExtra("title", title);          // MX Player, Just Player, Vimu
        intent.putExtra("forcename", title);      // Vimu
        intent.putExtra("android.intent.extra.TITLE", title);

        if (pkg != null && !pkg.isEmpty()) {
            intent.setPackage(pkg);
            if ("org.videolan.vlc".equals(pkg)) {
                intent.setComponent(new android.content.ComponentName(pkg, "org.videolan.vlc.gui.video.VideoPlayerActivity"));
            }
        }

        try {
            getActivity().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            if (pkg != null && !pkg.isEmpty()) {
                // chosen player is not installed → let Android offer any player
                intent.setPackage(null);
                intent.setComponent(null);
                try {
                    getActivity().startActivity(intent);
                    call.resolve();
                    return;
                } catch (ActivityNotFoundException ignored) { }
            }
            call.reject("Не знайдено відеоплеєра. Встанови VLC або MX Player.");
        }
    }
}
