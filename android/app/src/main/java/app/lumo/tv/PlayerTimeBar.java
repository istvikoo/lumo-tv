package app.lumo.tv;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.Region;
import android.text.TextPaint;
import android.text.TextUtils;
import android.util.AttributeSet;

import androidx.media3.common.C;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.ui.DefaultTimeBar;

import java.util.Locale;

/** Media3 keeps touch, keys and accessibility. Its bar height is fixed, so the drawing is ours. */
@UnstableApi
public final class PlayerTimeBar extends DefaultTimeBar {
    private static final int ACCENT = 0xffffb400, INK = 0xff15120a;
    private final TextPaint paint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
    private final float density = getResources().getDisplayMetrics().density;
    private final ValueAnimator grow = ValueAnimator.ofFloat(0, 1).setDuration(150);
    private long position, buffered, duration;
    private float focus;
    private boolean moving;
    private long[] starts = {};
    private String[] names = {};

    public PlayerTimeBar(Context context, AttributeSet attrs) {
        super(context, attrs);
        paint.setTextSize(15 * getResources().getDisplayMetrics().scaledDensity);
        paint.setTypeface(android.graphics.Typeface.create("sans-serif-medium", android.graphics.Typeface.NORMAL));
        paint.setTextAlign(Paint.Align.CENTER);
        grow.addUpdateListener(a -> {
            focus = (float) a.getAnimatedValue();
            invalidate();
        });
    }

    static String time(long ms) {
        long s = Math.max(0, ms / 1000);
        return s >= 3600 ? String.format(Locale.ROOT, "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60)
            : String.format(Locale.ROOT, "%d:%02d", s / 60, s % 60);
    }

    /** Show the target time while a seek is being chosen, also without focus. */
    void setMoving(boolean value) {
        moving = value;
        invalidate();
    }

    void setChapters(long[] starts, String[] names) {
        this.starts = starts;
        this.names = names;
        invalidate();
    }

    @Override public void setPosition(long ms) { super.setPosition(ms); position = ms; invalidate(); }
    @Override public void setBufferedPosition(long ms) { super.setBufferedPosition(ms); buffered = ms; invalidate(); }
    @Override public void setDuration(long ms) { super.setDuration(ms); duration = ms; invalidate(); }

    @Override protected void onFocusChanged(boolean gained, int direction, Rect previous) {
        super.onFocusChanged(gained, direction, previous);
        // The superclass constructor may get here before the fields exist.
        if (grow == null) return;
        if (gained) grow.start();
        else grow.reverse();
    }

    private float x(long ms, float left, float width) {
        return duration == C.TIME_UNSET || duration <= 0 ? left
            : left + width * Math.max(0, Math.min(1, ms / (float) duration));
    }

    private void bar(Canvas canvas, int color, float left, float right, float y, float half) {
        paint.setColor(color);
        canvas.drawRoundRect(left, y - half, right, y + half, half, half, paint);
    }

    @Override public void onDraw(Canvas canvas) {
        // The same insets as the superclass uses for touch.
        float left = 9 * density, right = getWidth() - left, y = getHeight() - 9 * density;
        float half = (2 + 2 * focus) * density, now = x(position, left, right - left);
        canvas.save();
        for (long start : starts) {
            float gap = x(start, left, right - left);
            // clipOutRect needs Android 8.
            if (start > 0 && start < duration) canvas.clipRect(gap - density, y - half, gap + density, y + half, Region.Op.DIFFERENCE);
        }
        bar(canvas, 0x40ffffff, left, right, y, half);
        bar(canvas, 0x60ffffff, left, Math.max(now, x(buffered, left, right - left)), y, half);
        bar(canvas, ACCENT, left, now, y, half);
        canvas.restore();
        paint.setColor(isFocused() ? 0xffffffff : ACCENT);
        canvas.drawCircle(now, y, (5 + 4 * focus) * density, paint);
        if (!isFocused() && !moving) return;
        String label = time(position);
        int chapter = Chapters.at(starts, position);
        if (chapter >= 0) label = TextUtils.ellipsize(names[chapter], paint, getWidth() / 2f, TextUtils.TruncateAt.END) + " · " + label;
        float side = paint.measureText(label) / 2 + 10 * density;
        float center = Math.max(side, Math.min(getWidth() - side, now));
        paint.setColor(ACCENT);
        canvas.drawRoundRect(center - side, 0, center + side, 26 * density, 6 * density, 6 * density, paint);
        paint.setColor(INK);
        canvas.drawText(label, center, 13 * density - (paint.ascent() + paint.descent()) / 2, paint);
    }
}
