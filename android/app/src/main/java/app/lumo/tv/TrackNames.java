package app.lumo.tv;

import java.util.Locale;
import java.util.regex.Pattern;

/** What a track's own name says when its language tag or flags are missing. */
final class TrackNames {
    private static final String[] LANGUAGES = {"uk", "ru", "hu", "en"};
    private static final Pattern[] NAMES = {
        word("ukr(?:ainian)?|укр(?:а[їи]нс\\p{L}*)?"),
        word("rus(?:sian)?|рус(?:ск\\p{L}*)?|рос(?:ійс\\p{L}*)?"),
        word("hun(?:garian)?|magyar"),
        word("eng(?:lish)?|англ(?:[іи]йс\\p{L}*)?"),
    };
    private static final Pattern FORCED = Pattern.compile("forced|форсов|форсир", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    private TrackNames() {}

    private static Pattern word(String names) {
        return Pattern.compile("(?<!\\p{L})(?:" + names + ")(?!\\p{L})", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    }

    /**
     * "uk", "en"… or "" when unknown. Media3 reports a Matroska track without a language as English,
     * so a name with another language wins over "en". A name with several languages says nothing.
     */
    static String language(String tag, String label) {
        String language = tag == null ? "" : tag.toLowerCase(Locale.ROOT).split("-", 2)[0];
        if (language.equals("und")) language = "";
        if (label == null || !language.isEmpty() && !language.equals("en")) return language;
        String named = "";
        for (int i = 0; i < NAMES.length; i++) {
            if (!NAMES[i].matcher(label).find()) continue;
            if (!named.isEmpty()) return language;
            named = LANGUAGES[i];
        }
        return named.isEmpty() ? language : named;
    }

    static boolean forced(String label) {
        return label != null && FORCED.matcher(label).find();
    }
}
