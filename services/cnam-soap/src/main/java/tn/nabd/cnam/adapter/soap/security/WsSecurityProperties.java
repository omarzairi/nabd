package tn.nabd.cnam.adapter.soap.security;

import java.util.Map;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * WS-Security configuration ({@code cnam.ws-security}).
 *
 * @param users                 accepted UsernameToken users; a user with an empty password is disabled
 * @param timestampTimeToLive   maximum age in seconds of the wsu:Timestamp (WSDL: 5 minutes)
 * @param futureTimeToLive      tolerated clock skew in seconds for timestamps created in the future
 */
@ConfigurationProperties(prefix = "cnam.ws-security")
public record WsSecurityProperties(Map<String, Utilisateur> users, int timestampTimeToLive, int futureTimeToLive) {

    public WsSecurityProperties {
        users = users == null ? Map.of() : Map.copyOf(users);
    }

    /**
     * @param plainTextAllowed accept {@code PasswordText} (in addition to {@code PasswordDigest}) for this user —
     *                         only the gateway's edge-translation route needs it (ruling R3)
     */
    public record Utilisateur(String password, boolean plainTextAllowed) {

        public boolean actif() {
            return password != null && !password.isBlank();
        }

        @Override
        public String toString() {
            return "Utilisateur[password=****, plainTextAllowed=" + plainTextAllowed + "]";
        }
    }
}
