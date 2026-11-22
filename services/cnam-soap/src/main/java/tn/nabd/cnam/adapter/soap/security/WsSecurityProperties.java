package tn.nabd.cnam.adapter.soap.security;

import java.util.List;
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
     * @param operations       operations (payload root local names) this user may call; empty = all operations
     */
    public record Utilisateur(String password, boolean plainTextAllowed, List<String> operations) {

        public Utilisateur {
            operations = operations == null ? List.of() : List.copyOf(operations);
        }

        public boolean actif() {
            return password != null && !password.isBlank();
        }

        public boolean autorise(String operation) {
            return operations.isEmpty() || operations.contains(operation);
        }

        @Override
        public String toString() {
            return "Utilisateur[password=****, plainTextAllowed=" + plainTextAllowed + ", operations=" + operations + "]";
        }
    }
}
