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

    private static Format dolby(String codecs) {
        return new Format.Builder().setSampleMimeType(MimeTypes.VIDEO_DOLBY_VISION).setCodecs(codecs).build();
    }
}
