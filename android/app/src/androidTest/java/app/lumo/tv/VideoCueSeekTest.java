package app.lumo.tv;

import androidx.media3.common.C;
import androidx.media3.common.DataReader;
import androidx.media3.extractor.DefaultExtractorInput;
import androidx.media3.extractor.Extractor;
import androidx.media3.extractor.ExtractorOutput;
import androidx.media3.extractor.PositionHolder;
import androidx.media3.extractor.SeekMap;
import androidx.media3.extractor.TrackOutput;
import androidx.media3.extractor.DiscardingTrackOutput;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** Seeking by the index of a small MKV with a video (1) and a subtitle track (2). */
@RunWith(AndroidJUnit4.class)
public class VideoCueSeekTest {
    @Test public void seeksToVideoEntriesOnly() throws Exception {
        SeekMap map = seekMap(cue(0, 1, 100), cue(2500, 2, 180), cue(6000, 1, 300));
        assertTrue(map.isSeekable());
        SeekMap.SeekPoints points = map.getSeekPoints(3_000_000);
        assertEquals(0, points.first.timeUs);
        assertEquals(6_000_000, points.second.timeUs);
        assertEquals(200, points.second.position - points.first.position);
    }

    @Test public void seeksWithoutVideoEntries() throws Exception {
        SeekMap map = seekMap(cue(0, 2, 100), cue(2500, 2, 180));
        assertTrue(map.isSeekable());
        assertEquals(2_500_000, map.getSeekPoints(3_000_000).first.timeUs);
    }

    private static SeekMap seekMap(byte[]... cues) throws Exception {
        byte[] file = join(element(0x1A45DFA3, element(0x4282, "matroska".getBytes())),
            element(0x18538067,
                element(0x1549A966, number(0x2AD7B1, 1_000_000),
                    element(0x4489, ByteBuffer.allocate(8).putDouble(10_000).array())),
                element(0x1654AE6B,
                    element(0xAE, number(0xD7, 1), number(0x83, 1), element(0x86, "V_VP9".getBytes()),
                        element(0xE0, number(0xB0, 320), number(0xBA, 180))),
                    element(0xAE, number(0xD7, 2), number(0x83, 17), element(0x86, "S_TEXT/UTF8".getBytes()))),
                // A nested chapter with every number Media3 itself would read.
                element(0x1043A770, element(0x45B9, element(0xB6, number(0x73C4, 1), number(0x91, 0),
                    element(0xB6, number(0x73C4, 2), number(0x91, 0), number(0x92, 1)),
                    element(0x80, element(0x85, "One".getBytes()))))),
                element(0x1C53BB6B, cues),
                element(0x1F43B675, number(0xE7, 0))));
        SeekMap[] found = new SeekMap[1];
        VideoCueExtractor mkv = new VideoCueExtractor(new Chapters("eng"));
        mkv.init(new ExtractorOutput() {
            @Override public TrackOutput track(int id, int type) { return new DiscardingTrackOutput(); }
            @Override public void endTracks() {}
            @Override public void seekMap(SeekMap map) { found[0] = map; }
        });
        ByteArrayInputStream bytes = new ByteArrayInputStream(file);
        DataReader reader = (buffer, offset, length) -> {
            int read = bytes.read(buffer, offset, length);
            return read < 0 ? C.RESULT_END_OF_INPUT : read;
        };
        DefaultExtractorInput input = new DefaultExtractorInput(reader, 0, file.length);
        while (found[0] == null && mkv.read(input, new PositionHolder()) == Extractor.RESULT_CONTINUE);
        assertNotNull(found[0]);
        return found[0];
    }

    private static byte[] cue(long ms, int track, int position) throws Exception {
        return element(0xBB, number(0xB3, ms), element(0xB7, number(0xF7, track), number(0xF1, position)));
    }

    private static byte[] number(int id, long value) throws Exception {
        return element(id, ByteBuffer.allocate(8).putLong(value).array());
    }

    private static byte[] element(int id, byte[]... parts) throws Exception {
        byte[] body = join(parts);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (int shift = 24; shift >= 0; shift -= 8) if (id >>> shift != 0) out.write(id >>> shift);
        // An eight-byte size: a marker bit, then the length.
        out.write(ByteBuffer.allocate(8).putLong(1L << 56 | body.length).array());
        out.write(body);
        return out.toByteArray();
    }

    private static byte[] join(byte[]... parts) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (byte[] part : parts) out.write(part);
        return out.toByteArray();
    }
}
