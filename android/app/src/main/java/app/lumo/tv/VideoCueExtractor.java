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
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Pattern;

/** An MKV index also lists subtitle lines. Media3 1.4.1 takes every entry for a keyframe, so a
 * seek could land between keyframes: sound plays while the picture waits for the next one.
 * It also skips chapters, and one of them may tell where the credits start. */
@UnstableApi
final class VideoCueExtractor extends MatroskaExtractor {
    private static final int TRACK_ENTRY = 0xAE, TRACK_NUMBER = 0xD7, TRACK_TYPE = 0x83, CODEC_ID = 0x86;
    private static final int CUES = 0x1C53BB6B, CUE_POINT = 0xBB, CUE_TIME = 0xB3;
    private static final int CUE_TRACK_POSITIONS = 0xB7, CUE_TRACK = 0xF7, CUE_CLUSTER_POSITION = 0xF1;
    private static final int VIDEO = 1;
    private static final int CHAPTERS = 0x1043A770, EDITION = 0x45B9, CHAPTER = 0xB6, CHAPTER_START = 0x91;
    private static final int CHAPTER_DISPLAY = 0x80, CHAPTER_NAME = 0x85;
    // The whole name: "The End of the World" is not the credits.
    private static final Pattern CREDITS = Pattern.compile(
        "(the )?end|((end(ing)?|closing) )?(credits?|titles|theme)|ending|closing|outro|ed ?\\d*"
        + "|((фінальні|кінцеві|финальные|конечные) )?титр[иы]|[еэ]ндинг|stáblista",
        Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    private final Set<Long> video = new HashSet<>();
    private final List<long[]> cues = new ArrayList<>();
    private final AtomicLong credits;
    private long number, type, time, track, position, chapter;

    private VideoCueExtractor(AtomicLong credits) {
        super(new DefaultSubtitleParserFactory());
        this.credits = credits;
    }

    /** {@code credits} receives the start of the credits in ms, if a chapter is named so. */
    static ExtractorsFactory factory(AtomicLong credits) {
        DefaultExtractorsFactory standard = new DefaultExtractorsFactory();
        return new ExtractorsFactory() {
            @Override public Extractor[] createExtractors() { return replace(standard.createExtractors(), credits); }
            @Override public Extractor[] createExtractors(Uri uri, Map<String, List<String>> headers) {
                return replace(standard.createExtractors(uri, headers), credits);
            }
        };
    }

    private static Extractor[] replace(Extractor[] extractors, AtomicLong credits) {
        for (int i = 0; i < extractors.length; i++)
            if (extractors[i] instanceof MatroskaExtractor) extractors[i] = new VideoCueExtractor(credits);
        return extractors;
    }

    @Override protected int getElementType(int id) {
        switch (id) {
            case CHAPTERS: case EDITION: case CHAPTER: case CHAPTER_DISPLAY: return super.getElementType(CUES);
            case CUE_TRACK: case CHAPTER_START: return super.getElementType(CUE_TIME);
            case CHAPTER_NAME: return super.getElementType(CODEC_ID);
            default: return super.getElementType(id);
        }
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
        else if (id == CHAPTER_START) chapter = value / 1_000_000;
        else {
            if (id == TRACK_NUMBER) number = value;
            if (id == TRACK_TYPE) type = value;
            super.integerElement(id, value);
        }
    }

    @Override protected void stringElement(int id, String value) throws ParserException {
        if (id != CHAPTER_NAME) super.stringElement(id, value);
        else if (isCredits(value)) credits.set(Math.max(credits.get(), chapter));
    }

    static boolean isCredits(String name) { return CREDITS.matcher(name.trim()).matches(); }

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
