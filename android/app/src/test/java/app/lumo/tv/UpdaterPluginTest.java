package app.lumo.tv;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import org.junit.Test;

public class UpdaterPluginTest {
    @Test public void onlyOfficialReleaseApks() {
        String url = "https://github.com/istvikoo/lumo-tv/releases/download/v0.45.0/Lumo.apk";
        assertTrue(UpdaterPlugin.isReleaseUrl(url));
        assertTrue(UpdaterPlugin.isReleaseUrl(url.replace("/v0", "/0")));
        assertFalse(UpdaterPlugin.isReleaseUrl(url.replace("istvikoo", "other")));
        assertFalse(UpdaterPlugin.isReleaseUrl(url.replace("https:", "http:")));
        assertFalse(UpdaterPlugin.isReleaseUrl(url + ".zip"));
        assertFalse(UpdaterPlugin.isReleaseUrl(url.replace("v0.45.0", "latest")));
    }
}
