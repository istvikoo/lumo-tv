package app.lumo.tv;

import com.google.crypto.tink.subtle.Ed25519Verify;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import okio.ByteString;

final class ReleaseSignature {
    static void verify(String tag, byte[] digest, byte[] signature, String publicKey)
            throws GeneralSecurityException {
        String message = "istvikoo/lumo-tv/v1\n" + tag + "\nLumo.apk\nsha256:"
                + ByteString.of(digest).hex() + "\n";
        new Ed25519Verify(ByteString.decodeHex(publicKey).toByteArray())
                .verify(signature, message.getBytes(StandardCharsets.UTF_8));
    }
}
