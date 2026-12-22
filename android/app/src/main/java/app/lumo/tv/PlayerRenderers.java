package app.lumo.tv;

import android.content.Context;
import android.os.Build;

import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;
import androidx.media3.exoplayer.audio.ForwardingAudioSink;
import androidx.media3.exoplayer.mediacodec.MediaCodecUtil;

import java.nio.ByteBuffer;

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
                return super.supportsFormat(selector, playable(selector, format));
            }

            @Override protected androidx.media3.exoplayer.DecoderReuseEvaluation onInputFormatChanged(
                    androidx.media3.exoplayer.FormatHolder holder) throws androidx.media3.exoplayer.ExoPlaybackException {
                Format f = holder.format;
                try {
                    if (f != null) holder.format = playable(selector, f);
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

            // Amlogic must allocate texture-compatible buffers when switching to GPU output.
            @Override protected boolean codecNeedsSetOutputSurfaceWorkaround(String name) {
                return (mi && name.startsWith("OMX.amlogic.")) || super.codecNeedsSetOutputSurfaceWorkaround(name);
            }
        });
    }

    // Media3 has no HEVC fallback for Profile 7, though its base layer is ordinary HDR10.
    // Profile 5 has no compatible base layer: HEVC would show wrong colors.
    static Format baseLayer(Format format) {
        if (!MimeTypes.VIDEO_DOLBY_VISION.equals(format.sampleMimeType) || format.codecs == null
                || !format.codecs.matches("(dvhe|dvh1)\\.07\\..*")) return format;
        return format.buildUpon().setSampleMimeType(MimeTypes.VIDEO_H265).setCodecs(null).build();
    }

    private static Format playable(androidx.media3.exoplayer.mediacodec.MediaCodecSelector selector, Format format)
            throws MediaCodecUtil.DecoderQueryException {
        Format base = baseLayer(format);
        if (base == format) return format;
        for (var decoder : selector.getDecoderInfos(format.sampleMimeType, false, false)) {
            if (decoder.isFormatFunctionallySupported(format)) return format;
        }
        return base;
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
