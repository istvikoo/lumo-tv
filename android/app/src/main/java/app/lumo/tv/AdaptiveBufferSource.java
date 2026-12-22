package app.lumo.tv;

import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.LoadingInfo;
import androidx.media3.exoplayer.SeekParameters;
import androidx.media3.exoplayer.source.MediaPeriod;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.source.SampleStream;
import androidx.media3.exoplayer.source.TrackGroupArray;
import androidx.media3.exoplayer.source.WrappingMediaSource;
import androidx.media3.exoplayer.trackselection.ExoTrackSelection;
import androidx.media3.exoplayer.upstream.Allocator;

import java.io.IOException;

/** Media3 snapshots the back buffer at construction. Use a zero fixed duration and
 * adjust the discard boundary on each progressive period as the bitrate becomes known. */
@UnstableApi
final class AdaptiveBufferSource extends WrappingMediaSource {
    private static final SeekParameters RESUME = new SeekParameters(10_000_000, 0);
    private final StreamLoadControl load;

    AdaptiveBufferSource(MediaSource source, StreamLoadControl load) {
        super(source);
        this.load = load;
    }

    @Override public MediaPeriod createPeriod(MediaPeriodId id, Allocator allocator, long startUs) {
        return new Period(super.createPeriod(id, allocator, startUs));
    }

    @Override public void releasePeriod(MediaPeriod period) {
        super.releasePeriod(((Period) period).child);
    }

    private final class Period implements MediaPeriod, MediaPeriod.Callback {
        final MediaPeriod child;
        private Callback callback;
        private boolean opened;

        Period(MediaPeriod child) { this.child = child; }

        @Override public void discardBuffer(long positionUs, boolean keyframe) {
            child.discardBuffer(positionUs - load.retainedUs(), keyframe);
        }

        @Override public void prepare(Callback callback, long startUs) {
            this.callback = callback;
            child.prepare(this, startUs);
        }
        @Override public void onPrepared(MediaPeriod period) { callback.onPrepared(this); }
        @Override public void onContinueLoadingRequested(MediaPeriod period) { callback.onContinueLoadingRequested(this); }
        @Override public void maybeThrowPrepareError() throws IOException { child.maybeThrowPrepareError(); }
        @Override public TrackGroupArray getTrackGroups() { return child.getTrackGroups(); }
        @Override public long selectTracks(ExoTrackSelection[] selections, boolean[] retain,
                SampleStream[] streams, boolean[] reset, long positionUs) {
            // Resume on the keyframe itself. Otherwise everything between it and the exact
            // position is downloaded and decoded only to be thrown away.
            if (!opened && positionUs > 0) positionUs = child.getAdjustedSeekPositionUs(positionUs, RESUME);
            opened = true;
            return child.selectTracks(selections, retain, streams, reset, positionUs);
        }
        @Override public long readDiscontinuity() { return child.readDiscontinuity(); }
        @Override public long seekToUs(long positionUs) { return child.seekToUs(positionUs); }
        @Override public long getAdjustedSeekPositionUs(long positionUs, SeekParameters parameters) {
            return child.getAdjustedSeekPositionUs(positionUs, parameters);
        }
        @Override public long getBufferedPositionUs() { return child.getBufferedPositionUs(); }
        @Override public long getNextLoadPositionUs() { return child.getNextLoadPositionUs(); }
        @Override public boolean continueLoading(LoadingInfo info) { return child.continueLoading(info); }
        @Override public boolean isLoading() { return child.isLoading(); }
        @Override public void reevaluateBuffer(long positionUs) { child.reevaluateBuffer(positionUs); }
    }
}
