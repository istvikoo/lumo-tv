package app.lumo.tv;

import org.junit.Test;
import static org.junit.Assert.assertEquals;

public class TrackNamesTest {
    @Test public void languageTagComesFirst() {
        assertEquals("uk", TrackNames.language("uk", "Rus"));
        assertEquals("pt", TrackNames.language("pt-br", null));
        assertEquals("", TrackNames.language("und", null));
        assertEquals("", TrackNames.language(null, "DTS 5.1"));
    }

    @Test public void nameStandsInForAMissingTag() {
        for (String name : new String[]{"Ukr", "Dub, Ukrainian", "Українська", "украинский", "Укр. дубляж"})
            assertEquals(name, "uk", TrackNames.language("en", name));
        assertEquals("ru", TrackNames.language("en", "Русский (LostFilm)"));
        assertEquals("ru", TrackNames.language(null, "Російська"));
        assertEquals("hu", TrackNames.language(null, "Magyar"));
        assertEquals("en", TrackNames.language(null, "English 5.1"));
        for (String name : new String[]{"Original", "Ukr / Rus", "Hunter", "Brussels", "Украденный"})
            assertEquals(name, "en", TrackNames.language("en", name));
    }

    @Test public void forcedByName() {
        for (String name : new String[]{"Forced", "UKR FORCED", "Форсовані", "Форсированные"})
            assertEquals(name, true, TrackNames.forced(name));
        for (String name : new String[]{null, "", "Full", "Повні", "SDH"})
            assertEquals(name, false, TrackNames.forced(name));
    }
}
