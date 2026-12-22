package app.lumo.tv;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.util.AttributeSet;
import android.view.View;
import android.view.animation.PathInterpolator;

/** The same bar as `.buffer-track` in styles.css. Both take the phase from the clock, so the
 * player continues the movement the web screen has started. */
public final class LoadingBar extends View {
    static final int HALF_MS = 1350;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final PathInterpolator ease = new PathInterpolator(.42f, 0, .58f, 1);
    private int percent = -1;

    public LoadingBar(Context context, AttributeSet attrs) { super(context, attrs); }

    /** -1 = unknown */
    void setPercent(int value) {
        if (percent == value) return;
        percent = value;
        invalidate();
    }

    /** 0 to 1 and back, one way per HALF_MS. */
    static float phase(long clock) {
        float part = clock % (2 * HALF_MS) / (float) HALF_MS;
        return part <= 1 ? part : 2 - part;
    }

    @Override protected void onDraw(Canvas canvas) {
        float width = getWidth(), radius = getHeight() / 2f;
        paint.setColor(0x38ffffff);
        canvas.drawRoundRect(0, 0, width, getHeight(), radius, radius, paint);
        float left = 0, size = width * percent / 100;
        if (percent < 0) {
            size = width * .36f;
            left = size * 1.78f * ease.getInterpolation(phase(System.currentTimeMillis()));
        }
        paint.setColor(0xffffb400);
        canvas.drawRoundRect(left, 0, left + size, getHeight(), radius, radius, paint);
        if (percent < 0 && isShown()) postInvalidateOnAnimation();
    }
}
