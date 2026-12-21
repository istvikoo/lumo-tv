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
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.CheckedTextView;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.media3.common.C;
import androidx.media3.common.Format;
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
    private static final int PANEL = 0xff191c22;
    private static final int ACCENT = 0xffffb400;
    private static final int TEXT = 0xfff5f6f7;
    private static final int DARK_TEXT = 0xff17130a;
    private static final int[] FOCUSED = {android.R.attr.state_focused};
    private static final int[] PRESSED = {android.R.attr.state_pressed};
    private static final int[] CHECKED = {android.R.attr.state_checked};
    private static final int[] DEFAULT = {};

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

    private List<Track> tracks(int type) {
        List<Track> tracks = new ArrayList<>();
        for (Tracks.Group group : player.getCurrentTracks().getGroups()) {
            if (group.getType() != type) continue;
            for (int i = 0; i < group.length; i++) {
                if (group.isTrackSupported(i)) tracks.add(new Track(group, i));
            }
        }
        return tracks;
    }

    private String trackName(Track track, int number) {
        List<String> parts = new ArrayList<>();
        if (!track.language().isEmpty()) {
            String language = Locale.forLanguageTag(track.language()).getDisplayName(locale);
            if (!language.isEmpty()) parts.add(language.substring(0, 1).toUpperCase(locale) + language.substring(1));
        }
        if (!track.label().isEmpty()) parts.add(track.label());
        String mime = track.format.sampleMimeType;
        if (mime != null && mime.startsWith("audio/")) {
            parts.add(mime.substring("audio/".length()).toUpperCase(Locale.ROOT));
        }
        if (track.format.channelCount > 0) {
            int channels = track.format.channelCount;
            String name;
            switch (channels) {
                case 1: name = "1.0"; break;
                case 2: name = "2.0"; break;
                case 6: name = "5.1"; break;
                case 8: name = "7.1"; break;
                default: name = activity.getString(R.string.player_menu_channels, channels);
            }
            parts.add(name);
        }
        return parts.isEmpty() ? "#" + number : TextUtils.join(" · ", parts);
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
        row.setTextColor(new ColorStateList(new int[][] {FOCUSED, PRESSED, CHECKED, DEFAULT},
                new int[] {DARK_TEXT, DARK_TEXT, ACCENT, TEXT}));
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
        final TextView cancel = new TextView(activity);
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
            panel.setBackground(rounded(PANEL, 22));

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
            panel.addView(scroll);

            cancel.setId(View.generateViewId());
            cancel.setText(android.R.string.cancel);
            styleChoice(cancel);
            cancel.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams cancelParams = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, dp(48));
            cancelParams.topMargin = dp(8);
            panel.addView(cancel, cancelParams);
            cancel.setOnClickListener(v -> dialog.cancel());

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
            if (focused == cancel) target = cancel;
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
                rows.getChildAt(rows.getChildCount() - 1).setNextFocusDownId(cancel.getId());
            }
            int height = dp(Math.max(100, activity.getResources().getConfiguration().screenHeightDp - 224));
            scroll.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                    Math.min(rows.getChildCount() * rowHeight, height)));
            View target = preferred != null ? preferred : currentRow != null ? currentRow : first != null ? first : cancel;
            for (int i = 0; i < tabs.getChildCount(); i++) {
                tabs.getChildAt(i).setNextFocusDownId((currentRow != null ? currentRow : first != null ? first : cancel).getId());
            }
            cancel.setNextFocusUpId(first == null ? View.NO_ID : rows.getChildAt(rows.getChildCount() - 1).getId());
            return target;
        }

        void show() {
            active = dialog;
            dialog.show();
            Window window = dialog.getWindow();
            if (window != null) {
                window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
                window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
                window.setDimAmount(.65f);
                int width = Math.min(440, activity.getResources().getConfiguration().screenWidthDp - 32);
                window.setLayout(dp(width), ViewGroup.LayoutParams.WRAP_CONTENT);
            }
            View target = rows.findViewWithTag(current);
            if (target == null) target = rows.getChildAt(0).isFocusable() ? rows.getChildAt(0) : cancel;
            restoreFocus(target, -1);
        }

        private void restoreFocus(View target, int scrollY) {
            View tab = tabs.findViewWithTag(selectedSeason);
            panel.post(() -> {
                if (active != dialog || target.getParent() == null) return;
                if (tab != null && tab.getParent() == tabs) {
                    tabScroll.scrollTo(Math.max(0, tab.getLeft() - (tabScroll.getWidth() - tab.getWidth()) / 2), 0);
                }
                if (!target.isInTouchMode()) target.requestFocus();
                else if (scrollY >= 0) scroll.scrollTo(0, scrollY);
                else if (target.getParent() == rows) scroll.scrollTo(0, target.getTop());
            });
        }
    }

    void nextEpisode(String label, Runnable play, Runnable cancel) {
        showMenu(R.string.playback_next_episode, new String[]{label}, -1, ignored -> play.run(), cancel);
    }

    private void showMenu(int title, String[] labels, int checked, Choice choice) {
        showMenu(title, labels, checked, choice, null);
    }

    private void showMenu(int title, String[] labels, int checked, Choice choice, Runnable cancelCountdown) {
        dismiss();
        Dialog dialog = new Dialog(activity, android.R.style.Theme_Material_Dialog_NoActionBar);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.setCanceledOnTouchOutside(true);
        LinearLayout panel = new LinearLayout(activity);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(16), dp(16), dp(16), dp(12));
        panel.setBackground(rounded(PANEL, 22));

        TextView heading = new TextView(activity);
        if (cancelCountdown == null) heading.setText(title);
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
            int rowHeight = dp(58);
            int maxHeight = dp(Math.max(100, activity.getResources().getConfiguration().screenHeightDp - 160));
            panel.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                    Math.min(labels.length * rowHeight, maxHeight)));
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
                LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, rowHeight);
                rows.addView(row, params);
                int index = i;
                row.setOnClickListener(v -> {
                    choice.select(index);
                    dialog.dismiss();
                });
                if (i == checked || (checked < 0 && i == 0)) selectedRow = row;
            }
        }

        TextView cancel = new TextView(activity);
        cancel.setText(android.R.string.cancel);
        styleChoice(cancel);
        cancel.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams cancelParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(48));
        cancelParams.topMargin = dp(8);
        panel.addView(cancel, cancelParams);
        cancel.setOnClickListener(v -> dialog.cancel());
        if (cancelCountdown != null) {
            dialog.setOnCancelListener(ignored -> cancelCountdown.run());
            long deadline = android.os.SystemClock.elapsedRealtime() + 10000;
            heading.post(new Runnable() {
                @Override public void run() {
                    if (active != dialog || !dialog.isShowing()) return;
                    long remaining = deadline - android.os.SystemClock.elapsedRealtime();
                    if (remaining <= 0) {
                        dialog.dismiss();
                        choice.select(0);
                        return;
                    }
                    heading.setText(activity.getString(title, (remaining + 999) / 1000));
                    heading.postDelayed(this, Math.min(1000, remaining));
                }
            });
        }
        dialog.setContentView(panel);
        dialog.setOnDismissListener(ignored -> {
            if (active == dialog) active = null;
        });
        active = dialog;
        View initial = selectedRow == null ? cancel : selectedRow;
        dialog.show();
        Window window = dialog.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            window.setDimAmount(.65f);
            int width = Math.min(440, activity.getResources().getConfiguration().screenWidthDp - 32);
            window.setLayout(dp(width), ViewGroup.LayoutParams.WRAP_CONTENT);
        }
        initial.post(() -> {
            if (active != dialog) return;
            if (!initial.isInTouchMode()) initial.requestFocus();
            else if (initial != cancel) scroll.scrollTo(0, initial.getTop());
        });
    }

    private void showTracks(int type, int title) {
        List<Track> tracks = tracks(type);
        boolean subtitles = type == C.TRACK_TYPE_TEXT;
        int offset = subtitles ? 1 : 0;
        if (tracks.isEmpty() && !subtitles) {
            showMenu(title, new String[0], -1, null);
            return;
        }
        String[] labels = new String[tracks.size() + offset];
        int checked = subtitles ? 0 : -1;
        if (subtitles) labels[0] = activity.getString(R.string.player_menu_off);
        for (int i = 0; i < tracks.size(); i++) {
            Track track = tracks.get(i);
            labels[i + offset] = trackName(track, i + 1);
            if (track.group.isTrackSelected(track.index)) checked = i + offset;
        }
        showMenu(title, labels, checked, selected -> {
            Track track = selected < offset ? null : tracks.get(selected - offset);
            selectTrack(type, track);
            if (!subtitles && track != null && audioKey != null) {
                rememberAudio(tracks, selected);
            }
        });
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
