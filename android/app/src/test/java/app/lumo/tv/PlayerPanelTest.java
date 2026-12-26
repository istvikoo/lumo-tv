package app.lumo.tv;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

public class PlayerPanelTest {
    @Test public void timeHasHoursOnlyWhenNeeded() {
        assertEquals("0:05", PlayerTimeBar.time(5900));
        assertEquals("59:59", PlayerTimeBar.time(3599000));
        assertEquals("1:00:07", PlayerTimeBar.time(3607000));
        assertEquals("0:00", PlayerTimeBar.time(-1));
    }

    @Test public void croppedFilmsKeepTheirClass() {
        assertEquals("4K", PlayerStats.resolution(3840, 1600));
        assertEquals("1080p", PlayerStats.resolution(1440, 1080));
        assertEquals("720p", PlayerStats.resolution(1280, 534));
        assertEquals("480p", PlayerStats.resolution(720, 480));
        assertEquals("", PlayerStats.resolution(-1, -1));
    }

    @Test public void tracksShowTheFlagOfTheirLanguage() {
        // Codes as Media3 normalizes them, not as the file spells them.
        String[] flags = {
            "uk", "🇺🇦", "hu", "🇭🇺", "en", "🇬🇧", "en-us", "🇺🇸", "pt-br", "🇧🇷", "zh-hant-tw", "🇹🇼", "es-419", "🇪🇸",
            "zh", "🇨🇳", "zh-cmn", "🇨🇳", "hbs-hrv", "🇭🇷", "hbs-srp", "🇷🇸", "hbs-bos", "🇧🇦", "no-nob", "🇳🇴",
            "no-nno", "🇳🇴", "no", "🇳🇴", "ms-ind", "🇮🇩", "ms", "🇲🇾", "he", "🇮🇱", "iw", "🇮🇱", "ar-arb", "🇸🇦",
            "fil", "🇵🇭", "zzz", "", "bad tag", "", "", ""};
        for (int i = 0; i < flags.length; i += 2)
            assertEquals(flags[i], flags[i + 1], PlayerMenus.flag(flags[i]));
    }
}
