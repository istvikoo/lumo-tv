package app.lumo.tv;

import org.junit.Test;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import static org.junit.Assert.assertEquals;

public class VideoCueExtractorTest {
    @Test public void creditsByChapterName() {
        for (String name : new String[]{"Credits", "End Credits", "ENDING", "ED", "ed2", "Outro", "The End", "Фінальні титри", "Титры", "Эндинг"})
            assertEquals(name, true, VideoCueExtractor.isCredits(name));
        for (String name : new String[]{"Opening Credits", "Chapter 12", "The End of the World", "Eden", "Part B", ""})
            assertEquals(name, false, VideoCueExtractor.isCredits(name));
    }

    @Test public void subtitleCuesAreNotKeyframes() {
        long[] key = {0, 1, 100}, line = {2500, 4, 180}, next = {6000, 1, 300};
        List<long[]> cues = Arrays.asList(key, line, next);
        assertEquals(Arrays.asList(key, next), VideoCueExtractor.keyframes(cues, Collections.singleton(1L)));
        // Without video entries keep the stream seekable.
        assertEquals(cues, VideoCueExtractor.keyframes(cues, Collections.singleton(9L)));
    }
}
