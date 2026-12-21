package app.lumo.tv;

import org.junit.Test;
import static org.junit.Assert.*;

public class BufferForecastTest {
    private BufferForecast forecast() { return new BufferForecast(); }

    private void falling(BufferForecast f) {
        for (int i = 0; i < 5; i++) f.sample(i, 12 - i, 1, Float.NaN, 10, 1, true, true);
    }

    @Test public void predictsSustainedBufferLoss() {
        BufferForecast f = forecast();
        falling(f);
        assertTrue(f.boosted());
        assertEquals(8, f.etaSeconds());
    }

    @Test public void requiresActiveLoadingAndSustainedDecline() {
        BufferForecast f = forecast();
        for (int i = 0; i < 8; i++) f.sample(i, 12 - i, 1, Float.NaN, 10, 1, false, true);
        assertFalse(f.boosted());
        f = forecast();
        for (int i = 0; i < 8; i++) f.sample(i, 12 - i, 1, Float.NaN, 10, 1, true, false);
        assertFalse(f.boosted());
        f = forecast();
        for (int i = 0; i < 8; i++) f.sample(i, 12, 1, Float.NaN, 10, 1, true, true);
        assertFalse(f.boosted());
        f = forecast();
        f.sample(0, 12, 1, Float.NaN, 10, 1, true, true);
        f.sample(1, 11, 1, Float.NaN, 10, 1, true, true);
        assertFalse(f.boosted());
    }

    @Test public void resetsOnPauseSpeedChangeAndGap() {
        BufferForecast f = forecast(); falling(f);
        f.sample(5, 7, 1, Float.NaN, 10, 1, false, true);
        assertFalse(f.boosted());
        assertEquals(-1, f.etaSeconds());
        f = forecast();
        for (int i = 0; i < 3; i++) f.sample(i, 12-i, 1, Float.NaN, 10, 1, true, true);
        f.sample(3, 9, 1, Float.NaN, 10, 1.5f, true, true);
        assertFalse(f.boosted());
        f = forecast();
        for (int i = 0; i < 3; i++) f.sample(i, 12-i, 1, Float.NaN, 10, 1, true, true);
        f.sample(5, 10, 1, Float.NaN, 10, 1, true, true);
        assertFalse(f.boosted());
    }

    @Test public void clearsBoostAfterRecovery() {
        BufferForecast f = forecast(); falling(f);
        for (int i = 5; i <= 19; i++) f.sample(i, 8 + (i - 4), 1, Float.NaN, 10, 1, true, true);
        assertFalse(f.boosted());
        assertEquals(-1, f.etaSeconds());
    }
}
