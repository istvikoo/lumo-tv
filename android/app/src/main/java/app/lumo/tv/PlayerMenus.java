package app.lumo.tv;

import android.content.Context;
import android.app.Dialog;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.content.SharedPreferences;
import android.text.SpannableString;
import android.text.TextUtils;
import android.text.style.TextAppearanceSpan;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.CheckedTextView;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.exoplayer.ExoPlayer;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.TreeSet;

final class PlayerMenus {
    private static final float[] SPEEDS = {0.5f, 0.75f, 1f, 1.1f, 1.25f, 1.5f, 1.75f, 2f};
    private static final String[] SPEED_LABELS = {"0.5×", "0.75×", "1×", "1.1×", "1.25×", "1.5×", "1.75×", "2×"};

    private final Context activity;
    private final ExoPlayer player;
    private final SharedPreferences preferences;
    private final String audioKey;
    private final Locale locale;
    private boolean restoredAudio;
    private static final int COUNTDOWN_MS = 10000;
    private static final int PANEL = 0xf20f1115;
    private static final int ACCENT = 0xffffb400;
    private static final int TEXT = 0xfff5f6f7;
    private static final int DARK_TEXT = 0xff17130a;
    private static final int[] FOCUSED = {android.R.attr.state_focused};
    private static final int[] PRESSED = {android.R.attr.state_pressed};
    private static final int[] CHECKED = {android.R.attr.state_checked};
    private static final int[] DEFAULT = {};
    private static final int[] DISABLED = {-android.R.attr.state_enabled};
    private static final ColorStateList DETAIL = new ColorStateList(new int[][] {FOCUSED, PRESSED, DEFAULT},
            new int[] {0xff4d3a05, 0xff4d3a05, 0xff9aa1b1});

    private Dialog active;
    private SeasonMenu seasonMenu;

    void dismiss() {
        if (active != null) active.dismiss();
        active = null;
    }

    PlayerMenus(Context activity, ExoPlayer player, int series, String locale) {
        this.activity = activity;
        this.player = player;
        this.preferences = activity.getSharedPreferences("player_audio", Context.MODE_PRIVATE);
        this.audioKey = series > 0 ? "series_" + series : null;
        this.locale = Locale.forLanguageTag(locale == null ? "uk" : locale);
    }

    private static final class Track {
        final Tracks.Group group;
        final int index;
        final Format format;

        Track(Tracks.Group group, int index) {
            this.group = group;
            this.index = index;
            this.format = group.getTrackFormat(index);
        }

        String language() {
            String language = format.language;
            return language == null || language.equals("und") ? "" : language;
        }

        String label() {
            return format.label == null ? "" : format.label;
        }
    }

    private List<Track> tracks(int type) { return tracks(type, true); }

    private List<Track> tracks(int type, boolean supported) {
        List<Track> tracks = new ArrayList<>();
        for (Tracks.Group group : player.getCurrentTracks().getGroups()) {
            if (group.getType() != type) continue;
            for (int i = 0; i < group.length; i++) {
                if (group.isTrackSupported(i) == supported) tracks.add(new Track(group, i));
            }
        }
        return tracks;
    }

    private CharSequence trackName(Track track, int number, boolean supported) {
        List<String> parts = new ArrayList<>();
        if (!track.language().isEmpty()) {
            String language = Locale.forLanguageTag(track.language()).getDisplayName(locale);
            if (!language.isEmpty()) parts.add(language.substring(0, 1).toUpperCase(locale) + language.substring(1));
        }
        if (!track.label().isEmpty()) parts.add(track.label());
        if (parts.isEmpty()) parts.add("#" + number);
        String title = parts.remove(0);
        String mime = track.format.sampleMimeType;
        if (mime != null && mime.startsWith("audio/")) {
            String channels = channelName(track.format.channelCount);
            parts.add(codecName(track.format) + (channels.isEmpty() ? "" : " " + channels));
        }
        if (!supported) parts.add(activity.getString(R.string.player_menu_unsupported));
        return twoLines(title, TextUtils.join(" · ", parts));
    }

    private static String codecName(Format format) {
        switch (format.sampleMimeType) {
            case MimeTypes.AUDIO_AC3: return "Dolby Digital";
            case MimeTypes.AUDIO_E_AC3: return "Dolby Digital+";
            case MimeTypes.AUDIO_E_AC3_JOC: return "Dolby Atmos";
            case MimeTypes.AUDIO_TRUEHD: return "Dolby TrueHD";
            default: return PlayerStats.codec(format).toUpperCase(Locale.ROOT);
        }
    }

    private String channelName(int channels) {
        switch (channels) {
            case Format.NO_VALUE: case 0: return "";
            case 1: return "1.0";
            case 2: return "2.0";
            case 6: return "5.1";
            case 8: return "7.1";
            default: return activity.getString(R.string.player_menu_channels, channels);
        }
    }

    private CharSequence twoLines(String title, String detail) {
        if (detail.isEmpty()) return title;
        SpannableString text = new SpannableString(title + "\n" + detail);
        int size = Math.round(13 * activity.getResources().getDisplayMetrics().scaledDensity);
        text.setSpan(new TextAppearanceSpan(null, Typeface.NORMAL, size, DETAIL, null),
            title.length() + 1, text.length(), 0);
        return text;
    }

    /** A sheet at the right edge leaves the video in view. */
    private void sheet(Dialog dialog) {
        Window window = dialog.getWindow();
        if (window == null) return;
        sideWindow(window, PANEL);
        window.setGravity(Gravity.END);
        int width = Math.min(400, activity.getResources().getConfiguration().screenWidthDp - 56);
        window.setLayout(dp(width), ViewGroup.LayoutParams.MATCH_PARENT);
    }

    private static void sideWindow(Window window, int color) {
        window.setBackgroundDrawable(new ColorDrawable(color));
        window.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        window.setWindowAnimations(R.style.PlayerSheet);
        window.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION);
    }

    /** Less frequent actions. */
    void more(ToneMapper tone, Runnable statistics) {
        float speed = player.getPlaybackParameters().speed;
        String current = "";
        for (int i = 0; i < SPEEDS.length; i++) if (Math.abs(speed - SPEEDS[i]) < 0.001f) current = SPEED_LABELS[i];
        showMenu(R.string.playback_more, new CharSequence[]{
            twoLines(activity.getString(R.string.playback_speed), current),
            twoLines(activity.getString(R.string.tone_title), tone.modeName()),
            activity.getString(R.string.playback_info)}, -1, index -> {
                if (index == 0) speed();
                else if (index == 1) tone.menu(this);
                else statistics.run();
            });
    }

    void audio() { showTracks(C.TRACK_TYPE_AUDIO, R.string.player_menu_audio); }
    void subtitles() { showTracks(C.TRACK_TYPE_TEXT, R.string.player_menu_subtitles); }

    private int dp(int value) {
        return Math.round(value * activity.getResources().getDisplayMetrics().density);
    }

    private GradientDrawable rounded(int color, int radius) {
        GradientDrawable background = new GradientDrawable();
        background.setColor(color);
        background.setCornerRadius(dp(radius));
        return background;
    }

    private void styleChoice(TextView row) {
        StateListDrawable background = new StateListDrawable();
        background.addState(FOCUSED, rounded(ACCENT, 10));
        background.addState(PRESSED, rounded(ACCENT, 10));
        background.addState(CHECKED, rounded(0xff30343b, 10));
        background.addState(DEFAULT, rounded(Color.TRANSPARENT, 10));
        row.setBackground(background);
        row.setTextColor(new ColorStateList(new int[][] {DISABLED, FOCUSED, PRESSED, CHECKED, DEFAULT},
                new int[] {0xff9aa1b1, DARK_TEXT, DARK_TEXT, ACCENT, TEXT}));
        row.setPadding(dp(16), dp(8), dp(16), dp(8));
        row.setTextSize(16);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setFocusable(true);
        row.setClickable(true);
    }

    interface Choice {
        void select(int index);
    }

    void episodes(String[] labels, int current, Choice choice) {
        showMenu(R.string.playback_episodes, labels, current, choice);
    }

    void seasons(String[] labels, int[] seasons, int current, boolean searching, Choice choice) {
        dismiss();
        seasonMenu = new SeasonMenu(choice);
        seasonMenu.update(labels, seasons, current, searching);
        seasonMenu.show();
    }

    void updateSeasons(String[] labels, int[] seasons, int current, boolean searching) {
        if (seasonMenu != null && active == seasonMenu.dialog) {
            seasonMenu.update(labels, seasons, current, searching);
        }
    }

    private final class SeasonMenu {
        final Dialog dialog = new Dialog(activity, android.R.style.Theme_Material_Dialog_NoActionBar);
        final LinearLayout panel = new LinearLayout(activity);
        final LinearLayout tabs = new LinearLayout(activity);
        final LinearLayout rows = new LinearLayout(activity);
        final HorizontalScrollView tabScroll = new HorizontalScrollView(activity);
        final ScrollView scroll = new ScrollView(activity);
        final TextView status = new TextView(activity);
        final Choice choice;
        String[] labels = new String[0];
        int[] numbers = new int[0];
        int current = -1;
        int selectedSeason = Integer.MIN_VALUE;

        SeasonMenu(Choice choice) {
            this.choice = choice;
            dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
            dialog.setCanceledOnTouchOutside(true);
            panel.setOrientation(LinearLayout.VERTICAL);
            panel.setPadding(dp(16), dp(16), dp(16), dp(12));

            TextView heading = new TextView(activity);
            heading.setText(R.string.playback_episodes);
            heading.setTextColor(TEXT);
            heading.setTextSize(22);
            heading.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
            heading.setPadding(dp(12), dp(4), dp(12), dp(8));
            panel.addView(heading);

            tabScroll.setHorizontalScrollBarEnabled(false);
            tabScroll.setFocusable(false);
            tabs.setOrientation(LinearLayout.HORIZONTAL);
            tabScroll.addView(tabs);
            panel.addView(tabScroll);

            status.setText(R.string.playback_season_searching);
            status.setTextSize(14);
            status.setTextColor(0xffaeb2bb);
            status.setPadding(dp(12), dp(6), dp(12), dp(6));
            panel.addView(status);

            rows.setOrientation(LinearLayout.VERTICAL);
            scroll.setFocusable(false);
            scroll.addView(rows);
            panel.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

            dialog.setContentView(panel);
            dialog.setOnDismissListener(ignored -> {
                if (active == dialog) active = null;
                if (seasonMenu == this) seasonMenu = null;
            });
        }

        void update(String[] labels, int[] numbers, int current, boolean searching) {
            status.setVisibility(searching ? View.VISIBLE : View.GONE);
            if (Arrays.equals(this.labels, labels) && Arrays.equals(this.numbers, numbers)
                    && this.current == current && rows.getChildCount() > 0) return;

            View focused = dialog.getCurrentFocus();
            Integer focusedSeason = focused != null && focused.getParent() == tabs
                    ? (Integer) focused.getTag() : null;
            Integer focusedIndex = focused != null && focused.getParent() == rows && focused.getTag() != null
                    ? (Integer) focused.getTag() : null;
            String focusedLabel = focusedIndex == null ? null : this.labels[focusedIndex];
            int scrollY = scroll.getScrollY();
            this.labels = labels.clone();
            this.numbers = numbers.clone();
            this.current = current;
            TreeSet<Integer> available = new TreeSet<>();
            for (int number : numbers) available.add(number);
            if (!available.contains(selectedSeason)) {
                selectedSeason = current >= 0 && current < numbers.length ? numbers[current]
                        : available.isEmpty() ? Integer.MIN_VALUE : available.first();
            }
            renderTabs(available);
            View preferred = renderRows(focusedLabel);
            View target = preferred;
            if (focusedSeason != null) {
                View tab = tabs.findViewWithTag(focusedSeason);
                if (tab != null) target = tab;
            }
            if (dialog.isShowing()) restoreFocus(target, scrollY);
        }

        private void renderTabs(TreeSet<Integer> available) {
            tabs.removeAllViews();
            for (int number : available) {
                CheckedTextView tab = new CheckedTextView(activity);
                tab.setId(View.generateViewId());
                tab.setTag(number);
                tab.setText(number == 0 ? activity.getString(R.string.playback_specials)
                        : activity.getString(R.string.playback_season, number));
                tab.setChecked(number == selectedSeason);
                styleChoice(tab);
                tab.setGravity(Gravity.CENTER);
                LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT, dp(48));
                params.rightMargin = dp(4);
                tabs.addView(tab, params);
                tab.setOnClickListener(v -> {
                    if (selectedSeason == number) return;
                    selectedSeason = number;
                    for (int i = 0; i < tabs.getChildCount(); i++) {
                        CheckedTextView item = (CheckedTextView) tabs.getChildAt(i);
                        item.setChecked((Integer) item.getTag() == number);
                    }
                    renderRows(null);
                    scroll.scrollTo(0, 0);
                });
            }
        }

        private View renderRows(String preferredLabel) {
            rows.removeAllViews();
            View preferred = null;
            View currentRow = null;
            View first = null;
            int rowHeight = dp(58);
            View activeTab = tabs.findViewWithTag(selectedSeason);
            for (int i = 0; i < labels.length; i++) {
                if (numbers[i] != selectedSeason) continue;
                CheckedTextView row = new CheckedTextView(activity);
                row.setId(View.generateViewId());
                row.setTag(i);
                row.setText(labels[i]);
                row.setMaxLines(2);
                row.setEllipsize(TextUtils.TruncateAt.END);
                row.setChecked(i == current);
                StateListDrawable mark = new StateListDrawable();
                mark.addState(CHECKED, activity.getDrawable(R.drawable.player_menu_check).mutate());
                mark.addState(DEFAULT, new ColorDrawable(Color.TRANSPARENT));
                row.setCheckMarkDrawable(mark);
                row.setCheckMarkTintList(new ColorStateList(new int[][] {FOCUSED, PRESSED, DEFAULT},
                        new int[] {DARK_TEXT, DARK_TEXT, ACCENT}));
                styleChoice(row);
                rows.addView(row, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, rowHeight));
                int index = i;
                row.setOnClickListener(v -> {
                    choice.select(index);
                    dialog.dismiss();
                });
                if (first == null) first = row;
                if (i == current) currentRow = row;
                if (labels[i].equals(preferredLabel)) preferred = row;
            }
            if (first == null) {
                TextView empty = new TextView(activity);
                empty.setText(R.string.playback_no_episodes);
                empty.setTextColor(0xffaeb2bb);
                empty.setTextSize(16);
                empty.setPadding(dp(12), dp(8), dp(12), dp(16));
                rows.addView(empty, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, rowHeight));
            } else {
                if (activeTab != null) first.setNextFocusUpId(activeTab.getId());
            }
            View target = preferred != null ? preferred : currentRow != null ? currentRow : first != null ? first : activeTab;
            View down = currentRow != null ? currentRow : first;
            for (int i = 0; i < tabs.getChildCount(); i++) {
                tabs.getChildAt(i).setNextFocusDownId(down == null ? View.NO_ID : down.getId());
            }
            return target;
        }

        void show() {
            active = dialog;
            sheet(dialog);
            dialog.show();
            View target = rows.findViewWithTag(current);
            if (target == null) target = rows.getChildAt(0).isFocusable() ? rows.getChildAt(0) : tabs.findViewWithTag(selectedSeason);
            restoreFocus(target, -1);
        }

        private void restoreFocus(View target, int scrollY) {
            View tab = tabs.findViewWithTag(selectedSeason);
            panel.post(() -> {
                if (active != dialog || target == null || target.getParent() == null) return;
                if (tab != null && tab.getParent() == tabs) {
                    tabScroll.scrollTo(Math.max(0, tab.getLeft() - (tabScroll.getWidth() - tab.getWidth()) / 2), 0);
                }
                if (!target.isInTouchMode()) target.requestFocus();
                else if (scrollY >= 0) scroll.scrollTo(0, scrollY);
                else if (target.getParent() == rows) scroll.scrollTo(0, target.getTop());
            });
        }
    }

    /** "S01E02" → "Season 1, episode 2". Other names stay as they are. */
    private String episodeLine(String label) {
        var parts = java.util.regex.Pattern.compile("S(\\d+)E(\\d+)").matcher(label);
        return !parts.matches() ? label : activity.getString(R.string.playback_episode_line,
            Integer.parseInt(parts.group(1)), Integer.parseInt(parts.group(2)));
    }

    /** A card in the corner. The last frame stays in view. */
    void nextEpisode(String label, Runnable play, Runnable cancel) {
        dismiss();
        Dialog dialog = new Dialog(activity, android.R.style.Theme_Material_Dialog_NoActionBar);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.setCanceledOnTouchOutside(true);
        LinearLayout card = new LinearLayout(activity);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(20), dp(16), dp(20), dp(16));
        card.setBackground(rounded(PANEL, 16));

        TextView heading = new TextView(activity);
        heading.setTextSize(14);
        heading.setTextColor(0xffb6bdcc);
        card.addView(heading);
        TextView name = new TextView(activity);
        name.setText(episodeLine(label));
        name.setTextSize(20);
        name.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        name.setTextColor(TEXT);
        name.setMaxLines(2);
        name.setEllipsize(TextUtils.TruncateAt.END);
        card.addView(name);

        ProgressBar bar = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(COUNTDOWN_MS);
        bar.setProgressTintList(ColorStateList.valueOf(ACCENT));
        LinearLayout.LayoutParams barParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(12));
        barParams.topMargin = dp(8);
        barParams.bottomMargin = dp(10);
        card.addView(bar, barParams);

        LinearLayout buttons = new LinearLayout(activity);
        TextView watch = cardButton(buttons, activity.getString(R.string.playback_watch));
        TextView stop = cardButton(buttons, activity.getString(android.R.string.cancel));
        card.addView(buttons);
        watch.setOnClickListener(v -> {
            dialog.dismiss();
            play.run();
        });
        stop.setOnClickListener(v -> dialog.cancel());
        dialog.setOnCancelListener(ignored -> cancel.run());

        long deadline = android.os.SystemClock.elapsedRealtime() + COUNTDOWN_MS;
        heading.post(new Runnable() {
            @Override public void run() {
                if (active != dialog || !dialog.isShowing()) return;
                long remaining = deadline - android.os.SystemClock.elapsedRealtime();
                if (remaining <= 0) {
                    dialog.dismiss();
                    play.run();
                    return;
                }
                heading.setText(activity.getString(R.string.playback_next_episode, (remaining + 999) / 1000));
                // An animator would follow the system animation speed instead of the clock.
                bar.setProgress((int) (COUNTDOWN_MS - remaining));
                heading.postDelayed(this, Math.min(50, remaining));
            }
        });
        dialog.setContentView(card);
        dialog.setOnDismissListener(ignored -> {
            if (active == dialog) active = null;
        });
        active = dialog;
        Window window = dialog.getWindow();
        if (window != null) {
            sideWindow(window, Color.TRANSPARENT);
            window.setGravity(Gravity.BOTTOM | Gravity.END);
            WindowManager.LayoutParams place = window.getAttributes();
            place.x = dp(32);
            place.y = dp(32);
            window.setAttributes(place);
            int width = Math.min(340, activity.getResources().getConfiguration().screenWidthDp - 64);
            window.setLayout(dp(width), ViewGroup.LayoutParams.WRAP_CONTENT);
        }
        dialog.show();
        watch.post(() -> { if (!watch.isInTouchMode()) watch.requestFocus(); });
    }

    private TextView cardButton(LinearLayout row, String label) {
        TextView button = new TextView(activity);
        button.setText(label);
        // Same colors as a menu row, with the resting state filled.
        styleChoice(button);
        StateListDrawable background = new StateListDrawable();
        background.addState(FOCUSED, rounded(ACCENT, 10));
        background.addState(PRESSED, rounded(ACCENT, 10));
        background.addState(DEFAULT, rounded(0xff30343b, 10));
        button.setBackground(background);
        button.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, dp(44), 1);
        if (row.getChildCount() > 0) params.setMarginStart(dp(10));
        row.addView(button, params);
        return button;
    }

    void showMenu(int title, CharSequence[] labels, int checked, Choice choice) {
        showMenu(title, labels, checked, choice, labels.length);
    }

    /** Rows from `enabled` on are shown, but cannot be chosen. */
    private void showMenu(int title, CharSequence[] labels, int checked, Choice choice, int enabled) {
        dismiss();
        Dialog dialog = new Dialog(activity, android.R.style.Theme_Material_Dialog_NoActionBar);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.setCanceledOnTouchOutside(true);
        LinearLayout panel = new LinearLayout(activity);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(16), dp(16), dp(16), dp(12));

        TextView heading = new TextView(activity);
        heading.setText(title);
        heading.setTextSize(22);
        heading.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        heading.setTextColor(TEXT);
        heading.setPadding(dp(12), dp(4), dp(12), dp(12));
        panel.addView(heading);

        View selectedRow = null;
        ScrollView scroll = new ScrollView(activity);
        if (labels.length == 0) {
            TextView empty = new TextView(activity);
            empty.setText(R.string.player_menu_empty);
            empty.setTextSize(16);
            empty.setTextColor(0xffaeb2bb);
            empty.setPadding(dp(12), dp(8), dp(12), dp(16));
            panel.addView(empty);
        } else {
            LinearLayout rows = new LinearLayout(activity);
            rows.setOrientation(LinearLayout.VERTICAL);
            scroll.setVerticalScrollBarEnabled(true);
            scroll.setFocusable(false);
            scroll.addView(rows);
            int rowHeight = dp(62);
            panel.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
            for (int i = 0; i < labels.length; i++) {
                CheckedTextView row = new CheckedTextView(activity);
                row.setText(labels[i]);
                row.setMaxLines(2);
                row.setEllipsize(TextUtils.TruncateAt.END);
                row.setChecked(i == checked);
                StateListDrawable mark = new StateListDrawable();
                mark.addState(CHECKED, activity.getDrawable(R.drawable.player_menu_check).mutate());
                mark.addState(DEFAULT, new ColorDrawable(Color.TRANSPARENT));
                row.setCheckMarkDrawable(mark);
                row.setCheckMarkTintList(new ColorStateList(new int[][] {FOCUSED, PRESSED, DEFAULT},
                        new int[] {DARK_TEXT, DARK_TEXT, ACCENT}));
                styleChoice(row);
                row.setEnabled(i < enabled);
                row.setFocusable(i < enabled);
                LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, rowHeight);
                rows.addView(row, params);
                int index = i;
                row.setOnClickListener(v -> {
                    choice.select(index);
                    dialog.dismiss();
                });
                if (i < enabled && (i == checked || selectedRow == null)) selectedRow = row;
            }
        }

        dialog.setContentView(panel);
        dialog.setOnDismissListener(ignored -> {
            if (active == dialog) active = null;
        });
        active = dialog;
        View initial = selectedRow;
        sheet(dialog);
        dialog.show();
        if (initial != null) initial.post(() -> {
            if (active != dialog) return;
            if (!initial.isInTouchMode()) initial.requestFocus();
            else scroll.scrollTo(0, initial.getTop());
        });
    }

    private void showTracks(int type, int title) {
        List<Track> tracks = tracks(type);
        int supported = tracks.size();
        // Say why a track is missing instead of hiding it.
        tracks.addAll(tracks(type, false));
        boolean subtitles = type == C.TRACK_TYPE_TEXT;
        int offset = subtitles ? 1 : 0;
        CharSequence[] labels = new CharSequence[tracks.size() + offset];
        int checked = subtitles ? 0 : -1;
        if (subtitles) labels[0] = activity.getString(R.string.player_menu_off);
        for (int i = 0; i < tracks.size(); i++) {
            Track track = tracks.get(i);
            labels[i + offset] = trackName(track, i + 1, i < supported);
            if (track.group.isTrackSelected(track.index)) checked = i + offset;
        }
        showMenu(title, labels, checked, selected -> {
            Track track = selected < offset ? null : tracks.get(selected - offset);
            selectTrack(type, track);
            if (!subtitles && track != null && audioKey != null) {
                rememberAudio(tracks, selected);
            }
        }, supported + offset);
    }

    private void selectTrack(int type, Track track) {
        TrackSelectionParameters.Builder parameters = player.getTrackSelectionParameters().buildUpon()
                .clearOverridesOfType(type)
                .setTrackTypeDisabled(type, track == null);
        if (track != null) {
            parameters.setOverrideForType(new TrackSelectionOverride(track.group.getMediaTrackGroup(), track.index));
        }
        player.setTrackSelectionParameters(parameters.build());
    }

    private void rememberAudio(List<Track> tracks, int selected) {
        Track track = tracks.get(selected);
        int ordinal = 0;
        for (int i = 0; i < selected; i++) {
            if (tracks.get(i).language().equals(track.language())) ordinal++;
        }
        preferences.edit()
                .putString(audioKey + "_language", track.language())
                .putString(audioKey + "_label", track.label())
                .putInt(audioKey + "_index", ordinal)
                .apply();
        restoredAudio = true;
    }

    void restoreAudio() {
        if (restoredAudio || audioKey == null || !preferences.contains(audioKey + "_language")) return;
        List<Track> tracks = tracks(C.TRACK_TYPE_AUDIO);
        if (tracks.isEmpty()) return;
        restoredAudio = true;
        String language = preferences.getString(audioKey + "_language", "");
        String label = preferences.getString(audioKey + "_label", "");
        int ordinal = preferences.getInt(audioKey + "_index", 0);
        Track fallback = null;
        for (Track track : tracks) {
            if (!track.language().equals(language)) continue;
            if (!label.isEmpty() && track.label().equals(label)) {
                selectTrack(C.TRACK_TYPE_AUDIO, track);
                return;
            }
            if (ordinal-- == 0) fallback = track;
        }
        if (fallback != null) selectTrack(C.TRACK_TYPE_AUDIO, fallback);
    }

    void speed() {
        int checked = -1;
        float speed = player.getPlaybackParameters().speed;
        for (int i = 0; i < SPEEDS.length; i++) {
            if (Math.abs(speed - SPEEDS[i]) < 0.001f) checked = i;
        }
        showMenu(R.string.player_menu_speed, SPEED_LABELS, checked, selected -> {
            player.setPlaybackSpeed(SPEEDS[selected]);
        });
    }
}
