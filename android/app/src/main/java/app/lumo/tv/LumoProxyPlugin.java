package app.lumo.tv;

import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Iterator;
import java.util.concurrent.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import okhttp3.*;

@CapacitorPlugin(name = "LumoProxy")
public class LumoProxyPlugin extends Plugin {
    private final ExecutorService pool = Executors.newFixedThreadPool(7);
    private final ConcurrentMap<Integer, Call> active = new ConcurrentHashMap<>();
    private String previous;
    private ProxyTransport transport;
    private static final String ALIAS = "lumo-proxy-v1";

    private synchronized SecretKey key() throws Exception {
        if (Build.VERSION.SDK_INT < 23) throw new IOException();
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        KeyGenerator g = KeyGenerator.getInstance("AES", "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }
    private static String base64(byte[] data) { return Base64.encodeToString(data, Base64.NO_WRAP); }

    @PluginMethod public void seal(PluginCall c) {
        pool.execute(() -> {
            try {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, key());
                cipher.updateAAD(c.getString("binding").getBytes(StandardCharsets.UTF_8));
                JSObject result = new JSObject();
                result.put("secret", base64(cipher.getIV()) + "." + base64(cipher.doFinal(c.getString("password").getBytes(StandardCharsets.UTF_8))));
                c.resolve(result);
            } catch (Exception e) { c.reject("Storage unavailable"); }
        });
    }

    private synchronized ProxyTransport client(JSObject p) throws Exception {
        String type = p.getString("type"), host = p.getString("host"), port = p.getString("port"), user = p.getString("user");
        String binding = type + "\n" + host + "\n" + port + "\n" + user;
        String secret = p.getString("secret", "");
        String id = binding + "\n" + secret;
        if (!id.equals(previous)) {
            String password = "";
            if (!secret.isEmpty()) {
                String[] parts = secret.split("[.]");
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.DEFAULT)));
                cipher.updateAAD(binding.getBytes(StandardCharsets.UTF_8));
                password = new String(cipher.doFinal(Base64.decode(parts[1], Base64.DEFAULT)), StandardCharsets.UTF_8);
            }
            transport = new ProxyTransport(type, host, Integer.parseInt(port), user, password);
            previous = id;
        }
        return transport;
    }

    @PluginMethod public void cancel(PluginCall c) {
        Call call = active.get(c.getInt("id"));
        if (call != null) call.cancel();
        c.resolve();
    }

    @PluginMethod public void send(PluginCall c) {
        pool.execute(() -> {
            int id = c.getInt("id");
            try {
                ProxyTransport proxy = client(c.getObject("proxy"));
                Request.Builder builder = new Request.Builder().url(c.getString("url"));
                JSObject headers = c.getObject("headers");
                for (Iterator<String> it = headers.keys(); it.hasNext();) {
                    String k = it.next();
                    builder.header(k, headers.getString(k));
                }
                if ("POST".equals(c.getString("method"))) builder.post(RequestBody.create(c.getString("body", ""), MediaType.get("application/json")));
                boolean image = c.getBoolean("image", false);
                Request request = builder.build();
                long end = android.os.SystemClock.elapsedRealtime() + c.getInt("timeout");
                for (int hop = 0; hop <= 4; hop++) {
                    Call call = proxy.call(request, Math.max(1, end - android.os.SystemClock.elapsedRealtime()));
                    active.put(id, call);
                    try (Response r = call.execute()) {
                        if (r.isRedirect()) {
                            HttpUrl url = request.url();
                            HttpUrl next = url.resolve(r.header("Location", ""));
                            if (next == null || (url.isHttps() && !next.isHttps()) || (!image &&
                                (!url.host().equals(next.host()) || url.port() != next.port() || !url.scheme().equals(next.scheme())))) throw new IOException();
                            request = request.newBuilder().url(next).build();
                            continue;
                        }
                        ResponseBody body = r.body();
                        if (body == null || body.source().request(12L * 1024 * 1024 + 1)) throw new IOException();
                        JSObject result = new JSObject();
                        result.put("status", r.code());
                        if (image) {
                            String mime = r.header("Content-Type", "").split(";")[0];
                            if (!mime.matches("image/(jpeg|png|gif|webp|avif)")) throw new IOException();
                            result.put("text", "data:" + mime + ";base64," + base64(body.bytes()));
                        } else result.put("text", body.string());
                        c.resolve(result);
                        return;
                    }
                }
                throw new IOException();
            } catch (Exception e) { c.reject("Proxy unavailable"); }
            finally { active.remove(id); }
        });
    }

    @Override protected void handleOnDestroy() {
        for (Call c : active.values()) c.cancel();
        pool.shutdownNow();
    }
}
