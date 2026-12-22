package app.lumo.tv;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;

/** Chapters of the file. The loader thread fills them in, the UI thread reads them. */
final class Chapters {
    static final class Chapter {
        long start = -1;
        String name = "";
        boolean preferred, credits, intro, hidden;

        void name(String value, boolean preferredLanguage) {
            credits |= CREDITS.matcher(value.trim()).matches();
            intro |= INTRO.matcher(value.trim()).matches();
            if (!name.isEmpty() && (preferred || !preferredLanguage)) return;
            name = value.trim();
            preferred = preferredLanguage;
        }
    }

    // The whole name: "The End of the World" is not the credits.
    private static final Pattern CREDITS = Pattern.compile(
        "(the )?end|((end(ing)?|closing) )?(credits?|titles|theme)|ending|closing|outro|ed ?\\d*"
        + "|((фінальні|кінцеві|финальные|конечные) )?титр[иы]|[еэ]ндинг|stáblista",
        Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern INTRO = Pattern.compile(
        "(the )?(opening|intro)( (credits?|titles?|theme|sequence|song))?|(main|opening) titles?|title sequence|op ?\\d*"
        + "|заставка|інтро|интро|оп[еэ]н[іи]нг|(вступні|початкові|вступительные|начальные) титр[иы]|főcím",
        Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    // "Chapter 05", "5" and "00:12:30.500" say nothing.
    private static final Pattern NUMBER = Pattern.compile("(chapter|chap|розділ|глава|fejezet)?[ ._#-]*\\d*|\\d+:\\d+[\\d:.,]*",
        Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    /** ISO 639-2, as Matroska has it */
    final String language;
    volatile List<Chapter> list = Collections.emptyList();

    Chapters(String language) { this.language = language; }

    void set(List<Chapter> found) {
        List<Chapter> kept = new ArrayList<>();
        Collections.sort(found, (a, b) -> Long.compare(a.start, b.start));
        for (Chapter chapter : found)
            if (chapter.start >= 0 && !chapter.hidden && (kept.isEmpty() || kept.get(kept.size() - 1).start < chapter.start))
                kept.add(chapter);
        list = kept;
    }

    /** ms, -1 = unknown */
    long credits() {
        long start = -1;
        for (Chapter chapter : list) if (chapter.credits) start = chapter.start;
        return start;
    }

    /** Where the opening playing at this moment ends, -1 = no opening. A long one is a part of the story. */
    long introEnd(long ms) {
        List<Chapter> all = list;
        for (int i = 0; i + 1 < all.size(); i++) {
            long start = all.get(i).start, end = all.get(i + 1).start;
            if (all.get(i).intro && ms >= start && ms < end && end - start <= 180_000) return end;
        }
        return -1;
    }

    static int at(long[] starts, long ms) {
        int index = -1;
        while (index + 1 < starts.length && starts[index + 1] <= ms) index++;
        return index;
    }

    /** The chapter to jump to, -1 = this is the last one. A jump may land up to 3 s before its chapter. */
    static int after(long[] starts, long ms) {
        int next = at(starts, ms + 3000) + 1;
        return next < starts.length ? next : -1;
    }

    /** The start of this chapter, or the previous one if this has just begun. -1 = none. */
    static int before(long[] starts, long ms) {
        int index = at(starts, ms);
        return index > 0 && ms - starts[index] < 5000 ? index - 1 : index;
    }

    static boolean named(String name) { return !NUMBER.matcher(name).matches(); }
}
