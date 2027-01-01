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
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.ImageView;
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

@androidx.annotation.OptIn(markerClass = androidx.media3.common.util.UnstableApi.class)
final class PlayerMenus {
    private static final float[] SPEEDS = {0.5f, 0.75f, 1f, 1.1f, 1.25f, 1.5f, 1.75f, 2f};
    private static final String[] SPEED_LABELS = {"0.5×", "0.75×", "1×", "1.1×", "1.25×", "1.5×", "1.75×", "2×"};

    private final Context activity;
    private final ExoPlayer player;
    private final SharedPreferences preferences;
    private final String audioKey;
    private final Locale locale;
    private final String wanted;
    private boolean chosen;
    private static final int COUNTDOWN_MS = 10000;
    private static final int PANEL = 0xf20f1115;
    private static final int ACCENT = 0xffffb400;
    private static final int TEXT = 0xfff5f6f7;
    private static final int DARK_TEXT = 0xff17130a;
    private static final int[] FOCUSED = {android.R.attr.state_focused};
    private static final int[] PRESSED = {android.R.attr.state_pressed};
    private static final int[] SELECTED = {android.R.attr.state_selected};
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

    PlayerMenus(Context activity, ExoPlayer player, int series, String locale, String wanted) {
        this.activity = activity;
        this.player = player;
        this.preferences = activity.getSharedPreferences("player_audio", Context.MODE_PRIVATE);
        this.audioKey = series > 0 ? "series_" + series : null;
        this.locale = Locale.forLanguageTag(locale == null ? "uk" : locale);
        this.wanted = wanted == null ? "" : wanted;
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

        String spoken() { return TrackNames.language(format.language, format.label); }

        boolean forced() {
            return (format.selectionFlags & C.SELECTION_FLAG_FORCED) != 0 || TrackNames.forced(format.label);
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

    private Item trackItem(Track track, int number, boolean supported) {
        List<String> parts = new ArrayList<>();
        String flag = flag(track.language());
        // The flag already names the language, so leave the width to the track's own name.
        if (!track.language().isEmpty() && (flag.isEmpty() || track.label().isEmpty())) {
            String language = Locale.forLanguageTag(track.language()).getDisplayName(locale);
            if (!language.isEmpty()) parts.add(language.substring(0, 1).toUpperCase(locale) + language.substring(1));
        }
        if (!track.label().isEmpty()) parts.add(track.label());
        if (parts.isEmpty()) parts.add("#" + number);
        String detail = "", mime = track.format.sampleMimeType;
        // The codec says why the device cannot play the track.
        if (mime != null && mime.startsWith("audio/"))
            detail = (codecName(track.format) + " " + channelName(track.format.channelCount)).trim();
        else if (!supported) detail = activity.getString(R.string.player_menu_unsupported);
        return new Item("", (flag.isEmpty() ? "" : flag + "  ") + TextUtils.join(" · ", parts), detail, 0);
    }

    // Match native/mac/Tracks.h. Media3 and older Android use other codes for some languages:
    // "hbs-hrv", "no-nob" and "ms-ind" arrive as hrv, nob and ind, Hebrew as iw, Indonesian as in.
    private static final String[] COUNTRIES = (
        "uk UA en GB ru RU hu HU pl PL de DE fr FR es ES it IT pt PT cs CZ sk SK ro RO bg BG hr HR hrv HR "
        + "sr RS srp RS sl SI bs BA bos BA mk MK sq AL el GR tr TR nl NL da DK sv SE no NO nb NO nob NO "
        + "nn NO nno NO fi FI is IS et EE lv LV lt LT be BY ka GE hy AM az AZ kk KZ uz UZ he IL iw IL "
        + "ar SA arb SA fa IR hi IN ta IN te IN ml IN kn IN bn BD ja JP ko KR zh CN cmn CN vi VN th TH "
        + "id ID in ID ind ID ms MY fil PH").split(" ");

    /** A region in the tag wins over the usual country of the language. */
    static String flag(String tag) {
        Locale track = Locale.forLanguageTag(tag);
        String country = track.getCountry();
        if (country.length() != 2) {
            country = "";
            for (int i = 0; i < COUNTRIES.length; i += 2)
                if (COUNTRIES[i].equals(track.getLanguage())) country = COUNTRIES[i + 1];
        }
        if (country.isEmpty()) return "";
        // Two regional indicator letters make a flag.
        return new String(new int[] {0x1F1E6 + country.charAt(0) - 'A', 0x1F1E6 + country.charAt(1) - 'A'}, 0, 2);
    }

    private static String codecName(Format format) {
        switch (format.sampleMimeType) {
            case MimeTypes.AUDIO_AC3: return "DD";
            case MimeTypes.AUDIO_E_AC3: return "DD+";
            case MimeTypes.AUDIO_E_AC3_JOC: return "Atmos";
            case MimeTypes.AUDIO_TRUEHD: return "TrueHD";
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

    /** One line of a menu: number, text, and a short detail at the end. */
    private static final class Item {
        final String number, text, detail;
        final int mark;

        Item(String number, String text, String detail, int mark) {
            this.number = number;
            this.text = text;
            this.detail = detail;
            this.mark = mark;
        }
    }

    private TextView cell(LinearLayout row, String text, int size, ColorStateList color) {
        TextView view = new TextView(activity);
        view.setText(text);
        view.setTextSize(size);
        view.setTextColor(color);
        view.setSingleLine();
        view.setEllipsize(TextUtils.TruncateAt.END);
        view.setDuplicateParentStateEnabled(true);
        row.addView(view);
        return view;
    }

    private LinearLayout row(Item item, boolean selected, boolean enabled) {
        LinearLayout row = new LinearLayout(activity);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(dp(12), 0, dp(12), 0);
        row.setBackground(choiceBackground(Color.TRANSPARENT));
        TextView number = cell(row, item.number, 14, DETAIL);
        number.setMinWidth(dp(28));
        number.setVisibility(item.number.isEmpty() ? View.GONE : View.VISIBLE);
        TextView text = cell(row, item.text, 15, CHOICE);
        text.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        cell(row, item.detail, 13, DETAIL).setPadding(dp(10), 0, 0, 0);
        int icon = item.mark != 0 ? item.mark : selected ? R.drawable.player_menu_check : 0;
        if (icon != 0) {
            ImageView mark = new ImageView(activity);
            mark.setImageResource(icon);
            mark.setImageTintList(selected ? CHOICE : DETAIL);
            mark.setDuplicateParentStateEnabled(true);
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(dp(18), dp(18));
            params.setMarginStart(dp(10));
            row.addView(mark, params);
        }
        row.setSelected(selected);
        row.setEnabled(enabled);
        row.setFocusable(enabled);
        row.setClickable(enabled);
        // Long release names scroll while in focus.
        row.setOnFocusChangeListener((v, focused) -> {
            text.setEllipsize(focused ? TextUtils.TruncateAt.MARQUEE : TextUtils.TruncateAt.END);
            text.setSelected(focused);
        });
        return row;
    }

    private void addRow(LinearLayout rows, View row) {
        rows.addView(row, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(44)));
    }

    private TextView heading(int title) {
        TextView heading = new TextView(activity);
        heading.setText(title);
        heading.setTextColor(TEXT);
        heading.setTextSize(18);
        heading.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        heading.setGravity(Gravity.CENTER_VERTICAL);
        heading.setPadding(dp(12), 0, dp(12), 0);
        heading.setMinHeight(dp(44));
        return heading;
    }

    /** A sheet at the right edge leaves the video in view. */
    private void sheet(Dialog dialog) {
        Window window = dialog.getWindow();
        if (window == null) return;
        sideWindow(window, PANEL);
        window.setGravity(Gravity.END);
        int width = Math.min(320, activity.getResources().getConfiguration().screenWidthDp - 56);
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
    void more(ToneMapper tone, boolean statisticsOpen, Runnable statistics) {
        showMenu(R.string.playback_more, new Item[]{
            new Item("", "HDR → SDR", tone.modeName(), 0),
            new Item("", activity.getString(R.string.playback_info), activity.getString(
                statisticsOpen ? R.string.stats_on : R.string.stats_off), 0)}, -1, index -> {
                if (index == 0) tone.menu(this);
                else statistics.run();
            }, 2);
    }

    private int speedIndex() {
        float speed = player.getPlaybackParameters().speed;
        for (int i = 0; i < SPEEDS.length; i++) if (Math.abs(speed - SPEEDS[i]) < 0.001f) return i;
        return -1;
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

    private static final ColorStateList CHOICE = new ColorStateList(
            new int[][] {DISABLED, FOCUSED, PRESSED, SELECTED, DEFAULT},
            new int[] {0xff9aa1b1, DARK_TEXT, DARK_TEXT, ACCENT, TEXT});

    private StateListDrawable choiceBackground(int resting) {
        StateListDrawable background = new StateListDrawable();
        background.addState(FOCUSED, rounded(ACCENT, 8));
        background.addState(PRESSED, rounded(ACCENT, 8));
        background.addState(SELECTED, rounded(0xff222632, 8));
        background.addState(DEFAULT, rounded(resting, 8));
        return background;
    }

    interface Choice {
        void select(int index);
    }

    void episodes(String[] labels, int current, Choice choice) {
        showMenu(R.string.playback_episodes, labels, current, choice);
    }

    /** `names` and `watched` may be missing or shorter: a name is optional. */
    void seasons(String[] labels, int[] seasons, String[] names, boolean[] watched, int current,
            boolean searching, Choice choice) {
        dismiss();
        seasonMenu = new SeasonMenu(choice);
        seasonMenu.update(labels, seasons, names, watched, current, searching);
        seasonMenu.show();
    }

    void updateSeasons(String[] labels, int[] seasons, String[] names, boolean[] watched, int current,
            boolean searching) {
        if (seasonMenu != null && active == seasonMenu.dialog) {
            seasonMenu.update(labels, seasons, names, watched, current, searching);
        }
    }

    private static final java.util.regex.Pattern EPISODE = java.util.regex.Pattern.compile("S(\\d+)E(\\d+)");

    private Item episodeItem(String label, String name, boolean watched, boolean playing) {
        int mark = playing ? R.drawable.playback_play : watched ? R.drawable.player_menu_check : 0;
        var parts = EPISODE.matcher(label);
        if (!parts.matches()) return new Item("", label, "", mark);
        int number = Integer.parseInt(parts.group(2));
        return name.isEmpty() ? new Item("", activity.getString(R.string.playback_episode, number), "", mark)
            : new Item(String.valueOf(number), name, "", mark);
    }

    private final class SeasonMenu {
        final Dialog dialog = new Dialog(activity, android.R.style.Theme_Material_Dialog_NoActionBar);
        final LinearLayout panel = new LinearLayout(activity);
        final LinearLayout rows = new LinearLayout(activity);
        final ScrollView scroll = new ScrollView(activity);
        final TextView status = new TextView(activity);
        final TextView season = new TextView(activity);
        final TextView previous, following;
        final Choice choice;
        String[] labels = new String[0], names;
        boolean[] watched;
        int[] numbers = new int[0];
        int current = -1;
        int selectedSeason = Integer.MIN_VALUE;
        boolean pressed;

        SeasonMenu(Choice choice) {
            this.choice = choice;
            dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
            dialog.setCanceledOnTouchOutside(true);
            panel.setOrientation(LinearLayout.VERTICAL);
            panel.setPadding(dp(10), dp(10), dp(10), dp(10));

            LinearLayout header = new LinearLayout(activity);
            header.setGravity(Gravity.CENTER_VERTICAL);
            header.addView(heading(R.string.playback_episodes), new LinearLayout.LayoutParams(0, dp(44), 1));
            previous = arrow(header, "‹", -1);
            season.setTextColor(0xffb6bdcc);
            season.setTextSize(14);
            header.addView(season);
            following = arrow(header, "›", 1);
            panel.addView(header);

            status.setText(R.string.playback_season_searching);
            status.setTextSize(13);
            status.setTextColor(0xff9aa1b1);
            status.setPadding(dp(12), 0, dp(12), dp(6));
            panel.addView(status);

            rows.setOrientation(LinearLayout.VERTICAL);
            scroll.setFocusable(false);
            scroll.setVerticalScrollBarEnabled(false);
            scroll.addView(rows);
            panel.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

            dialog.setContentView(panel);
            // The arrows are for touch. A remote changes the season from any row.
            dialog.setOnKeyListener((ignored, key, event) -> {
                if (key != KeyEvent.KEYCODE_DPAD_LEFT && key != KeyEvent.KEYCODE_DPAD_RIGHT) return false;
                // After a touch, Android spends the first press on leaving touch mode: only its release arrives.
                boolean down = event.getAction() == KeyEvent.ACTION_DOWN;
                if (down || !pressed && !event.isCanceled()) turn(key == KeyEvent.KEYCODE_DPAD_RIGHT ? 1 : -1);
                pressed = down;
                return true;
            });
            dialog.setOnDismissListener(ignored -> {
                if (active == dialog) active = null;
                if (seasonMenu == this) seasonMenu = null;
            });
        }

        private TextView arrow(LinearLayout header, String text, int step) {
            TextView arrow = new TextView(activity);
            arrow.setText(text);
            arrow.setTextSize(20);
            arrow.setTextColor(TEXT);
            arrow.setGravity(Gravity.CENTER);
            arrow.setOnClickListener(v -> turn(step));
            arrow.setFocusable(false);
            header.addView(arrow, new LinearLayout.LayoutParams(dp(40), dp(44)));
            return arrow;
        }

        private TreeSet<Integer> available() {
            TreeSet<Integer> available = new TreeSet<>();
            for (int number : numbers) available.add(number);
            return available;
        }

        private void turn(int step) {
            Integer next = step > 0 ? available().higher(selectedSeason) : available().lower(selectedSeason);
            if (next == null) return;
            selectedSeason = next;
            scroll.scrollTo(0, 0);
            focus(render(null), -1);
        }

        void update(String[] labels, int[] numbers, String[] names, boolean[] watched, int current, boolean searching) {
            status.setVisibility(searching ? View.VISIBLE : View.GONE);
            if (Arrays.equals(this.labels, labels) && Arrays.equals(this.numbers, numbers)
                    && Arrays.equals(this.names, names) && Arrays.equals(this.watched, watched)
                    && this.current == current && rows.getChildCount() > 0) return;

            View focused = dialog.getCurrentFocus();
            String focusedLabel = focused != null && focused.getParent() == rows && focused.getTag() != null
                    ? this.labels[(Integer) focused.getTag()] : null;
            int scrollY = scroll.getScrollY();
            this.labels = labels.clone();
            this.numbers = numbers.clone();
            this.names = names;
            this.watched = watched;
            this.current = current;
            if (!available().contains(selectedSeason)) {
                selectedSeason = current >= 0 && current < numbers.length ? numbers[current]
                        : numbers.length == 0 ? Integer.MIN_VALUE : available().first();
            }
            View target = render(focusedLabel);
            if (dialog.isShowing()) focus(target, scrollY);
        }

        /** Returns the row to focus: the preferred one, the playing one, or the first. */
        private View render(String preferredLabel) {
            season.setText(numbers.length == 0 ? "" : selectedSeason == 0 ? activity.getString(R.string.playback_specials)
                    : activity.getString(R.string.playback_season, selectedSeason));
            boolean several = available().size() > 1;
            previous.setVisibility(several ? View.VISIBLE : View.GONE);
            following.setVisibility(several ? View.VISIBLE : View.GONE);
            season.setPadding(0, 0, several ? 0 : dp(12), 0);
            previous.setAlpha(available().lower(selectedSeason) == null ? .3f : 1);
            following.setAlpha(available().higher(selectedSeason) == null ? .3f : 1);

            rows.removeAllViews();
            View preferred = null, playing = null, first = null;
            for (int i = 0; i < labels.length; i++) {
                if (numbers[i] != selectedSeason) continue;
                View row = row(episodeItem(labels[i], names != null && i < names.length && names[i] != null ? names[i] : "",
                    watched != null && i < watched.length && watched[i], i == current), i == current, true);
                row.setTag(i);
                addRow(rows, row);
                int index = i;
                row.setOnClickListener(v -> {
                    choice.select(index);
                    dialog.dismiss();
                });
                if (first == null) first = row;
                if (i == current) playing = row;
                if (labels[i].equals(preferredLabel)) preferred = row;
            }
            if (first == null)
                addRow(rows, row(new Item("", activity.getString(R.string.playback_no_episodes), "", 0), false, false));
            return preferred != null ? preferred : playing != null ? playing : first;
        }

        void show() {
            active = dialog;
            sheet(dialog);
            dialog.show();
            focus(rows.findViewWithTag(current), -1);
        }

        private void focus(View target, int scrollY) {
            // A key pressed before the next frame must find the new row, not the season that was removed.
            if (target != null && !target.isInTouchMode()) target.requestFocus();
            panel.post(() -> {
                if (active != dialog || target == null || target.getParent() == null) return;
                if (!target.isInTouchMode()) target.requestFocus();
                else scroll.scrollTo(0, scrollY >= 0 ? scrollY : target.getTop());
            });
        }
    }

    /** "S01E02" → "Season 1, episode 2". Other names stay as they are. */
    private String episodeLine(String label) {
        var parts = EPISODE.matcher(label);
        return !parts.matches() ? label : activity.getString(R.string.playback_episode_line,
            Integer.parseInt(parts.group(1)), Integer.parseInt(parts.group(2)));
    }

    /** A card in the corner. The last frame stays in view. */
    /** Over the credits the time runs to the end of the file, and its end starts the episode. */
    void nextEpisode(String label, String title, boolean credits, Runnable play, Runnable cancel) {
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
        name.setText(title.isEmpty() ? episodeLine(label) : episodeLine(label) + " · " + title);
        name.setTextSize(20);
        name.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        name.setTextColor(TEXT);
        name.setMaxLines(2);
        name.setEllipsize(TextUtils.TruncateAt.END);
        card.addView(name);

        ProgressBar bar = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        int total = credits ? (int) untilEnd() : COUNTDOWN_MS;
        bar.setMax(total);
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
        // The film still plays, so its keys must keep working.
        if (credits) dialog.setOnKeyListener((ignored, key, event) -> {
            boolean toggle = key == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE;
            if (!toggle && key != KeyEvent.KEYCODE_MEDIA_PLAY && key != KeyEvent.KEYCODE_MEDIA_PAUSE) return false;
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0)
                player.setPlayWhenReady(toggle ? !player.getPlayWhenReady() : key == KeyEvent.KEYCODE_MEDIA_PLAY);
            return true;
        });

        long deadline = android.os.SystemClock.elapsedRealtime() + COUNTDOWN_MS;
        heading.post(new Runnable() {
            @Override public void run() {
                if (active != dialog || !dialog.isShowing()) return;
                long remaining = credits ? untilEnd() : deadline - android.os.SystemClock.elapsedRealtime();
                if (remaining <= 0 && !credits) {
                    dialog.dismiss();
                    play.run();
                    return;
                }
                heading.setText(activity.getString(R.string.playback_next_episode, PlayerTimeBar.time(remaining + 999)));
                // An animator would follow the system animation speed instead of the clock.
                bar.setProgress((int) (total - remaining));
                heading.postDelayed(this, Math.max(1, Math.min(50, remaining)));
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
        watch.post(() -> {
            if (!watch.isInTouchMode()) watch.requestFocus();
            else {
                // Touch has no focus to show the main button.
                watch.setBackground(choiceBackground(ACCENT));
                watch.setTextColor(DARK_TEXT);
            }
        });
    }

    private long untilEnd() {
        return Math.max(0, (long) ((player.getDuration() - player.getCurrentPosition()) / player.getPlaybackParameters().speed));
    }

    private TextView cardButton(LinearLayout row, String label) {
        TextView button = new TextView(activity);
        button.setText(label);
        // Same colors as a menu row, with the resting state filled.
        button.setTextColor(CHOICE);
        button.setTextSize(15);
        button.setFocusable(true);
        button.setBackground(choiceBackground(0xff30343b));
        button.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, dp(44), 1);
        if (row.getChildCount() > 0) params.setMarginStart(dp(10));
        row.addView(button, params);
        return button;
    }

    void chapters(String[] names, long[] starts, int current, Choice choice) {
        Item[] items = new Item[names.length];
        for (int i = 0; i < items.length; i++) items[i] = new Item("", names[i], PlayerTimeBar.time(starts[i]), 0);
        showMenu(R.string.playback_chapters, items, current, choice, items.length);
    }

    void showMenu(int title, String[] labels, int checked, Choice choice) {
        Item[] items = new Item[labels.length];
        for (int i = 0; i < items.length; i++) items[i] = new Item("", labels[i], "", 0);
        showMenu(title, items, checked, choice, items.length);
    }

    /** Rows from `enabled` on are shown, but cannot be chosen. */
    private void showMenu(int title, Item[] items, int checked, Choice choice, int enabled) {
        dismiss();
        Dialog dialog = new Dialog(activity, android.R.style.Theme_Material_Dialog_NoActionBar);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.setCanceledOnTouchOutside(true);
        LinearLayout panel = new LinearLayout(activity);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(10), dp(10), dp(10), dp(10));
        panel.addView(heading(title));

        LinearLayout rows = new LinearLayout(activity);
        rows.setOrientation(LinearLayout.VERTICAL);
        ScrollView scroll = new ScrollView(activity);
        scroll.setFocusable(false);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.addView(rows);
        panel.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        View first = null;
        for (int i = 0; i < items.length; i++) {
            View row = row(items[i], i == checked, i < enabled);
            addRow(rows, row);
            int index = i;
            if (i < enabled) row.setOnClickListener(v -> {
                choice.select(index);
                dialog.dismiss();
            });
            if (i < enabled && (i == checked || first == null)) first = row;
        }
        if (items.length == 0)
            addRow(rows, row(new Item("", activity.getString(R.string.player_menu_empty), "", 0), false, false));

        dialog.setContentView(panel);
        dialog.setOnDismissListener(ignored -> {
            if (active == dialog) active = null;
        });
        active = dialog;
        View initial = first;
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
        Item[] items = new Item[tracks.size() + offset];
        int checked = subtitles ? 0 : -1;
        if (subtitles) items[0] = new Item("", activity.getString(R.string.player_menu_off), "", 0);
        for (int i = 0; i < tracks.size(); i++) {
            Track track = tracks.get(i);
            items[i + offset] = trackItem(track, i + 1, i < supported);
            if (track.group.isTrackSelected(track.index)) checked = i + offset;
        }
        showMenu(title, items, checked, selected -> {
            Track track = selected < offset ? null : tracks.get(selected - offset);
            selectTrack(type, track);
            if (audioKey != null) remember(type, tracks, track);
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

    private String key(int type, String name) {
        return audioKey + (type == C.TRACK_TYPE_TEXT ? "_subs" : "") + name;
    }

    /** Track IDs belong to one file. Remember the language and studio instead; null = switched off. */
    private void remember(int type, List<Track> tracks, Track track) {
        int ordinal = 0;
        for (Track other : tracks) {
            if (other == track) break;
            if (track != null && sameKind(type, other, track.language(), track.forced())) ordinal++;
        }
        preferences.edit()
                .putBoolean(key(type, "_off"), track == null)
                .putString(key(type, "_language"), track == null ? "" : track.language())
                .putString(key(type, "_label"), track == null ? "" : track.label())
                .putBoolean(key(type, "_forced"), track != null && track.forced())
                .putInt(key(type, "_index"), ordinal)
                .apply();
    }

    private static boolean sameKind(int type, Track track, String language, boolean forced) {
        return track.language().equals(language) && (type != C.TRACK_TYPE_TEXT || track.forced() == forced);
    }

    private boolean remembered(int type) {
        return audioKey != null && preferences.contains(key(type, "_language"));
    }

    private Track savedTrack(int type, List<Track> tracks) {
        if (!remembered(type)) return null;
        String language = preferences.getString(key(type, "_language"), "");
        String label = preferences.getString(key(type, "_label"), "");
        boolean forced = preferences.getBoolean(key(type, "_forced"), false);
        int ordinal = preferences.getInt(key(type, "_index"), 0);
        Track fallback = null;
        for (Track track : tracks) {
            if (!sameKind(type, track, language, forced)) continue;
            if (!label.isEmpty() && track.label().equals(label)) return track;
            if (ordinal-- == 0) fallback = track;
        }
        return fallback;
    }

    /** Before the file is read: no subtitles show up on their own, and the first audio track is already the wanted one. */
    void prepareTracks() {
        TrackSelectionParameters.Builder parameters = player.getTrackSelectionParameters().buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true);
        if (!wanted.isEmpty()) parameters.setPreferredAudioLanguage(wanted);
        player.setTrackSelectionParameters(parameters.build());
    }

    /** The player was opened again with the tracks it had. */
    void keepTracks() { chosen = true; }
    boolean tracksChosen() { return chosen; }

    /** Once per file: the choice made for this series, then the language of Settings, then Media3's own choice. */
    void chooseTracks() {
        if (chosen || player.getCurrentTracks().isEmpty()) return;
        chosen = true;
        List<Track> tracks = tracks(C.TRACK_TYPE_AUDIO);
        Track audio = savedTrack(C.TRACK_TYPE_AUDIO, tracks);
        if (audio == null) {
            Track current = null;
            for (Track track : tracks) if (track.group.isTrackSelected(track.index)) current = track;
            // Media3 knows only the language tag. A track without one may still name its language.
            if (!wanted.isEmpty() && (current == null || !current.spoken().equals(wanted))) {
                for (Track track : tracks) {
                    if (!track.spoken().equals(wanted)) continue;
                    audio = track;
                    break;
                }
            }
            if (audio == null) audio = current;
            else selectTrack(C.TRACK_TYPE_AUDIO, audio);
        } else {
            selectTrack(C.TRACK_TYPE_AUDIO, audio);
        }

        if (remembered(C.TRACK_TYPE_TEXT) && preferences.getBoolean(key(C.TRACK_TYPE_TEXT, "_off"), false)) return;
        List<Track> texts = tracks(C.TRACK_TYPE_TEXT);
        Track text = savedTrack(C.TRACK_TYPE_TEXT, texts);
        String language = !wanted.isEmpty() ? wanted : audio == null ? "" : audio.spoken();
        if (text == null && !language.isEmpty()) {
            for (Track track : texts) {
                if (!track.forced() || !track.spoken().equals(language)) continue;
                text = track;
                break;
            }
        }
        if (text != null) selectTrack(C.TRACK_TYPE_TEXT, text);
    }

    void speed() {
        showMenu(R.string.player_menu_speed, SPEED_LABELS, speedIndex(), selected -> {
            player.setPlaybackSpeed(SPEEDS[selected]);
        });
    }
}
