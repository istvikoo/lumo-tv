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
        boolean preferred, credits, hidden;

        void name(String value, boolean preferredLanguage) {
            credits |= CREDITS.matcher(value.trim()).matches();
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

    static int at(long[] starts, long ms) {
        int index = -1;
        while (index + 1 < starts.length && starts[index + 1] <= ms) index++;
        return index;
    }

    static boolean named(String name) { return !NUMBER.matcher(name).matches(); }
}
