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
}
