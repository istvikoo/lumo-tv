package app.lumo.tv;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Debug;
import android.os.Handler;
import android.os.SystemClock;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;

import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.analytics.AnalyticsListener;
import androidx.media3.ui.PlayerView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeNotNull;

public class StreamBenchTest {
    private static final String TAG = "StreamBench";
    private static final long PROGRESS_MS = 250;
    private static final long POLL_MS = 50;

    private static long arg(Bundle args, String key, long fallback) {
        return Long.parseLong(args.getString(key, Long.toString(fallback)));
    }

    private static class Sample {
        long position, duration, buffered, time;
        boolean playing, playWhenReady, firstFrame, seekable;
    }

    private static Player player(LumoPlayerActivity activity) {
        PlayerView view = activity.findViewById(R.id.video);
        Player player = view.getPlayer();
        assertNotNull(player);
        return player;
    }

    private static Sample sample(ActivityScenario<LumoPlayerActivity> scenario) {
        Sample sample = new Sample();
        scenario.onActivity(activity -> {
            Player player = player(activity);
            sample.time = SystemClock.elapsedRealtime();
            sample.position = player.getCurrentPosition();
            sample.duration = player.getDuration();
            sample.buffered = player.getTotalBufferedDuration();
            sample.playing = player.isPlaying();
            sample.playWhenReady = player.getPlayWhenReady();
            sample.seekable = player.isCurrentMediaItemSeekable();
            sample.firstFrame = activity.findViewById(R.id.loading_screen).getVisibility() == View.GONE;
        });
        return sample;
    }

    private static void log(String phase, Sample sample, long elapsed) {
        Log.i(TAG, phase + " elapsed_ms=" + elapsed + " position_ms=" + sample.position
            + " buffered_ms=" + sample.buffered + " playing=" + sample.playing
            + " pss_kib=" + Debug.getPss());
    }

    private static Sample awaitFirstFrame(ActivityScenario<LumoPlayerActivity> scenario,
                                           long started, long timeout) {
        while (SystemClock.elapsedRealtime() - started < timeout) {
            Sample sample = sample(scenario);
            if (sample.firstFrame) {
                log("first_frame", sample, sample.time - started);
                return sample;
            }
            SystemClock.sleep(POLL_MS);
        }
        throw new AssertionError("Timed out waiting for first video frame");
    }

    private static void awaitProgress(ActivityScenario<LumoPlayerActivity> scenario, String phase,
                                      long target, long started, long timeout) {
        long playingMs = -1;
        long playingPosition = -1;
        while (SystemClock.elapsedRealtime() - started < timeout) {
            Sample sample = sample(scenario);
            if (sample.playing && sample.position >= target) {
                if (playingMs < 0) {
                    playingMs = sample.time - started;
                    playingPosition = sample.position;
                }
                if (sample.position >= playingPosition + PROGRESS_MS) {
                    Log.i(TAG, phase + " playing_ms=" + playingMs + " target_ms=" + target);
                    log(phase + "_recovered", sample, sample.time - started);
                    return;
                }
            }
            SystemClock.sleep(POLL_MS);
        }
        throw new AssertionError("Playback did not progress after " + phase);
    }

    private static void seek(ActivityScenario<LumoPlayerActivity> scenario, String phase,
                             long target, long timeout) {
        log(phase + "_before", sample(scenario), 0);
        long[] started = new long[1];
        AtomicLong frame = new AtomicLong(-1);
        AnalyticsListener listener = new AnalyticsListener() {
            @Override public void onRenderedFirstFrame(EventTime event, Object output, long renderTimeMs) {
                frame.compareAndSet(-1, renderTimeMs);
            }
        };
        scenario.onActivity(activity -> {
            ((ExoPlayer) player(activity)).addAnalyticsListener(listener);
            started[0] = SystemClock.elapsedRealtime();
            // Pass -e exact true to compare with seeking to the exact frame.
            if (InstrumentationRegistry.getArguments().containsKey("exact")) player(activity).seekTo(target);
            else activity.seek(target);
        });
        // The player may land on a keyframe up to 3 s earlier.
        awaitProgress(scenario, phase, target - 3000, started[0], timeout);
        scenario.onActivity(activity -> {
            ((ExoPlayer) player(activity)).removeAnalyticsListener(listener);
            long firstByte = activity.rangeFirstByteMs();
            Log.i(TAG, phase + " range_first_byte_ms=" + (firstByte >= started[0] ? firstByte - started[0] : -1)
                + " first_frame_ms=" + (frame.get() >= started[0] ? frame.get() - started[0] : -1));
        });
    }

    private static void tap(LumoPlayerActivity activity, int key) {
        activity.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, key));
        activity.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, key));
    }

    private static void awaitSeeks(AtomicInteger seeks, int expected, long timeout) {
        long until = SystemClock.elapsedRealtime() + timeout;
        while (seeks.get() < expected && SystemClock.elapsedRealtime() < until) {
            SystemClock.sleep(POLL_MS);
        }
        assertEquals("Unexpected number of seek discontinuities", expected, seeks.get());
    }

    private static void seekBurst(ActivityScenario<LumoPlayerActivity> scenario, long timeout)
            throws InterruptedException {
        AtomicInteger seeks = new AtomicInteger();
        AtomicLong destination = new AtomicLong();
        Player.Listener listener = new Player.Listener() {
            @Override public void onPositionDiscontinuity(Player.PositionInfo oldPosition,
                    Player.PositionInfo newPosition, int reason) {
                if (reason == Player.DISCONTINUITY_REASON_SEEK) {
                    destination.set(newPosition.positionMs);
                    seeks.incrementAndGet();
                }
            }
        };
        scenario.onActivity(activity -> player(activity).addListener(listener));
        try {
            Sample before = sample(scenario);
            assertTrue("Fixture must have at least 60 seconds of remaining video",
                before.duration > before.position + 60000);
            CountDownLatch taps = new CountDownLatch(1);
            AtomicLong base = new AtomicLong();
            AtomicInteger beforeDebounce = new AtomicInteger();
            scenario.onActivity(activity -> {
                Handler handler = new Handler(activity.getMainLooper());
                tap(activity, KeyEvent.KEYCODE_DPAD_UP);
                assertTrue(activity.findViewById(R.id.timeline).hasFocus());
                base.set(player(activity).getCurrentPosition());
                tap(activity, KeyEvent.KEYCODE_DPAD_RIGHT);
                handler.postDelayed(() -> tap(activity, KeyEvent.KEYCODE_DPAD_RIGHT), 80);
                handler.postDelayed(() -> tap(activity, KeyEvent.KEYCODE_DPAD_RIGHT), 160);
                handler.postDelayed(() -> {
                    tap(activity, KeyEvent.KEYCODE_DPAD_LEFT);
                    beforeDebounce.set(seeks.get());
                    taps.countDown();
                }, 240);
            });
            assertTrue("D-pad taps timed out", taps.await(timeout, TimeUnit.MILLISECONDS));
            assertEquals("Fast taps must defer seeking", 0, beforeDebounce.get());
            SystemClock.sleep(400);
            assertEquals("Wait after the final tap", 0, seeks.get());
            awaitSeeks(seeks, 1, timeout);
            long target = base.get() + 20000;
            assertEquals("Burst seek target", target, destination.get(), 1000);
            awaitProgress(scenario, "seek_burst", destination.get(),
                SystemClock.elapsedRealtime(), timeout);
            assertEquals("One seek per burst", 1, seeks.get());

            scenario.onActivity(activity -> {
                tap(activity, KeyEvent.KEYCODE_DPAD_RIGHT);
                tap(activity, KeyEvent.KEYCODE_BACK);
            });
            SystemClock.sleep(2300);
            assertEquals("Back must cancel a pending seek", 1, seeks.get());
            Sample canceled = sample(scenario);
            assertTrue("Playback must continue after Back", canceled.playWhenReady);
            awaitProgress(scenario, "seek_canceled", canceled.position, canceled.time, timeout);

            // Repeat events must update the preview without seeking until key-up, even paused.
            AtomicLong downTime = new AtomicLong();
            scenario.onActivity(activity -> {
                tap(activity, KeyEvent.KEYCODE_MEDIA_PAUSE);
                base.set(player(activity).getCurrentPosition());
                downTime.set(SystemClock.uptimeMillis());
                activity.dispatchKeyEvent(new KeyEvent(downTime.get(), downTime.get(),
                    KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DPAD_RIGHT, 0));
            });
            for (int repeat = 1; repeat <= 2; repeat++) {
                SystemClock.sleep(120);
                int count = repeat;
                scenario.onActivity(activity -> activity.dispatchKeyEvent(new KeyEvent(
                    downTime.get(), SystemClock.uptimeMillis(), KeyEvent.ACTION_DOWN,
                    KeyEvent.KEYCODE_DPAD_RIGHT, count)));
            }
            SystemClock.sleep(350);
            assertEquals("Holding the key must defer seeking", 1, seeks.get());
            scenario.onActivity(activity -> activity.dispatchKeyEvent(new KeyEvent(
                downTime.get(), SystemClock.uptimeMillis(), KeyEvent.ACTION_UP,
                KeyEvent.KEYCODE_DPAD_RIGHT, 0)));
            SystemClock.sleep(400);
            assertEquals("Wait after key-up", 1, seeks.get());
            awaitSeeks(seeks, 2, timeout);
            assertEquals("Held seek target", base.get() + 30000, destination.get(), 1000);
            SystemClock.sleep(350);
            Sample paused = sample(scenario);
            assertFalse("Seek must preserve pause", paused.playWhenReady);
            assertFalse("Paused player must not play", paused.playing);
            assertEquals("One seek per hold", 2, seeks.get());
        } finally {
            scenario.onActivity(activity -> player(activity).removeListener(listener));
        }
        scenario.onActivity(activity -> player(activity).play());
        seek(scenario, "seek_burst_reset", 0, timeout);
    }

    // Pass -e watchMs to count stalls on a slow torrent. Logs instead of asserting on them.
    @Test public void watch() {
        Bundle args = InstrumentationRegistry.getArguments();
        String url = args.getString("playerUrl");
        assumeNotNull(url, args.getString("watchMs"));
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        Activity home = instrumentation.startActivitySync(new Intent(instrumentation.getTargetContext(),
            MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        Intent intent = new Intent(instrumentation.getTargetContext(), LumoPlayerActivity.class)
            .setData(Uri.parse(url)).putExtra("title", "Stream benchmark")
            .putExtra("position", arg(args, "startMs", 0)).putExtra("fileBytes", arg(args, "fileBytes", 0));
        // -e warm true asks for the MKV index first. -e leadMs is the time the web screen takes.
        if (args.containsKey("warm")) LumoPlayerActivity.warmIndex(url, arg(args, "fileBytes", 0), false);
        SystemClock.sleep(arg(args, "leadMs", 0));
        long started = SystemClock.elapsedRealtime(), end = started + arg(args, "watchMs", 0);
        long first = -1, last = started, stalled = 0;
        int stalls = 0;
        boolean waiting = false, closed = false;
        try (ActivityScenario<LumoPlayerActivity> scenario = ActivityScenario.launchActivityForResult(intent)) {
            while (SystemClock.elapsedRealtime() < end) {
                Sample[] now = new Sample[1];
                try {
                    scenario.onActivity(activity -> {
                        if (!activity.isFinishing()) now[0] = new Sample();
                    });
                    if (now[0] == null) throw new NullPointerException();
                    now[0] = sample(scenario);
                } catch (NullPointerException | IllegalStateException e) {
                    closed = true; // The player gave up and finished.
                    break;
                }
                long time = SystemClock.elapsedRealtime();
                if (first < 0 && now[0].firstFrame) first = time - started;
                boolean buffering = first >= 0 && !now[0].playing;
                if (buffering && !waiting) stalls++;
                if (buffering) stalled += time - last;
                waiting = buffering;
                last = time;
                SystemClock.sleep(POLL_MS);
            }
        } finally {
            instrumentation.runOnMainSync(home::finish);
        }
        Log.i(TAG, "watch first_frame_ms=" + first + " stalls=" + stalls + " stalled_ms=" + stalled
            + " closed_ms=" + (closed ? SystemClock.elapsedRealtime() - started : -1));
    }

    // Pass -e playerUrl, -e fileBytes and optionally startMs, seekMs, holdMs, timeoutMs, burst.
    @Test public void startAndSeek() throws InterruptedException {
        Bundle args = InstrumentationRegistry.getArguments();
        String url = args.getString("playerUrl");
        assumeNotNull(url);
        long startMs = arg(args, "startMs", 0);
        long seekMs = arg(args, "seekMs", 20000);
        long holdMs = arg(args, "holdMs", 2500);
        long timeout = arg(args, "timeoutMs", 20000);
        assertTrue(startMs >= 0 && seekMs > 0 && holdMs >= 0 && timeout > 0);

        var instrumentation = InstrumentationRegistry.getInstrumentation();
        Intent intent = new Intent(instrumentation.getTargetContext(), LumoPlayerActivity.class)
            .setData(Uri.parse(url)).putExtra("position", startMs).putExtra("title", "Stream benchmark")
            .putExtra("fileBytes", arg(args, "fileBytes", 0));
        Activity home = instrumentation.startActivitySync(new Intent(instrumentation.getTargetContext(),
            MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            long started = SystemClock.elapsedRealtime();
            try (ActivityScenario<LumoPlayerActivity> scenario = ActivityScenario.launchActivityForResult(intent)) {
                Sample first = awaitFirstFrame(scenario, started, timeout);
                assertTrue("Stream must support seeking", first.seekable);
                awaitProgress(scenario, "startup", first.position, first.time, timeout);
                if (Boolean.parseBoolean(args.getString("burst", "false"))) {
                    seekBurst(scenario, timeout);
                }
                // Optional fixture: send ~11 s of video, pause HTTP for 7 s, then refill.
                if (args.containsKey("forecast")) {
                    scenario.onActivity(activity -> activity.dispatchKeyEvent(new android.view.KeyEvent(
                        android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.KEYCODE_INFO)));
                    boolean warned = false;
                    long until = SystemClock.elapsedRealtime() + 10000;
                    while (SystemClock.elapsedRealtime() < until) {
                        String[] caption = new String[1];
                        scenario.onActivity(activity -> {
                            android.widget.TextView label = activity.findViewById(R.id.chart_demand);
                            caption[0] = label.getText().toString();
                            assertTrue(player(activity).isPlaying());
                        });
                        if (caption[0].startsWith("Ризик")) warned = true;
                        SystemClock.sleep(250);
                    }
                    assertTrue("No warning before refill", warned);
                    Sample refill = sample(scenario);
                    log("refilled", refill, 10000);
                    assertTrue("Expected extra reserve beyond the local 24 s target", refill.buffered > 24000);
                    scenario.onActivity(activity -> activity.onBackPressed());
                }
                SystemClock.sleep(holdMs);
                Sample before = sample(scenario);
                long forward = before.position + seekMs;
                assertTrue("Stream is too short for the requested seek", before.duration > forward + PROGRESS_MS);
                seek(scenario, "forward", forward, timeout);
                Sample resumed = sample(scenario);
                SystemClock.sleep(holdMs);
                Sample held = sample(scenario);
                long forwardLost = (held.time - resumed.time) - (held.position - resumed.position);
                Log.i(TAG, "forward_hold_lost_ms=" + forwardLost);
                seek(scenario, "backward", before.position, timeout);
                Sample after = sample(scenario);
                SystemClock.sleep(holdMs);
                Sample end = sample(scenario);
                assertTrue("Playback must remain active", end.playing);
                log("complete", end, end.time - started);
                long lost = (end.time - after.time) - (end.position - after.position);
                Log.i(TAG, "backward_hold_lost_ms=" + lost);
                assertTrue("Playback stalled after forward seek", held.playing && forwardLost < 500);
                assertTrue("Playback stalled after backward seek", lost < 500);
            }
        } finally {
            instrumentation.runOnMainSync(home::finish);
        }
    }
}
