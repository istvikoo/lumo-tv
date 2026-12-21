package app.lumo.tv;

import org.junit.Test;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class StreamLoadControlTest {
    @Test public void heapBudget() {
        int mib = 1024 * 1024;
        assertEquals(24 * mib, StreamLoadControl.budgetBytes(128L * mib));
        assertEquals(48 * mib, StreamLoadControl.budgetBytes(256L * mib));
        assertEquals(64 * mib, StreamLoadControl.budgetBytes(512L * mib));
    }

    @Test public void startAndRecovery() {
        assertEquals(1500, StreamLoadControl.threshold(false, false, 0, 100));
        assertEquals(900, StreamLoadControl.threshold(false, false, 10, 25));
        assertEquals(3000, StreamLoadControl.threshold(false, false, 10, 9));
        assertEquals(5000, StreamLoadControl.threshold(true, false, 10, 9));
        assertEquals(3000, StreamLoadControl.threshold(true, false, 10, 20));
        assertEquals(2500, StreamLoadControl.threshold(false, true, 10, 9));
        assertEquals(900, StreamLoadControl.threshold(false, true, 8_000_000, 20_000_000));
        assertEquals(1800, StreamLoadControl.threshold(false, true, 24_000_000, 40_000_000));
    }

    @Test public void freshSeekThroughput() {
        assertEquals(2500, StreamLoadControl.seekThreshold(2500, 100, 100, 800, true));
        assertEquals(1400, StreamLoadControl.seekThreshold(2500, 100, 400, 1200, true));
        assertEquals(750, StreamLoadControl.seekThreshold(1500, 100, 300, 900, false));
        assertEquals(4500, StreamLoadControl.seekThreshold(900, 100, 600, 400, false));
        assertEquals(4500, StreamLoadControl.seekThreshold(900, 100, 600, 0, false));
        assertEquals(4500, StreamLoadControl.seekThreshold(900, 1700, 0, 0, false));
        assertEquals(4500, StreamLoadControl.seekThreshold(900, 1700, 300, 900, true));
    }

    @Test public void adaptiveBackBuffer() {
        int mib = 1024 * 1024;
        int budget = 48 * mib;
        assertEquals(2500, StreamLoadControl.backBufferMs(budget, 8_000_000, 1f, false));
        assertEquals(2500, StreamLoadControl.backBufferMs(budget, 40_000_000, 1f, false));

        int at71Mbps = StreamLoadControl.backBufferMs(budget, 71_000_000, 1f, false);
        assertInRange(at71Mbps, 500, 1700);
        int at101Mbps = StreamLoadControl.backBufferMs(budget, 101_000_000, 1f, false);
        assertInRange(at101Mbps, 0, 400);

        int normal = StreamLoadControl.backBufferMs(budget, 71_000_000, 1f, false);
        assertTrue(StreamLoadControl.backBufferMs(budget, 71_000_000, 1.5f, false) <= normal);
        assertTrue(StreamLoadControl.backBufferMs(24 * mib, 71_000_000, 1f, false) <= normal);
        assertTrue(StreamLoadControl.backBufferMs(budget, 71_000_000, 1f, true) <= normal);
        assertEquals(2500, StreamLoadControl.backBufferMs(budget, 0, 1f, false));
    }

    private static void assertInRange(int actual, int min, int max) {
        org.junit.Assert.assertTrue("expected " + actual + " in [" + min + ", " + max + "]",
            actual >= min && actual <= max);
    }
}
