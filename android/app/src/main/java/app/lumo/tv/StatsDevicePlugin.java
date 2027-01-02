package app.lumo.tv;

import android.annotation.SuppressLint;
import android.app.ActivityManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.UUID;

@CapacitorPlugin(name = "StatsDevice")
public class StatsDevicePlugin extends Plugin {
    @PluginMethod
    public void memory(PluginCall call) {
        ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
        ((ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE)).getMemoryInfo(info);
        JSObject result = new JSObject();
        result.put("gb", info.totalMem / (double) (1 << 30));
        call.resolve(result);
    }

    @SuppressLint("HardwareIds")
    @PluginMethod
    public void code(PluginCall call) {
        try {
            Context ctx = getContext();
            String id = Settings.Secure.getString(ctx.getContentResolver(), Settings.Secure.ANDROID_ID);
            if (id == null || id.trim().isEmpty() || "9774d56d682e549c".equals(id)) {
                SharedPreferences prefs = ctx.getSharedPreferences("stats_device", Context.MODE_PRIVATE);
                id = prefs.getString("fallback", null);
                if (id == null) {
                    id = UUID.randomUUID().toString();
                    prefs.edit().putString("fallback", id).apply();
                }
            }
            byte[] hash = MessageDigest.getInstance("SHA-256")
                .digest(("lumo|" + id).getBytes(StandardCharsets.UTF_8));
            long bits = 0;
            for (int i = 0; i < 5; i++) bits = (bits << 8) | (hash[i] & 255);
            StringBuilder code = new StringBuilder();
            for (int shift = 35; shift >= 0; shift -= 5)
                code.append("0123456789ABCDEFGHJKMNPQRSTVWXYZ".charAt((int)(bits >> shift) & 31));
            JSObject result = new JSObject();
            result.put("id", code.toString());
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Device code unavailable");
        }
    }
}
