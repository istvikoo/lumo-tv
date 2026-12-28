package app.lumo.tv;

import android.content.Context;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaFormat;
import android.os.Build;
import android.os.SystemClock;
import android.view.Display;
import android.view.WindowManager;

import java.nio.ByteBuffer;
import java.util.ArrayList;

import androidx.media3.common.C;
import androidx.media3.common.ColorInfo;
import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.container.NalUnitUtil;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.TransferListener;
import androidx.media3.exoplayer.DecoderCounters;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.analytics.AnalyticsListener;

@UnstableApi
final class PlayerStats implements AnalyticsListener {
    private static final String UNKNOWN = "—";
    private final Context context;
    private final ExoPlayer player;
    private final long fileBytes;
    private final long createdAt = SystemClock.elapsedRealtime();
    private final ReadRate readRate = new ReadRate();
    public final TransferListener transfer = readRate;
    private String videoDecoder = UNKNOWN, audioDecoder = UNKNOWN;
    private String videoKind = "", audioKind = "";
    private volatile Format hdrPlusFormat;
    volatile float scenePeak;
    private Format lastInput;
    private volatile FrameRate frameRate = new FrameRate();
    private Format reportedVideo;
    private ColorInfo reportedColor;
    private long firstFrame = -1, stallStart = -1, stallMs;
    private long seekStart = -1, lastSeekMs = -1;
    private int stalls, seeks;
    private boolean played;
    final BufferForecast forecast = new BufferForecast();
    final StreamHistory history = new StreamHistory();
    private long lastSampleSeek = -1;

    void sample(float downloadMbps) {
        float speed = player.getPlaybackParameters().speed;
        long duration = player.getDuration();
        long buffered = player.getTotalBufferedDuration();
        float demand = duration > 0 && fileBytes > 0 ? fileBytes * .008f * speed / duration : Float.NaN;
        DecoderCounters counters = player.getVideoDecoderCounters();
        if (counters != null) counters.ensureUpdated();
        boolean seeking = seekStart >= 0 || (lastSampleSeek >= 0 && seeks != lastSampleSeek);
        lastSampleSeek = seeks;
        long second = SystemClock.elapsedRealtime() / 1000;
        float ahead = buffered / (1000f * speed);
        float read = (float)(readBitsPerSecond() / 1_000_000);
        boolean nearEnd = duration > 0 && player.getBufferedPosition() >= duration - 250;
        forecast.sample(second, ahead, read, downloadMbps, demand, speed,
            player.isPlaying() && !seeking && !nearEnd, player.isLoading());
        history.sample(second, ahead, read, downloadMbps, demand,
            counters == null ? -1 : counters.droppedBufferCount, !player.getPlayWhenReady(), seeking,
            player.getPlaybackState() == Player.STATE_BUFFERING, nearEnd);
    }

    final PlayerRenderers renderers;

    PlayerStats(Context localized, ExoPlayer player, long fileBytes, PlayerRenderers renderers) {
        this.renderers = renderers;
        this.context = localized;
        this.player = player;
        this.fileBytes = fileBytes;
        player.addAnalyticsListener(this);
        // Playback thread. Do not retain codec-owned buffers or update UI here.
        player.setVideoFrameMetadataListener((pts, release, input, output) -> {
            renderers.frame(pts);
            if (lastInput != input) {
                lastInput = input;
                hdrPlusFormat = null;
                scenePeak = 0;
                frameRate = new FrameRate();
            }
            frameRate.add(pts);
            ByteBuffer data = hdrPlus(output);
            if (data != null) {
                hdrPlusFormat = input;
                scenePeak = maxScl(data);
            }
        });
    }

    private static ByteBuffer hdrPlus(MediaFormat output) {
        if (Build.VERSION.SDK_INT < 29 || output == null
                || !output.containsKey(MediaFormat.KEY_HDR10_PLUS_INFO)) return null;
        try {
            ByteBuffer data = output.getByteBuffer(MediaFormat.KEY_HDR10_PLUS_INFO);
            return data != null && data.hasRemaining() ? data : null;
        } catch (ClassCastException ignored) {
            return null;
        }
    }

    // ST 2094-40, one window without a targeted-display peak grid. MaxSCL units are 0.1 nit.
    static float maxScl(ByteBuffer data) {
        int p = data.position();
        if (data.remaining() < 18 || (data.get(p) & 255) != 0xb5 || data.get(p+1) != 0
                || data.get(p+2) != 60 || data.get(p+3) != 0 || data.get(p+4) != 1
                || data.get(p+5) != 4 || data.get(p+6) != 1 || (data.get(p+7) & 192) != 64
                || (data.get(p+10) & 4) != 0) return 0;
        int bit = 7 * 8 + 2 + 27 + 1;
        int peak = 0;
        for (int channel = 0; channel < 3; channel++) {
            int value = 0;
            for (int i = 0; i < 17; i++, bit++)
                value = (value << 1) | ((data.get(p + bit / 8) >> (7 - bit % 8)) & 1);
            peak = Math.max(peak, value);
        }
        return peak <= 100000 ? peak / 10f : 0;
    }

    private String decoderKind(String name) {
        if (Build.VERSION.SDK_INT < 29) return "";
        try {
            for (MediaCodecInfo info : new MediaCodecList(MediaCodecList.ALL_CODECS).getCodecInfos()) {
                if (info.isEncoder() || !name.equals(info.getName())) continue;
                if (info.isHardwareAccelerated()) return " · " + context.getString(R.string.stats_hw);
                if (info.isSoftwareOnly()) return " · " + context.getString(R.string.stats_sw);
                break;
            }
        } catch (RuntimeException ignored) {
            // A vendor codec query must not interrupt playback.
        }
        return "";
    }

    private String displayHdr() {
        if (Build.VERSION.SDK_INT < 24) return UNKNOWN;
        WindowManager wm = (WindowManager) context.getSystemService(Context.WINDOW_SERVICE);
        if (wm == null) return UNKNOWN;
        Display display = wm.getDefaultDisplay();
        if (display == null || !display.isValid()) return UNKNOWN;
        ArrayList<String> types = new ArrayList<>();
        for (int type : display.getHdrCapabilities().getSupportedHdrTypes()) {
            switch (type) {
                case Display.HdrCapabilities.HDR_TYPE_DOLBY_VISION: types.add("Dolby Vision"); break;
                case Display.HdrCapabilities.HDR_TYPE_HDR10: types.add("HDR10"); break;
                case Display.HdrCapabilities.HDR_TYPE_HDR10_PLUS: types.add("HDR10+"); break;
                case Display.HdrCapabilities.HDR_TYPE_HLG: types.add("HLG"); break;
            }
        }
        return types.isEmpty() ? context.getString(R.string.stats_hdr_none) : android.text.TextUtils.join(", ", types);
    }

    @Override public void onVideoDecoderInitialized(EventTime event, String decoder, long timestamp, long duration) {
        videoDecoder = decoder;
        videoKind = decoderKind(decoder);
    }

    @Override public void onVideoDecoderReleased(EventTime event, String decoder) {
        if (videoDecoder.equals(decoder)) {
            videoDecoder = UNKNOWN;
            videoKind = "";
        }
    }

    @Override public void onAudioDecoderInitialized(EventTime event, String decoder, long timestamp, long duration) {
        audioDecoder = decoder;
        audioKind = decoderKind(decoder);
    }

    @Override public void onAudioDecoderReleased(EventTime event, String decoder) {
        if (audioDecoder.equals(decoder)) {
            audioDecoder = UNKNOWN;
            audioKind = "";
        }
    }

    @Override public void onRenderedFirstFrame(EventTime event, Object output, long renderTimeMs) {
        if (firstFrame < 0) firstFrame = Math.max(0, renderTimeMs - createdAt);
    }

    @Override public void onPositionDiscontinuity(EventTime event, Player.PositionInfo oldPosition,
            Player.PositionInfo newPosition, int reason) {
        if (reason != Player.DISCONTINUITY_REASON_SEEK) return;
        stopStall(event.realtimeMs);
        seeks++;
        seekStart = event.realtimeMs;
    }

    @Override public void onEvents(Player current, Events events) {
        long now = SystemClock.elapsedRealtime();
        int state = current.getPlaybackState();
        if (seekStart >= 0 && state == Player.STATE_READY) {
            lastSeekMs = now - seekStart;
            seekStart = -1;
        }
        // A decoded frame can arrive before the startup buffer is ready.
        if (current.isPlaying()) played = true;
        if (played && firstFrame >= 0 && seekStart < 0 && state == Player.STATE_BUFFERING && current.getPlayWhenReady()) {
            if (stallStart < 0) {
                stallStart = now;
                stalls++;
            }
        } else {
            stopStall(now);
        }
    }

    private void stopStall(long now) {
        if (stallStart >= 0) {
            stallMs += Math.max(0, now - stallStart);
            stallStart = -1;
        }
    }

    long rangeFirstByteMs() { return readRate.rangeFirstByteMs; }

    double readBitsPerSecond() { return readRate.bitsPerSecond(); }

    private static void add(java.util.List<String[]> rows, Context context, int label, String value) {
        rows.add(new String[]{context.getString(label), value});
    }

    /** What is playing. */
    void media(java.util.List<String[]> rows) {
        Format video = player.getVideoFormat(), audio = player.getAudioFormat();
        String picture = UNKNOWN, range = UNKNOWN, sound = UNKNOWN;
        if (video != null) {
            if (reportedVideo != video) {
                reportedVideo = video;
                reportedColor = streamColor(video);
            }
            range = dynamicRange(video, video.equals(hdrPlusFormat), reportedColor);
            picture = codec(video)
                + (video.width > 0 && video.height > 0 ? " · " + video.width + "×" + video.height : "")
                + (fps(video) > 0 ? " · " + context.getString(R.string.stats_fps, fps(video)) : "");
        }
        if (audio != null) sound = codec(audio)
            + (audio.channelCount > 0 ? " · " + context.getString(R.string.stats_channels, audio.channelCount) : "")
            + (audio.sampleRate > 0 ? " · " + context.getString(R.string.stats_khz, audio.sampleRate / 1000.0) : "")
            + (audio.language == null || audio.language.equals("und") ? "" : " · " + audio.language);
        add(rows, context, R.string.stats_video, picture);
        add(rows, context, R.string.stats_range, range);
        add(rows, context, R.string.stats_audio, sound);
        DecoderCounters counters = player.getVideoDecoderCounters();
        if (counters != null) counters.ensureUpdated();
        add(rows, context, R.string.stats_frames, counters == null ? UNKNOWN : context.getString(
            R.string.stats_frame_counts, counters.renderedOutputBufferCount, counters.droppedBufferCount));
    }

    /** Rarely needed facts, for reports about problems. */
    void diagnostics(java.util.List<String[]> rows) {
        long now = SystemClock.elapsedRealtime(), duration = player.getDuration();
        long elapsedStall = stallMs + (stallStart < 0 ? 0 : now - stallStart);
        add(rows, context, R.string.stats_video_decoder, videoDecoder + videoKind);
        add(rows, context, R.string.stats_audio_decoder, audioDecoder + audioKind);
        add(rows, context, R.string.stats_display_hdr, displayHdr());
        add(rows, context, R.string.stats_rates, (fileBytes > 0 && duration > 0
            ? "≈" + rate(fileBytes * 8000.0 / duration) : UNKNOWN) + " · " + rate(readRate.bitsPerSecond()));
        add(rows, context, R.string.stats_start_stalls, seconds(firstFrame) + " · " + stalls + " (" + seconds(elapsedStall) + ")");
        add(rows, context, R.string.stats_seeks, seeks + " (" + seconds(seekStart < 0 ? lastSeekMs : now - seekStart) + ")");
    }

    private float fps(Format video) { return video.frameRate > 0 ? video.frameRate : frameRate.value; }

    /** Short facts for the panel: resolution, codec, frame rate, dynamic range, surround sound. */
    java.util.List<String> badges() {
        java.util.List<String> badges = new ArrayList<>();
        Format video = player.getVideoFormat(), audio = player.getAudioFormat();
        if (video != null) {
            String size = resolution(video.width, video.height), range = shortRange(video, video.equals(hdrPlusFormat));
            if (!size.isEmpty()) badges.add(size);
            String codec = baseCodec(video);
            if (!codec.equals(UNKNOWN)) badges.add(codec);
            if (fps(video) > 0) badges.add(Math.round(fps(video)) + " fps");
            if (!range.isEmpty()) badges.add(range);
        }
        if (audio != null && audio.channelCount > 2) badges.add(audio.channelCount == 6 ? "5.1"
            : audio.channelCount == 8 ? "7.1" : context.getString(R.string.stats_channels, audio.channelCount));
        return badges;
    }

    // Films are often cropped, so either side may tell the class.
    static String resolution(int width, int height) {
        if (width >= 3200 || height >= 2000) return "4K";
        if (width >= 1800 || height >= 1000) return "1080p";
        if (width >= 1200 || height >= 700) return "720p";
        return height > 0 ? height + "p" : "";
    }

    static String shortRange(Format video, boolean plus) {
        String range = dynamicRange(video, plus);
        for (String name : new String[]{"Dolby Vision", "HDR10+", "HDR10"}) if (range.startsWith(name)) return name;
        return range.startsWith("HDR (HLG)") ? "HLG" : range.startsWith("HDR") ? "HDR" : "";
    }

    // Dolby Vision has its own badge, so name the codec under it.
    static String baseCodec(Format video) {
        if (!MimeTypes.VIDEO_DOLBY_VISION.equals(video.sampleMimeType)) return codec(video);
        String codecs = video.codecs == null ? "" : video.codecs;
        return codecs.startsWith("dvh") ? "HEVC" : codecs.startsWith("dva") ? "H.264"
            : codecs.startsWith("dav1") ? "AV1" : UNKNOWN;
    }

    static String codec(Format format) {
        if (format.sampleMimeType == null) return UNKNOWN;
        switch (format.sampleMimeType) {
            case MimeTypes.VIDEO_H264: return "H.264";
            case MimeTypes.VIDEO_H265: return "HEVC";
            case MimeTypes.VIDEO_AV1: return "AV1";
            case MimeTypes.VIDEO_VP9: return "VP9";
            case MimeTypes.VIDEO_VP8: return "VP8";
            case MimeTypes.VIDEO_MPEG2: return "MPEG-2";
            case MimeTypes.VIDEO_MP4V: return "MPEG-4";
            case MimeTypes.VIDEO_VC1: return "VC-1";
            case MimeTypes.VIDEO_DOLBY_VISION: return "Dolby Vision";
            case MimeTypes.AUDIO_AAC: return "AAC";
            case MimeTypes.AUDIO_AC3: return "AC-3";
            case MimeTypes.AUDIO_E_AC3: return "E-AC-3";
            case MimeTypes.AUDIO_E_AC3_JOC: return "E-AC-3 JOC";
            case MimeTypes.AUDIO_TRUEHD: return "TrueHD";
            case MimeTypes.AUDIO_DTS: return "DTS";
            case MimeTypes.AUDIO_DTS_HD: return "DTS-HD";
            case MimeTypes.AUDIO_DTS_X: return "DTS:X";
            default: return format.sampleMimeType.replaceFirst("^(video|audio)/", "");
        }
    }

    // Matroska may omit Colour even when the HEVC SPS carries the transfer function.
    static ColorInfo streamColor(Format video) {
        ColorInfo color = video.colorInfo;
        boolean dvBase = MimeTypes.VIDEO_DOLBY_VISION.equals(video.sampleMimeType)
            && video.codecs != null && video.codecs.matches("(dvhe|dvh1|hev1|hvc1)\\.0[78]\\..*");
        if ((!MimeTypes.VIDEO_H265.equals(video.sampleMimeType) && !dvBase)
                || (color != null && color.colorTransfer != Format.NO_VALUE
                    && color.colorSpace != Format.NO_VALUE && color.lumaBitdepth > 0)) return color;
        for (byte[] data : video.initializationData) {
            boolean[] prefixFlags = new boolean[3];
            int start = NalUnitUtil.findNalUnit(data, 0, data.length, prefixFlags);
            while (start + 5 < data.length) {
                int end = NalUnitUtil.findNalUnit(data, start + 3, data.length, prefixFlags);
                if (NalUnitUtil.getH265NalUnitType(data, start) == 33) {
                    try {
                        NalUnitUtil.H265SpsData sps = NalUnitUtil.parseH265SpsNalUnit(data, start + 3, end, null);
                        ColorInfo.Builder result = color == null ? new ColorInfo.Builder() : color.buildUpon();
                        if (color == null || color.colorTransfer == Format.NO_VALUE)
                            result.setColorTransfer(sps.colorTransfer);
                        if (color == null || color.colorSpace == Format.NO_VALUE)
                            result.setColorSpace(sps.colorSpace);
                        if (color == null || color.lumaBitdepth <= 0)
                            result.setLumaBitdepth(8 + sps.bitDepthLumaMinus8);
                        return result.build();
                    } catch (RuntimeException malformedSps) {
                        // A truncated parameter set must not break the statistics panel.
                    }
                }
                start = end;
            }
        }
        return color;
    }

    static String dynamicRange(Format video, boolean plus) {
        return dynamicRange(video, plus, streamColor(video));
    }

    private static String dynamicRange(Format video, boolean plus, ColorInfo color) {
        String range;
        if (MimeTypes.VIDEO_DOLBY_VISION.equals(video.sampleMimeType)) {
            range = "Dolby Vision" + (video.codecs == null ? "" : " (" + video.codecs + ")");
        } else if (plus) {
            range = "HDR10+";
        } else if (color == null) {
            return UNKNOWN;
        } else switch (color.colorTransfer) {
            case C.COLOR_TRANSFER_ST2084:
                range = color.colorSpace == C.COLOR_SPACE_BT2020 && color.lumaBitdepth == 10
                    ? "HDR10 (PQ)" : "HDR (PQ)";
                break;
            case C.COLOR_TRANSFER_HLG: range = "HDR (HLG)"; break;
            case C.COLOR_TRANSFER_SDR:
            case C.COLOR_TRANSFER_SRGB: range = "SDR"; break;
            default: range = UNKNOWN;
        }
        return color != null && color.lumaBitdepth > 0 ? range + " " + color.lumaBitdepth + "-bit" : range;
    }

    private String rate(double bitsPerSecond) {
        return context.getString(R.string.stats_mbps, bitsPerSecond / 1_000_000);
    }

    private String seconds(long ms) {
        return ms < 0 ? UNKNOWN : context.getString(R.string.stats_seconds, ms / 1000.0);
    }

    /** Matroska streams carry no frame rate, so measure it once from the frame timestamps. */
    static final class FrameRate {
        private final long[] steps = new long[48];
        private int count;
        private long last = C.TIME_UNSET;
        volatile float value;

        void add(long ptsUs) {
            if (value > 0) return;
            long step = ptsUs - last;
            boolean first = last == C.TIME_UNSET;
            last = ptsUs;
            if (first) return;
            // A seek starts the measurement again.
            if (step <= 0 || step > 250_000) {
                count = 0;
                return;
            }
            steps[count++] = step;
            if (count < steps.length) return;
            long[] sorted = steps.clone();
            java.util.Arrays.sort(sorted);
            float usual = sorted[count / 2];
            long frames = 0, time = 0;
            for (long item : steps) {
                // A dropped frame leaves a step of two frames.
                frames += Math.max(1, Math.round(item / usual));
                time += item;
            }
            value = frames * 1_000_000f / time;
        }
    }

    // Recent wall-clock read throughput includes idle time between HTTP reads.
    // Buckets are updated on the loader thread and sampled on the UI thread.
    private static final class ReadRate implements TransferListener {
        private final long[] times = {-1, -1, -1, -1};
        private final long[] bytes = new long[times.length];
        private long firstRead = -1;
        private volatile long rangeFirstByteMs = -1;

        @Override public void onTransferInitializing(DataSource source, DataSpec spec, boolean network) {}
        @Override public void onTransferStart(DataSource source, DataSpec spec, boolean network) {
            if (network) rangeFirstByteMs = -1;
        }
        @Override public void onTransferEnd(DataSource source, DataSpec spec, boolean network) {}

        @Override public synchronized void onBytesTransferred(DataSource source, DataSpec spec,
                boolean network, int count) {
            if (!network) return;
            long now = SystemClock.elapsedRealtime();
            if (rangeFirstByteMs < 0) rangeFirstByteMs = now;
            if (firstRead < 0) firstRead = now;
            long second = now / 1000;
            int index = (int) (second % times.length);
            if (times[index] != second) {
                times[index] = second;
                bytes[index] = 0;
            }
            bytes[index] += count;
        }

        synchronized double bitsPerSecond() {
            long now = SystemClock.elapsedRealtime();
            if (firstRead < 0) return 0;
            long earliestSecond = now / 1000 - 3;
            long sum = 0;
            for (int i = 0; i < times.length; i++) {
                if (times[i] >= earliestSecond) sum += bytes[i];
            }
            long windowMs = Math.max(100, now - Math.max(firstRead, earliestSecond * 1000));
            return sum * 8000.0 / windowMs;
        }
    }
}
