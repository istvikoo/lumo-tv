package app.lumo.tv;

import static org.junit.Assert.assertEquals;

import okhttp3.HttpUrl;
import org.junit.Test;

public class LumoProxyPluginTest {
    private static void check(boolean allowed, String from, String to, boolean image) {
        assertEquals(from + " -> " + to, allowed, LumoProxyPlugin.redirectAllowed(HttpUrl.get(from), HttpUrl.get(to), image));
    }

    @Test public void apiRequestsStayOnTheirServer() {
        check(true, "http://pr.example/api", "https://pr.example/api", false);
        check(true, "http://pr.example:9696/a", "http://pr.example:9696/b", false);
        check(false, "https://pr.example/api", "http://pr.example/api", false);
        check(false, "http://pr.example/api", "https://other.example/api", false);
        check(false, "http://pr.example/api", "https://pr.example:8443/api", false);
        check(false, "http://pr.example:9696/api", "https://pr.example/api", false);
    }

    @Test public void imagesMayMoveToAnotherHost() {
        check(true, "https://img.example/a", "https://cdn.example/a", true);
        check(false, "https://img.example/a", "http://img.example/a", true);
    }
}
