package app.lumo.tv;

import androidx.media3.common.C;
import androidx.media3.common.ColorInfo;
import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.util.UnstableApi;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

@UnstableApi
public class PlayerStatsTest {
    private static Format video(int transfer, int space, int depth) {
        ColorInfo color = new ColorInfo.Builder().setColorTransfer(transfer)
            .setColorSpace(space).setLumaBitdepth(depth).setChromaBitdepth(depth).build();
        return new Format.Builder().setSampleMimeType(MimeTypes.VIDEO_H265)
            .setColorInfo(color).build();
    }

    @Test public void distinguishesPqAndDynamicMetadata() {
        Format pq = video(C.COLOR_TRANSFER_ST2084, C.COLOR_SPACE_BT2020, 10);
        assertEquals("HDR10 (PQ) 10-bit", PlayerStats.dynamicRange(pq, false));
        assertEquals("HDR10+ 10-bit", PlayerStats.dynamicRange(pq, true));
        assertEquals("HDR (PQ) 12-bit", PlayerStats.dynamicRange(
            video(C.COLOR_TRANSFER_ST2084, C.COLOR_SPACE_BT2020, 12), false));
    }

    @Test public void dolbyVisionWithoutColorInfo() {
        Format dv = new Format.Builder().setSampleMimeType(MimeTypes.VIDEO_DOLBY_VISION)
            .setCodecs("dvhe.08.06").build();
        assertEquals("Dolby Vision (dvhe.08.06)", PlayerStats.dynamicRange(dv, false));
    }

    @Test public void tenBitAloneDoesNotImplyHdr10() {
        assertEquals("SDR 10-bit", PlayerStats.dynamicRange(
            video(C.COLOR_TRANSFER_SDR, C.COLOR_SPACE_BT709, 10), false));
        assertEquals("HDR (HLG) 10-bit", PlayerStats.dynamicRange(
            video(C.COLOR_TRANSFER_HLG, C.COLOR_SPACE_BT2020, 10), false));
        assertEquals("—", PlayerStats.dynamicRange(new Format.Builder().build(), false));
    }
}
