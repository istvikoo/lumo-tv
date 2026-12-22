package app.lumo.tv;

import org.junit.Test;
import java.util.ArrayList;
import java.util.Arrays;
import static org.junit.Assert.assertEquals;

public class ChaptersTest {
    private static Chapters.Chapter chapter(long start, String name) {
        Chapters.Chapter chapter = new Chapters.Chapter();
        chapter.start = start;
        chapter.name(name, false);
        return chapter;
    }

    @Test public void creditsByName() {
        for (String name : new String[]{"Credits", "End Credits", "ENDING", "ED", "ed2", "Outro", "The End", "Фінальні титри", "Титры", "Эндинг"})
            assertEquals(name, true, chapter(0, name).credits);
        for (String name : new String[]{"Opening Credits", "Chapter 12", "The End of the World", "Eden", "Part B", ""})
            assertEquals(name, false, chapter(0, name).credits);
    }

    @Test public void numbersAreNotNames() {
        for (String name : new String[]{"", "Chapter 05", "chapter 5", "Глава 3", "12", "00:12:30.500"})
            assertEquals(name, false, Chapters.named(name));
        for (String name : new String[]{"Opening", "Chapter One", "Part 1", "Chapter 5: Home", "24 hours"})
            assertEquals(name, true, Chapters.named(name));
    }

    @Test public void prefersOwnLanguage() {
        Chapters.Chapter chapter = chapter(0, "Opening");
        chapter.name("Заставка", true);
        chapter.name("Intro", false);
        assertEquals("Заставка", chapter.name);
    }

    @Test public void sortsAndSkipsUnusable() {
        Chapters.Chapter hidden = chapter(5, "x");
        hidden.hidden = true;
        Chapters chapters = new Chapters("ukr");
        chapters.set(new ArrayList<>(Arrays.asList(chapter(90, "Credits"), chapter(0, "A"), hidden,
            chapter(0, "again"), new Chapters.Chapter(), chapter(40, "B"))));
        assertEquals(3, chapters.list.size());
        assertEquals("B", chapters.list.get(1).name);
        assertEquals(90, chapters.credits());
        long[] starts = {10, 40, 90};
        assertEquals(-1, Chapters.at(starts, 9));
        assertEquals(1, Chapters.at(starts, 89));
        assertEquals(2, Chapters.at(starts, 90));
    }
}
