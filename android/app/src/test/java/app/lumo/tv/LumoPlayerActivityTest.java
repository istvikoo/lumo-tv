package app.lumo.tv;

import androidx.media3.common.PlaybackException;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class LumoPlayerActivityTest {
    @Test public void slackStaysWellBelowTheSeekDistance() {
        assertEquals(0, LumoPlayerActivity.seekSlackUs(0));
        assertEquals(2_500_000, LumoPlayerActivity.seekSlackUs(-10000));
        assertEquals(3_000_000, LumoPlayerActivity.seekSlackUs(600000));
    }

    @Test public void onlyLostOutputsAreReopened() {
        assertTrue(LumoPlayerActivity.recoverable(PlaybackException.ERROR_CODE_DECODING_RESOURCES_RECLAIMED));
        assertFalse(LumoPlayerActivity.recoverable(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS));
        assertFalse(LumoPlayerActivity.recoverable(PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED));
    }
}
