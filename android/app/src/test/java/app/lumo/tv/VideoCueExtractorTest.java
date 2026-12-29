package app.lumo.tv;

import androidx.media3.extractor.ExtractorOutput;
import org.junit.Test;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import static org.junit.Assert.assertEquals;

public class VideoCueExtractorTest {
    @Test public void subtitleCuesAreNotKeyframes() {
        long[] key = {0, 1, 100}, line = {2500, 4, 180}, next = {6000, 1, 300};
        List<long[]> cues = Arrays.asList(key, line, next);
        assertEquals(Arrays.asList(key, next), VideoCueExtractor.keyframes(cues, Collections.singleton(1L)));
        // Without video entries keep the stream seekable.
        assertEquals(cues, VideoCueExtractor.keyframes(cues, Collections.singleton(9L)));
    }

    private static final int EDITION = 0x45B9, CHAPTER = 0xB6, START = 0x91;

    private static void chapter(VideoCueExtractor mkv, long seconds) throws Exception {
        mkv.startMasterElement(CHAPTER, 0, 0);
        mkv.integerElement(START, seconds * 1_000_000_000L);
        mkv.endMasterElement(CHAPTER);
    }

    @Test public void chaptersAreReadAgainAfterALostConnection() throws Exception {
        Chapters chapters = new Chapters("eng");
        VideoCueExtractor mkv = new VideoCueExtractor(chapters);
        mkv.init(ExtractorOutput.PLACEHOLDER);
        mkv.startMasterElement(EDITION, 0, 0);
        mkv.startMasterElement(CHAPTER, 0, 0);
        // The connection drops inside a chapter: Media3 starts over with the same extractor.
        mkv.startMasterElement(EDITION, 0, 0);
        chapter(mkv, 0);
        chapter(mkv, 90);
        mkv.endMasterElement(EDITION);
        assertEquals(2, chapters.list.size());
        assertEquals(90_000, chapters.list.get(1).start);
    }

    // Media3's own chapter reader fails at the end of the outer chapter.
    @Test public void nestedChaptersAreSkipped() throws Exception {
        Chapters chapters = new Chapters("eng");
        VideoCueExtractor mkv = new VideoCueExtractor(chapters);
        mkv.init(ExtractorOutput.PLACEHOLDER);
        mkv.startMasterElement(EDITION, 0, 0);
        mkv.startMasterElement(CHAPTER, 0, 0);
        mkv.integerElement(START, 0);
        chapter(mkv, 30);
        mkv.endMasterElement(CHAPTER);
        chapter(mkv, 90);
        mkv.endMasterElement(EDITION);
        assertEquals(2, chapters.list.size());
        assertEquals(90_000, chapters.list.get(1).start);
    }
}
