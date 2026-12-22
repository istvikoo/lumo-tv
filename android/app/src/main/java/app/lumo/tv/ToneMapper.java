package app.lumo.tv;

import android.content.Context;
import android.graphics.SurfaceTexture;
import android.opengl.GLSurfaceView;
import android.os.Build;
import android.os.SystemClock;
import android.view.Display;
import android.view.Surface;
import android.view.SurfaceView;
import android.view.ViewGroup;
import android.widget.Toast;

import androidx.media3.common.C;
import androidx.media3.common.ColorInfo;
import androidx.media3.common.Format;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.ui.PlayerView;

import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;
import static android.opengl.GLES30.*;
import static android.opengl.GLES11Ext.GL_TEXTURE_EXTERNAL_OES;

@UnstableApi
final class ToneMapper {
    static final int AUTO = 0, FORCE = 1, OFF = 2;
    private final Context context;
    private final ExoPlayer player;
    private final SurfaceView direct;
    private final ViewGroup frame;
    private Output output;
    private boolean failed;
    private int mode;

    ToneMapper(Context context, ExoPlayer player, PlayerView view) {
        this.context = context;
        this.player = player;
        direct = (SurfaceView) view.getVideoSurfaceView();
        frame = (ViewGroup) direct.getParent();
        mode = context.getSharedPreferences("video", 0).getInt("toneMap", AUTO);
    }

    void menu(PlayerMenus menus) {
        menus.showMenu(R.string.tone_title, context.getResources().getStringArray(R.array.tone_modes),
            mode, selected -> {
                mode = selected;
                context.getSharedPreferences("video", 0).edit().putInt("toneMap", mode).apply();
                failed = false;
                update(player.getCurrentTracks());
            });
    }

    private boolean supported(int transfer) {
        Display display = direct.getDisplay();
        if (Build.VERSION.SDK_INT < 24 || display == null) return false;
        for (int type : display.getHdrCapabilities().getSupportedHdrTypes()) {
            if (transfer == C.COLOR_TRANSFER_HLG ? type == Display.HdrCapabilities.HDR_TYPE_HLG
                    : type == Display.HdrCapabilities.HDR_TYPE_HDR10 || type == Display.HdrCapabilities.HDR_TYPE_HDR10_PLUS)
                return true;
        }
        return false;
    }

    void update(Tracks tracks) {
        Format video = null;
        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() != C.TRACK_TYPE_VIDEO) continue;
            for (int i = 0; i < group.length; i++) {
                if (group.isTrackSelected(i)) { video = group.getTrackFormat(i); break; }
            }
        }
        ColorInfo color = video == null || mode == OFF ? null : PlayerStats.streamColor(video);
        if (color == null || !ColorInfo.isTransferHdr(color)
                || (mode == AUTO && supported(color.colorTransfer))) {
            close();
            failed = false;
            return;
        }
        if (failed || (output != null && output.color.equals(color))) return;
        close();
        if (video.drmInitData != null || (color.colorSpace != C.COLOR_SPACE_BT2020
                && color.colorSpace != Format.NO_VALUE) || Build.VERSION.SDK_INT < 24 ||
                ((android.app.ActivityManager)context.getSystemService(Context.ACTIVITY_SERVICE))
                    .getDeviceConfigurationInfo().reqGlEsVersion < 0x30000) {
            unavailable();
            return;
        }
        output = new Output(color);
        frame.addView(output, 1, new ViewGroup.LayoutParams(-1, -1));
        direct.postDelayed(output.watchdog, 1000);
    }

    String status() {
        return failed ? context.getString(R.string.tone_failed)
            : output != null && output.frames > 0 ? "HDR → SDR" : "";
    }

    private void unavailable() {
        close();
        failed = true;
        Toast.makeText(context, R.string.tone_failed, Toast.LENGTH_LONG).show();
    }

    void close() {
        Output old = output;
        if (old == null) return;
        output = null;
        direct.removeCallbacks(old.watchdog);
        if (old.surface != null) player.setVideoSurfaceView(direct);
        frame.removeView(old);
        if (old.surface != null) old.surface.release();
        if (old.input != null) old.input.release();
    }

    private final class Output extends GLSurfaceView implements GLSurfaceView.Renderer {
        final ColorInfo color;
        private SurfaceTexture input;
        private Surface surface;
        private int program, matrixLocation;
        private final float[] matrix = new float[16];
        volatile int frames;
        private int lastFrames;
        private long lastProgress = SystemClock.elapsedRealtime();
        private final Runnable watchdog = new Runnable() {
            public void run() {
                if (output != Output.this) return;
                long now = SystemClock.elapsedRealtime();
                if (!player.isPlaying() || frames != lastFrames) {
                    lastProgress = now;
                    lastFrames = frames;
                } else if (now - lastProgress >= 3000) {
                    unavailable();
                    return;
                }
                direct.postDelayed(this, 1000);
            }
        };

        Output(ColorInfo color) {
            super(context);
            this.color = color;
            setEGLContextClientVersion(3);
            setEGLConfigChooser(8, 8, 8, 0, 0, 0);
            setZOrderMediaOverlay(true);
            setRenderer(this);
            setRenderMode(RENDERMODE_WHEN_DIRTY);
        }

        private void fail() {
            android.util.Log.w("ToneMapper", "GPU conversion unavailable");
            direct.post(() -> { if (output == this) unavailable(); });
        }

        public void onSurfaceCreated(GL10 gl, EGLConfig config) {
            try {
                if (input != null || !glGetString(GL_EXTENSIONS).contains("GL_EXT_YUV_target")) {
                    fail();
                    return;
                }
                program = glCreateProgram();
                int[] value = new int[1];
                shader(GL_VERTEX_SHADER, R.raw.tone_vertex);
                shader(GL_FRAGMENT_SHADER, R.raw.tone_fragment);
                glLinkProgram(program);
                glGetProgramiv(program, GL_LINK_STATUS, value, 0);
                if (value[0] == 0) throw new IllegalStateException(glGetProgramInfoLog(program));
                glUseProgram(program);
                matrixLocation = glGetUniformLocation(program, "transform");
                glUniform1i(glGetUniformLocation(program, "hlg"), color.colorTransfer == C.COLOR_TRANSFER_HLG ? 1 : 0);
                glUniform1i(glGetUniformLocation(program, "fullRange"), color.colorRange == C.COLOR_RANGE_FULL ? 1 : 0);
                glGenTextures(1, value, 0);
                glBindTexture(GL_TEXTURE_EXTERNAL_OES, value[0]);
                glTexParameteri(GL_TEXTURE_EXTERNAL_OES, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
                glTexParameteri(GL_TEXTURE_EXTERNAL_OES, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
                input = new SurfaceTexture(value[0]);
                input.setOnFrameAvailableListener(t -> requestRender());
                direct.post(() -> {
                    if (output != this) return;
                    surface = new Surface(input);
                    player.setVideoSurface(surface);
                });
            } catch (Exception e) {
                android.util.Log.w("ToneMapper", "Initialization", e);
                fail();
            }
        }

        private void shader(int type, int resource) throws java.io.IOException {
            int shader = glCreateShader(type);
            try (java.io.InputStream in = getResources().openRawResource(resource);
                 java.util.Scanner scanner = new java.util.Scanner(in, "UTF-8")) {
                glShaderSource(shader, scanner.useDelimiter("\\A").next());
            }
            glCompileShader(shader);
            int[] ok = new int[1];
            glGetShaderiv(shader, GL_COMPILE_STATUS, ok, 0);
            if (ok[0] == 0) throw new IllegalStateException(glGetShaderInfoLog(shader));
            glAttachShader(program, shader);
            glDeleteShader(shader);
        }

        public void onSurfaceChanged(GL10 gl, int width, int height) { glViewport(0, 0, width, height); }

        public void onDrawFrame(GL10 gl) {
            if (input == null) return;
            try {
                input.updateTexImage();
                if (input.getTimestamp() == 0 && frames == 0) return;
                input.getTransformMatrix(matrix);
                glUniformMatrix4fv(matrixLocation, 1, false, matrix, 0);
                glDrawArrays(GL_TRIANGLES, 0, 3);
                if (glGetError() != GL_NO_ERROR) { fail(); return; }
                frames++;
            } catch (RuntimeException e) { fail(); }
        }
    }
}
