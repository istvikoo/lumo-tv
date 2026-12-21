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
    PlayerRenderers(Context context) {
        super(context);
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
