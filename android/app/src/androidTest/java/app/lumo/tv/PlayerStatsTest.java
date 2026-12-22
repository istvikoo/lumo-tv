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
    @Test public void hdrPlusSingleWindowPeakDoesNotConsumeCodecBuffer() {
        java.nio.ByteBuffer data = java.nio.ByteBuffer.wrap(new byte[]{
            0, (byte)0xb5, 0, 60, 0, 1, 4, 1, 64, 0, 0, 0,
            (byte)0x8b, 76, 65, (byte)0xff, 27, (byte)0xd6, 1, 3, 100
        });
        data.position(1);
        assertEquals(1783f, PlayerStats.maxScl(data), .01f);
        assertEquals(1, data.position());
        data.put(8, (byte)128);
        assertEquals(0f, PlayerStats.maxScl(data), 0f);
        data.limit(10);
        assertEquals(0f, PlayerStats.maxScl(data), 0f);
    }

    private static Format video(int transfer, int space, int depth) {
        ColorInfo color = new ColorInfo.Builder().setColorTransfer(transfer)
            .setColorSpace(space).setLumaBitdepth(depth).setChromaBitdepth(depth).build();
        return new Format.Builder().setSampleMimeType(MimeTypes.VIDEO_H265)
            .setColorInfo(color).build();
    }

    // Matroska rounds timestamps to 1 ms.
    private static float measure(double fps, int dropped, long jumpUs) {
        PlayerStats.FrameRate rate = new PlayerStats.FrameRate();
        for (int i = 0; i < 80; i++) {
            if (i != dropped) rate.add(Math.round(i * 1000 / fps) * 1000 + (i < 20 ? 0 : jumpUs));
        }
        return rate.value;
    }

    @Test public void measuresFrameRate() {
        for (double fps : new double[]{23.976, 25, 29.97, 50, 59.94}) {
            assertEquals(fps, measure(fps, -1, 0), .1);
            assertEquals("dropped frame", fps, measure(fps, 30, 0), .1);
            assertEquals("seek forward", fps, measure(fps, -1, 60_000_000), .1);
            assertEquals("seek back", fps, measure(fps, -1, -60_000_000), .1);
        }
    }

    @Test public void namesCodecUnderDolbyVision() {
        Format.Builder dv = new Format.Builder().setSampleMimeType(MimeTypes.VIDEO_DOLBY_VISION);
        assertEquals("HEVC", PlayerStats.baseCodec(dv.setCodecs("dvhe.08.06").build()));
        assertEquals("H.264", PlayerStats.baseCodec(dv.setCodecs("dvav.09.05").build()));
        assertEquals("AV1", PlayerStats.baseCodec(dv.setCodecs("dav1.10.06").build()));
        assertEquals("H.264", PlayerStats.baseCodec(new Format.Builder().setSampleMimeType(MimeTypes.VIDEO_H264).build()));
    }

    @Test public void readsMissingColorFromHevcSps() {
        // Annex B SPS from a 1920x1080 x265 BT.2020 PQ 10-bit frame.
        byte[] sps = android.util.Base64.decode(
            "AAAAAUIBAQIgAAADAJAAAAMAAAMAeKADwIAQ5NllZpJMrwFqEiASCAAAAwAIAAADAMhA", 0);
        Format stream = new Format.Builder().setSampleMimeType(MimeTypes.VIDEO_H265)
            .setInitializationData(java.util.Collections.singletonList(sps)).build();
        assertEquals("HDR10 (PQ) 10-bit", PlayerStats.dynamicRange(stream, false));
        ColorInfo explicit = new ColorInfo.Builder().setColorTransfer(C.COLOR_TRANSFER_SDR).build();
        assertEquals("SDR 10-bit", PlayerStats.dynamicRange(
            stream.buildUpon().setColorInfo(explicit).build(), false));
        assertEquals("—", PlayerStats.dynamicRange(stream.buildUpon().setInitializationData(
            java.util.Collections.singletonList(java.util.Arrays.copyOf(sps, 8))).build(), false));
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
