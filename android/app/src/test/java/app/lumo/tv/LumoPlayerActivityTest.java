package app.lumo.tv;

import androidx.media3.common.PlaybackException;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class LumoPlayerActivityTest {
    @Test public void slackStaysWellBelowTheSeekDistance() {
        assertEquals(0, LumoPlayerActivity.seekSlackUs(0));
        assertEquals(2_500_000, LumoPlayerActivity.seekSlackUs(-10000));
        assertEquals(3_000_000, LumoPlayerActivity.seekSlackUs(600000));
    }

    @Test public void onlyLostOutputsAreReopened() {
        assertTrue(LumoPlayerActivity.recoverable(PlaybackException.ERROR_CODE_DECODING_RESOURCES_RECLAIMED));
        assertFalse(LumoPlayerActivity.recoverable(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS));
        assertFalse(LumoPlayerActivity.recoverable(PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED));
    }

    @Test public void creditsStart() {
        assertEquals(2_325_000, LumoPlayerActivity.creditsAt(-1, 2_400_000));
        assertEquals(2_300_000, LumoPlayerActivity.creditsAt(2_300_000, 2_400_000));
        assertEquals("not the closing credits", 2_325_000, LumoPlayerActivity.creditsAt(60_000, 2_400_000));
        assertEquals("time to read the card", 2_390_000, LumoPlayerActivity.creditsAt(2_398_000, 2_400_000));
        assertEquals("a short clip without chapters", 45_000, LumoPlayerActivity.creditsAt(-1, 90_000));
        assertEquals(20_000, LumoPlayerActivity.creditsAt(-1, 40_000));
    }

    @Test public void warmsStartAndIndex() throws Exception {
        var ranges = new java.util.concurrent.LinkedBlockingQueue<String>();
        var server = new java.net.ServerSocket(0);
        Thread thread = new Thread(() -> {
            while (true) try (var socket = server.accept()) {
                var in = new java.io.BufferedReader(new java.io.InputStreamReader(socket.getInputStream()));
                for (String line = in.readLine(); line != null && !line.isEmpty(); line = in.readLine())
                    if (line.startsWith("Range: ")) ranges.add(line.substring(7));
                socket.getOutputStream().write("HTTP/1.1 206 Partial Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes());
            } catch (java.io.IOException closed) {
                return;
            }
        });
        thread.start();
        try {
            String url = "http://127.0.0.1:" + server.getLocalPort() + "/stream/a";
            LumoPlayerActivity.warmIndex(url + ".mkv", 100 << 20, true);
            var both = new java.util.HashSet<String>();
            for (int i = 0; i < 2; i++) both.add(ranges.poll(5, java.util.concurrent.TimeUnit.SECONDS));
            assertEquals(new java.util.HashSet<>(java.util.Arrays.asList("bytes=0-8388607", "bytes=103809024-")), both);
            LumoPlayerActivity.warmIndex(url + ".mp4", 1000, true);
            assertEquals("bytes=0-999", ranges.poll(5, java.util.concurrent.TimeUnit.SECONDS));
            LumoPlayerActivity.warmIndex(url + ".mkv", 1000, false);
            assertEquals("bytes=0-", ranges.poll(5, java.util.concurrent.TimeUnit.SECONDS));
        } finally {
            server.close();
        }
    }
}
