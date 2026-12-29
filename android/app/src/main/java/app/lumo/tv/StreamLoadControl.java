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
    private final long maxUs;
    private final boolean local;
    private final long fileBytes;
    private volatile long durationMs;
    private volatile double readBps;
    private volatile int startMs = 1500;
    private volatile boolean seeking;
    private volatile long seekStartedMs, rangeFirstByteMs = -1;
    private long measuredSeekMs;
    private final RefillWindow refill = new RefillWindow();
    private long firstDataMs, firstBufferMs;
    private volatile boolean preventive;
    private boolean expanded, resting, constrained;

    void preventStall(boolean risk) { preventive = risk; }

    /** @param roomy the device can spare a larger reserve, see {@link #roomy} */
    StreamLoadControl(long heapBytes, boolean roomy, boolean local, long fileBytes) {
        // A TorrServer on the same device already caches the stream in its memory.
        this(roomy && !local ? 96 * MIB : budgetBytes(heapBytes), roomy && !local ? 60000 : 36000, local, fileBytes);
    }

    private StreamLoadControl(int bytes, int maxMs, boolean local, long fileBytes) {
        super(new DefaultAllocator(true, C.DEFAULT_BUFFER_SEGMENT_SIZE),
            // Remote ranges may need another round trip after a ten-second skip.
            // Refill before that skip would consume the normal twelve-second reserve.
            // Media3 takes each limit twice: for network streams and for local files.
            local ? 12000 : maxMs - 14000, local ? 12000 : maxMs - 14000,
            maxMs, maxMs, 1500, 1500, 3000, 3000, bytes, false, false, 0, false);
        this.budget = bytes;
        this.maxUs = maxMs * 1000L;
        this.local = local;
        this.fileBytes = fileBytes;
    }

    /** More than 3 GB of memory and at least 256 MB for the app. Buffers live in the app's heap. */
    static boolean roomy(long totalBytes, long heapBytes) {
        return totalBytes > 3072L * MIB && heapBytes >= 256L * MIB;
    }

    static int budgetBytes(long heap) {
        return (int)Math.min(64 * MIB, Math.max(8 * MIB, heap * 3 / 16));
    }

    void sample(long duration, double bitsPerSecond, long firstByteMs) {
        rangeFirstByteMs = firstByteMs;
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
        // Keep a full remote rewind step plus keyframe margin only with ample headroom.
        if (availableMs * .80 >= 14000 + 18000 * speed) return 14000;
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

    // Reading from the preceding keyframe can take seconds even on a responsive
    // local server. Require sustained playable progress before relaxing the reserve.
    static long rangeDelay(long started, long firstPlayable, long firstByte, long elapsed, long gained) {
        if (firstByte <= started || firstByte > firstPlayable || elapsed < 750 || gained < elapsed * 1.25)
            return firstPlayable - started;
        return firstByte - started;
    }

    // Measure playable media, not bytes from the previous HTTP range. One fast
    // batch after a long pause is insufficient evidence of sustained recovery.
    static final class RefillWindow {
        private long since = -1, initial;
        private int fast;
        private boolean deficit;

        void reset() {
            since = -1;
            fast = 0;
            deficit = false;
        }

        int target(int base, long now, long ahead) {
            if (since < 0 || ahead < initial) {
                reset();
                since = now;
                initial = ahead;
            }
            long elapsed = now - since;
            if (elapsed >= 750) {
                long gained = ahead - initial;
                fast = gained >= 1.5 * elapsed ? fast + 1 : 0;
                if (gained < elapsed) deficit = true;
                else if (fast >= 2) deficit = false;
                since = now;
                initial = ahead;
            }
            if (deficit) return Math.max(base, 8500);
            return fast >= 2 ? Math.min(base, 3000) : base;
        }
    }

    @Override public boolean shouldStartPlayback(Parameters p) {
        boolean seek = seeking;
        double rate = demand(p.playbackSpeed);
        int target = threshold(p.rebuffering, seek, rate, readBps);
        if (p.bufferedDurationUs > 0) {
            long now = android.os.SystemClock.elapsedRealtime();
            long ahead = (long)(p.bufferedDurationUs / (1000.0 * p.playbackSpeed));
            long started = seekStartedMs;
            if (started != measuredSeekMs) {
                measuredSeekMs = started;
                firstDataMs = now;
                firstBufferMs = ahead;
                refill.reset();
            }
            if (seek) {
                long elapsed = now - firstDataMs, gained = ahead - firstBufferMs;
                long delay = local ? rangeDelay(started, firstDataMs, rangeFirstByteMs, elapsed, gained)
                    : firstDataMs - started;
                target = seekThreshold(target, delay, elapsed, gained,
                    rate <= 0 || rate >= 16_000_000);
            }
            target = refill.target(target, now, ahead);
        }
        startMs = target;
        boolean ready = p.bufferedDurationUs >= target * 1000L * p.playbackSpeed ||
            (p.bufferedDurationUs > 0 && getAllocator(p.playerId).getTotalBytesAllocated() >= budget);
        if (ready) refill.reset();
        return ready;
    }

    @Override public boolean shouldContinueLoading(Parameters p) {
        // Preserve Media3's byte ceiling and low-water hysteresis. Keep less duplicate
        // data when a local TorrServer already caches the stream. Expand after stalls.
        if (p.rebuffering && !seeking) expanded = true;
        // Release history even without metadata if the allocator is full and playback
        // is about to run dry. Keep it released through the current refill.
        boolean pressure = getAllocator(p.playerId).getTotalBytesAllocated() >= budget
            && p.bufferedDurationUs < 1_000_000L * p.playbackSpeed;
        if (pressure) constrained = true;
        else if (p.bufferedDurationUs >= 4_500_000L * p.playbackSpeed) constrained = false;
        retainedUs = 1000L * backBufferMs(budget, demand(1), p.playbackSpeed, preventive || constrained);
        boolean load = super.shouldContinueLoading(p);
        // Refill immediately when the forecast warns, even if Media3 is waiting
        // for its low-water mark. Never exceed the normal allocator or time limits.
        if (preventive || seeking) {
            resting = false;
            return p.bufferedDurationUs < maxUs && getAllocator(p.playerId).getTotalBytesAllocated() < budget;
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
