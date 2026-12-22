package app.lumo.tv;

import androidx.core.util.Supplier;
import androidx.media3.common.C;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.HttpDataSource.HttpDataSourceException;
import androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy.LoadErrorInfo;

import java.io.IOException;
import java.net.ProtocolException;
import java.net.NoRouteToHostException;
import java.net.UnknownHostException;
import javax.net.ssl.SSLException;

@UnstableApi
final class StreamRetryPolicy extends DefaultLoadErrorHandlingPolicy {
    private static final long[] RETRY_DELAYS_MS = {500, 1000, 2000, 4000, 5000};

    private static final int OFFLINE_RETRIES = 4;

    private final Supplier<Boolean> alive;

    /** @param alive whether the torrent is still downloading */
    StreamRetryPolicy(Supplier<Boolean> alive) {
        // The delay below decides when to stop. The minimum count would end a slow torrent early.
        super(Integer.MAX_VALUE);
        this.alive = alive;
    }

    @Override
    public long getRetryDelayMsFor(LoadErrorInfo error) {
        // Media3 reopens the HTTP source at the extractor's current byte position.
        int attempt = error.errorCount - 1;
        if (attempt < 0 || !isTransient(error.exception)) return C.TIME_UNSET;
        // Reopen a dropped body promptly while buffered samples can still play.
        if (attempt == 0 && error.exception instanceof HttpDataSourceException http
                && http.type == HttpDataSourceException.TYPE_READ
                && http.reason == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED) return 100;
        if (attempt < RETRY_DELAYS_MS.length) return RETRY_DELAYS_MS[attempt];
        // TorrServer sends nothing until a piece arrives, so a slow torrent looks like a timeout.
        // The player's own stall limit ends this.
        if (error.exception instanceof HttpDataSourceException http
                && http.reason == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT
                && alive.get()) return 1000;
        // Allow a Wi-Fi handover more time without extending HTTP server error retries.
        if (attempt < RETRY_DELAYS_MS.length + OFFLINE_RETRIES) {
            for (Throwable cause = error.exception.getCause(); cause != null; cause = cause.getCause()) {
                if (cause instanceof UnknownHostException || cause instanceof NoRouteToHostException) return 5000;
            }
        }
        return C.TIME_UNSET;
    }

    static boolean isTransient(IOException error) {
        if (error instanceof InvalidResponseCodeException) {
            int status = ((InvalidResponseCodeException) error).responseCode;
            return status == 408 || status == 429 || status == 500 || status == 502
                || status == 503 || status == 504;
        }
        if (!(error instanceof HttpDataSourceException)) return false;

        HttpDataSourceException http = (HttpDataSourceException) error;
        if (http.type == HttpDataSourceException.TYPE_CLOSE) return false;
        if (http.reason != PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED
            && http.reason != PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT) {
            return false;
        }
        for (Throwable cause = error.getCause(); cause != null; cause = cause.getCause()) {
            // Certificate errors surface on open. While reading, SSLException is a dropped connection.
            if (http.type == HttpDataSourceException.TYPE_OPEN
                && (cause instanceof SSLException || cause instanceof ProtocolException)) {
                return false;
            }
        }
        return true;
    }
}
