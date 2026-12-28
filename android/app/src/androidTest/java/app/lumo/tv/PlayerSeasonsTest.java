package app.lumo.tv;

import android.app.Instrumentation;
import android.content.Intent;
import android.view.KeyEvent;
import android.widget.LinearLayout;

import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.json.JSONObject;

import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.*;

/** Exercise the background WebView and the real Capacitor return channel with a local video. */
public class PlayerSeasonsTest {
    private final Instrumentation test = InstrumentationRegistry.getInstrumentation();

    private String evaluate(MainActivity home, String script) throws Exception {
        var answer = new LinkedBlockingQueue<String>();
        test.runOnMainSync(() -> home.getBridge().getWebView().evaluateJavascript(script, answer::add));
        return answer.poll(3, TimeUnit.SECONDS);
    }

    private void await(MainActivity home, String expression) throws Exception {
        for (int i = 0; i < 60; i++) {
            if ("true".equals(evaluate(home, expression))) return;
            Thread.sleep(200);
        }
        fail(expression);
    }

    @Test public void updateOpenMenuAndSelectNextSeason() throws Exception { selectNextSeason(false); }

    /** The system keeps the first key press after a touch, so the menu gets only its release. */
    @Test public void selectNextSeasonAfterTouch() throws Exception { selectNextSeason(true); }

    private void selectNextSeason(boolean touch) throws Exception {
        String url = InstrumentationRegistry.getArguments().getString("playerUrl");
        org.junit.Assume.assumeNotNull(url);
        var monitor = test.addMonitor(LumoPlayerActivity.class.getName(), null, false);
        var home = (MainActivity) test.startActivitySync(new Intent(test.getTargetContext(),
            MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            await(home, "document.readyState === 'complete' && !!window.Capacitor?.nativePromise");
            evaluate(home, "(() => { const cap = window.Capacitor; window.seasonTest = {};"
                + "cap.addListener('ExternalPlayer','progress', async p => {"
                + " if (p.session !== 'test') return; seasonTest.ready = true;"
                + " if (!p.menuOpened || seasonTest.sent) return; seasonTest.sent = true;"
                + " await cap.nativePromise('ExternalPlayer','updateEpisodes',{session:'test',episodes:{"
                + " labels:['S01E01','S02E01','S03E01'], seasons:[1,2,3],index:1,autoNext:true}});"
                + " seasonTest.updated = true; });"
                + "cap.nativePromise('ExternalPlayer','open',{url:" + JSONObject.quote(url)
                + ",package:'lumo',session:'test',episodes:{labels:['S02E01'],seasons:[2],index:0,searching:true}})"
                + ".then(r => seasonTest.result = r); })()");
            var player = (LumoPlayerActivity) test.waitForMonitorWithTimeout(monitor, 10000);
            assertNotNull(player);
            await(home, "!!seasonTest.ready");
            test.setInTouchMode(touch);
            test.runOnMainSync(() -> {
                LinearLayout actions = player.findViewById(R.id.actions);
                actions.findViewWithTag(R.string.playback_episodes).performClick();
            });
            await(home, "!!seasonTest.updated");
            test.waitForIdleSync();
            for (int key : new int[]{KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_DPAD_CENTER}) {
                test.sendKeyDownUpSync(key);
                test.waitForIdleSync();
            }
            await(home, "!!seasonTest.result");
            assertEquals("\"S03E01\"", evaluate(home, "seasonTest.result.episodeName"));
            assertEquals("2", evaluate(home, "seasonTest.result.episodeIndex"));
        } finally {
            test.setInTouchMode(false);
            test.removeMonitor(monitor);
            test.runOnMainSync(home::finish);
        }
    }
}
