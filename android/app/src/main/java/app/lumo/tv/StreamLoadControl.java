package app.lumo.tv;

import androidx.media3.common.C;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.upstream.DefaultAllocator;

/** Single progressive stream. All thresholds are in playout time unless noted. */
@UnstableApi
final class StreamLoadControl extends DefaultLoadControl {
    private static final int MIB = 1024 * 1024;
    private final int budget;
    private final boolean local;
    private final long fileBytes;
    private volatile long durationMs;
    private volatile double readBps;
    private volatile int startMs = 1500;
    private volatile boolean seeking;
    private volatile long seekStartedMs;
    private long measuredSeekMs;
    private long firstDataMs, firstBufferMs;
    private volatile boolean preventive;
    private boolean expanded, resting, constrained;

    void preventStall(boolean risk) { preventive = risk; }

    StreamLoadControl(long heapBytes, boolean local, long fileBytes) {
        this(budgetBytes(heapBytes), local, fileBytes);
    }

    private StreamLoadControl(int bytes, boolean local, long fileBytes) {
        super(new DefaultAllocator(true, C.DEFAULT_BUFFER_SEGMENT_SIZE),
            12000, 36000, 1500, 3000, bytes, false, 0, false);
        this.budget = bytes;
        this.local = local;
        this.fileBytes = fileBytes;
    }

    static int budgetBytes(long heap) {
        return (int)Math.min(64 * MIB, Math.max(8 * MIB, heap * 3 / 16));
    }

    void sample(long duration, double bitsPerSecond) {
        durationMs = duration;
        readBps = bitsPerSecond;
    }

    void seeking(boolean value) {
        if (value) seekStartedMs = android.os.SystemClock.elapsedRealtime();
        seeking = value;
    }
    int startMs() { return startMs; }

    private double demand(float speed) {
        long duration = durationMs;
        return duration > 0 && fileBytes > 0 ? fileBytes * 8000.0 * speed / duration : 0;
    }

    // Reserve 4.5 seconds of forward playout first. Back history uses media time.
    static int backBufferMs(int budgetBytes, double bitrateBps, float speed, boolean risk) {
        if (risk) return 0;
        if (!(bitrateBps > 0)) return 2500;
        double availableMs = budgetBytes * 8000.0 / bitrateBps;
        return (int)Math.max(0, Math.min(2500, availableMs - 4500 * speed));
    }

    private long retainedUs;

    long retainedUs() { return retainedUs; }

    static int threshold(boolean rebuffer, boolean seek, double demand, double read) {
        boolean known = demand > 0 && read > 0;
        if (seek) {
            if (!known) return 1500;
            if (read < demand * 1.25) return 2500;
            return demand >= 16_000_000 ? 1800 : 900;
        }
        if (rebuffer) return known && read < demand * 1.25 ? 5000 : 3000;
        if (!known) return 1500;
        if (read >= demand * 2) return 900;
        return read < demand * 1.25 ? 3000 : 1500;
    }

    // Judge the new range on its own. The pre-seek read average can describe a full,
    // idle buffer or the wrong part of the torrent.
    static int seekThreshold(int fallback, long firstDelayMs, long elapsedMs, long gainedMs, boolean heavy) {
        // A delayed range may arrive in a fast burst followed by another gap.
        if (firstDelayMs >= 1000) return 4500;
        if (elapsedMs < 250) return fallback;
        if (gainedMs >= elapsedMs * 2.5) return heavy ? 1400 : 750;
        if (gainedMs < elapsedMs * 1.25) return 4500;
        return heavy ? 1800 : 900;
    }

    @Override public boolean shouldStartPlayback(Parameters p) {
        int target = threshold(p.rebuffering, seeking, demand(p.playbackSpeed), readBps);
        if (seeking && p.bufferedDurationUs > 0) {
            long now = android.os.SystemClock.elapsedRealtime();
            long ahead = (long)(p.bufferedDurationUs / (1000.0 * p.playbackSpeed));
            long started = seekStartedMs;
            if (started != measuredSeekMs) {
                measuredSeekMs = started;
                firstDataMs = now;
                firstBufferMs = ahead;
            }
            double rate = demand(p.playbackSpeed);
            target = seekThreshold(target, firstDataMs - started, now - firstDataMs, ahead - firstBufferMs,
                rate <= 0 || rate >= 16_000_000);
        }
        startMs = target;
        return p.bufferedDurationUs >= target * 1000L * p.playbackSpeed ||
            (p.bufferedDurationUs > 0 && getAllocator().getTotalBytesAllocated() >= budget);
    }

    @Override public boolean shouldContinueLoading(Parameters p) {
        // Preserve Media3's byte ceiling and low-water hysteresis. Keep less duplicate
        // data when a local TorrServer already caches the stream. Expand after stalls.
        if (p.rebuffering && !seeking) expanded = true;
        // Release history even without metadata if the allocator is full and playback
        // is about to run dry. Keep it released through the current refill.
        boolean pressure = getAllocator().getTotalBytesAllocated() >= budget
            && p.bufferedDurationUs < 1_000_000L * p.playbackSpeed;
        if (pressure) constrained = true;
        else if (p.bufferedDurationUs >= 4_500_000L * p.playbackSpeed) constrained = false;
        retainedUs = 1000L * backBufferMs(budget, demand(1), p.playbackSpeed, preventive || constrained);
        boolean load = super.shouldContinueLoading(p);
        // Refill immediately when the forecast warns, even if Media3 is waiting
        // for its low-water mark. Never exceed the normal allocator or time limits.
        if (preventive || seeking) {
            resting = false;
            return p.bufferedDurationUs < 36_000_000L && getAllocator().getTotalBytesAllocated() < budget;
        }
        if (!load || !local || expanded) return load;
        double rate = demand(p.playbackSpeed);
        if (rate <= 0) return true;
        // Leave room for retained samples and bitrate spikes. Never stop below the
        // default low-water mark, even for streams larger than the memory budget.
        double seconds = Math.max(12, Math.min(24, budget * 8.0 * .80 / rate));
        double ahead = p.bufferedDurationUs / (1_000_000.0 * p.playbackSpeed);
        if (ahead >= seconds) resting = true;
        if (ahead <= seconds * .70) resting = false;
        return !resting;
    }
}
