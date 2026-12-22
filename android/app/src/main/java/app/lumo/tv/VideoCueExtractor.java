package app.lumo.tv;

import androidx.media3.common.ParserException;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.Extractor;
import androidx.media3.extractor.ExtractorsFactory;
import androidx.media3.extractor.mkv.MatroskaExtractor;
import androidx.media3.extractor.text.DefaultSubtitleParserFactory;

import android.net.Uri;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** An MKV index also lists subtitle lines. Media3 1.4.1 takes every entry for a keyframe, so a
 * seek could land between keyframes: sound plays while the picture waits for the next one. */
@UnstableApi
final class VideoCueExtractor extends MatroskaExtractor {
    private static final int TRACK_ENTRY = 0xAE, TRACK_NUMBER = 0xD7, TRACK_TYPE = 0x83;
    private static final int CUES = 0x1C53BB6B, CUE_POINT = 0xBB, CUE_TIME = 0xB3;
    private static final int CUE_TRACK_POSITIONS = 0xB7, CUE_TRACK = 0xF7, CUE_CLUSTER_POSITION = 0xF1;
    private static final int VIDEO = 1;

    private final Set<Long> video = new HashSet<>();
    private final List<long[]> cues = new ArrayList<>();
    private long number, type, time, track, position;

    private VideoCueExtractor() { super(new DefaultSubtitleParserFactory()); }

    static ExtractorsFactory factory() {
        DefaultExtractorsFactory standard = new DefaultExtractorsFactory();
        return new ExtractorsFactory() {
            @Override public Extractor[] createExtractors() { return replace(standard.createExtractors()); }
            @Override public Extractor[] createExtractors(Uri uri, Map<String, List<String>> headers) {
                return replace(standard.createExtractors(uri, headers));
            }
        };
    }

    private static Extractor[] replace(Extractor[] extractors) {
        for (int i = 0; i < extractors.length; i++)
            if (extractors[i] instanceof MatroskaExtractor) extractors[i] = new VideoCueExtractor();
        return extractors;
    }

    @Override protected int getElementType(int id) {
        return id == CUE_TRACK ? super.getElementType(CUE_TIME) : super.getElementType(id);
    }

    @Override protected void startMasterElement(int id, long contentPosition, long contentSize) throws ParserException {
        if (id == CUES) cues.clear();
        if (id == CUE_TRACK_POSITIONS) track = position = -1;
        super.startMasterElement(id, contentPosition, contentSize);
    }

    @Override protected void integerElement(int id, long value) throws ParserException {
        // Cues are passed on together at the end of the index.
        if (id == CUE_TIME) time = value;
        else if (id == CUE_TRACK) track = value;
        else if (id == CUE_CLUSTER_POSITION) position = value;
        else {
            if (id == TRACK_NUMBER) number = value;
            if (id == TRACK_TYPE) type = value;
            super.integerElement(id, value);
        }
    }

    @Override protected void endMasterElement(int id) throws ParserException {
        if (id == TRACK_ENTRY && type == VIDEO) video.add(number);
        if (id == CUE_TRACK_POSITIONS && position >= 0) cues.add(new long[]{time, track, position});
        if (id == CUES) {
            for (long[] cue : keyframes(cues, video)) {
                super.startMasterElement(CUE_POINT, 0, 0);
                super.integerElement(CUE_TIME, cue[0]);
                super.integerElement(CUE_CLUSTER_POSITION, cue[2]);
            }
            cues.clear();
        }
        super.endMasterElement(id);
    }

    /** Entries {time, track, position} of the video. All of them if the video has none. */
    static List<long[]> keyframes(List<long[]> cues, Set<Long> video) {
        List<long[]> found = new ArrayList<>();
        for (long[] cue : cues) if (video.contains(cue[1])) found.add(cue);
        return found.isEmpty() ? cues : found;
    }
}
