package app.lumo.tv;

import android.app.Activity;
import android.content.Context;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.TextUtils;
import android.text.style.ForegroundColorSpan;
import android.text.style.RelativeSizeSpan;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.media3.common.util.UnstableApi;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Two levels of statistics: a strip to keep open while watching, and a side panel with the details. */
@UnstableApi
final class StatsOverlay {
    static final int OFF = 0, STRIP = 1, PANEL = 2;
    private static final int GOOD = 0xff4cd17a, WARN = 0xffffb400, BAD = 0xffff6b5b, IDLE = 0xff9aa1b1;
    private final Context context;
    private final TextView strip, state, buffer, speed, caption;
    private final View panel;
    private final LinearLayout rows;
    private final StreamChart chart;
    private int level = OFF;
    private boolean covered;

    StatsOverlay(Activity activity, Context localized) {
        context = localized;
        strip = activity.findViewById(R.id.stats_strip);
        panel = activity.findViewById(R.id.diagnostics);
        state = activity.findViewById(R.id.stats_state);
        buffer = activity.findViewById(R.id.stats_buffer);
        speed = activity.findViewById(R.id.stats_speed);
        caption = activity.findViewById(R.id.chart_demand);
        chart = activity.findViewById(R.id.chart);
        rows = activity.findViewById(R.id.stats_rows);
        ((TextView) activity.findViewById(R.id.stats_title)).setText(localized.getString(R.string.playback_info));
        int screen = activity.getResources().getConfiguration().screenWidthDp;
        panel.getLayoutParams().width = dp(Math.min(340, screen - 56));
    }

    int level() { return level; }

    void setLevel(int value) {
        level = value;
        show(strip, level == STRIP);
        show(panel, level == PANEL && !covered);
    }

    /** The controls use the same corner as the panel. */
    void setCovered(boolean value) {
        covered = value;
        show(panel, level == PANEL && !covered);
    }

    private static void show(View view, boolean shown) {
        if (shown == (view.getTag() == Boolean.TRUE)) return;
        view.setTag(shown);
        if (shown) {
            if (view.getVisibility() != View.VISIBLE) view.setAlpha(0);
            view.setVisibility(View.VISIBLE);
        }
        view.animate().alpha(shown ? 1 : 0).setDuration(150).withEndAction(() -> {
            if (view.getTag() != Boolean.TRUE) view.setVisibility(View.GONE);
        });
    }

    void update(PlayerStats stats, TorrentStats torrent, String mapping) {
        if (level == OFF) return;
        StreamHistory history = stats.history;
        int eta = stats.forecast.etaSeconds();
        CharSequence status = status(history.state, eta, stats.forecast.boosted());
        float ahead = last(history.samples[0]), read = last(history.samples[1]), download = last(history.samples[2]);
        // Without TorrServer's answer the read rate is all there is.
        boolean torrentRate = !Float.isNaN(download);
        String rateLabel = context.getString(torrentRate ? R.string.chart_download : R.string.chart_read);
        String rate = rate(torrentRate ? download : read), unit = " " + context.getString(R.string.chart_rate);
        String seconds = Float.isNaN(ahead) ? "—" : Math.round(ahead) + " " + context.getString(R.string.chart_sec);

        String demand = Float.isNaN(history.demand) ? "" : context.getString(R.string.chart_demand, history.demand);
        String warning = eta > 0 ? context.getString(R.string.chart_risk, eta)
            : stats.forecast.boosted() ? context.getString(R.string.chart_refill) : "";
        set(caption, warning.isEmpty() ? demand : demand.isEmpty() ? warning : warning + "\n" + demand);

        if (level == STRIP) {
            SpannableStringBuilder line = new SpannableStringBuilder(status);
            metric(line, context.getString(R.string.stats_ahead), seconds);
            metric(line, rateLabel, rate + unit);
            if (!Float.isNaN(history.demand)) metric(line, context.getString(R.string.stats_needed), rate(history.demand));
            if (torrent.peers() >= 0) metric(line, context.getString(R.string.stats_peers), String.valueOf(torrent.peers()));
            strip.setText(line);
            return;
        }
        state.setText(status);
        card(buffer, context.getString(R.string.chart_buffer), seconds);
        card(speed, rateLabel, rate + unit);
        chart.update(history.samples[torrentRate ? 2 : 1], history.demand);
        List<String[]> list = new ArrayList<>();
        list.add(new String[]{context.getString(R.string.stats_media)});
        stats.media(list);
        if (!mapping.isEmpty()) list.add(new String[]{context.getString(R.string.stats_conversion), mapping});
        List<String[]> network = torrent.rows();
        if (!network.isEmpty()) {
            list.add(new String[]{context.getString(R.string.stats_torrent)});
            list.addAll(network);
        }
        list.add(new String[]{context.getString(R.string.stats_diagnostics)});
        stats.diagnostics(list);
        fill(list);
    }

    private CharSequence status(StreamHistory.State value, int eta, boolean boosted) {
        int color, label;
        if (eta > 0) return dot(BAD, context.getString(R.string.chart_risk, eta));
        switch (value) {
            case PAUSED: color = IDLE; label = R.string.chart_paused; break;
            case SEEKING: color = IDLE; label = R.string.chart_seeking; break;
            case BUFFERING: color = WARN; label = R.string.chart_buffering; break;
            case DROPS: color = WARN; label = R.string.chart_drops; break;
            case SLOW_TORRENT: color = BAD; label = R.string.chart_slow_torrent; break;
            case SLOW_READ: color = WARN; label = R.string.chart_slow_read; break;
            case LOW: color = WARN; label = R.string.chart_low; break;
            case STABLE: color = boosted ? WARN : GOOD; label = boosted ? R.string.chart_refill : R.string.chart_stable; break;
            default: color = IDLE; label = R.string.chart_waiting;
        }
        return dot(color, context.getString(label));
    }

    private static CharSequence dot(int color, String text) {
        SpannableStringBuilder line = new SpannableStringBuilder("●  " + text);
        line.setSpan(new ForegroundColorSpan(color), 0, 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return line;
    }

    private static void metric(SpannableStringBuilder line, String label, String value) {
        line.append("      ");
        int start = line.length();
        line.append(label).append(' ');
        line.setSpan(new ForegroundColorSpan(IDLE), start, line.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        line.append(value);
    }

    private static void card(TextView view, String label, String value) {
        SpannableStringBuilder text = new SpannableStringBuilder(label + "\n" + value);
        text.setSpan(new ForegroundColorSpan(IDLE), 0, label.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        text.setSpan(new RelativeSizeSpan(1.45f), label.length() + 1, text.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        view.setText(text);
    }

    private void fill(List<String[]> list) {
        while (rows.getChildCount() > list.size()) rows.removeViewAt(rows.getChildCount() - 1);
        for (int i = 0; i < list.size(); i++) {
            String[] item = list.get(i);
            LinearLayout row = (LinearLayout) rows.getChildAt(i);
            if (row == null) rows.addView(row = row());
            boolean heading = item.length == 1;
            TextView label = (TextView) row.getChildAt(0), value = (TextView) row.getChildAt(1);
            set(label, item[0]);
            label.setTextColor(heading ? WARN : IDLE);
            row.setPadding(0, heading ? dp(6) : 0, 0, 0);
            set(value, heading ? "" : item[1]);
        }
    }

    private LinearLayout row() {
        LinearLayout row = new LinearLayout(context);
        for (int i = 0; i < 2; i++) {
            TextView cell = new TextView(context);
            cell.setTextSize(13);
            cell.setTextColor(0xffeef0f4);
            cell.setSingleLine();
            // Decoder names differ at both ends.
            cell.setEllipsize(TextUtils.TruncateAt.MIDDLE);
            if (i == 1) {
                cell.setGravity(Gravity.END);
                cell.setPadding(dp(10), 0, 0, 0);
            }
            row.addView(cell, i == 0 ? new LinearLayout.LayoutParams(-2, -2) : new LinearLayout.LayoutParams(0, -2, 1));
        }
        return row;
    }

    private static void set(TextView view, String text) {
        if (!TextUtils.equals(view.getText(), text)) view.setText(text);
    }

    private static float last(float[] samples) { return samples[samples.length - 1]; }

    static String rate(float mbps) {
        return Float.isNaN(mbps) ? "—" : String.format(Locale.getDefault(), mbps < 10 ? "%.1f" : "%.0f", mbps);
    }

    private int dp(int value) { return Math.round(value * context.getResources().getDisplayMetrics().density); }
}
