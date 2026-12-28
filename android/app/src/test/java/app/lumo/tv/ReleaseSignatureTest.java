package app.lumo.tv;

import static org.junit.Assert.assertThrows;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.util.Arrays;
import okio.ByteString;
import org.junit.Test;

public class ReleaseSignatureTest {
    @Test public void acceptsOnlySignedVersionAndDigest() throws Exception {
        // JDK 17 signs an independent fixture. Android verifies it with Tink.
        KeyPair pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        byte[] encoded = pair.getPublic().getEncoded();
        String publicKey = ByteString.of(Arrays.copyOfRange(encoded, encoded.length - 32, encoded.length)).hex();
        byte[] hash = new byte[32];
        Signature signer = Signature.getInstance("Ed25519");
        signer.initSign(pair.getPrivate());
        signer.update(("istvikoo/lumo-tv/v1\nv1.2.3\nLumo.apk\nsha256:"
                + ByteString.of(hash).hex() + "\n").getBytes(StandardCharsets.UTF_8));
        byte[] sig = signer.sign();
        ReleaseSignature.verify("v1.2.3", hash, sig, publicKey);
        assertThrows(GeneralSecurityException.class, () -> ReleaseSignature.verify("v1.2.4", hash, sig, publicKey));
        assertThrows(GeneralSecurityException.class, () -> ReleaseSignature.verify("v1.2.3", hash, new byte[0], publicKey));
        hash[0] = 1;
        assertThrows(GeneralSecurityException.class, () -> ReleaseSignature.verify("v1.2.3", hash, sig, publicKey));
    }
}
