package app.lumo.tv;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.content.pm.PackageManager;
import android.os.Build;
import android.widget.ImageButton;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.ResultReceiver;
import android.view.ContextThemeWrapper;
import android.view.GestureDetector;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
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
import java.io.IOException;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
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
    // The card over the credits: on screen, or closed by the viewer.
    private boolean creditsCard, creditsDismissed;
    private Chapters chapters;
    private TextView skip;
    private boolean skipOffered;
    private java.util.List<Chapters.Chapter> shownChapters;
    private long[] chapterStarts = {};
    private String[] chapterNames = {};
    private PlayerView video;
    private PlayerMenus menus;
    private ResultReceiver receiver;
    private View panel, loading;
    private PlayerBackdrop backdrop;
    private PlayerStats stats;
    private ToneMapper tone;
    private TorrentStats torrent;
    private final StreamJournal journal = new StreamJournal();
    private StreamLoadControl load;
    private long stalledSince, highWater, recoveredAt;
    private String errorName;
    private boolean rendered;
    private static final OkHttpClient client = new OkHttpClient();
    private ImageButton toggle;
    private PlayerTimeBar timeline;
    private TextView actionLabel;
    private LinearLayout badges;
    private ImageButton previous, next, chapterList, previousChapter, nextChapter;
    private boolean panelShown, loadingShown = true, openedByOk;
    private TextView elapsed, length, seekStatus;
    private static final int SEEK_DELAY_MS = 2000, TAP_SEEK_DELAY_MS = 500, EXIT_MS = 2000;
    // Seeking with the controls hidden shows the timeline alone.
    private boolean seekOnly;
    private boolean tv;
    private long backAt;
    private Toast exitHint;
    private View previousAction;
    private long seekOrigin;
    private StatsOverlay overlay;
    private boolean started, autoplay = true, scrubbing;
    private long position, duration, preview = -1;
    // Kept across onStop, which releases the player.
    private PlaybackParameters keptSpeed;
    private TrackSelectionParameters keptTracks;

    private static boolean warm;

    /** The first player in a process loads hundreds of classes, which freezes the screen on a TV.
     * Do it on a spare thread while the torrent is being prepared. */
    static void warmUp(Context context) {
        if (warm) return;
        warm = true;
        HandlerThread thread = new HandlerThread("PlayerWarmUp", android.os.Process.THREAD_PRIORITY_BACKGROUND);
        thread.start();
        new Handler(thread.getLooper()).post(() -> {
            try {
                Context themed = new ContextThemeWrapper(context, android.R.style.Theme_Material_NoActionBar_Fullscreen);
                android.view.LayoutInflater.from(themed).inflate(R.layout.lumo_player, null);
                new ExoPlayer.Builder(context, new PlayerRenderers(context)).setLooper(thread.getLooper()).build().release();
            } catch (RuntimeException ignored) {
                // Only a head start: the real player reports its own errors.
            }
            thread.quitSafely();
        });
    }

    private static String auth(HttpUrl stream) {
        return stream.username().isEmpty() ? null
            : Credentials.basic(stream.username(), stream.password(), StandardCharsets.UTF_8);
    }

    /** An MKV keeps its index at the end, and playback waits for that piece of the torrent.
     * Ask for it while the player is still opening. TorrServer keeps the end of the file cached.
     * {@code start} also asks for the first seconds, for an episode that opens a little later. */
    static void warmIndex(String url, long fileBytes, boolean start) {
        HttpUrl stream = HttpUrl.parse(url);
        if (stream == null || fileBytes <= 0) return;
        if (start) warm(stream, "bytes=0-" + (Math.min(fileBytes, 8 << 20) - 1));
        if (stream.encodedPath().toLowerCase(Locale.ROOT).endsWith(".mkv"))
            warm(stream, "bytes=" + Math.max(0, fileBytes - (1 << 20)) + "-");
    }

    private static void warm(HttpUrl stream, String range) {
        Request.Builder request = new Request.Builder().url(stream.newBuilder().username("").password("").build())
            .header("Range", range);
        String auth = auth(stream);
        if (auth != null) request.header("Authorization", auth);
        Call call = client.newBuilder().readTimeout(30, TimeUnit.SECONDS).build().newCall(request.build());
        call.timeout().timeout(30, TimeUnit.SECONDS);
        call.enqueue(new Callback() {
            @Override public void onFailure(Call call, IOException e) { }
            @Override public void onResponse(Call call, Response response) {
                try (Response result = response) {
                    // Only a head start: the player requests the same data itself.
                    if (result.code() == 206 && result.body() != null) result.body().source().readAll(okio.Okio.blackhole());
                } catch (IOException ignored) { }
            }
        });
    }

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
        android.widget.ImageButton back = findViewById(R.id.loading_back);
        back.setImageTintList(androidx.core.content.ContextCompat.getColorStateList(this, R.color.playback_ink));
        back.setOnClickListener(v -> finish());
        backdrop = new PlayerBackdrop(findViewById(R.id.loading_art), getIntent().getStringExtra("artSession"));
        ((TextView)findViewById(R.id.loading_peers)).setText(getIntent().getStringExtra("loadingStats"));
        elapsed = findViewById(R.id.elapsed);
        length = findViewById(R.id.length);
        overlay = new StatsOverlay(this, localized);
        seekStatus = findViewById(R.id.seek_status);
        timeline = findViewById(R.id.timeline);
        // DefaultTimeBar enables focus in its constructor. Only Up should enter it.
        timeline.setFocusable(false);
        actionLabel = findViewById(R.id.action_label);
        badges = findViewById(R.id.badges);
        skip = findViewById(R.id.skip_intro);
        skip.setText(localized.getString(R.string.playback_skip_intro));
        skip.setOnClickListener(v -> skipIntro());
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
        tv = getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK);
        if (tv) findViewById(R.id.loading_back).setVisibility(View.GONE);
        else icon(row, R.string.playback_back, R.drawable.playback_back, this::finish);
        previous = icon(row, R.string.playback_previous, R.drawable.playback_previous,
            () -> complete(false, false, episodeIndex - 1));
        previous.setVisibility(View.GONE);
        previousChapter = icon(row, R.string.playback_previous_chapter, R.drawable.playback_previous_chapter, () -> {
            int index = Chapters.before(chapterStarts, player.getCurrentPosition());
            if (index >= 0) seekToChapter(chapterStarts[index]);
        });
        previousChapter.setVisibility(View.GONE);
        toggle = icon(row, R.string.playback_pause, R.drawable.playback_pause, this::togglePlay);
        nextChapter = icon(row, R.string.playback_next_chapter, R.drawable.playback_next_chapter, () -> {
            int index = Chapters.after(chapterStarts, player.getCurrentPosition());
            if (index >= 0) seekToChapter(chapterStarts[index]);
        });
        nextChapter.setVisibility(View.GONE);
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
        // The remote opens the list with Up on the timeline.
        if (!tv) {
            chapterList = icon(row, R.string.playback_chapters, R.drawable.playback_chapters, this::chooseChapter);
            chapterList.setVisibility(View.GONE);
        }
        icon(row, R.string.playback_speed, R.drawable.playback_speed, () -> menus.speed());
        icon(row, R.string.playback_more, R.drawable.playback_more, () -> menus.more(tone, overlay.open(), this::toggleStats));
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
        // Twelve buttons must fit a small phone too.
        if (row.getChildCount() > 0)
            params.setMarginStart(dp(getResources().getConfiguration().screenWidthDp < 860 ? 2 : 10));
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

    private void showChapters() {
        var list = chapters.list;
        if (list == shownChapters) return;
        shownChapters = list;
        // One chapter is the whole film.
        int count = list.size() < 2 ? 0 : list.size();
        chapterStarts = new long[count];
        chapterNames = new String[count];
        for (int i = 0; i < count; i++) {
            chapterStarts[i] = list.get(i).start;
            String name = list.get(i).name;
            chapterNames[i] = Chapters.named(name) ? name : localized.getString(R.string.playback_chapter, i + 1);
        }
        timeline.setChapters(chapterStarts, chapterNames);
        previousChapter.setVisibility(count > 0 ? View.VISIBLE : View.GONE);
        nextChapter.setVisibility(count > 0 ? View.VISIBLE : View.GONE);
        if (chapterList != null) chapterList.setVisibility(count > 0 ? View.VISIBLE : View.GONE);
    }

    private void chooseChapter() {
        if (chapterStarts.length == 0) return;
        cancelPreview();
        menus.chapters(chapterNames, chapterStarts, Chapters.at(chapterStarts, player.getCurrentPosition()),
            index -> seekToChapter(chapterStarts[index]));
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
        next.setVisibility(hasNext() ? View.VISIBLE : View.GONE);
        previous.setVisibility(episodes != null && episodeIndex > 0 && data.getBoolean("previous") ? View.VISIBLE : View.GONE);
    }

    private boolean hasNext() { return episodes != null && autoNext && episodeIndex + 1 < episodes.length; }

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
        ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
        ((ActivityManager)getSystemService(ACTIVITY_SERVICE)).getMemoryInfo(memory);
        long heap = Runtime.getRuntime().maxMemory();
        load = new StreamLoadControl(heap, StreamLoadControl.roomy(memory.totalMem, heap), local, getIntent().getLongExtra("fileBytes", 0));
        OkHttpClient media = client.newBuilder()
            .connectTimeout(local ? 3 : 8, TimeUnit.SECONDS)
            .readTimeout(local ? 12 : 18, TimeUnit.SECONDS).build();
        OkHttpDataSource.Factory http = new OkHttpDataSource.Factory(media);
        String auth = auth(stream);
        if (auth != null) {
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
            localized.getResources().getConfiguration().locale.toLanguageTag(),
            getIntent().getStringExtra("trackLanguage"));
        connectEpisodes();
        video.setPlayer(player);
        tone = new ToneMapper(localized, player, video, stats);
        updateToggle(autoplay);
        player.addListener(this);
        chapters = new Chapters(localized.getResources().getConfiguration().locale.getISO3Language());
        var source = new DefaultMediaSourceFactory(http, VideoCueExtractor.factory(chapters)).setLoadErrorHandlingPolicy(new StreamRetryPolicy(torrent::alive))
            .createMediaSource(MediaItem.fromUri(stream.toString()));
        player.setMediaSource(new AdaptiveBufferSource(source, load), position);
        if (keptSpeed != null) player.setPlaybackParameters(keptSpeed);
        if (keptTracks != null) {
            player.setTrackSelectionParameters(keptTracks);
            menus.keepTracks();
        } else {
            menus.prepareTracks();
        }
        player.setPlayWhenReady(autoplay);
        rendered = false;
        stalledSince = 0;
        journal.begin("start", SystemClock.elapsedRealtime(), position);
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
        journal.end(SystemClock.elapsedRealtime());
        keptSpeed = player.getPlaybackParameters();
        // Closed before the tracks were known: choose them next time.
        keptTracks = menus.tracksChosen() ? player.getTrackSelectionParameters() : null;
        handler.removeCallbacksAndMessages(null);
        cancelPreview();
        if (seekOnly) hide.run();
        endSeek();
        torrent.close();
        menus.dismiss();
        creditsCard = skipOffered = false;
        hideSkip();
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
        if (exitHint != null) exitHint.cancel();
        snapshot();
        Intent result = new Intent();
        if (selected >= 0) result.putExtra("episodeIndex", selected).putExtra("episodeName", episodes[selected]);
        setResult(RESULT_OK, result.putExtra("position", position).putExtra("duration", duration)
            .putExtra("started", started).putExtra("ended", ended).putExtra("error", error)
            .putExtra("errorName", errorName)
            .putExtra("journal", journal.text(SystemClock.elapsedRealtime())));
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
        if (state == Player.STATE_BUFFERING && !journal.waiting() && player.getPlayWhenReady())
            journal.begin("stall", SystemClock.elapsedRealtime(), player.getCurrentPosition());
        if (state == Player.STATE_BUFFERING && !loadingShown) showBuffering();
        if (state == Player.STATE_READY) {
            journal.end(SystemClock.elapsedRealtime());
            errorName = null;
            endSeek();
            revealVideo();
        }
        // The film ran out while the viewer was still choosing where to go.
        if (state == Player.STATE_ENDED && preview >= 0 && preview != seekOrigin) {
            commitPreview.run();
            return;
        }
        if (state == Player.STATE_ENDED && !countdown && !isFinishing()) {
            if (!hasNext() || creditsDismissed || isChangingConfigurations()) complete(true, false);
            else if (creditsCard) complete(true, false, episodeIndex + 1);
            else {
                countdown = true;
                offerNext(false, () -> complete(true, false));
            }
        }
    }

    private void offerNext(boolean credits, Runnable cancel) {
        menus.nextEpisode(episodes[episodeIndex + 1],
            names != null && names.length > episodeIndex + 1 ? names[episodeIndex + 1] : "", credits,
            () -> complete(true, false, episodeIndex + 1), cancel);
    }

    /** Where the credits start: the chapter, or a guess. A chapter far from the end is something else. */
    static long creditsAt(long chapter, long duration) {
        long start = chapter > 0 && chapter >= duration - 300_000 ? Math.min(chapter, duration - 10_000) : duration - 75_000;
        return Math.max(duration / 2, start);
    }

    /** Once per opening. The controls hide the button, and only OK and Back belong to it. */
    private void offerSkip() {
        long end = chapters.introEnd(position);
        if (end < 0) {
            skipOffered = false;
            hideSkip();
        } else if (!skipOffered && end - position > 5000 && player.isPlaying()
                && !visible() && preview < 0 && !scrubbing && hasWindowFocus()) {
            skipOffered = true;
            placeSkip();
            skip.setVisibility(View.VISIBLE);
            handler.postDelayed(skipTimeout, 10000);
        }
    }

    /** Beside the statistics, not over them. */
    private void placeSkip() {
        skip.setTranslationX(overlay.open() ? -findViewById(R.id.diagnostics).getLayoutParams().width : 0);
    }

    private final Runnable skipTimeout = this::hideSkip;

    private void hideSkip() {
        handler.removeCallbacks(skipTimeout);
        skip.setVisibility(View.GONE);
    }

    private void skipIntro() {
        hideSkip();
        long end = player == null ? -1 : chapters.introEnd(player.getCurrentPosition());
        if (end >= 0) seekToChapter(end);
    }

    private void offerDuringCredits() {
        if (duration <= 0 || !hasNext() || creditsCard) return;
        if (position < creditsAt(chapters.credits(), duration)) {
            creditsDismissed = false;
            return;
        }
        // Too late for a card: the end of the file starts its own countdown.
        if (creditsDismissed || duration - position < 5000 || !player.isPlaying()
                || visible() || preview >= 0 || scrubbing || !hasWindowFocus()) return;
        creditsCard = true;
        offerNext(true, () -> {
            creditsCard = false;
            creditsDismissed = true;
        });
    }
    @Override public void onPositionDiscontinuity(Player.PositionInfo before, Player.PositionInfo after, int reason) {
        if (reason == Player.DISCONTINUITY_REASON_SEEK) {
            stalledSince = 0;
            boolean waiting = player.getPlaybackState() != Player.STATE_READY;
            load.seeking(waiting);
            if (waiting) journal.begin("seek", SystemClock.elapsedRealtime(), after.positionMs);
            seekStatus.setVisibility(View.GONE);
            if (waiting) showBuffering();
        }
    }

    private void showBuffering() {
        handler.removeCallbacks(seekProgress);
        handler.postDelayed(seekProgress, 300);
    }

    @Override public void onTracksChanged(Tracks tracks) {
        // Without a playable video track no first frame would ever close the loading screen.
        if (!tracks.isEmpty() && !tracks.isTypeSelected(C.TRACK_TYPE_VIDEO)) {
            complete(false, true);
            return;
        }
        menus.chooseTracks();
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
        // Header, index and resume point may each wait for a large piece of a slow torrent.
        return now - stalledSince >= (torrent.alive() ? 300000 : 60000);
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            load.sample(player.getDuration(), stats.readBitsPerSecond(), stats.rangeFirstByteMs());
            journal.sample(stats.readBitsPerSecond() / 1e6, torrent.downloadMbps(), torrent.aheadBytes());
            if (stalled()) {
                complete(false, true);
                return;
            }
            snapshot();
            if (started) {
                if (player.getPlayWhenReady() || overlay.open())
                    torrent.refresh(overlay.open() || player.getPlaybackState() == Player.STATE_BUFFERING ? 2000 : 6000);
                stats.sample(torrent.downloadMbps());
                load.preventStall(stats.forecast.boosted());
                offerDuringCredits();
                offerSkip();
            }
            if (started && receiver != null) {
                Bundle data = new Bundle();
                data.putLong("position", position);
                data.putLong("duration", duration);
                data.putBoolean("menuOpened", menuOpened);
                data.putBoolean("playing", player.isPlaying());
                // The rest of this file is here: the next episode may use the network.
                data.putBoolean("prepareNext", creditsCard && player.getBufferedPosition() >= duration - 250);
                receiver.send(0, data);
            }
            if (visible() && !scrubbing) {
                timeline.setEnabled(player.isCurrentMediaItemSeekable());
                timeline.setDuration(duration > 0 ? duration : C.TIME_UNSET);
                timeline.setBufferedPosition(player.getBufferedPosition());
                showChapters();
                // Dim in the last chapter. Hiding or disabling it would lose the focus.
                nextChapter.setAlpha(Chapters.after(chapterStarts, position) < 0 ? .35f : 1);
                displayPosition(preview >= 0 ? preview : position);
                showBadges();
            }
            if (loadingShown) {
                torrent.refresh(2000);
                // Until TorrServer answers here, keep what the web screen has shown.
                String summary = torrent.summary();
                if (!summary.isEmpty()) ((TextView)findViewById(R.id.loading_peers)).setText(summary);
                LoadingBar bar = findViewById(R.id.loading_progress);
                long buffered = player.getTotalBufferedDuration();
                if (buffered > 0) {
                    int percent = (int)Math.min(99, buffered * 100 / (load.startMs() * player.getPlaybackParameters().speed));
                    bar.setPercent(percent);
                    ((TextView)findViewById(R.id.loading_label)).setText(localized.getString(R.string.chart_buffering) + " · " + percent + "%");
                } else {
                    bar.setPercent(-1);
                    ((TextView)findViewById(R.id.loading_label)).setText(localized.getString(
                        torrent.searching() ? R.string.playback_peers : R.string.playback_wait));
                }
            }
            overlay.update(stats, torrent, tone.status());
            // Stay on second boundaries: a skipped second breaks the forecast and the chart.
            handler.postDelayed(this, started ? 1000 - SystemClock.elapsedRealtime() % 1000 : 250);
        }
    };

    private void endSeek() {
        load.seeking(false);
        handler.removeCallbacks(seekProgress);
        seekStatus.setVisibility(View.GONE);
    }

    private final Runnable seekProgress = new Runnable() {
        @Override public void run() {
            if (player == null) return;
            if (player.getPlaybackState() != Player.STATE_BUFFERING) {
                seekStatus.setVisibility(View.GONE);
                return;
            }
            torrent.refresh(2000);
            if (preview < 0 && !scrubbing && !overlay.open()) {
                long buffered = player.getTotalBufferedDuration();
                int pct = (int)Math.min(99, buffered * 100 / (load.startMs() * player.getPlaybackParameters().speed));
                String summary = torrent.summary();
                seekStatus.setText(PlayerTimeBar.time(player.getCurrentPosition()) + "   ·   " +
                    localized.getString(R.string.playback_wait) + (buffered > 0 ? " " + pct + "%" : "") +
                    (summary.isEmpty() ? "" : "\n" + summary));
                seekStatus.setVisibility(View.VISIBLE);
            } else seekStatus.setVisibility(View.GONE);
            handler.postDelayed(this, 200);
        }
    };

    private void step(boolean forward, int repeats, boolean tap) {
        if (!player.isCurrentMediaItemSeekable() || player.getDuration() <= 0) {
            if (!tap) showPanel();
            return;
        }
        if (!tap && !visible()) seekOnly = true;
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
        if (tap) handler.postDelayed(commitPreview, TAP_SEEK_DELAY_MS);
    }

    private void cancelPreview() {
        handler.removeCallbacks(commitPreview);
        preview = -1;
    }

    private void dropPreview() {
        cancelPreview();
        displayPosition(player.getCurrentPosition());
        afterPreview();
    }

    private void afterPreview() {
        if (seekOnly) hide.run(); else showPanel();
    }

    private final Runnable commitPreview = () -> {
        long target = preview;
        cancelPreview();
        if (player == null || target < 0) return;
        if (target != seekOrigin) seek(target);
        else displayPosition(player.getCurrentPosition());
        afterPreview();
    };

    long rangeFirstByteMs() { return stats.rangeFirstByteMs(); }

    // Land on a nearby keyframe instead of decoding up to the exact frame.
    static long seekSlackUs(long distanceMs) {
        return Math.min(3000, Math.abs(distanceMs) / 4) * 1000;
    }

    void seek(long ms) {
        if (!player.isCurrentMediaItemSeekable()) return;
        long slack = seekSlackUs(ms - player.getCurrentPosition());
        seek(ms, new SeekParameters(slack, slack));
    }

    /** The keyframe before it: never lose the first seconds of a chapter. */
    private void seekToChapter(long ms) {
        if (player.isCurrentMediaItemSeekable())
            seek(ms, new SeekParameters(seekSlackUs(ms - player.getCurrentPosition()), 0));
    }

    private void seek(long ms, SeekParameters parameters) {
        player.setSeekParameters(parameters);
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
        panelShown = seekOnly = false;
        overlay.setCovered(false);
        fade(panel, false, () -> { if (!panelShown) panel.setVisibility(View.GONE); });
        timeline.setFocusable(false);
        previousAction = null;
    };

    private void showPanel() {
        if (loadingShown) return;
        boolean opening = !visible();
        panelShown = true;
        hideSkip();
        overlay.setCovered(true);
        if (panel.getVisibility() != View.VISIBLE) {
            panel.setAlpha(0);
            panel.setTranslationY(dp(12));
            panel.setVisibility(View.VISIBLE);
        }
        if (hasWindowFocus() && (opening || panel.getAlpha() < 1)) fade(panel, true, null);
        if (opening) {
            // Not on hiding: the controls would flash during the fade.
            ViewGroup parts = (ViewGroup)panel;
            for (int i = 0; i < parts.getChildCount(); i++) {
                View part = parts.getChildAt(i);
                if (part != timeline) part.setVisibility(seekOnly ? View.GONE : View.VISIBLE);
            }
            if (seekOnly) timeline.setFocusable(true);
            if (!panel.isInTouchMode()) (seekOnly ? timeline : toggle).requestFocus();
        }
        handler.removeCallbacks(hide);
        if (player != null && player.getPlayWhenReady() && preview < 0 && !scrubbing && hasWindowFocus())
            handler.postDelayed(hide, 4000);
    }

    private void togglePlay() {
        player.setPlayWhenReady(!player.getPlayWhenReady());
        showPanel();
    }

    private void toggleStats() {
        overlay.setOpen(!overlay.open());
        placeSkip();
        if (overlay.open()) {
            hide.run();
            torrent.refresh(2000);
            overlay.update(stats, torrent, tone.status());
        }
    }

    @Override public void onBackPressed() {
        if (preview >= 0) dropPreview();
        else if (visible()) hide.run();
        else if (skip.isShown()) hideSkip();
        else if (overlay.open()) overlay.setOpen(false);
        else if (tv && !loadingShown && SystemClock.elapsedRealtime() - backAt > EXIT_MS) {
            backAt = SystemClock.elapsedRealtime();
            exitHint = Toast.makeText(this, localized.getString(R.string.playback_exit), Toast.LENGTH_SHORT);
            exitHint.show();
        } else finish();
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
                if (first && !seekOnly) {
                    showPanel();
                    if (key == KeyEvent.KEYCODE_DPAD_UP) {
                        if (!timeline.hasFocus() && player.isCurrentMediaItemSeekable()) {
                            previousAction = panel.findFocus();
                            timeline.setFocusable(true);
                            timeline.requestFocus();
                        } else if (timeline.hasFocus()) chooseChapter();
                    } else if (timeline.hasFocus() || !panel.hasFocus()) {
                        (previousAction != null ? previousAction : toggle).requestFocus();
                        timeline.setFocusable(false);
                        previousAction = null;
                    }
                }
                return true;
            case KeyEvent.KEYCODE_DPAD_LEFT:
            case KeyEvent.KEYCODE_DPAD_RIGHT:
                if (visible() && !seekOnly && !timeline.hasFocus()) {
                    if (down) showPanel();
                    break;
                }
                // On the timeline and over the bare video use our preview, not DefaultTimeBar's own key handling.
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
            case KeyEvent.KEYCODE_MEDIA_REWIND:
                if (down) {
                    step(key == KeyEvent.KEYCODE_DPAD_RIGHT || key == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD,
                        event.getRepeatCount(), false);
                } else if (preview >= 0) {
                    if (event.isCanceled()) dropPreview();
                    else handler.postDelayed(commitPreview, SEEK_DELAY_MS);
                }
                return true;
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_DPAD_CENTER:
                if (first && skip.isShown()) {
                    skipIntro();
                    return true;
                }
                // The press that opened the controls must not reach the focused Pause button.
                if (openedByOk && !first) {
                    if (!down) openedByOk = false;
                    return true;
                }
                openedByOk = false;
                if (visible() && !timeline.hasFocus() && panel.hasFocus()) break;
                if (first) {
                    if (preview >= 0) commitPreview.run();
                    else if (!visible()) {
                        openedByOk = true;
                        showPanel();
                    } else togglePlay();
                }
                return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_SPACE:
                if (first) togglePlay();
                return true;
            case KeyEvent.KEYCODE_INFO:
                if (first) toggleStats();
                return true;
        }
        return super.dispatchKeyEvent(event);
    }
}
