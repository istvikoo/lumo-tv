package app.lumo.tv;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ResultReceiver;
import android.os.SystemClock;
import android.view.KeyEvent;

import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import static org.junit.Assert.*;

public class LumoPlayerTest {
    @Test public void fadeRestartsOnFlush() throws Exception {
        var fade = new PlayerRenderers.FadeIn();
        fade.configure(new androidx.media3.common.audio.AudioProcessor.AudioFormat(
            48000, 6, androidx.media3.common.C.ENCODING_PCM_16BIT));
        for (int run = 0; run < 2; run++) {
            fade.flush();
            fade.queueInput(androidx.media3.common.audio.AudioProcessor.EMPTY_BUFFER);
            for (int block = 0; block < 7; block++) {
                var input = java.nio.ByteBuffer.allocateDirect(960 * 12).order(java.nio.ByteOrder.nativeOrder());
                for (int i = 0; i < 960 * 6; i++) input.putShort((short)(i % 2 == 0 ? 24000 : -24000));
                input.flip();
                fade.queueInput(input);
                var output = fade.getOutput();
                for (int i = 0; i < 960; i++) {
                    int level = Math.min(24000, (block * 960 + i) * 24000 / 5760);
                    for (int c = 0; c < 6; c++) assertEquals(c % 2 == 0 ? level : -level, output.getShort(), 1);
                }
                assertFalse(output.hasRemaining());
            }
        }
    }

    // Pass -e playerUrl with an HTTP test video longer than 30s supporting seeks.
    @Test public void resumeSeekAndReturn() throws Exception {
        String url = InstrumentationRegistry.getArguments().getString("playerUrl");
        org.junit.Assume.assumeNotNull(url);
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var queue = new LinkedBlockingQueue<Bundle>();
        Intent intent = new Intent(instrumentation.getTargetContext(), LumoPlayerActivity.class)
            .setData(Uri.parse(url)).putExtra("position", 5000L).putExtra("title", "Lumo Test")
            .putExtra("receiver", new ResultReceiver(new Handler(Looper.getMainLooper())) {
                @Override protected void onReceiveResult(int code, Bundle data) { queue.add(data); }
            });
        String artwork = InstrumentationRegistry.getArguments().getString("artwork");
        if (artwork != null) {
            PlayerBackdrop.pending.put("test", artwork);
            intent.putExtra("artSession", "test");
            intent.putExtra("fileBytes", 40000000L);
        }
        // Android 14 requires a visible caller for the for-result launch.
        Activity home = instrumentation.startActivitySync(new Intent(instrumentation.getTargetContext(),
            MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try (ActivityScenario<LumoPlayerActivity> scenario = ActivityScenario.launchActivityForResult(intent)) {
            if (artwork != null) {
                // Use a delayed HTTP response and a TorrServer fixture for this check.
                Thread.sleep(2400);
                scenario.onActivity(activity -> {
                    assertTrue(activity.findViewById(R.id.loading_screen).isShown());
                    android.widget.ImageView image = activity.findViewById(R.id.loading_art);
                    assertNotNull(image.getDrawable());
                    android.widget.TextView peers = activity.findViewById(R.id.loading_peers);
                    assertTrue(peers.getText().length() > 0);
                });
            }
            Bundle first = queue.poll(20, TimeUnit.SECONDS);
            assertNotNull(first);
            assertTrue(first.getLong("duration") > 30000);
            // Resumes on the keyframe before 5000 ms.
            assertTrue(first.getLong("position") > 0);
            // Optional fixture with AC-3 and E-AC-3 5.1 tracks.
            if (InstrumentationRegistry.getArguments().containsKey("dolby")) {
                for (String mime : new String[]{"audio/ac3", "audio/eac3", "audio/ac3", "audio/eac3"}) {
                    scenario.onActivity(activity -> {
                        androidx.media3.ui.PlayerView video = activity.findViewById(R.id.video);
                        var player = video.getPlayer();
                        var group = player.getCurrentTracks().getGroups().stream()
                            .filter(g -> mime.equals(g.getTrackFormat(0).sampleMimeType)).findFirst().get();
                        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                            .setOverrideForType(new androidx.media3.common.TrackSelectionOverride(
                                group.getMediaTrackGroup(), 0)).build());
                    });
                    // The picture follows this clock, so it must not wait for the new audio output.
                    long[] position = {0}, still = {0};
                    long moved = SystemClock.elapsedRealtime(), end = moved + 1500;
                    for (long now = moved; now < end; now = SystemClock.elapsedRealtime()) {
                        long before = position[0];
                        scenario.onActivity(activity -> position[0] =
                            ((androidx.media3.ui.PlayerView) activity.findViewById(R.id.video)).getPlayer().getCurrentPosition());
                        if (position[0] != before) moved = now;
                        still[0] = Math.max(still[0], now - moved);
                        Thread.sleep(16);
                    }
                    assertTrue(mime + " stopped the picture for " + still[0] + " ms", still[0] < 150);
                    scenario.onActivity(activity -> {
                        androidx.media3.ui.PlayerView video = activity.findViewById(R.id.video);
                        var player = (androidx.media3.exoplayer.ExoPlayer) video.getPlayer();
                        assertTrue(player.isPlaying());
                        assertEquals(mime, player.getAudioFormat().sampleMimeType);
                        assertTrue(player.getAudioDecoderCounters().renderedOutputBufferCount > 0);
                        player.seekTo(player.getCurrentPosition() + 1000);
                    });
                    // The next switch must start from steady playback, not from the end of this seek.
                    Thread.sleep(1500);
                }
            }
            scenario.onActivity(activity -> {
                activity.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DPAD_CENTER));
                activity.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DPAD_CENTER));
            });
            Thread.sleep(400);
            scenario.onActivity(activity -> {
                assertFalse(activity.findViewById(R.id.loading_screen).isShown());
                key(activity, KeyEvent.KEYCODE_INFO);
                assertTrue(activity.findViewById(R.id.diagnostics).isShown());
                android.widget.LinearLayout rows = activity.findViewById(R.id.stats_rows);
                assertTrue(rows.getChildCount() >= (artwork == null ? 12 : 15));
            });
            if (artwork != null) {
                Thread.sleep(3000);
                scenario.onActivity(activity -> {
                    var chart = activity.findViewById(R.id.chart);
                    assertTrue(chart.isShown() && chart.getWidth() > 0 && chart.getHeight() > 0);
                    android.widget.TextView rate = activity.findViewById(R.id.chart_demand);
                    assertFalse(rate.getText().toString().isEmpty());
                });
            }
            scenario.onActivity(activity -> activity.onBackPressed());
            // The first OK only opens the hidden panel.
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_CENTER);
            long[] beforeRight = {0};
            scenario.onActivity(activity -> {
                assertTrue(action(activity, R.string.playback_pause).hasFocus());
                beforeRight[0] = ((androidx.media3.ui.PlayerView) activity.findViewById(R.id.video)).getPlayer().getCurrentPosition();
            });
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_RIGHT);
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_DOWN);
            Thread.sleep(650);
            scenario.onActivity(activity -> {
                assertTrue("Right moves to audio", action(activity, R.string.playback_audio).hasFocus());
                androidx.media3.ui.PlayerView video = activity.findViewById(R.id.video);
                assertTrue(video.getPlayer().getCurrentPosition() < beforeRight[0] + 5000);
            });
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_UP);
            scenario.onActivity(activity -> {
                assertTrue(activity.findViewById(R.id.timeline).hasFocus());
                assertEquals("No button name", 0, ((android.widget.TextView)activity.findViewById(R.id.action_label)).length());
            });
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_RIGHT);
            Thread.sleep(2300);
            queue.clear();
            Bundle next = queue.poll(4, TimeUnit.SECONDS);
            assertNotNull(next);
            assertTrue(next.getLong("position") >= first.getLong("position") + 9500);
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_DOWN);
            scenario.onActivity(activity -> {
                assertTrue("Down restores audio focus", action(activity, R.string.playback_audio).hasFocus());
            });
            for (int i = 0; i < 2; i++)
                instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_RIGHT);
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_CENTER);
            // Speed follows audio and subtitles.
            awaitPlayerFocus(scenario, false);
            Thread.sleep(400);
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_DOWN);
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_CENTER);
            instrumentation.waitForIdleSync();
            awaitPlayerFocus(scenario, true);
            scenario.onActivity(activity -> {
                androidx.media3.ui.PlayerView video = activity.findViewById(R.id.video);
                assertEquals(1.1f, video.getPlayer().getPlaybackParameters().speed, .001f);
            });
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
            instrumentation.waitForIdleSync();
            Thread.sleep(400);
            scenario.onActivity(activity -> assertFalse(activity.findViewById(R.id.panel).isShown()));
            exit(instrumentation);
            for (int i = 0; i < 50 && scenario.getState() != androidx.lifecycle.Lifecycle.State.DESTROYED; i++)
                Thread.sleep(100);
            assertEquals(androidx.lifecycle.Lifecycle.State.DESTROYED, scenario.getState());
            var result = scenario.getResult();
            assertEquals(Activity.RESULT_OK, result.getResultCode());
            assertTrue(result.getResultData().getBooleanExtra("started", false));
            assertEquals(next.getLong("position"), result.getResultData().getLongExtra("position", -1));
        } finally {
            instrumentation.runOnMainSync(home::finish);
        }
    }

    /** A TV asks for a second Back. */
    private static void exit(android.app.Instrumentation instrumentation) {
        boolean tv = instrumentation.getTargetContext().getPackageManager()
            .hasSystemFeature(android.content.pm.PackageManager.FEATURE_LEANBACK);
        for (int i = 0; i < (tv ? 2 : 1); i++) instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
    }

    @Test public void seekWithHiddenControlsAndExit() throws Exception {
        String url = InstrumentationRegistry.getArguments().getString("playerUrl");
        org.junit.Assume.assumeNotNull(url);
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var ready = new LinkedBlockingQueue<Bundle>();
        Activity home = instrumentation.startActivitySync(new Intent(instrumentation.getTargetContext(),
            MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try (ActivityScenario<LumoPlayerActivity> scenario = ActivityScenario.launchActivityForResult(
                new Intent(instrumentation.getTargetContext(), LumoPlayerActivity.class).setData(Uri.parse(url))
                    .putExtra("title", "Seek")
                    .putExtra("receiver", new ResultReceiver(new Handler(Looper.getMainLooper())) {
                        @Override protected void onReceiveResult(int code, Bundle data) { ready.add(data); }
                    }))) {
            assertNotNull(ready.poll(20, TimeUnit.SECONDS));
            Thread.sleep(5000);
            var before = new java.util.concurrent.atomic.AtomicLong();
            scenario.onActivity(activity -> {
                assertFalse(activity.findViewById(R.id.panel).isShown());
                before.set(player(activity).getCurrentPosition());
            });
            for (int i = 0; i < 3; i++) instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_RIGHT);
            Thread.sleep(1200);
            scenario.onActivity(activity -> {
                assertTrue(activity.findViewById(R.id.timeline).isShown());
                for (int id : new int[]{R.id.movie_title, R.id.badges, R.id.elapsed, R.id.actions, R.id.action_label})
                    assertFalse("Only the timeline", activity.findViewById(id).isShown());
                assertTrue("Still waiting", player(activity).getCurrentPosition() < before.get() + 8000);
            });
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
            Thread.sleep(2300);
            scenario.onActivity(activity -> {
                assertFalse(activity.isFinishing());
                assertFalse(activity.findViewById(R.id.panel).isShown());
                assertTrue("Back cancels", player(activity).getCurrentPosition() < before.get() + 12000);
                before.set(player(activity).getCurrentPosition());
            });
            for (int i = 0; i < 3; i++) instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_RIGHT);
            Thread.sleep(2600);
            scenario.onActivity(activity -> {
                assertTrue("Seeks by itself", player(activity).getCurrentPosition() >= before.get() + 26000);
                assertFalse("The controls stay hidden", activity.findViewById(R.id.panel).isShown());
            });
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_LEFT);
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_CENTER);
            scenario.onActivity(activity -> {
                assertTrue("OK seeks at once", player(activity).getCurrentPosition() < before.get() + 26000);
                assertTrue(player(activity).getPlayWhenReady());
            });
            Thread.sleep(400);
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_CENTER);
            scenario.onActivity(activity -> {
                for (int id : new int[]{R.id.movie_title, R.id.elapsed, R.id.actions})
                    assertTrue("All controls are back", activity.findViewById(id).isShown());
                assertTrue(action(activity, R.string.playback_pause).hasFocus());
            });
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
            Thread.sleep(400);
            if (instrumentation.getTargetContext().getPackageManager()
                    .hasSystemFeature(android.content.pm.PackageManager.FEATURE_LEANBACK)) {
                instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
                Thread.sleep(2300);
                scenario.onActivity(activity -> assertFalse("Too late for the second Back", activity.isFinishing()));
                instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
                Thread.sleep(300);
                scenario.onActivity(activity -> assertFalse("One Back does not exit", activity.isFinishing()));
            }
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
            for (int i = 0; i < 50 && scenario.getState() != androidx.lifecycle.Lifecycle.State.DESTROYED; i++)
                Thread.sleep(100);
            assertEquals(androidx.lifecycle.Lifecycle.State.DESTROYED, scenario.getState());
        } finally {
            instrumentation.runOnMainSync(home::finish);
        }
    }

    @Test public void episodeTransitions() throws Exception {
        String url = InstrumentationRegistry.getArguments().getString("playerUrl");
        org.junit.Assume.assumeNotNull(url);
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var context = instrumentation.getTargetContext();
        Activity home = instrumentation.startActivitySync(new Intent(context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            for (String mode : new String[]{"menu", "cancel", "now", "timer", "last"}) {
                var ready = new LinkedBlockingQueue<Bundle>();
                Intent intent = new Intent(context, LumoPlayerActivity.class).setData(Uri.parse(url))
                    .putExtra("episodes", new String[]{"S01E01", "S01E02", "S01E03"})
                    .putExtra("episodeIndex", mode.equals("last") ? 2 : 1)
                    .putExtra("autoNext", true)
                    .putExtra("receiver", new ResultReceiver(new Handler(Looper.getMainLooper())) {
                        @Override protected void onReceiveResult(int code, Bundle data) { ready.add(data); }
                    });
                try (ActivityScenario<LumoPlayerActivity> scenario = ActivityScenario.launchActivityForResult(intent)) {
                    assertNotNull(mode, ready.poll(15, TimeUnit.SECONDS));
                    boolean menu = mode.equals("menu");
                    long start = android.os.SystemClock.elapsedRealtime();
                    scenario.onActivity(activity -> {
                        if (menu) {
                                        action(activity, R.string.playback_episodes).performClick();
                        } else {
                            androidx.media3.ui.PlayerView video = activity.findViewById(R.id.video);
                            var player = video.getPlayer();
                            player.seekTo(player.getDuration());
                        }
                    });
                    if (!mode.equals("last")) {
                        awaitPlayerFocus(scenario, false);
                        if (menu) instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_DOWN);
                        if (!mode.equals("timer")) instrumentation.sendKeyDownUpSync(
                            mode.equals("cancel") ? KeyEvent.KEYCODE_BACK : KeyEvent.KEYCODE_DPAD_CENTER);
                    }
                    for (int i = 0; i < 180 && scenario.getState() != androidx.lifecycle.Lifecycle.State.DESTROYED; i++)
                        Thread.sleep(100);
                    assertEquals(mode, androidx.lifecycle.Lifecycle.State.DESTROYED, scenario.getState());
                    Intent result = scenario.getResult().getResultData();
                    assertEquals(mode, !menu, result.getBooleanExtra("ended", false));
                    boolean stop = mode.equals("cancel") || mode.equals("last");
                    assertEquals(mode, stop ? -1 : 2, result.getIntExtra("episodeIndex", -1));
                    if (mode.equals("timer")) assertTrue(android.os.SystemClock.elapsedRealtime() - start >= 10000);
                }
            }
        } finally {
            instrumentation.runOnMainSync(home::finish);
        }
    }

    // The same file as for chapterMarksAndList.
    @Test public void previousEpisode() throws Exception {
        String url = InstrumentationRegistry.getArguments().getString("chaptersUrl");
        org.junit.Assume.assumeNotNull(url);
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var ready = new LinkedBlockingQueue<Bundle>();
        Activity home = instrumentation.startActivitySync(new Intent(instrumentation.getTargetContext(),
            MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try (ActivityScenario<LumoPlayerActivity> scenario = ActivityScenario.launchActivityForResult(
                new Intent(instrumentation.getTargetContext(), LumoPlayerActivity.class).setData(Uri.parse(url))
                    .putExtra("episodes", new String[]{"S01E01", "S01E02", "S01E03"}).putExtra("episodeIndex", 1)
                    .putExtra("autoNext", true).putExtra("previous", true)
                    .putExtra("receiver", new ResultReceiver(new Handler(Looper.getMainLooper())) {
                        @Override protected void onReceiveResult(int code, Bundle data) { ready.add(data); }
                    }))) {
            assertNotNull(ready.poll(20, TimeUnit.SECONDS));
            Thread.sleep(1200);
            // Past the previous chapter.
            for (int i = 0; i < 2; i++) instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_LEFT);
            scenario.onActivity(activity -> assertTrue(action(activity, R.string.playback_previous).hasFocus()));
            Thread.sleep(1500);
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_CENTER);
            for (int i = 0; i < 50 && scenario.getState() != androidx.lifecycle.Lifecycle.State.DESTROYED; i++)
                Thread.sleep(100);
            Intent result = scenario.getResult().getResultData();
            assertEquals(0, result.getIntExtra("episodeIndex", -1));
            assertEquals("S01E01", result.getStringExtra("episodeName"));
            assertFalse(result.getBooleanExtra("ended", true));
        } finally {
            instrumentation.runOnMainSync(home::finish);
        }
    }

    // Pass -e chaptersUrl with a Matroska file: "Opening" 0 s, "Chapter 02" 20 s, "Part B" 45 s, "Credits" 70 s.
    @Test public void chapterMarksAndList() throws Exception {
        String url = InstrumentationRegistry.getArguments().getString("chaptersUrl");
        org.junit.Assume.assumeNotNull(url);
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var ready = new LinkedBlockingQueue<Bundle>();
        Activity home = instrumentation.startActivitySync(new Intent(instrumentation.getTargetContext(),
            MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try (ActivityScenario<LumoPlayerActivity> scenario = ActivityScenario.launchActivityForResult(
                new Intent(instrumentation.getTargetContext(), LumoPlayerActivity.class).setData(Uri.parse(url))
                    .putExtra("title", "Chapters")
                    .putExtra("receiver", new ResultReceiver(new Handler(Looper.getMainLooper())) {
                        @Override protected void onReceiveResult(int code, Bundle data) { ready.add(data); }
                    }))) {
            assertNotNull(ready.poll(20, TimeUnit.SECONDS));
            Thread.sleep(1200);
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_UP);
            scenario.onActivity(activity -> assertTrue(activity.findViewById(R.id.timeline).hasFocus()));
            Thread.sleep(1500);
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_UP);
            awaitPlayerFocus(scenario, false);
            Thread.sleep(1500);
            for (int i = 0; i < 2; i++) instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_DOWN);
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_CENTER);
            awaitPlayerFocus(scenario, true);
            Thread.sleep(1500);
            scenario.onActivity(activity -> {
                long now = player(activity).getCurrentPosition();
                assertTrue("At Part B: " + now, now >= 42000 && now < 52000);
                assertTrue(player(activity).isPlaying());
                assertTrue("Back on the timeline", activity.findViewById(R.id.timeline).hasFocus());
            });
            // Down to Pause, Right to the next chapter: "Credits", the last one.
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_DOWN);
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_RIGHT);
            scenario.onActivity(activity -> assertTrue(action(activity, R.string.playback_next_chapter).hasFocus()));
            for (int i = 0; i < 2; i++) {
                instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_CENTER);
                Thread.sleep(2000);
                scenario.onActivity(activity -> {
                    long now = player(activity).getCurrentPosition();
                    assertTrue("At Credits: " + now, now >= 67000 && now < 80000);
                    assertTrue(action(activity, R.string.playback_next_chapter).hasFocus());
                    assertTrue(action(activity, R.string.playback_next_chapter).getAlpha() < 1);
                });
            }
            for (int i = 0; i < 2; i++) instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_LEFT);
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_CENTER);
            Thread.sleep(1500);
            scenario.onActivity(activity -> {
                long now = player(activity).getCurrentPosition();
                assertTrue("Back from Credits: " + now, now < 72000);
                assertTrue(action(activity, R.string.playback_previous_chapter).hasFocus());
            });
        } finally {
            instrumentation.runOnMainSync(home::finish);
        }
    }

    // The same file as for chapterMarksAndList.
    @Test public void skipIntro() throws Exception {
        String url = InstrumentationRegistry.getArguments().getString("chaptersUrl");
        org.junit.Assume.assumeNotNull(url);
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var ready = new LinkedBlockingQueue<Bundle>();
        Activity home = instrumentation.startActivitySync(new Intent(instrumentation.getTargetContext(),
            MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try (ActivityScenario<LumoPlayerActivity> scenario = ActivityScenario.launchActivityForResult(
                new Intent(instrumentation.getTargetContext(), LumoPlayerActivity.class).setData(Uri.parse(url))
                    .putExtra("receiver", new ResultReceiver(new Handler(Looper.getMainLooper())) {
                        @Override protected void onReceiveResult(int code, Bundle data) { ready.add(data); }
                    }))) {
            assertNotNull(ready.poll(20, TimeUnit.SECONDS));
            scenario.onActivity(activity -> assertFalse("Waits for the controls", activity.findViewById(R.id.skip_intro).isShown()));
            Thread.sleep(6500);
            scenario.onActivity(activity -> assertTrue(activity.findViewById(R.id.skip_intro).isShown()));
            Thread.sleep(1000);
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_CENTER);
            Thread.sleep(1500);
            scenario.onActivity(activity -> {
                long now = player(activity).getCurrentPosition();
                assertTrue("At the next chapter: " + now, now >= 17000 && now < 24000);
                assertTrue(player(activity).isPlaying());
                assertFalse(activity.findViewById(R.id.skip_intro).isShown());
                assertFalse("OK did not open the controls", activity.findViewById(R.id.panel).isShown());
            });
            // Let it leave the opening for certain, then come back.
            Thread.sleep(4000);
            scenario.onActivity(activity -> player(activity).seekTo(1000));
            Thread.sleep(2500);
            scenario.onActivity(activity -> assertTrue("Offered again", activity.findViewById(R.id.skip_intro).isShown()));
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
            Thread.sleep(2000);
            scenario.onActivity(activity -> {
                assertFalse(activity.isFinishing());
                assertFalse("Closed for good", activity.findViewById(R.id.skip_intro).isShown());
                assertTrue(player(activity).getCurrentPosition() < 15000);
            });
        } finally {
            instrumentation.runOnMainSync(home::finish);
        }
    }

    // Pass -e creditsUrl with a 90 s Matroska file that has a chapter "Credits" at 70 s.
    // For a file without chapters add -e creditsMs: 75 s before its end.
    @Test public void creditsOfferNextEpisode() throws Exception {
        String url = InstrumentationRegistry.getArguments().getString("creditsUrl");
        org.junit.Assume.assumeNotNull(url);
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var context = instrumentation.getTargetContext();
        Activity home = instrumentation.startActivitySync(new Intent(context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            String custom = InstrumentationRegistry.getArguments().getString("creditsMs");
            long credits = custom == null ? 70000 : Long.parseLong(custom);
            for (String mode : custom == null ? new String[]{"watch", "end", "dismiss"} : new String[]{"watch"}) {
                var ready = new LinkedBlockingQueue<Bundle>();
                Intent intent = new Intent(context, LumoPlayerActivity.class).setData(Uri.parse(url))
                    .putExtra("episodes", new String[]{"S01E01", "S01E02"}).putExtra("episodeIndex", 0)
                    .putExtra("autoNext", true)
                    .putExtra("receiver", new ResultReceiver(new Handler(Looper.getMainLooper())) {
                        @Override protected void onReceiveResult(int code, Bundle data) { ready.add(data); }
                    });
                try (ActivityScenario<LumoPlayerActivity> scenario = ActivityScenario.launchActivityForResult(intent)) {
                    assertNotNull(mode, ready.poll(15, TimeUnit.SECONDS));
                    // The controls hide first: the card waits for them.
                    Thread.sleep(4500);
                    scenario.onActivity(activity -> player(activity).seekTo(credits - 6000));
                    Thread.sleep(3000);
                    scenario.onActivity(activity -> assertTrue("No card before the chapter", activity.hasWindowFocus()));
                    for (int i = 0; i < 10; i++) {
                        Thread.sleep(1000);
                        var shown = new java.util.concurrent.atomic.AtomicBoolean();
                        scenario.onActivity(activity -> shown.set(!activity.hasWindowFocus()));
                        if (shown.get()) break;
                    }
                    scenario.onActivity(activity -> {
                        assertFalse(mode + ": card over the credits, at " + player(activity).getCurrentPosition()
                            + ", state " + player(activity).getPlaybackState() + ", controls "
                            + activity.findViewById(R.id.panel).isShown(), activity.hasWindowFocus());
                        assertTrue("The film goes on", player(activity).isPlaying());
                        assertTrue(player(activity).getCurrentPosition() >= credits);
                    });
                    instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE);
                    scenario.onActivity(activity -> {
                        assertFalse("The remote pauses under the card", player(activity).getPlayWhenReady());
                        player(activity).play();
                    });
                    Thread.sleep(1000);
                    if (mode.equals("watch")) instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_CENTER);
                    if (mode.equals("end")) {
                        Thread.sleep(1500);
                        for (Bundle data : ready) if (data.getLong("position") < credits)
                            assertFalse("Prepares only under the card", data.getBoolean("prepareNext"));
                        assertTrue("Asks to prepare the next episode",
                            ready.stream().anyMatch(data -> data.getBoolean("prepareNext")));
                    }
                    if (mode.equals("dismiss")) {
                        instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
                        Thread.sleep(2500);
                        scenario.onActivity(activity -> {
                            assertTrue("Closed for good", activity.hasWindowFocus());
                            assertTrue(player(activity).isPlaying());
                        });
                    }
                    for (int i = 0; i < 250 && scenario.getState() != androidx.lifecycle.Lifecycle.State.DESTROYED; i++)
                        Thread.sleep(100);
                    assertEquals(mode, androidx.lifecycle.Lifecycle.State.DESTROYED, scenario.getState());
                    Intent result = scenario.getResult().getResultData();
                    assertTrue(mode, result.getBooleanExtra("ended", false));
                    assertEquals(mode, mode.equals("dismiss") ? -1 : 1, result.getIntExtra("episodeIndex", -1));
                    if (mode.equals("watch")) assertTrue(result.getLongExtra("position", 0) < credits + 15000);
                }
            }
        } finally {
            instrumentation.runOnMainSync(home::finish);
        }
    }

    private static android.view.View action(LumoPlayerActivity activity, int label) {
        return activity.findViewById(R.id.actions).findViewWithTag(label);
    }

    private static void key(LumoPlayerActivity activity, int code) {
        activity.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, code));
        activity.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, code));
    }

    private static androidx.media3.common.Player player(LumoPlayerActivity activity) {
        return ((androidx.media3.ui.PlayerView) activity.findViewById(R.id.video)).getPlayer();
    }

    @Test public void confirmSeekAndKeepChoicesAfterReturn() throws Exception {
        String url = InstrumentationRegistry.getArguments().getString("playerUrl");
        org.junit.Assume.assumeNotNull(url);
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var ready = new LinkedBlockingQueue<Bundle>();
        Intent intent = new Intent(instrumentation.getTargetContext(), LumoPlayerActivity.class)
            .setData(Uri.parse(url)).putExtra("receiver", new ResultReceiver(new Handler(Looper.getMainLooper())) {
                @Override protected void onReceiveResult(int code, Bundle data) { ready.add(data); }
            });
        Activity home = instrumentation.startActivitySync(new Intent(instrumentation.getTargetContext(),
            MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try (ActivityScenario<LumoPlayerActivity> scenario = ActivityScenario.launchActivityForResult(intent)) {
            scenario.onActivity(activity -> assertTrue("Awake while loading",
                activity.findViewById(R.id.video).getKeepScreenOn()));
            assertNotNull(ready.poll(20, TimeUnit.SECONDS));
            scenario.onActivity(activity -> {
                long before = player(activity).getCurrentPosition();
                key(activity, KeyEvent.KEYCODE_DPAD_UP);
                key(activity, KeyEvent.KEYCODE_DPAD_RIGHT);
                key(activity, KeyEvent.KEYCODE_DPAD_CENTER);
                assertTrue("OK seeks at once", player(activity).getCurrentPosition() >= before + 9500);
                assertTrue("OK does not pause", player(activity).getPlayWhenReady());
                activity.onBackPressed();
                assertFalse(activity.isFinishing());
            });
            Thread.sleep(400);
            scenario.onActivity(activity -> {
                assertFalse(activity.findViewById(R.id.panel).isShown());
                long now = android.os.SystemClock.uptimeMillis();
                // Held for a moment: repeats and the release belong to the same press.
                for (int repeat = 0; repeat < 3; repeat++) activity.dispatchKeyEvent(
                    new KeyEvent(now, now, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DPAD_CENTER, repeat));
                activity.dispatchKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DPAD_CENTER, 0));
                assertTrue("OK opens the controls", activity.findViewById(R.id.panel).isShown());
            });
            instrumentation.waitForIdleSync();
            scenario.onActivity(activity -> assertTrue("The first OK does not pause", player(activity).getPlayWhenReady()));
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_CENTER);
            instrumentation.waitForIdleSync();
            scenario.onActivity(activity -> {
                assertFalse("The second OK pauses", player(activity).getPlayWhenReady());
                player(activity).play();
                player(activity).setPlaybackSpeed(1.25f);
                player(activity).setTrackSelectionParameters(player(activity).getTrackSelectionParameters()
                    .buildUpon().setPreferredTextLanguage("uk").build());
            });
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED);
            ready.clear();
            assertNotNull(ready.poll(20, TimeUnit.SECONDS));
            scenario.onActivity(activity -> {
                assertEquals(1.25f, player(activity).getPlaybackParameters().speed, .001f);
                assertEquals("uk", player(activity).getTrackSelectionParameters().preferredTextLanguages.get(0));
                player(activity).pause();
            });
            instrumentation.waitForIdleSync();
            scenario.onActivity(activity -> assertFalse("May sleep when paused",
                activity.findViewById(R.id.video).getKeepScreenOn()));
        } finally {
            instrumentation.runOnMainSync(home::finish);
        }
    }

    // Pass -e playerUrl with a Matroska file: it carries no frame rate. Optional -e badges "1080p,HEVC,24 fps,HDR10,5.1".
    @Test public void badgesAndStatistics() throws Exception {
        String url = InstrumentationRegistry.getArguments().getString("playerUrl");
        org.junit.Assume.assumeNotNull(url);
        String expected = InstrumentationRegistry.getArguments().getString("badges");
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var ready = new LinkedBlockingQueue<Bundle>();
        Activity home = instrumentation.startActivitySync(new Intent(instrumentation.getTargetContext(),
            MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try (ActivityScenario<LumoPlayerActivity> scenario = ActivityScenario.launchActivityForResult(
                new Intent(instrumentation.getTargetContext(), LumoPlayerActivity.class).setData(Uri.parse(url))
                    .putExtra("title", "A long film title that must leave room for every badge on the television screen")
                    .putExtra("receiver", new ResultReceiver(new Handler(Looper.getMainLooper())) {
                        @Override protected void onReceiveResult(int code, Bundle data) { ready.add(data); }
                    }))) {
            assertNotNull(ready.poll(20, TimeUnit.SECONDS));
            Thread.sleep(4000);
            scenario.onActivity(activity -> key(activity, KeyEvent.KEYCODE_DPAD_CENTER));
            Thread.sleep(2000);
            scenario.onActivity(activity -> {
                android.widget.LinearLayout badges = activity.findViewById(R.id.badges);
                var names = new java.util.ArrayList<CharSequence>();
                for (int i = 0; i < badges.getChildCount(); i++)
                    names.add(((android.widget.TextView) badges.getChildAt(i)).getText());
                String text = android.text.TextUtils.join(",", names);
                assertTrue(text, text.contains(" fps"));
                if (expected != null) assertEquals(expected, text);
                key(activity, KeyEvent.KEYCODE_INFO);
                assertTrue("INFO opens the panel", activity.findViewById(R.id.diagnostics).isShown());
            });
            Thread.sleep(2000);
            scenario.onActivity(activity -> key(activity, KeyEvent.KEYCODE_INFO));
            Thread.sleep(400);
            scenario.onActivity(activity -> assertFalse("INFO closes the panel",
                activity.findViewById(R.id.diagnostics).isShown()));
        } finally {
            instrumentation.runOnMainSync(home::finish);
        }
    }

    // Pass -e tracksUrl with a Matroska file over 30 s: English (default) and Ukrainian audio, then subtitles —
    // full Ukrainian (default), forced English, forced Ukrainian.
    @Test public void tracksFollowTheLanguageOfSettings() throws Exception {
        String url = InstrumentationRegistry.getArguments().getString("tracksUrl");
        org.junit.Assume.assumeNotNull(url);
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        Activity home = instrumentation.startActivitySync(new Intent(instrumentation.getTargetContext(),
            MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        var preferences = instrumentation.getTargetContext().getSharedPreferences("player_audio", 0);
        int series = 2000000001;
        try {
            // Wanted language, audio, subtitles ("" = off). The last two are one series: switched off, then opened again.
            for (String[] expected : new String[][]{{"uk", "uk", "uk"}, {"", "en", "en"}, {"hu", "en", ""},
                    {"uk", "uk", "uk", "switch off"}, {"uk", "uk", "", "again"}}) {
                var ready = new LinkedBlockingQueue<Bundle>();
                try (ActivityScenario<LumoPlayerActivity> scenario = ActivityScenario.launchActivityForResult(
                        new Intent(instrumentation.getTargetContext(), LumoPlayerActivity.class).setData(Uri.parse(url))
                            .putExtra("trackLanguage", expected[0]).putExtra("series", expected.length > 3 ? series : 0)
                            .putExtra("receiver", new ResultReceiver(new Handler(Looper.getMainLooper())) {
                                @Override protected void onReceiveResult(int code, Bundle data) { ready.add(data); }
                            }))) {
                    assertNotNull(ready.poll(20, TimeUnit.SECONDS));
                    Thread.sleep(1000);
                    scenario.onActivity(activity -> {
                        String audio = "", text = "";
                        for (var group : player(activity).getCurrentTracks().getGroups()) {
                            if (!group.isSelected()) continue;
                            var format = group.getTrackFormat(0);
                            if (group.getType() == androidx.media3.common.C.TRACK_TYPE_AUDIO) audio = format.language;
                            if (group.getType() != androidx.media3.common.C.TRACK_TYPE_TEXT) continue;
                            text = format.language;
                            assertTrue("Only forced", (format.selectionFlags & androidx.media3.common.C.SELECTION_FLAG_FORCED) != 0);
                        }
                        assertEquals(expected[0], expected[1], audio);
                        assertEquals(expected[0], expected[2], text);
                        if (expected.length > 3 && expected[3].equals("switch off")) menuOfSubtitles(activity);
                    });
                    if (expected.length < 4 || !expected[3].equals("switch off")) continue;
                    Thread.sleep(1000);
                    for (int i = 0; i < 3; i++) instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_UP);
                    instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_CENTER);
                    Thread.sleep(500);
                    scenario.onActivity(activity -> assertFalse("Switched off", player(activity).getCurrentTracks()
                        .isTypeSelected(androidx.media3.common.C.TRACK_TYPE_TEXT)));
                }
            }
        } finally {
            var clean = preferences.edit();
            for (String key : preferences.getAll().keySet()) if (key.startsWith("series_" + series)) clean.remove(key);
            clean.commit();
            instrumentation.runOnMainSync(home::finish);
        }
    }

    private static void menuOfSubtitles(LumoPlayerActivity activity) {
        key(activity, KeyEvent.KEYCODE_DPAD_CENTER);
        action(activity, R.string.playback_subs).performClick();
    }

    // Pass -e audioUrl with a file that has no video track.
    @Test public void missingVideoEndsWithError() throws Exception {
        String url = InstrumentationRegistry.getArguments().getString("audioUrl");
        org.junit.Assume.assumeNotNull(url);
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        Activity home = instrumentation.startActivitySync(new Intent(instrumentation.getTargetContext(),
            MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try (ActivityScenario<LumoPlayerActivity> scenario = ActivityScenario.launchActivityForResult(
                new Intent(instrumentation.getTargetContext(), LumoPlayerActivity.class).setData(Uri.parse(url)))) {
            for (int i = 0; i < 150 && scenario.getState() != androidx.lifecycle.Lifecycle.State.DESTROYED; i++)
                Thread.sleep(100);
            assertEquals(androidx.lifecycle.Lifecycle.State.DESTROYED, scenario.getState());
            assertTrue(scenario.getResult().getResultData().getBooleanExtra("error", false));
        } finally {
            instrumentation.runOnMainSync(home::finish);
        }
    }

    private static void awaitPlayerFocus(ActivityScenario<LumoPlayerActivity> scenario, boolean expected)
            throws InterruptedException {
        var matched = new java.util.concurrent.atomic.AtomicBoolean();
        for (int i = 0; i < 50 && !matched.get(); i++) {
            Thread.sleep(50);
            scenario.onActivity(activity -> matched.set(activity.hasWindowFocus() == expected));
        }
        assertTrue("Expected player window focus: " + expected, matched.get());
    }
}
