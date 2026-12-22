package app.lumo.tv;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.DashPathEffect;
import android.graphics.Paint;
import android.graphics.Path;
import android.util.AttributeSet;
import android.view.View;

import java.util.Arrays;

/** One minute of speed against the speed the video needs. Unknown samples break the trace. */
public final class StreamChart extends View {
    private final Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path trace = new Path();
    private final float density = getResources().getDisplayMetrics().density;
    private final DashPathEffect dash = new DashPathEffect(new float[]{4 * density, 4 * density}, 0);
    private final float[] values = new float[60];
    private float demand = Float.NaN;

    public StreamChart(Context context, AttributeSet attrs) {
        super(context, attrs);
        Arrays.fill(values, Float.NaN);
        line.setStyle(Paint.Style.STROKE);
        line.setStrokeJoin(Paint.Join.ROUND);
        line.setStrokeCap(Paint.Cap.ROUND);
    }

    void update(float[] samples, float demandMbps) {
        System.arraycopy(samples, 0, values, 0, values.length);
        demand = demandMbps;
        invalidate();
    }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        float inset = 2 * density, width = getWidth() - 2 * inset, height = getHeight() - 2 * inset;
        float max = Float.isNaN(demand) ? 1 : Math.max(1, demand);
        for (float value : values) if (!Float.isNaN(value)) max = Math.max(max, value);
        max *= 1.1f;
        if (demand > 0) {
            float y = inset + height * (1 - demand / max);
            line.setColor(0xff9aa1b1);
            line.setStrokeWidth(density);
            line.setPathEffect(dash);
            canvas.drawLine(inset, y, inset + width, y, line);
            line.setPathEffect(null);
        }
        line.setColor(0xff82dd9a);
        line.setStrokeWidth(2 * density);
        trace.reset();
        boolean previous = false;
        for (int i = 0; i < values.length; i++) {
            if (Float.isNaN(values[i])) {
                previous = false;
                continue;
            }
            float x = inset + width * i / (values.length - 1), y = inset + height * (1 - values[i] / max);
            if (previous) trace.lineTo(x, y);
            else trace.moveTo(x, y);
            if (!previous && (i == values.length - 1 || Float.isNaN(values[i + 1]))) canvas.drawPoint(x, y, line);
            previous = true;
        }
        canvas.drawPath(trace, line);
    }
}
