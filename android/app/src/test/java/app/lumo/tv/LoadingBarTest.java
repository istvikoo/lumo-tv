package app.lumo.tv;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

public class LoadingBarTest {
    // styles.css runs the same movement with animation-delay = -(clock % 2700) ms.
    @Test public void goesThereAndBack() {
        assertEquals(0, LoadingBar.phase(2700), 0);
        assertEquals(.5f, LoadingBar.phase(2700 + 675), .001f);
        assertEquals(1, LoadingBar.phase(1350), 0);
        assertEquals(.5f, LoadingBar.phase(1350 + 675), .001f);
    }
}
