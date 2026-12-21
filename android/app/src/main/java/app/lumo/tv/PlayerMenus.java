package app.lumo.tv;

import android.content.Context;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.text.TextUtils;

import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.exoplayer.ExoPlayer;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

final class PlayerMenus {
    private static final float[] SPEEDS = {0.5f, 0.75f, 1f, 1.1f, 1.25f, 1.5f, 1.75f, 2f};
    private static final String[] SPEED_LABELS = {"0.5×", "0.75×", "1×", "1.1×", "1.25×", "1.5×", "1.75×", "2×"};

    private final Context activity;
    private final ExoPlayer player;
    private final SharedPreferences preferences;
    private final String audioKey;
    private final Locale locale;
    private boolean restoredAudio;
    private AlertDialog active;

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

    private AlertDialog.Builder dialog(int title) {
        return new AlertDialog.Builder(activity, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle(title)
                .setNegativeButton(android.R.string.cancel, null);
    }

    private void showTracks(int type, int title) {
        List<Track> tracks = tracks(type);
        boolean subtitles = type == C.TRACK_TYPE_TEXT;
        int offset = subtitles ? 1 : 0;
        if (tracks.isEmpty() && !subtitles) {
            active = dialog(title).setMessage(R.string.player_menu_empty).show();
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
        active = dialog(title).setSingleChoiceItems(labels, checked, (dialog, selected) -> {
            Track track = selected < offset ? null : tracks.get(selected - offset);
            selectTrack(type, track);
            if (!subtitles && track != null && audioKey != null) {
                rememberAudio(tracks, selected);
            }
            dialog.dismiss();
        }).show();
        focusChoice(checked);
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

    private void focusChoice(int checked) {
        if (checked < 0) return;
        android.widget.ListView list = active.getListView();
        list.post(() -> {
            list.requestFocus();
            list.setSelection(checked);
        });
    }

    void speed() {
        int checked = -1;
        float speed = player.getPlaybackParameters().speed;
        for (int i = 0; i < SPEEDS.length; i++) {
            if (Math.abs(speed - SPEEDS[i]) < 0.001f) checked = i;
        }
        active = dialog(R.string.player_menu_speed).setSingleChoiceItems(SPEED_LABELS, checked, (dialog, selected) -> {
            player.setPlaybackSpeed(SPEEDS[selected]);
            dialog.dismiss();
        }).show();
        focusChoice(checked);
    }
}
