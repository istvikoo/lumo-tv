package app.lumo.tv;

import androidx.media3.common.C;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.HttpDataSource.HttpDataSourceException;
import androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy.LoadErrorInfo;

import java.io.IOException;
import java.net.ProtocolException;
import javax.net.ssl.SSLException;

@UnstableApi
final class StreamRetryPolicy extends DefaultLoadErrorHandlingPolicy {
    private static final long[] RETRY_DELAYS_MS = {500, 1000, 2000, 4000, 5000};

    StreamRetryPolicy() {
        super(RETRY_DELAYS_MS.length);
    }

    @Override
    public long getRetryDelayMsFor(LoadErrorInfo error) {
        // Media3 reopens the HTTP source at the extractor's current byte position.
        int attempt = error.errorCount - 1;
        if (attempt < 0 || attempt >= RETRY_DELAYS_MS.length || !isTransient(error.exception)) {
            return C.TIME_UNSET;
        }
        return RETRY_DELAYS_MS[attempt];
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
            if (cause instanceof SSLException
                || (cause instanceof ProtocolException && http.type == HttpDataSourceException.TYPE_OPEN)) {
                return false;
            }
        }
        return true;
    }
}
