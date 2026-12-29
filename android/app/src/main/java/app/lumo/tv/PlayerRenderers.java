package app.lumo.tv;

import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.SystemClock;

import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.Clock;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.container.NalUnitUtil;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlaybackException;
import androidx.media3.exoplayer.Renderer;
import androidx.media3.exoplayer.StandaloneMediaClock;
import androidx.media3.exoplayer.audio.AudioRendererEventListener;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;
import androidx.media3.exoplayer.audio.ForwardingAudioSink;
import androidx.media3.exoplayer.audio.MediaCodecAudioRenderer;
import androidx.media3.exoplayer.mediacodec.MediaCodecAdapter;
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector;
import androidx.media3.exoplayer.mediacodec.MediaCodecUtil;

import java.nio.ByteBuffer;
import java.util.ArrayList;

@UnstableApi
final class PlayerRenderers extends DefaultRenderersFactory {
    private final java.util.concurrent.ConcurrentHashMap<Long,DolbyCurve> curves = new java.util.concurrent.ConcurrentHashMap<>();
    volatile DolbyCurve currentCurve;
    /** Only the tone mapper uses the curves. */
    volatile boolean readCurves;

    void frame(long pts) {
        DolbyCurve curve = curves.remove(pts);
        if (curve != null) currentCurve = curve;
    }
    PlayerRenderers(Context context) {
        super(context);
        setEnableDecoderFallback(true);
    }

    @Override protected void buildVideoRenderers(Context context, int extensions,
            androidx.media3.exoplayer.mediacodec.MediaCodecSelector selector, boolean fallback,
            android.os.Handler handler, androidx.media3.exoplayer.video.VideoRendererEventListener listener,
            long joiningMs, java.util.ArrayList<androidx.media3.exoplayer.Renderer> renderers) {
        boolean mi = "MiTV-AFKR0".equals(Build.MODEL);
        renderers.add(new androidx.media3.exoplayer.video.MediaCodecVideoRenderer(context, getCodecAdapterFactory(), selector,
                joiningMs, fallback, handler, listener, MAX_DROPPED_VIDEO_FRAME_COUNT_TO_NOTIFY) {
            private boolean profile5;

            @Override protected int supportsFormat(androidx.media3.exoplayer.mediacodec.MediaCodecSelector selector,
                    Format format) throws MediaCodecUtil.DecoderQueryException {
                return super.supportsFormat(selector, playable(context, selector, format));
            }

            @Override protected androidx.media3.exoplayer.DecoderReuseEvaluation onInputFormatChanged(
                    androidx.media3.exoplayer.FormatHolder holder) throws androidx.media3.exoplayer.ExoPlaybackException {
                Format f = holder.format;
                try {
                    if (f != null) holder.format = playable(context, selector, f);
                } catch (MediaCodecUtil.DecoderQueryException ignored) {
                    // The original format reports the decoder error itself.
                }
                profile5 = mi && f != null && f.codecs != null && f.codecs.matches("(dvhe|dvh1)\\.05\\..*");
                curves.clear();
                currentCurve = null;
                return super.onInputFormatChanged(holder);
            }

            @Override protected void onQueueInputBuffer(androidx.media3.decoder.DecoderInputBuffer buffer)
                    throws androidx.media3.exoplayer.ExoPlaybackException {
                super.onQueueInputBuffer(buffer);
                if (!readCurves || !profile5 || buffer.isEncrypted()) return;
                DolbyCurve curve = DolbyCurve.read(buffer.data);
                if (curve != null) {
                    if (curves.size() >= 128) curves.clear();
                    curves.put(buffer.timeUs - getOutputStreamOffsetUs(), curve);
                }
            }

            @Override protected java.util.List<androidx.media3.exoplayer.mediacodec.MediaCodecInfo> getDecoderInfos(
                    MediaCodecSelector selector, Format format, boolean secure) throws MediaCodecUtil.DecoderQueryException {
                var all = super.getDecoderInfos(selector, format, secure);
                if (secure) return all;
                var others = new ArrayList<androidx.media3.exoplayer.mediacodec.MediaCodecInfo>();
                for (var decoder : all) if (!stalls(decoder.name, format, mi)) others.add(decoder);
                return others.isEmpty() ? all : others;
            }

            // Amlogic must allocate texture-compatible buffers when switching to GPU output.
            @Override protected boolean codecNeedsSetOutputSurfaceWorkaround(String name) {
                return (mi && name.startsWith("OMX.amlogic.")) || super.codecNeedsSetOutputSurfaceWorkaround(name);
            }
        });
    }

    /** This hardware decoder stops for good after a second or two of such a stream, without an error.
     * Seen on MiTV-AFKR0. Elsewhere only a small picture goes to the software decoder: it is cheap there. */
    static boolean stalls(String decoder, Format format, boolean mi) {
        return decoder.startsWith("OMX.amlogic.avc.decoder.awesome2") && referenceFrames(format) >= 15
            && (mi || (format.width > 0 && format.width * format.height <= 1024 * 576));
    }

    /** Reference frames an H.264 stream asks for, 0 when unknown. */
    static int referenceFrames(Format format) {
        if (!MimeTypes.VIDEO_H264.equals(format.sampleMimeType) || format.initializationData.isEmpty()) return 0;
        byte[] sps = format.initializationData.get(0);
        try {
            // The first four bytes are the start code.
            return NalUnitUtil.parseSpsNalUnit(sps, 4, sps.length).maxNumRefFrames;
        } catch (RuntimeException ignored) {
            return 0;
        }
    }

    // Media3 has no HEVC fallback for Profile 7, though its base layer is ordinary HDR10.
    // Profile 5 has no compatible base layer: HEVC would show wrong colors.
    static Format baseLayer(Format format) {
        if (!MimeTypes.VIDEO_DOLBY_VISION.equals(format.sampleMimeType) || format.codecs == null
                || !format.codecs.matches("(dvhe|dvh1)\\.07\\..*")) return format;
        return format.buildUpon().setSampleMimeType(MimeTypes.VIDEO_H265).setCodecs(null).build();
    }

    private static Format playable(Context context, androidx.media3.exoplayer.mediacodec.MediaCodecSelector selector,
            Format format)
            throws MediaCodecUtil.DecoderQueryException {
        Format base = baseLayer(format);
        if (base == format) return format;
        for (var decoder : selector.getDecoderInfos(format.sampleMimeType, false, false)) {
            if (decoder.isFormatFunctionallySupported(context, format)) return format;
        }
        return base;
    }

    @Override protected void buildAudioRenderers(Context context, int extensions, MediaCodecSelector selector,
            boolean fallback, AudioSink sink, Handler handler, AudioRendererEventListener listener,
            ArrayList<Renderer> renderers) {
        renderers.add(new SwitchingAudioRenderer(context, getCodecAdapterFactory(), selector, fallback, handler, listener, sink));
    }

    /** The picture follows the audio clock, and a new audio output stands still for its first 0.2 s or so.
     * After a track change during playback, run the clock on system time and start the new track
     * where the picture will be when its sound comes out. */
    private static final class SwitchingAudioRenderer extends MediaCodecAudioRenderer {
        private final StandaloneMediaClock bridge = new StandaloneMediaClock(Clock.DEFAULT);
        private boolean enabled, bridging, measuring, fed;
        private long positionUs, startedAt, firstUs;
        // How long this device's audio output took to start, corrected after every switch.
        private long leadUs = 250_000;

        SwitchingAudioRenderer(Context context, MediaCodecAdapter.Factory codecs, MediaCodecSelector selector,
                boolean fallback, Handler handler, AudioRendererEventListener listener, AudioSink sink) {
            super(context, codecs, selector, fallback, handler, listener, sink);
        }

        @Override protected void onEnabled(boolean joining, boolean mayRenderStartOfStream) throws ExoPlaybackException {
            super.onEnabled(joining, mayRenderStartOfStream);
            enabled = true;
        }

        @Override protected void onPositionReset(long positionUs, boolean joining, boolean toKeyframe) throws ExoPlaybackException {
            super.onPositionReset(positionUs, joining, toKeyframe);
            this.positionUs = positionUs;
            bridging = false;
        }

        @Override protected void onStarted() {
            super.onStarted();
            // A start or a seek waits for audio before it plays. Only a track change starts without any.
            if (enabled) {
                enabled = false;
                bridging = measuring = true;
                fed = false;
                startedAt = SystemClock.elapsedRealtime();
                bridge.setPlaybackParameters(getPlaybackParameters());
                firstUs = positionUs + (long) (leadUs * getPlaybackParameters().speed);
                bridge.resetPosition(positionUs);
            }
            if (bridging) bridge.start();
        }

        // Media3 would wait for the new sound and stop the picture that the bridge keeps moving.
        @Override public boolean isReady() {
            return super.isReady() || (bridging && isReadyForDecoding());
        }

        @Override protected void onStopped() {
            bridge.stop();
            measuring = false;
            super.onStopped();
        }

        @Override protected void onDisabled() {
            bridge.stop();
            bridging = false;
            super.onDisabled();
        }

        @Override protected boolean processOutputBuffer(long positionUs, long elapsedRealtimeUs, MediaCodecAdapter codec,
                ByteBuffer buffer, int index, int flags, int samples, long timeUs, boolean decodeOnly, boolean last,
                Format format) throws ExoPlaybackException {
            enabled = false;
            boolean early = bridging && timeUs < firstUs;
            if (bridging && !decodeOnly && !early && !fed) {
                fed = true;
                firstUs = timeUs;
            }
            return super.processOutputBuffer(positionUs, elapsedRealtimeUs, codec, buffer, index, flags, samples, timeUs,
                decodeOnly || early, last, format);
        }

        @Override public long getPositionUs() {
            long audioUs = super.getPositionUs();
            if (!bridging) return audioUs;
            // Until the sound clearly moves, never run past the point where it starts.
            if (!fed || audioUs <= firstUs + 30_000) return Math.min(bridge.getPositionUs(), Math.max(firstUs, audioUs));
            bridging = false;
            bridge.stop();
            if (measuring) leadUs = Math.min(1_000_000, (leadUs + (SystemClock.elapsedRealtime() - startedAt) * 1000) / 2);
            return audioUs;
        }
    }

    @Override protected AudioSink buildAudioSink(Context context, boolean floatOutput, boolean playbackParams) {
        AudioSink sink = new DefaultAudioSink.Builder(context)
            .setEnableFloatOutput(floatOutput)
            .setEnableAudioTrackPlaybackParams(playbackParams)
            .setAudioProcessors(new AudioProcessor[]{new FadeIn()})
            .build();

        // This Mi TV advertises Dolby passthrough but AudioFlinger rejects it (-38)
        // during track changes. Prefer the device decoder when one is available.
        if (!"MiTV-AFKR0".equals(Build.MODEL)) return sink;
        return new ForwardingAudioSink(sink) {
            @Override public boolean supportsFormat(Format format) {
                return !decode(format) && super.supportsFormat(format);
            }

            @Override public int getFormatSupport(Format format) {
                return decode(format) ? SINK_FORMAT_UNSUPPORTED : super.getFormatSupport(format);
            }

            private boolean decode(Format format) {
                String mime = format.sampleMimeType;
                if (!MimeTypes.AUDIO_AC3.equals(mime) && !MimeTypes.AUDIO_E_AC3.equals(mime)) return false;
                try {
                    return MediaCodecUtil.getDecoderInfo(mime, false, false) != null;
                } catch (MediaCodecUtil.DecoderQueryException ignored) {
                    return false;
                }
            }
        };
    }

    // Ramp the first 120 ms of decoded audio after a flush. Counting PCM frames keeps
    // the ramp aligned with the new audio even after a long rebuffer or paused seek.
    static final class FadeIn extends BaseAudioProcessor {
        private int frame, frames;

        @Override protected AudioFormat onConfigure(AudioFormat input) {
            return input.encoding == C.ENCODING_PCM_16BIT ? input : AudioFormat.NOT_SET;
        }

        @Override protected void onFlush() {
            frame = 0;
            frames = inputAudioFormat.sampleRate * 120 / 1000;
        }

        @Override public void queueInput(ByteBuffer input) {
            if (!input.hasRemaining()) return;
            ByteBuffer output = replaceOutputBuffer(input.remaining());
            while (frame < frames && input.remaining() >= inputAudioFormat.bytesPerFrame) {
                float gain = (float) frame++ / frames;
                for (int channel = 0; channel < inputAudioFormat.channelCount; channel++) {
                    output.putShort((short) (input.getShort() * gain));
                }
            }
            output.put(input);
            output.flip();
        }
    }
}
