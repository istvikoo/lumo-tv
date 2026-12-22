package app.lumo.tv;

import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.content.pm.PackageManager;
import android.os.Build;
import android.widget.ImageButton;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ResultReceiver;
import android.view.ContextThemeWrapper;
import android.view.GestureDetector;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import android.widget.ProgressBar;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import android.os.SystemClock;
import java.util.concurrent.TimeUnit;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Credentials;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.SeekParameters;
import androidx.media3.ui.PlayerView;
import androidx.media3.ui.TimeBar;

import java.util.Locale;

@UnstableApi
public final class LumoPlayerActivity extends Activity implements Player.Listener {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private ContextThemeWrapper localized;
    private ExoPlayer player;
    private String[] episodes;
    private int episodeIndex;
    private int[] seasons;
    private String[] names;
    private boolean[] watched;
    private boolean menuOpened, searching, autoNext;
    private boolean countdown;
    private PlayerView video;
    private PlayerMenus menus;
    private ResultReceiver receiver;
    private View panel, loading;
    private PlayerBackdrop backdrop;
    private PlayerStats stats;
    private ToneMapper tone;
    private TorrentStats torrent;
    private StreamLoadControl load;
    private long stalledSince, highWater, recoveredAt;
    private String errorName;
    private boolean rendered;
    private static final OkHttpClient client = new OkHttpClient();
    private ImageButton toggle;
    private PlayerTimeBar timeline;
    private TextView actionLabel;
    private LinearLayout badges;
    private ImageButton next;
    private boolean panelShown, loadingShown = true;
    private TextView elapsed, length, info, chartStatus, chartDemand, seekStatus;
    private static final int SEEK_DELAY_MS = 500;
    private View previousAction;
    private long seekOrigin;
    private boolean waitingForSeek;
    private View diagnostics;
    private StreamChart chart;
    private String[] chartLabels;
    private boolean started, autoplay = true, scrubbing;
    private long position, duration, preview = -1;
    // Kept across onStop, which releases the player.
    private PlaybackParameters keptSpeed;
    private TrackSelectionParameters keptTracks;

    @Override public void onCreate(Bundle state) {
        String locale = getIntent().getStringExtra("locale");
        if (locale == null) locale = "uk-UA";
        Configuration config = new Configuration();
        config.setLocale(Locale.forLanguageTag(locale));
        super.onCreate(state);
        localized = new ContextThemeWrapper(this, android.R.style.Theme_Material_NoActionBar_Fullscreen);
        localized.applyOverrideConfiguration(config);
        setContentView(R.layout.lumo_player);
        receiver = getIntent().getParcelableExtra("receiver");
        position = getIntent().getLongExtra("position", 0);
        if (state != null) {
            position = state.getLong("position");
            duration = state.getLong("duration");
            started = state.getBoolean("started");
            autoplay = state.getBoolean("autoplay");
        }
        video = findViewById(R.id.video);
        panel = findViewById(R.id.panel);
        loading = findViewById(R.id.loading_screen);
        panel.setVisibility(View.GONE);
        ((TextView)findViewById(R.id.loading_label)).setText(localized.getString(R.string.playback_wait));
        findViewById(R.id.loading_back).setOnClickListener(v -> finish());
        backdrop = new PlayerBackdrop(findViewById(R.id.loading_art), getIntent().getStringExtra("artSession"), client);
        elapsed = findViewById(R.id.elapsed);
        length = findViewById(R.id.length);
        info = findViewById(R.id.stream_info);
        chart = findViewById(R.id.chart);
        chartStatus = findViewById(R.id.chart_status);
        chartDemand = findViewById(R.id.chart_demand);
        chartLabels = new String[]{localized.getString(R.string.chart_buffer),
            localized.getString(R.string.chart_read), localized.getString(R.string.chart_download)};
        diagnostics = findViewById(R.id.diagnostics);
        float density = getResources().getDisplayMetrics().density;
        int width = Math.min(780, getResources().getConfiguration().screenWidthDp - 24);
        diagnostics.getLayoutParams().width = Math.round(width * density);
        findViewById(R.id.chart_column).getLayoutParams().width = Math.round(width * .38f * density);
        if (getResources().getConfiguration().screenHeightDp < 420 || width < 670) info.setTextSize(12);
        seekStatus = findViewById(R.id.seek_status);
        timeline = findViewById(R.id.timeline);
        // DefaultTimeBar enables focus in its constructor. Only Up should enter it.
        timeline.setFocusable(false);
        actionLabel = findViewById(R.id.action_label);
        badges = findViewById(R.id.badges);
        String heading = getIntent().getStringExtra("heading"), subtitle = getIntent().getStringExtra("subtitle");
        for (int id : new int[]{R.id.movie_title, R.id.loading_title})
            ((TextView)findViewById(id)).setText(heading != null ? heading : getIntent().getStringExtra("title"));
        for (int id : new int[]{R.id.movie_subtitle, R.id.loading_subtitle}) {
            TextView second = findViewById(id);
            second.setText(subtitle);
            second.setVisibility(subtitle == null || subtitle.isEmpty() ? View.GONE : View.VISIBLE);
        }
        LinearLayout row = findViewById(R.id.actions);
        // The remote has its own Back.
        boolean tv = getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK);
        if (tv) findViewById(R.id.loading_back).setVisibility(View.GONE);
        else icon(row, R.string.playback_back, R.drawable.playback_back, this::finish);
        toggle = icon(row, R.string.playback_pause, R.drawable.playback_pause, this::togglePlay);
        next = icon(row, R.string.playback_next, R.drawable.playback_next,
            () -> complete(false, false, episodeIndex + 1));
        next.setVisibility(View.GONE);
        row.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1));
        readEpisodes(getIntent().getExtras());
        if (episodes != null) {
            icon(row, R.string.playback_episodes, R.drawable.playback_episodes, () -> {
                menuOpened = true;
                PlayerMenus.Choice choose = index -> {
                    if (index != episodeIndex) complete(false, false, index);
                };
                if (seasons == null) menus.episodes(episodes, episodeIndex, choose);
                else menus.seasons(episodes, seasons, names, watched, episodeIndex, searching, choose);
            });
        }
        icon(row, R.string.playback_audio, R.drawable.playback_audio, () -> menus.audio());
        icon(row, R.string.playback_subs, R.drawable.playback_subs, () -> menus.subtitles());
        icon(row, R.string.playback_more, R.drawable.playback_more, () -> menus.more(tone, this::toggleInfo));
        timeline.addListener(new TimeBar.OnScrubListener() {
            public void onScrubStart(TimeBar bar, long ms) {
                cancelPreview();
                scrubbing = true;
                handler.removeCallbacks(hide);
            }
            public void onScrubMove(TimeBar bar, long ms) { displayPosition(ms); }
            public void onScrubStop(TimeBar bar, long ms, boolean canceled) {
                scrubbing = false;
                if (!canceled && player != null) seek(ms);
                showPanel();
            }
        });
        GestureDetector gestures = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override public boolean onDown(MotionEvent e) { return true; }
            @Override public boolean onSingleTapConfirmed(MotionEvent e) {
                if (visible()) hide.run(); else showPanel();
                return true;
            }
            @Override public boolean onDoubleTap(MotionEvent e) {
                if (player == null) return true;
                float x = e.getX() / video.getWidth();
                if (x < .33f || x > .67f) step(x > .67f, 0, true);
                else togglePlay();
                showPanel();
                return true;
            }
        });
        video.setOnTouchListener((v, event) -> gestures.onTouchEvent(event));
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private ImageButton icon(LinearLayout row, int label, int image, Runnable action) {
        ImageButton control = new ImageButton(localized);
        control.setTag(label);
        control.setContentDescription(localized.getString(label));
        if (Build.VERSION.SDK_INT >= 26) control.setTooltipText(control.getContentDescription());
        control.setImageResource(image);
        control.setImageTintList(androidx.core.content.ContextCompat.getColorStateList(this, R.color.playback_ink));
        control.setBackgroundResource(R.drawable.playback_focus);
        control.setStateListAnimator(null);
        control.setOnClickListener(v -> { showPanel(); action.run(); });
        control.setOnFocusChangeListener((v, focused) -> showLabel(focused ? v : null));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(dp(48), dp(48));
        if (row.getChildCount() > 0) params.setMarginStart(dp(10));
        row.addView(control, params);
        return control;
    }

    /** The name of the focused button, centered below it. */
    private void showLabel(View focused) {
        actionLabel.setText(focused == null ? "" : focused.getContentDescription());
        if (focused == null) return;
        actionLabel.post(() -> {
            float center = findViewById(R.id.actions).getLeft() + focused.getLeft() + focused.getWidth() / 2f;
            float half = actionLabel.getPaint().measureText(actionLabel.getText().toString()) / 2;
            actionLabel.setTranslationX(Math.max(half, Math.min(panel.getWidth() - half, center)) - half - actionLabel.getLeft());
        });
    }

    private void showBadges() {
        String text = android.text.TextUtils.join("\n", stats.badges());
        if (text.equals(badges.getTag())) return;
        badges.setTag(text);
        badges.removeAllViews();
        for (String name : stats.badges()) {
            TextView badge = new TextView(this);
            badge.setText(name);
            badge.setTextSize(13);
            badge.setTextColor(0xffb6bdcc);
            badge.setBackgroundResource(R.drawable.playback_badge);
            badge.setPadding(dp(8), dp(1), dp(8), dp(2));
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-2, -2);
            params.setMarginStart(dp(6));
            badges.addView(badge, params);
        }
    }

    private void updateToggle(boolean playing) {
        toggle.setImageResource(playing ? R.drawable.playback_pause : R.drawable.playback_play);
        toggle.setContentDescription(localized.getString(playing ? R.string.playback_pause : R.string.playback_play));
        if (toggle.hasFocus()) showLabel(toggle);
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY |
                View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION);
            if (panel != null && visible()) showPanel();
        } else if (panel != null && visible()) {
            // A menu covers the right side. Leave only the video beside it.
            handler.removeCallbacks(hide);
            fade(panel, false, null);
        }
    }

    private void readEpisodes(Bundle data) {
        if (data == null) return;
        episodes = data.getStringArray("episodes");
        episodeIndex = data.getInt("episodeIndex", -1);
        seasons = data.getIntArray("seasons");
        names = data.getStringArray("names");
        watched = data.getBooleanArray("watched");
        searching = data.getBoolean("searching");
        autoNext = data.getBoolean("autoNext");
        next.setVisibility(episodes != null && autoNext && episodeIndex + 1 < episodes.length ? View.VISIBLE : View.GONE);
    }

    private void connectEpisodes() {
        if (receiver == null || seasons == null) return;
        Bundle channel = new Bundle();
        channel.putParcelable("episodeReceiver", new ResultReceiver(handler) {
            @Override protected void onReceiveResult(int code, Bundle data) {
                if (player == null || countdown || isFinishing()) return;
                readEpisodes(data);
                menus.updateSeasons(episodes, seasons, names, watched, episodeIndex, searching);
            }
        });
        receiver.send(1, channel);
    }

    @Override public void onStart() {
        super.onStart();
        // TorrServer URLs contain userinfo. Authenticate byte-range requests explicitly.
        HttpUrl stream = HttpUrl.parse(getIntent().getDataString());
        if (stream == null) {
            complete(false, true);
            return;
        }
        boolean local = stream.host().equals("127.0.0.1") || stream.host().equals("localhost") || stream.host().equals("::1");
        load = new StreamLoadControl(Runtime.getRuntime().maxMemory(), local, getIntent().getLongExtra("fileBytes", 0));
        OkHttpClient media = client.newBuilder()
            .connectTimeout(local ? 3 : 8, TimeUnit.SECONDS)
            .readTimeout(local ? 12 : 18, TimeUnit.SECONDS).build();
        OkHttpDataSource.Factory http = new OkHttpDataSource.Factory(media);
        String auth = null;
        if (!stream.username().isEmpty()) {
            auth = Credentials.basic(stream.username(), stream.password(), StandardCharsets.UTF_8);
            http.setDefaultRequestProperties(Collections.singletonMap("Authorization", auth));
            stream = stream.newBuilder().username("").password("").build();
        }
        PlayerRenderers renderers = new PlayerRenderers(this);
        player = new ExoPlayer.Builder(this, renderers).setLoadControl(load)
            .setSeekBackIncrementMs(10000).setSeekForwardIncrementMs(10000)
            .setAudioAttributes(AudioAttributes.DEFAULT, true).setHandleAudioBecomingNoisy(true).build();
        stats = new PlayerStats(localized, player, getIntent().getLongExtra("fileBytes", 0), renderers);
        http.setTransferListener(stats.transfer);
        torrent = new TorrentStats(localized, client, stream, auth);
        menus = new PlayerMenus(localized, player, getIntent().getIntExtra("series", 0),
            localized.getResources().getConfiguration().locale.toLanguageTag());
        connectEpisodes();
        video.setPlayer(player);
        tone = new ToneMapper(localized, player, video, stats);
        updateToggle(autoplay);
        player.addListener(this);
        var source = new DefaultMediaSourceFactory(http).setLoadErrorHandlingPolicy(new StreamRetryPolicy())
            .createMediaSource(MediaItem.fromUri(stream.toString()));
        player.setMediaSource(new AdaptiveBufferSource(source, load), position);
        if (keptTracks != null) {
            player.setPlaybackParameters(keptSpeed);
            player.setTrackSelectionParameters(keptTracks);
        }
        player.setPlayWhenReady(autoplay);
        rendered = false;
        stalledSince = 0;
        player.prepare();
        handler.post(tick);
    }

    @Override public void onPause() {
        if (countdown) complete(true, false);
        super.onPause();
        // onStop may come much later. Free the decoder before the next episode needs it.
        if (isFinishing()) release();
    }

    @Override public void onStop() {
        release();
        super.onStop();
    }

    private void release() {
        if (player == null) return;
        snapshot();
        autoplay = player.getPlayWhenReady();
        keptSpeed = player.getPlaybackParameters();
        keptTracks = player.getTrackSelectionParameters();
        handler.removeCallbacksAndMessages(null);
        cancelPreview();
        endSeek();
        torrent.close();
        menus.dismiss();
        tone.close();
        video.setPlayer(null);
        player.removeListener(this);
        player.release();
        player = null;
    }

    @Override public void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        snapshot();
        out.putLong("position", position);
        out.putLong("duration", duration);
        out.putBoolean("started", started);
        out.putBoolean("autoplay", player == null ? autoplay : player.getPlayWhenReady());
    }

    private void snapshot() {
        if (player == null || !started) return;
        position = player.getCurrentPosition();
        if (player.getDuration() > 0) duration = player.getDuration();
    }

    private void complete(boolean ended, boolean error) {
        complete(ended, error, -1);
    }

    private void complete(boolean ended, boolean error, int selected) {
        if (isFinishing()) return;
        snapshot();
        Intent result = new Intent();
        if (selected >= 0) result.putExtra("episodeIndex", selected).putExtra("episodeName", episodes[selected]);
        setResult(RESULT_OK, result.putExtra("position", position).putExtra("duration", duration)
            .putExtra("started", started).putExtra("ended", ended).putExtra("error", error)
            .putExtra("errorName", errorName));
        super.finish();
    }

    @Override public void finish() { complete(false, false); }
    @Override public void onDestroy() {
        backdrop.close();
        super.onDestroy();
    }

    @Override public void onRenderedFirstFrame() {
        rendered = true;
        revealVideo();
    }

    private void revealVideo() {
        if (!rendered || player.getPlaybackState() != Player.STATE_READY) return;
        started = true;
        if (loadingShown) {
            loadingShown = false;
            loading.animate().alpha(0).setDuration(200).withLayer().withEndAction(() -> {
                loading.setVisibility(View.GONE);
                backdrop.close();
            });
            showPanel();
        }
    }
    @Override public void onPlayerError(PlaybackException e) {
        errorName = e.getErrorCodeName();
        android.util.Log.w("LumoPlayer", errorName);
        long now = SystemClock.elapsedRealtime();
        if (recoverable(e.errorCode) && (recoveredAt == 0 || now - recoveredAt > 60000)) {
            recoveredAt = now;
            stalledSince = 0;
            player.prepare();
            return;
        }
        complete(false, true);
    }

    // A lost decoder or audio output can be opened again at the same position.
    static boolean recoverable(int code) {
        return code == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED
            || code == PlaybackException.ERROR_CODE_DECODING_FAILED
            || code == PlaybackException.ERROR_CODE_DECODING_RESOURCES_RECLAIMED
            || code == PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED
            || code == PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED;
    }
    @Override public void onPlaybackStateChanged(int state) {
        if (state == Player.STATE_READY) {
            errorName = null;
            endSeek();
            revealVideo();
        }
        if (state == Player.STATE_ENDED && !countdown && !isFinishing()) {
            if (episodes == null || !autoNext
                    || episodeIndex + 1 >= episodes.length || isChangingConfigurations()) {
                complete(true, false);
                return;
            }
            countdown = true;
            menus.nextEpisode(episodes[episodeIndex + 1],
                names != null && names.length > episodeIndex + 1 ? names[episodeIndex + 1] : "",
                () -> complete(true, false, episodeIndex + 1), () -> complete(true, false));
        }
    }
    @Override public void onPositionDiscontinuity(Player.PositionInfo before, Player.PositionInfo after, int reason) {
        if (reason == Player.DISCONTINUITY_REASON_SEEK) {
            stalledSince = 0;
            waitingForSeek = player.getPlaybackState() != Player.STATE_READY;
            load.seeking(waitingForSeek);
            handler.removeCallbacks(seekProgress);
            seekStatus.setVisibility(View.GONE);
            if (waitingForSeek) handler.postDelayed(seekProgress, 300);
        }
    }

    @Override public void onTracksChanged(Tracks tracks) {
        // Without a playable video track no first frame would ever close the loading screen.
        if (!tracks.isEmpty() && !tracks.isTypeSelected(C.TRACK_TYPE_VIDEO)) {
            complete(false, true);
            return;
        }
        menus.restoreAudio();
        tone.update(tracks);
    }
    @Override public void onIsPlayingChanged(boolean playing) {
        if (playing && visible()) showPanel();
    }
    @Override public void onEvents(Player current, Player.Events events) {
        int state = current.getPlaybackState();
        video.setKeepScreenOn(current.getPlayWhenReady()
            && (state == Player.STATE_BUFFERING || state == Player.STATE_READY));
    }
    @Override public void onPlayWhenReadyChanged(boolean ready, int reason) {
        updateToggle(ready);
        if (!ready) showPanel();
    }

    // Stop only a real stall. A paused stream or a growing buffer can wait indefinitely.
    private boolean stalled() {
        if (!player.getPlayWhenReady() || player.getPlaybackState() != Player.STATE_BUFFERING) {
            stalledSince = 0;
            return false;
        }
        long now = SystemClock.elapsedRealtime();
        long buffered = player.getBufferedPosition();
        if (stalledSince == 0 || buffered > highWater) {
            highWater = buffered;
            stalledSince = now;
        }
        return now - stalledSince >= 60000;
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            load.sample(player.getDuration(), stats.readBitsPerSecond(), stats.rangeFirstByteMs());
            if (stalled()) {
                complete(false, true);
                return;
            }
            snapshot();
            if (started) {
                if (player.getPlayWhenReady() || diagnostics.isShown())
                    torrent.refresh(diagnostics.isShown() ? 2000 : 6000);
                stats.sample(torrent.downloadMbps());
                load.preventStall(stats.forecast.boosted());
            }
            if (started && receiver != null) {
                Bundle data = new Bundle();
                data.putLong("position", position);
                data.putLong("duration", duration);
                data.putBoolean("menuOpened", menuOpened);
                data.putBoolean("playing", player.isPlaying());
                receiver.send(0, data);
            }
            if (visible() && !scrubbing) {
                timeline.setEnabled(player.isCurrentMediaItemSeekable());
                timeline.setDuration(duration > 0 ? duration : C.TIME_UNSET);
                timeline.setBufferedPosition(player.getBufferedPosition());
                displayPosition(preview >= 0 ? preview : position);
                showBadges();
            }
            if (loadingShown) {
                torrent.refresh(2000);
                ((TextView)findViewById(R.id.loading_peers)).setText(torrent.summary());
                ProgressBar bar = findViewById(R.id.loading_progress);
                long buffered = player.getTotalBufferedDuration();
                if (buffered > 0) {
                    bar.setIndeterminate(false);
                    int percent = (int)Math.min(99, buffered * 100 / (load.startMs() * player.getPlaybackParameters().speed));
                    bar.setProgress(percent);
                    ((TextView)findViewById(R.id.loading_label)).setText(localized.getString(R.string.chart_buffering) + " · " + percent + "%");
                } else {
                    bar.setIndeterminate(true);
                    ((TextView)findViewById(R.id.loading_label)).setText(localized.getString(
                        torrent.searching() ? R.string.playback_peers : R.string.playback_wait));
                }
            }
            if (diagnostics.getVisibility() == View.VISIBLE) updateInfo();
            // Stay on second boundaries: a skipped second breaks the forecast and the chart.
            handler.postDelayed(this, started ? 1000 - SystemClock.elapsedRealtime() % 1000 : 250);
        }
    };

    private void endSeek() {
        waitingForSeek = false;
        load.seeking(false);
        handler.removeCallbacks(seekProgress);
        seekStatus.setVisibility(View.GONE);
    }

    private final Runnable seekProgress = new Runnable() {
        @Override public void run() {
            if (!waitingForSeek || player == null) return;
            if (preview < 0 && !scrubbing && !diagnostics.isShown()) {
                long buffered = player.getTotalBufferedDuration();
                int pct = (int)Math.min(99, buffered * 100 / (load.startMs() * player.getPlaybackParameters().speed));
                seekStatus.setText(PlayerTimeBar.time(player.getCurrentPosition()) + "   ·   " +
                    localized.getString(R.string.playback_wait) + (buffered > 0 ? " " + pct + "%" : ""));
                seekStatus.setVisibility(View.VISIBLE);
            } else seekStatus.setVisibility(View.GONE);
            handler.postDelayed(this, 200);
        }
    };

    private void step(boolean forward, int repeats, boolean tap) {
        if (!player.isCurrentMediaItemSeekable() || player.getDuration() <= 0) return;
        handler.removeCallbacks(commitPreview);
        seekStatus.setVisibility(View.GONE);
        if (preview < 0) {
            seekOrigin = player.getCurrentPosition();
            preview = seekOrigin;
        }
        long distance = repeats > 12 ? 30000 : 10000;
        preview = Math.max(0, Math.min(player.getDuration(), preview + (forward ? distance : -distance)));
        showPanel();
        displayPosition(preview);
        if (tap) handler.postDelayed(commitPreview, SEEK_DELAY_MS);
    }

    private void cancelPreview() {
        handler.removeCallbacks(commitPreview);
        preview = -1;
    }

    private final Runnable commitPreview = () -> {
        long target = preview;
        cancelPreview();
        if (player == null || target < 0) return;
        if (target != seekOrigin) seek(target);
        else displayPosition(player.getCurrentPosition());
        showPanel();
    };

    long rangeFirstByteMs() { return stats.rangeFirstByteMs(); }

    // Land on a nearby keyframe instead of decoding up to the exact frame.
    static long seekSlackUs(long distanceMs) {
        return Math.min(3000, Math.abs(distanceMs) / 4) * 1000;
    }

    void seek(long ms) {
        if (!player.isCurrentMediaItemSeekable()) return;
        long slack = seekSlackUs(ms - player.getCurrentPosition());
        player.setSeekParameters(new SeekParameters(slack, slack));
        // Keep the existing source and let Media3 reuse queued samples or cancel
        // its old loader and request a range at the new position.
        load.seeking(true);
        player.seekTo(ms);
        if (player.getPlaybackState() == Player.STATE_READY) endSeek();
        displayPosition(ms);
    }

    private void displayPosition(long ms) {
        if (player == null) return;
        boolean moving = preview >= 0 || scrubbing;
        timeline.setMoving(moving);
        timeline.setPosition(ms);
        // The bubble shows the target. The line below keeps the real position.
        long now = moving ? player.getCurrentPosition() : ms;
        elapsed.setText(PlayerTimeBar.time(now));
        long left = duration - now;
        long ends = System.currentTimeMillis() + (long)(left / player.getPlaybackParameters().speed);
        length.setText(duration <= 0 ? "" : localized.getString(R.string.playback_remaining,
            PlayerTimeBar.time(left), android.text.format.DateFormat.getTimeFormat(this).format(ends)));
    }

    private boolean visible() { return panelShown; }

    private void fade(View view, boolean shown, Runnable end) {
        var animation = view.animate().alpha(shown ? 1 : 0).translationY(shown ? 0 : dp(12)).setDuration(shown ? 180 : 150);
        // An interrupted fade must not run the old end action.
        animation.withEndAction(end).withLayer();
    }

    private final Runnable hide = () -> {
        panelShown = false;
        fade(panel, false, () -> { if (!panelShown) panel.setVisibility(View.GONE); });
        timeline.setFocusable(false);
        previousAction = null;
    };

    private void showPanel() {
        if (loadingShown) return;
        boolean opening = !visible();
        panelShown = true;
        if (panel.getVisibility() != View.VISIBLE) {
            panel.setAlpha(0);
            panel.setTranslationY(dp(12));
            panel.setVisibility(View.VISIBLE);
        }
        if (hasWindowFocus() && (opening || panel.getAlpha() < 1)) fade(panel, true, null);
        if (opening && !panel.isInTouchMode()) toggle.requestFocus();
        handler.removeCallbacks(hide);
        if (player != null && player.getPlayWhenReady() && preview < 0 && !scrubbing && hasWindowFocus())
            handler.postDelayed(hide, 4000);
    }

    private void togglePlay() {
        player.setPlayWhenReady(!player.getPlayWhenReady());
        showPanel();
    }

    private void updateInfo() {
        String network = torrent.report();
        SpannableStringBuilder report = new SpannableStringBuilder();
        String mapping = tone.status();
        section(report, "Lumo Player", stats.report() + (mapping.isEmpty() ? "" : "\n" + mapping));
        if (!network.isEmpty()) section(report, "TorrServer", network);
        info.setText(report);
        StreamHistory history = stats.history;
        chart.update(chartLabels, history.samples, history.demand,
            localized.getString(R.string.chart_sec), localized.getString(R.string.chart_rate));
        int eta = stats.forecast.etaSeconds();
        int status = eta > 0 && history.state == StreamHistory.State.STABLE
            ? R.string.chart_falling : statusLabel(history.state);
        chartStatus.setText(localized.getString(R.string.chart_history) + " · " + localized.getString(status));
        String caption = Float.isNaN(history.demand) ? "" : localized.getString(R.string.chart_demand, history.demand);
        if (stats.forecast.boosted()) {
            String warning = eta > 0 ? localized.getString(R.string.chart_risk, eta)
                : localized.getString(R.string.chart_refill);
            caption = warning + (caption.isEmpty() ? "" : "\n" + caption);
        }
        chartDemand.setText(caption);
    }

    private int statusLabel(StreamHistory.State state) {
        switch (state) {
            case PAUSED: return R.string.chart_paused;
            case SEEKING: return R.string.chart_seeking;
            case BUFFERING: return R.string.chart_buffering;
            case DROPS: return R.string.chart_drops;
            case SLOW_TORRENT: return R.string.chart_slow_torrent;
            case SLOW_READ: return R.string.chart_slow_read;
            case LOW: return R.string.chart_low;
            case STABLE: return R.string.chart_stable;
            default: return R.string.chart_waiting;
        }
    }

    private void section(SpannableStringBuilder report, String heading, String body) {
        if (report.length() > 0) report.append('\n');
        int start = report.length();
        report.append(heading);
        report.setSpan(new ForegroundColorSpan(0xffffb400), start, report.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        report.append('\n').append(body);
    }

    private void toggleInfo() {
        if (diagnostics.getVisibility() == View.VISIBLE) diagnostics.setVisibility(View.GONE);
        else {
            hide.run();
            updateInfo();
            diagnostics.setVisibility(View.VISIBLE);
        }
    }

    @Override public void onBackPressed() {
        if (preview >= 0) {
            cancelPreview();
            displayPosition(player.getCurrentPosition());
            showPanel();
        } else if (diagnostics.getVisibility() == View.VISIBLE) toggleInfo();
        else if (visible()) hide.run();
        else finish();
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        if (player == null) return super.dispatchKeyEvent(event);
        int key = event.getKeyCode();
        boolean down = event.getAction() == KeyEvent.ACTION_DOWN;
        boolean first = down && event.getRepeatCount() == 0;
        if (loadingShown && key != KeyEvent.KEYCODE_BACK &&
                key != KeyEvent.KEYCODE_INFO) return super.dispatchKeyEvent(event);
        switch (key) {
            case KeyEvent.KEYCODE_BACK:
                if (!down && !event.isCanceled()) onBackPressed();
                return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY:
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
                if (first) player.setPlayWhenReady(key == KeyEvent.KEYCODE_MEDIA_PLAY);
                return true;
            case KeyEvent.KEYCODE_DPAD_UP:
            case KeyEvent.KEYCODE_DPAD_DOWN:
                if (first) {
                    showPanel();
                    if (key == KeyEvent.KEYCODE_DPAD_UP) {
                        if (!timeline.hasFocus() && player.isCurrentMediaItemSeekable()) {
                            previousAction = panel.findFocus();
                            timeline.setFocusable(true);
                            timeline.requestFocus();
                        }
                    } else if (timeline.hasFocus() || !panel.hasFocus()) {
                        (previousAction != null ? previousAction : toggle).requestFocus();
                        timeline.setFocusable(false);
                        previousAction = null;
                    }
                }
                return true;
            case KeyEvent.KEYCODE_DPAD_LEFT:
            case KeyEvent.KEYCODE_DPAD_RIGHT:
                if (!timeline.hasFocus()) {
                    boolean opening = down && !visible();
                    if (down) showPanel();
                    if (opening) return true;
                    break;
                }
                // On the timeline use our preview, not DefaultTimeBar's own key handling.
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
            case KeyEvent.KEYCODE_MEDIA_REWIND:
                if (down) {
                    step(key == KeyEvent.KEYCODE_DPAD_RIGHT || key == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD,
                        event.getRepeatCount(), false);
                } else if (preview >= 0) {
                    if (event.isCanceled()) {
                        cancelPreview();
                        displayPosition(player.getCurrentPosition());
                        showPanel();
                    } else handler.postDelayed(commitPreview, SEEK_DELAY_MS);
                }
                return true;
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_DPAD_CENTER:
                if (visible() && !timeline.hasFocus() && panel.hasFocus()) break;
                if (first) {
                    if (preview >= 0) commitPreview.run();
                    else togglePlay();
                }
                return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_SPACE:
                if (first) togglePlay();
                return true;
            case KeyEvent.KEYCODE_INFO:
                if (first) toggleInfo();
                return true;
        }
        return super.dispatchKeyEvent(event);
    }
}
