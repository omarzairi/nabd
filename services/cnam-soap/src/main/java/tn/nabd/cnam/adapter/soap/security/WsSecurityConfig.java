package tn.nabd.cnam.adapter.soap.security;

import org.apache.wss4j.common.cache.MemoryReplayCache;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * WS-Security on every operation: a {@code wsu:Timestamp} and a {@code wsse:UsernameToken} are both required
 * (missing one → fault), timestamps older than 5 minutes are rejected, nonces cannot be replayed.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(WsSecurityProperties.class)
public class WsSecurityConfig {

    private static final Logger LOG = LoggerFactory.getLogger(WsSecurityConfig.class);

    @Bean
    CnamWsSecurityInterceptor wsSecurityInterceptor(WsSecurityProperties proprietes) {
        long actifs = proprietes.users().values().stream().filter(WsSecurityProperties.Utilisateur::actif).count();
        if (actifs == 0) {
            LOG.warn("No WS-Security user has a password (CNAM_WS_PASSWORD_HUB / CNAM_WS_PASSWORD_GATEWAY):"
                    + " every SOAP request will be rejected");
        }
        CnamWsSecurityInterceptor intercepteur = new CnamWsSecurityInterceptor(proprietes.users());
        intercepteur.setValidationActions("Timestamp UsernameToken");
        intercepteur.setValidationCallbackHandler(new UtilisateursWsSecurite(proprietes.users()));
        intercepteur.setTimestampStrict(true);
        intercepteur.setValidationTimeToLive(proprietes.timestampTimeToLive());
        intercepteur.setFutureTimeToLive(proprietes.futureTimeToLive());
        intercepteur.setValidationReplayCache(new MemoryReplayCache());
        intercepteur.setSecureResponse(false);
        return intercepteur;
    }
}
