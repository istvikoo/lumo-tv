package app.lumo.tv;

/** Estimate time to depletion from actual playout seconds lost per wall second. */
final class BufferForecast {
    private long previousSecond = -1;
    private float previousBuffer, previousSpeed, drain;
    private int falling, recovered, eta = -1;
    private boolean boost;

    boolean boosted() { return boost; }
    int etaSeconds() { return eta; }

    void sample(long second, float buffer, float read, float download, float demand,
                float speed, boolean active, boolean loading) {
        if (second == previousSecond && active && speed == previousSpeed) return;
        boolean continuous = active && previousSecond >= 0 && second == previousSecond + 1
            && speed == previousSpeed;
        float loss = previousBuffer - buffer;
        previousBuffer = buffer;
        previousSpeed = speed;
        previousSecond = active ? second : -1;
        eta = -1;
        // Media3 deliberately stops reading at the high-water mark. That drain is normal.
        if (continuous && loading && loss > .12f) {
            drain = falling == 0 ? loss : .65f * drain + .35f * loss;
            falling++;
            // Require one more observation if throughput doesn't corroborate the trend.
            boolean deficit = read < demand || download < demand;
            int seconds = Math.max(1, (int)Math.ceil(buffer / Math.min(1f, drain)));
            if (falling >= (deficit ? 3 : 4) && seconds <= 20) {
                boost = true;
                eta = seconds;
            }
        } else {
            falling = 0;
        }
        // Keep the larger target through short bursts and the subsequent refill.
        recovered = continuous && buffer >= 15 && (!loading || loss <= .12f) ? recovered + 1 : 0;
        if (!continuous || recovered >= 8) boost = false;
    }
}
