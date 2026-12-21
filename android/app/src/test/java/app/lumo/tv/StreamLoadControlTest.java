package app.lumo.tv;

import org.junit.Test;
import static org.junit.Assert.assertEquals;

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
}
