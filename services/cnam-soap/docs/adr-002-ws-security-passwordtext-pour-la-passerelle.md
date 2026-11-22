---
status: accepted
date: 2026-11-22
decision-makers: équipe Nabd (tâche 3, cnam-soap) — décision R3 du contrôleur
---

# ADR-002 — WS-Security : UsernameToken + Timestamp obligatoires, `PasswordText` réservé à la passerelle

## Contexte et énoncé du problème

Le WSDL exige sur toutes les opérations un en-tête WS-Security 1.1 avec un `wsse:UsernameToken` (mot de passe
*digest*) et un `wsu:Timestamp` de durée de vie maximale 5 minutes, et un rejet par faute `wsse:FailedAuthentication`.
Deux appelants existent : `svc-hub` (integration-hub, client SOAP Java) et `svc-gateway`, la route APISIX
`/api/cnam-json/droits` de traduction JSON → SOAP en périphérie, dont le modèle Lua ne sait pas calculer un
`PasswordDigest` (SHA-1 du nonce, de la date et du mot de passe) et envoie donc `PasswordText` (décision R3).

## Facteurs de décision

* Ne pas affaiblir le chemin nominal (hub) pour accommoder la démonstration en périphérie.
* Aucun mot de passe par défaut, aucun mot de passe dans les logs.
* Rejeu : un nonce déjà vu doit être refusé.

## Options envisagées

1. Accepter `PasswordText` pour tous les utilisateurs.
2. Refuser `PasswordText` (la route de la passerelle ne fonctionne pas).
3. Accepter `PasswordDigest` pour tous et `PasswordText` uniquement pour `svc-gateway`.

## Résultat de la décision

Option 3, avec `Wss4jSecurityInterceptor` (WSS4J 4.0.3) : actions de validation `Timestamp UsernameToken`
(l'absence de l'une ou de l'autre est une faute), horodatage strict à 300 s, tolérance de dérive future 60 s,
fraîcheur du `Created` du jeton 300 s (WSS4J), cache de rejeu des nonces en mémoire. Le gestionnaire de mots de passe
fournit le mot de passe attendu à WSS4J ; il n'en fournit aucun — donc l'authentification échoue — pour un utilisateur
inconnu ou désactivé (variable vide) ou pour un jeton `PasswordText` d'un utilisateur tenu au *digest*.
Après l'authentification, une politique d'accès s'applique : `svc-gateway` ne peut appeler que
`verifierDroitsCNAM` (portée de la décision R3, `cnam.ws-security.users.svc-gateway.operations`) et tout mot de passe
autre que *digest* (y compris sans attribut `Type`) exige un `wsse:Nonce`, afin que le cache de rejeu protège aussi
le texte clair pendant la fenêtre de l'horodatage.
Toute erreur de validation est rendue en `wsse:FailedAuthentication` (faultcode SOAP 1.1, sous-code `Sender` en
SOAP 1.2), sans préciser quel contrôle a échoué ; la cause est journalisée (sans secret).
Le texte du WSDL documente cette exception (commit `docs(contracts)`).

### Conséquences

* Bon : le chemin nominal reste au niveau exigé par le contrat ; un test rejoue l'enveloppe exacte de la route APISIX.
* Mauvais : `PasswordText` transporte le mot de passe en clair ; acceptable uniquement parce que le trafic
  passerelle → cnam-soap reste sur le réseau Docker interne (évolution : TLS mutuel ou signature WS-Security).
* Neutre : le cache de rejeu est local à l'instance (une seule instance en local ; à partager en cas de mise à
  l'échelle).
