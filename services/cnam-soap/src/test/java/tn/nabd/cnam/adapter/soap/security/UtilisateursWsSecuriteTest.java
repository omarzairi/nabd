package tn.nabd.cnam.adapter.soap.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Map;
import javax.security.auth.callback.Callback;
import javax.security.auth.callback.UnsupportedCallbackException;
import org.apache.wss4j.common.WSS4JConstants;
import org.apache.wss4j.common.ext.WSPasswordCallback;
import org.junit.jupiter.api.Test;
import tn.nabd.cnam.adapter.soap.security.WsSecurityProperties.Utilisateur;

class UtilisateursWsSecuriteTest {

    private final UtilisateursWsSecurite utilisateurs = new UtilisateursWsSecurite(Map.of(
            "svc-hub", new Utilisateur("hub-secret", false, null),
            "svc-gateway", new Utilisateur("gateway-secret", true, null),
            "svc-desactive", new Utilisateur("", true, null)));

    private String motDePasseFourni(String user, String type) throws UnsupportedCallbackException {
        WSPasswordCallback callback = new WSPasswordCallback(user, null, type, WSPasswordCallback.USERNAME_TOKEN);
        utilisateurs.handle(new Callback[] {callback});
        return callback.getPassword();
    }

    @Test
    void digest_le_mot_de_passe_attendu_est_fourni_pour_chaque_utilisateur() throws Exception {
        assertThat(motDePasseFourni("svc-hub", WSS4JConstants.PASSWORD_DIGEST)).isEqualTo("hub-secret");
        assertThat(motDePasseFourni("svc-gateway", WSS4JConstants.PASSWORD_DIGEST)).isEqualTo("gateway-secret");
    }

    @Test
    void texte_clair_reserve_a_la_passerelle() throws Exception {
        assertThat(motDePasseFourni("svc-gateway", WSS4JConstants.PASSWORD_TEXT)).isEqualTo("gateway-secret");
        assertThat(motDePasseFourni("svc-hub", WSS4JConstants.PASSWORD_TEXT)).isNull();
    }

    @Test
    void tout_type_autre_que_digest_est_traite_comme_texte_clair() throws Exception {
        assertThat(motDePasseFourni("svc-hub", null)).isNull();
        assertThat(motDePasseFourni("svc-hub", "urn:type-inconnu")).isNull();
        assertThat(motDePasseFourni("svc-gateway", null)).isEqualTo("gateway-secret");
    }

    @Test
    void utilisateur_inconnu_ou_sans_mot_de_passe_ne_recoit_rien() throws Exception {
        assertThat(motDePasseFourni("svc-inconnu", WSS4JConstants.PASSWORD_DIGEST)).isNull();
        assertThat(motDePasseFourni("svc-desactive", WSS4JConstants.PASSWORD_DIGEST)).isNull();
    }

    @Test
    void autres_usages_non_supportes() {
        WSPasswordCallback signature = new WSPasswordCallback("svc-hub", WSPasswordCallback.SIGNATURE);
        assertThatThrownBy(() -> utilisateurs.handle(new Callback[] {signature}))
                .isInstanceOf(UnsupportedCallbackException.class);
    }

    @Test
    void le_mot_de_passe_n_apparait_pas_dans_la_configuration_affichee() {
        assertThat(new Utilisateur("hub-secret", false, null).toString()).doesNotContain("hub-secret");
    }
}
