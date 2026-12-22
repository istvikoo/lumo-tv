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
        long[] film = {0, 60_000, 90_000};
        assertEquals(1, Chapters.after(film, 0));
        assertEquals("landed on the keyframe before it", 2, Chapters.after(film, 57_500));
        assertEquals(-1, Chapters.after(film, 90_000));
        assertEquals("start of this one", 1, Chapters.before(film, 80_000));
        assertEquals("has just begun", 0, Chapters.before(film, 62_000));
        assertEquals("landed on the keyframe before it", 0, Chapters.before(film, 57_500));
        assertEquals(0, Chapters.before(film, 1000));
        assertEquals(-1, Chapters.before(new long[0], 5));
        assertEquals(-1, Chapters.after(new long[0], 5));
    }

    @Test public void introEndsAtTheNextChapter() {
        for (String name : new String[]{"Opening", "Opening Credits", "Intro", "OP", "op1", "Main Title", "Заставка", "Опенінг", "Опенинг"})
            assertEquals(name, true, chapter(0, name).intro);
        for (String name : new String[]{"Introduction to Magic", "Operation", "Prologue", "Credits", ""})
            assertEquals(name, false, chapter(0, name).intro);
        Chapters chapters = new Chapters("ukr");
        chapters.set(new ArrayList<>(Arrays.asList(chapter(0, "Prologue"), chapter(60_000, "OP"), chapter(150_000, "Part A"),
            chapter(600_000, "Opening"), chapter(900_000, "Intro"))));
        assertEquals(-1, chapters.introEnd(59_999));
        assertEquals(150_000, chapters.introEnd(60_000));
        assertEquals(-1, chapters.introEnd(150_000));
        assertEquals("too long", -1, chapters.introEnd(600_000));
        assertEquals("nothing follows", -1, chapters.introEnd(900_000));
    }
}
