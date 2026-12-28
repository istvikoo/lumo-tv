package app.lumo.tv;

import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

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

    @Test public void avoidsStallingDecoder() {
        String amlogic = "OMX.amlogic.avc.decoder.awesome2";
        Format many = h264("0000000167640029ac561002d09feb011000003e90000bb800f1831842");
        Format small = many.buildUpon().setWidth(1024).setHeight(576).build();
        Format large = many.buildUpon().setWidth(1920).setHeight(800).build();
        Format few = h264("0000000167640029ac563c0b427fac04400000fa40002ee003c60c63e0").buildUpon().setWidth(720).setHeight(302).build();
        assertTrue(PlayerRenderers.stalls(amlogic, small, false));
        assertFalse(PlayerRenderers.stalls(amlogic, large, false));
        assertFalse(PlayerRenderers.stalls(amlogic, many, false));
        assertTrue(PlayerRenderers.stalls(amlogic, large, true));
        assertFalse(PlayerRenderers.stalls(amlogic, few, true));
        for (String other : new String[]{"c2.amlogic.avc.decoder", "c2.qti.avc.decoder", "OMX.google.h264.decoder"})
            assertFalse(PlayerRenderers.stalls(other, small, false));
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
