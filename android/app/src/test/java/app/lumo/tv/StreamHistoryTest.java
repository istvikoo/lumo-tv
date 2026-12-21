package app.lumo.tv;

import org.junit.Test;
import static org.junit.Assert.*;
import static app.lumo.tv.StreamHistory.State.*;

public class StreamHistoryTest {
    private final StreamHistory history = new StreamHistory();

    private void sample(int time, float buffer, float download) {
        history.sample(time, buffer, 1, download, 8, 0, false, false, false, false);
    }

    @Test public void gapsAndExpiration() {
        sample(0, 9, 0);
        sample(2, 8, Float.NaN);
        assertEquals(9, history.samples[0][57], 0);
        assertTrue(Float.isNaN(history.samples[0][58]));
        assertTrue(Float.isNaN(history.samples[2][59]));
        sample(62, 18, 5);
        assertTrue(Float.isNaN(history.samples[0][58]));
    }

    @Test public void distinguishesReadAndDownload() {
        for (int i = 0; i < 6; i++) sample(i, 20 - i, 0);
        assertEquals(STABLE, history.state);
        for (int i = 6; i < 10; i++) sample(i, 13 - i, 1);
        assertEquals(SLOW_TORRENT, history.state);
        sample(10, 3, 25);
        assertEquals(SLOW_READ, history.state);
        sample(11, 12, 0);
        assertEquals(STABLE, history.state);
    }

    @Test public void ignoresPausedAndSeekingIntervals() {
        sample(1, 10, 0);
        sample(2, 10, 0);
        history.sample(3, 9, 20, 20, 8, 5, false, false, false, false);
        assertEquals(DROPS, history.state);
        history.sample(4, 0, 0, 0, 8, 12, false, true, true, false);
        assertEquals(SEEKING, history.state);
        history.sample(5, 0, 0, 0, 8, 12, true, false, false, false);
        assertEquals(PAUSED, history.state);
    }
}
