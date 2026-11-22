package tn.nabd.cnam.adapter.soap.security;

import java.util.Map;
import javax.security.auth.callback.Callback;
import javax.security.auth.callback.CallbackHandler;
import javax.security.auth.callback.UnsupportedCallbackException;
import org.apache.wss4j.common.WSS4JConstants;
import org.apache.wss4j.common.ext.WSPasswordCallback;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tn.nabd.cnam.adapter.soap.security.WsSecurityProperties.Utilisateur;

/**
 * Password source of the UsernameToken validation. WSS4J computes and compares the digest (or compares the plain
 * password) itself; this handler only supplies the expected password, and supplies none — so authentication fails —
 * for an unknown or disabled user, or for a {@code PasswordText} token of a user who must send a digest.
 */
final class UtilisateursWsSecurite implements CallbackHandler {

    private static final Logger LOG = LoggerFactory.getLogger(UtilisateursWsSecurite.class);

    private final Map<String, Utilisateur> utilisateurs;

    UtilisateursWsSecurite(Map<String, Utilisateur> utilisateurs) {
        this.utilisateurs = Map.copyOf(utilisateurs);
    }

    @Override
    public void handle(Callback[] callbacks) throws UnsupportedCallbackException {
        for (Callback callback : callbacks) {
            if (!(callback instanceof WSPasswordCallback motDePasse)
                    || motDePasse.getUsage() != WSPasswordCallback.USERNAME_TOKEN) {
                throw new UnsupportedCallbackException(callback, "Only UsernameToken passwords are supported");
            }
            Utilisateur utilisateur = utilisateurs.get(motDePasse.getIdentifier());
            if (utilisateur == null || !utilisateur.actif()) {
                LOG.warn("WS-Security: unknown or disabled user '{}'", motDePasse.getIdentifier());
                continue;
            }
            // Anything but a digest (PasswordText, a missing or unknown Type) is a clear-text comparison.
            if (!WSS4JConstants.PASSWORD_DIGEST.equals(motDePasse.getType()) && !utilisateur.plainTextAllowed()) {
                LOG.warn("WS-Security: non-digest password refused for user '{}' (PasswordDigest required)",
                        motDePasse.getIdentifier());
                continue;
            }
            motDePasse.setPassword(utilisateur.password());
        }
    }
}
