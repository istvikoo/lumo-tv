package app.lumo.tv;

import androidx.media3.common.C;
import androidx.media3.common.PlaybackException;
import androidx.media3.datasource.HttpDataSource.HttpDataSourceException;
import androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException;
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy.LoadErrorInfo;

import org.junit.Test;

import java.io.IOException;
import java.net.ProtocolException;
import java.net.SocketTimeoutException;
import java.util.Collections;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLHandshakeException;

import static org.junit.Assert.assertEquals;

public class StreamRetryPolicyTest {
    private boolean alive;
    private final StreamRetryPolicy policy = new StreamRetryPolicy(() -> alive);

    private long retryDelay(IOException error, int attempt) {
        return policy.getRetryDelayMsFor(new LoadErrorInfo(null, null, error, attempt));
    }

    private IOException httpStatus(int status) {
        return new InvalidResponseCodeException(status, null, null, Collections.emptyMap(), null, new byte[0]);
    }

    private IOException httpError(IOException cause, int reason, int type) {
        return new HttpDataSourceException(cause, null, reason, type);
    }

    @Test
    public void timeoutRetriesAreBounded() {
        IOException timeout = httpError(new SocketTimeoutException(),
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT, HttpDataSourceException.TYPE_READ);
        assertEquals(500, retryDelay(timeout, 1));
        assertEquals(1000, retryDelay(timeout, 2));
        assertEquals(2000, retryDelay(timeout, 3));
        assertEquals(4000, retryDelay(timeout, 4));
        assertEquals(5000, retryDelay(timeout, 5));
        assertEquals(C.TIME_UNSET, retryDelay(timeout, 6));
    }

    @Test
    public void slowTorrentKeepsRetryingTimeoutsOnly() {
        IOException timeout = httpError(new SocketTimeoutException(),
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT, HttpDataSourceException.TYPE_OPEN);
        alive = true;
        assertEquals(1000, retryDelay(timeout, 6));
        assertEquals(1000, retryDelay(timeout, 40));
        assertEquals(C.TIME_UNSET, retryDelay(httpStatus(503), 6));
        alive = false;
        assertEquals(C.TIME_UNSET, retryDelay(timeout, 40));
    }

    @Test
    public void temporaryHttpFailuresCanRecover() {
        for (int status : new int[]{408, 429, 500, 502, 503, 504}) {
            assertEquals(500, retryDelay(httpStatus(status), 1));
        }
        assertEquals(100, retryDelay(httpError(new ProtocolException("unexpected end of stream"),
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, HttpDataSourceException.TYPE_READ), 1));
        assertEquals(100, retryDelay(httpError(new SSLException("Read error: connection reset by peer"),
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, HttpDataSourceException.TYPE_READ), 1));
    }

    @Test
    public void offlineGraceDoesNotExtendServerRetries() {
        for (IOException cause : new IOException[]{new java.net.UnknownHostException(),
                new java.net.NoRouteToHostException()}) {
            IOException offline = httpError(cause, PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
                HttpDataSourceException.TYPE_OPEN);
            assertEquals(5000, retryDelay(offline, 6));
            assertEquals(5000, retryDelay(offline, 9));
            assertEquals(C.TIME_UNSET, retryDelay(offline, 10));
        }
        assertEquals(C.TIME_UNSET, retryDelay(httpStatus(503), 6));
    }

    @Test
    public void permanentFailuresStopImmediately() {
        for (int status : new int[]{400, 401, 403, 404, 410, 416, 501}) {
            assertEquals(C.TIME_UNSET, retryDelay(httpStatus(status), 1));
        }
        assertEquals(C.TIME_UNSET, retryDelay(httpError(new SSLHandshakeException("invalid certificate"),
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, HttpDataSourceException.TYPE_OPEN), 1));
        assertEquals(C.TIME_UNSET, retryDelay(httpError(new IOException(),
            PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE, HttpDataSourceException.TYPE_READ), 1));
        assertEquals(C.TIME_UNSET, retryDelay(new IOException(), 1));
    }
}
