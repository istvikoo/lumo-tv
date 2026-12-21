package app.lumo.tv;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Debug;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;

import androidx.media3.common.Player;
import androidx.media3.ui.PlayerView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;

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
        boolean playing, firstFrame, seekable;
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
        scenario.onActivity(activity -> {
            started[0] = SystemClock.elapsedRealtime();
            player(activity).seekTo(target);
        });
        awaitProgress(scenario, phase, target, started[0], timeout);
    }

    // Pass -e playerUrl, -e fileBytes and optionally startMs, seekMs, holdMs, timeoutMs.
    @Test public void startAndSeek() {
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
                SystemClock.sleep(holdMs);
                seek(scenario, "backward", before.position, timeout);
                Sample after = sample(scenario);
                SystemClock.sleep(holdMs);
                Sample end = sample(scenario);
                assertTrue("Playback must remain active", end.playing);
                log("complete", end, end.time - started);
                long lost = (end.time - after.time) - (end.position - after.position);
                Log.i(TAG, "backward_hold_lost_ms=" + lost);
                assertTrue("Playback stalled after backward seek", lost < 500);
            }
        } finally {
            instrumentation.runOnMainSync(home::finish);
        }
    }
}
