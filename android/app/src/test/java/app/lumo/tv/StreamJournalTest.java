package app.lumo.tv;

import org.junit.Test;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class StreamJournalTest {
    @Test public void explainsSlowWaitsOnly() {
        StreamJournal journal = new StreamJournal();
        journal.begin("start", 0, 0);
        journal.sample(5, 50, 0);
        journal.end(2000);
        journal.begin("seek", 10000, 60000);
        journal.sample(2, Double.NaN, -1);
        journal.begin("seek", 11000, 120000);
        journal.sample(4, 90, 160L << 20);
        journal.end(18000);
        journal.begin("stall", 20000, 125000);
        String text = journal.text(21000);
        assertTrue(text, text.startsWith("waits 2, stalls 0, 10s in all: start 0:00 2.0s; seek 2:00 8.0s [read 3.0, swarm 90.0 Mbit/s, ready 160 MB]; stall 2:05 1.0s"));
        assertTrue(text, text.endsWith("unfinished"));
    }

    @Test public void staysShort() {
        StreamJournal journal = new StreamJournal();
        for (int i = 0; i < 40; i++) {
            journal.begin("stall", i * 1000L, 0);
            journal.end(i * 1000L + 500);
        }
        assertTrue(journal.text(50000).endsWith("+10 more"));
        assertEquals(30, journal.text(50000).split("stall 0:00").length - 1);
    }
}
