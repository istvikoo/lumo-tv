package app.lumo.tv;

import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;

public class PlayerRenderersTest {
    @Test public void onlyProfile7FallsBackToHevc() {
        Format p7 = dolby("dvhe.07.06");
        Format base = PlayerRenderers.baseLayer(p7);
        assertEquals(MimeTypes.VIDEO_H265, base.sampleMimeType);
        assertNull(base.codecs);
        for (String codecs : new String[]{"dvhe.05.06", "hev1.08.06", null}) {
            Format other = dolby(codecs);
            assertSame(other, PlayerRenderers.baseLayer(other));
        }
    }

    @Test public void readsReferenceFrames() {
        assertEquals(14, PlayerRenderers.referenceFrames(h264("0000000167640029ac563c0b427fac04400000fa40002ee003c60c63e0")));
        assertEquals(15, PlayerRenderers.referenceFrames(h264("0000000167640029ac561002d09feb011000003e90000bb800f1831842")));
        assertEquals(0, PlayerRenderers.referenceFrames(h264("0000000167")));
        assertEquals(0, PlayerRenderers.referenceFrames(new Format.Builder().setSampleMimeType(MimeTypes.VIDEO_H264).build()));
        assertEquals(0, PlayerRenderers.referenceFrames(dolby("dvhe.05.06")));
    }

    private static Format h264(String hex) {
        byte[] sps = new java.math.BigInteger("1" + hex, 16).toByteArray();
        return new Format.Builder().setSampleMimeType(MimeTypes.VIDEO_H264)
            .setInitializationData(java.util.List.of(java.util.Arrays.copyOfRange(sps, 1, sps.length))).build();
    }

    private static Format dolby(String codecs) {
        return new Format.Builder().setSampleMimeType(MimeTypes.VIDEO_DOLBY_VISION).setCodecs(codecs).build();
    }
}
