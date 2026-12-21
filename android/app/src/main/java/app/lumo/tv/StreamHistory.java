package app.lumo.tv;

import java.util.Arrays;

/** Wall-clock samples. A missing measurement is different from zero traffic. */
final class StreamHistory {
    enum State { PAUSED, SEEKING, BUFFERING, DROPS, SLOW_TORRENT, SLOW_READ, LOW, STABLE, WAITING }
    final float[][] samples = new float[3][60];
    private long lastSecond = -1;
    private int previousDrops = -1, slowReads, slowDownloads;
    private float previousBuffer = Float.NaN;
    State state = State.WAITING;
    float demand = Float.NaN;

    StreamHistory() {
        for (float[] row : samples) Arrays.fill(row, Float.NaN);
    }

    void sample(long second, float buffer, float read, float download, float required,
                int drops, boolean paused, boolean seeking, boolean buffering, boolean nearEnd) {
        if (second == lastSecond) return;
        int n = lastSecond < 0 ? 60 : (int)Math.min(60, second - lastSecond);
        lastSecond = second;
        for (float[] row : samples) {
            System.arraycopy(row, n, row, 0, 60 - n);
            Arrays.fill(row, 60 - n, 60, Float.NaN);
        }
        samples[0][59] = buffer;
        samples[1][59] = read;
        samples[2][59] = download;
        demand = required;
        boolean continuous = n == 1 && !paused && !seeking && !nearEnd;
        boolean falling = continuous && buffer < 8 && buffer < previousBuffer - .2f;
        boolean dropped = continuous && previousDrops >= 0 && drops - previousDrops >= 3;
        previousBuffer = continuous ? buffer : Float.NaN;
        previousDrops = continuous ? drops : -1;
        // A full cache normally reads in bursts. Only flag sustained deficits as it drains.
        slowReads = falling && read < required ? slowReads + 1 : 0;
        slowDownloads = falling && download < required ? slowDownloads + 1 : 0;
        if (paused) state = State.PAUSED;
        else if (seeking) state = State.SEEKING;
        else if (buffering) state = State.BUFFERING;
        else if (dropped) state = State.DROPS;
        else if (slowReads >= 3 && slowDownloads >= 3) state = State.SLOW_TORRENT;
        else if (slowReads >= 3) state = State.SLOW_READ;
        else if (!nearEnd && buffer < 3) state = State.LOW;
        else state = n == 1 ? State.STABLE : State.WAITING;
    }
}
