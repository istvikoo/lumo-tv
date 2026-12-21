package app.lumo.tv;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.DashPathEffect;
import android.graphics.Paint;
import android.graphics.Path;
import android.text.TextPaint;
import android.text.TextUtils;
import android.util.AttributeSet;
import android.view.View;

import java.util.Arrays;
import java.util.Locale;

/** Three synchronized, one-minute stream histories. Unknown samples break the trace. */
public final class StreamChart extends View {
    private static final int COUNT = 60;
    private static final int[] COLORS = {0xffffc45c, 0xff67d8ed, 0xff82dd9a};
    private static final int MUTED = 0xffa5a9ae;
    private static final int GRID = 0x35ffffff;
    private final TextPaint text = new TextPaint(Paint.ANTI_ALIAS_FLAG);
    private final Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path trace = new Path();
    private final DashPathEffect demandDash;
    private final float density;
    private final float textSize;
    private final float[][] history = new float[3][COUNT];
    private final String[] labels = {"", "", ""};
    private String secondsUnit = "", rateUnit = "";
    private float demand = Float.NaN;

    public StreamChart(Context context) {
        this(context, null);
    }

    public StreamChart(Context context, AttributeSet attrs) {
        super(context, attrs);
        density = getResources().getDisplayMetrics().density;
        textSize = 12 * getResources().getDisplayMetrics().scaledDensity;
        demandDash = new DashPathEffect(new float[]{4 * density, 3 * density}, 0);
        for (float[] row : history) Arrays.fill(row, Float.NaN);
        line.setStrokeJoin(Paint.Join.ROUND);
        line.setStrokeCap(Paint.Cap.ROUND);
    }

    public void update(String[] labels, float[][] samples, float demandMbps,
                       String secondsUnit, String rateUnit) {
        for (int i = 0; i < history.length; i++) {
            this.labels[i] = labels[i];
            System.arraycopy(samples[i], 0, history[i], 0, COUNT);
        }
        this.secondsUnit = secondsUnit;
        this.rateUnit = rateUnit;
        demand = demandMbps;
        invalidate();
    }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        float left = getPaddingLeft() + 2 * density;
        float right = getWidth() - getPaddingRight() - 2 * density;
        float top = getPaddingTop();
        float bottom = getHeight() - getPaddingBottom();
        float rowHeight = (bottom - top - textSize - 3 * density) / history.length;
        if (right <= left || rowHeight < textSize + 6 * density) return;

        float rateMax = Math.max(peak(history[1]), peak(history[2]));
        if (valid(demand)) rateMax = Math.max(rateMax, demand);
        rateMax = scale(rateMax);
        for (int i = 0; i < history.length; i++) {
            float max = i == 0 ? scale(peak(history[i])) : rateMax;
            drawRow(canvas, i, left, right, top + i * rowHeight, rowHeight, max);
        }
        text.setColor(MUTED);
        text.setTextSize(textSize * 0.9f);
        text.setTextAlign(Paint.Align.LEFT);
        canvas.drawText("−60 " + secondsUnit, left, bottom - text.descent(), text);
        text.setTextAlign(Paint.Align.RIGHT);
        canvas.drawText("0", right, bottom - text.descent(), text);
    }

    private void drawRow(Canvas canvas, int index, float left, float right,
                         float top, float height, float max) {
        float[] values = history[index];
        int color = COLORS[index];
        String unit = index == 0 ? secondsUnit : rateUnit;
        String current = valid(values[COUNT - 1]) ? format(values[COUNT - 1], index == 0) + " " + unit : "—";
        text.setTextSize(textSize);
        text.setColor(color);
        text.setTextAlign(Paint.Align.RIGHT);
        float baseline = top - text.ascent();
        canvas.drawText(current, right, baseline, text);
        float labelWidth = Math.max(0, right - left - text.measureText(current) - 6 * density);
        text.setTextAlign(Paint.Align.LEFT);
        text.setColor(Color.WHITE);
        canvas.drawText(TextUtils.ellipsize(labels[index], text, labelWidth,
                TextUtils.TruncateAt.END).toString(), left, baseline, text);

        float chartTop = baseline + text.descent() + 3 * density;
        float chartBottom = top + height - 5 * density;
        if (chartBottom <= chartTop) return;

        line.setStyle(Paint.Style.STROKE);
        line.setStrokeWidth(density);
        line.setColor(GRID);
        canvas.drawLine(left, chartTop, right, chartTop, line);
        canvas.drawLine(left, chartBottom, right, chartBottom, line);
        for (int i = 1; i < 4; i++) {
            float x = left + (right - left) * i / 4;
            canvas.drawLine(x, chartTop, x, chartBottom, line);
        }
        if (index != 0 && valid(demand) && demand > 0) {
            float y = chartBottom - demand / max * (chartBottom - chartTop);
            line.setColor(MUTED);
            line.setPathEffect(demandDash);
            canvas.drawLine(left, y, right, y, line);
            line.setPathEffect(null);
        }

        line.setColor(color);
        line.setStrokeWidth(1.7f * density);
        trace.reset();
        boolean previous = false;
        for (int i = 0; i < COUNT; i++) {
            if (!valid(values[i])) {
                previous = false;
                continue;
            }
            float x = left + (right - left) * i / (COUNT - 1);
            float y = chartBottom - values[i] / max * (chartBottom - chartTop);
            if (previous) trace.lineTo(x, y);
            else trace.moveTo(x, y);
            if (!previous && (i == COUNT - 1 || !valid(values[i + 1]))) {
                canvas.drawPoint(x, y, line);
            }
            previous = true;
        }
        canvas.drawPath(trace, line);
    }

    private static boolean valid(float value) {
        return !Float.isNaN(value) && !Float.isInfinite(value) && value >= 0;
    }

    private static float peak(float[] row) {
        float max = 0;
        for (float value : row) {
            if (valid(value)) max = Math.max(max, value);
        }
        return max;
    }

    private static float scale(float peak) {
        if (peak <= 0) return 1;
        // Leave visible headroom above the largest sample and the demand line.
        return Math.max(1, peak * 1.15f);
    }

    private String format(float value, boolean seconds) {
        Locale locale = getResources().getConfiguration().locale;
        return String.format(locale, seconds ? "%.1f" : "%.2f", value);
    }
}
