package app.lumo.tv;

import android.content.ActivityNotFoundException;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import java.security.MessageDigest;
import java.util.concurrent.TimeUnit;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * In-app update (src/update.ts): downloads Lumo.apk from a GitHub release into the cache and opens
 * the system installer. The first time Android asks to allow installs from Lumo: then the call is
 * rejected with code "permission" and the user presses the button again.
 * Progress: "progress" events { pct }.
 */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {

    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !isReleaseUrl(url)) {
            call.reject("Немає посилання на оновлення");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent allow = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName()));
            allow.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                getContext().startActivity(allow);
                call.reject("Дозволь Lumo встановлювати застосунки і натисни «Оновити» ще раз", "permission");
            } catch (ActivityNotFoundException e) {
                call.reject("Дозволь встановлення з невідомих джерел для Lumo в налаштуваннях Android", "permission");
            }
            return;
        }
        new Thread(() -> {
            try {
                File dir = new File(getContext().getCacheDir(), "update");
                dir.mkdirs();
                File apk = new File(dir, "Lumo.apk");
                download(url, apk);
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
                call.resolve();
            } catch (Exception e) {
                call.reject("Не вдалося завантажити оновлення: " + e.getMessage());
            }
        }).start();
    }

    static boolean isReleaseUrl(String url) {
        return url.matches("https://github[.]com/istvikoo/lumo-tv/releases/download/v?[0-9]+[.][0-9]+[.][0-9]+/Lumo[.]apk");
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT < 28) return info.signatures;
        return info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
    }

    @SuppressWarnings("deprecation")
    private void verifyApk(File file) throws Exception {
        PackageManager pm = getContext().getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo installed = pm.getPackageInfo(getContext().getPackageName(), flags);
        PackageInfo next = pm.getPackageArchiveInfo(file.getAbsolutePath(), flags);
        if (next == null || !installed.packageName.equals(next.packageName))
            throw new Exception("Невідомий пакет оновлення");
        boolean newer = Build.VERSION.SDK_INT >= 28 ? next.getLongVersionCode() > installed.getLongVersionCode()
                : next.versionCode > installed.versionCode;
        if (!newer) throw new Exception("Застаріла версія");
        Signature[] trusted = signers(installed);
        if (trusted == null || trusted.length == 0 || !java.util.Arrays.equals(trusted, signers(next)))
            throw new Exception("Підпис оновлення не збігається");
    }

    private static byte[] readSignature(String url) throws Exception {
        OkHttpClient client = new OkHttpClient.Builder().followSslRedirects(false)
                .callTimeout(30, TimeUnit.SECONDS).build();
        try (Response response = client.newCall(new Request.Builder().url(url + ".sig").build()).execute()) {
            if (response.isSuccessful() && response.body() != null) {
                byte[] bytes = response.peekBody(65).bytes();
                if (bytes.length == 64) return bytes;
            }
            throw new Exception("Підпис оновлення не збігається");
        }
    }

    private void download(String address, File out) throws Exception {
        String tag = address.substring(address.lastIndexOf("/download/") + "/download/".length(), address.lastIndexOf('/'));
        byte[] signature = readSignature(address);
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        // GitHub answers with a redirect to another host: follow it by hand (https → https only)
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(address).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000);
            c.setReadTimeout(30000);
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String next = c.getHeaderField("Location");
                c.disconnect();
                if (next == null || !next.startsWith("https://")) throw new Exception("redirect " + code);
                address = next;
                continue;
            }
            if (code != 200) throw new Exception("HTTP " + code);
            long total = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
                    ? c.getContentLengthLong() : c.getContentLength();
            File tmp = File.createTempFile("update-", ".apk", out.getParentFile());
            try {
                try (InputStream in = c.getInputStream(); OutputStream os = new FileOutputStream(tmp)) {
                    byte[] buf = new byte[64 * 1024];
                    long done = 0;
                    int lastPct = -1, n;
                    while ((n = in.read(buf)) > 0) {
                        hash.update(buf, 0, n);
                        os.write(buf, 0, n);
                        done += n;
                        int pct = total > 0 ? (int) (done * 100 / total) : 0;
                        if (pct != lastPct) {
                            lastPct = pct;
                            JSObject p = new JSObject();
                            p.put("pct", pct);
                            notifyListeners("progress", p);
                        }
                    }
                } finally {
                    c.disconnect();
                }
                if (total > 0 && tmp.length() != total) throw new Exception("файл обірвався");
                try {
                    ReleaseSignature.verify(tag, hash.digest(), signature, BuildConfig.RELEASE_KEY);
                } catch (java.security.GeneralSecurityException e) {
                    throw new Exception("Підпис оновлення не збігається", e);
                }
                verifyApk(tmp);
                if (!tmp.renameTo(out)) throw new Exception("не вдалося зберегти файл");
            } finally {
                tmp.delete();
            }
            return;
        }
        throw new Exception("забагато переадресацій");
    }
}
