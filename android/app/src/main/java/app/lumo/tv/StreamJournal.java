package app.lumo.tv;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Every wait of one viewing for the Lumo log: start, seeks and stalls. Slow ones say what the
 * phone read, what the swarm delivered and what TorrServer already had. No addresses or titles. */
@androidx.annotation.OptIn(markerClass = androidx.media3.common.util.UnstableApi.class)
final class StreamJournal {
    private static final int LIMIT = 30, SLOW_MS = 4000;
    private final List<String> lines = new ArrayList<>();
    private String kind;
    private long since, position, waitedMs;
    private int waits, stalls, samples, swarmSamples;
    private double read, swarm;
    private long readyBytes;

    boolean waiting() { return kind != null; }

    void begin(String what, long now, long positionMs) {
        // Seeking again before the picture returns is one longer wait.
        if (kind == null) {
            since = now;
            samples = swarmSamples = 0;
            read = swarm = 0;
            readyBytes = -1;
        }
        kind = what;
        position = positionMs;
    }

    /** NaN or a negative value = unknown. */
    void sample(double readMbps, double swarmMbps, long serverBytes) {
        if (kind == null) return;
        samples++;
        read += readMbps;
        if (swarmMbps >= 0) {
            swarmSamples++;
            swarm += swarmMbps;
        }
        if (serverBytes >= 0) readyBytes = serverBytes;
    }

    void end(long now) {
        if (kind == null) return;
        long ms = now - since;
        waits++;
        waitedMs += ms;
        if (kind.equals("stall")) stalls++;
        if (lines.size() < LIMIT) lines.add(line(ms));
        kind = null;
    }

    private String line(long ms) {
        String text = String.format(Locale.ROOT, "%s %s %.1fs", kind, PlayerTimeBar.time(position), ms / 1000.0);
        if (ms < SLOW_MS || samples == 0) return text;
        return text + String.format(Locale.ROOT, " [read %.1f, swarm %s Mbit/s, ready %s MB]", read / samples,
            swarmSamples == 0 ? "?" : String.format(Locale.ROOT, "%.1f", swarm / swarmSamples),
            readyBytes < 0 ? "?" : Long.toString(readyBytes >> 20));
    }

    /** Includes the wait the viewer did not sit through. */
    String text(long now) {
        List<String> all = new ArrayList<>(lines);
        if (kind != null) all.add(line(now - since) + " unfinished");
        if (waits > lines.size()) all.add("+" + (waits - lines.size()) + " more");
        return "waits " + waits + ", stalls " + stalls + ", " + waitedMs / 1000 + "s in all: " + String.join("; ", all);
    }
}
