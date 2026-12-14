package app.lumo.tv;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.TimeUnit;
import javax.net.SocketFactory;
import okhttp3.*;

final class ProxyTransport {
    private final String type, host, user, password;
    private final int port;
    private final OkHttpClient client;

    ProxyTransport(String type, String host, int port, String user, String password) {
        this.type = type;
        this.host = host;
        this.port = port;
        this.user = user;
        this.password = password;
        OkHttpClient.Builder builder = new OkHttpClient.Builder()
            .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
            .connectTimeout(12, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS);
        if ("http".equals(type)) {
            builder.proxy(new Proxy(Proxy.Type.HTTP, new InetSocketAddress(host, port)));
            if (!user.isEmpty()) builder.proxyAuthenticator((route, response) -> {
                if (response.request().header("Proxy-Authorization") != null) return null;
                return response.request().newBuilder()
                    .header("Proxy-Authorization", Credentials.basic(user, password, StandardCharsets.UTF_8)).build();
            });
        } else {
            if (!"socks4".equals(type) && !"socks5".equals(type)) throw new IllegalArgumentException();
            // The socket factory connects only to the proxy. OkHttp keeps the original
            // hostname for TLS, certificate checks and the Host header.
            builder.proxy(Proxy.NO_PROXY).socketFactory(new TunnelFactory())
                .protocols(Collections.singletonList(Protocol.HTTP_1_1))
                .dns(name -> Collections.singletonList(InetAddress.getByAddress(name, new byte[]{127,0,0,1})));
        }
        client = builder.build();
    }

    Call call(Request request, long timeout) {
        Call c = client.newCall(request);
        c.timeout().timeout(timeout, TimeUnit.MILLISECONDS);
        return c;
    }

    private final class TunnelFactory extends SocketFactory {
        @Override public Socket createSocket() {
            return new Socket(Proxy.NO_PROXY) {
                @Override public void connect(SocketAddress target, int timeout) throws IOException {
                    InetSocketAddress to = (InetSocketAddress) target;
                    super.connect(new InetSocketAddress(host, port), timeout);
                    setSoTimeout(timeout);
                    try {
                        DataInputStream in = new DataInputStream(getInputStream());
                        DataOutputStream out = new DataOutputStream(getOutputStream());
                        if ("socks4".equals(type)) socks4(in, out, to.getHostString(), to.getPort());
                        else socks5(in, out, to.getHostString(), to.getPort());
                    } catch (IOException e) {
                        close();
                        throw e;
                    }
                }
            };
        }
        @Override public Socket createSocket(String h, int p) throws IOException { throw new IOException(); }
        @Override public Socket createSocket(InetAddress h, int p) throws IOException { throw new IOException(); }
        @Override public Socket createSocket(String h, int p, InetAddress a, int b) throws IOException { throw new IOException(); }
        @Override public Socket createSocket(InetAddress h, int p, InetAddress a, int b) throws IOException { throw new IOException(); }
    }

    private void socks4(DataInputStream in, DataOutputStream out, String name, int dest) throws IOException {
        InetAddress ip = null;
        for (InetAddress a : InetAddress.getAllByName(name)) if (a instanceof Inet4Address) { ip = a; break; }
        if (ip == null || user.indexOf(0) >= 0) throw new IOException();
        out.writeShort(0x0401);
        out.writeShort(dest);
        out.write(ip.getAddress());
        out.write(user.getBytes(StandardCharsets.UTF_8));
        out.writeByte(0);
        out.flush();
        byte[] response = new byte[8];
        in.readFully(response);
        if (response[0] != 0 || response[1] != 90) throw new IOException();
    }

    private static void field(DataOutputStream out, String text) throws IOException {
        byte[] b = text.getBytes(StandardCharsets.UTF_8);
        if (b.length > 255) throw new IOException();
        out.writeByte(b.length);
        out.write(b);
    }

    private void socks5(DataInputStream in, DataOutputStream out, String name, int dest) throws IOException {
        int auth = user.isEmpty() ? 0 : 2;
        out.writeShort(0x0501);
        out.writeByte(auth);
        out.flush();
        if (in.readUnsignedByte() != 5 || in.readUnsignedByte() != auth) throw new IOException();
        if (auth == 2) {
            out.writeByte(1);
            field(out, user);
            field(out, password);
            out.flush();
            if (in.readUnsignedShort() != 0x0100) throw new IOException();
        }
        out.writeShort(0x0501);
        out.writeByte(0);
        if (name.contains(":") || name.matches("[0-9.]+")) {
            byte[] ip = InetAddress.getByName(name).getAddress();
            out.writeByte(ip.length == 4 ? 1 : 4);
            out.write(ip);
        } else {
            out.writeByte(3);
            field(out, name);
        }
        out.writeShort(dest);
        out.flush();
        if (in.readUnsignedShort() != 0x0500 || in.readUnsignedByte() != 0) throw new IOException();
        int kind = in.readUnsignedByte();
        int n = kind == 1 ? 4 : kind == 4 ? 16 : kind == 3 ? in.readUnsignedByte() : -1;
        if (n < 0) throw new IOException();
        in.readFully(new byte[n + 2]);
    }
}
