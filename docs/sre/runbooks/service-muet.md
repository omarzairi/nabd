# Runbook : un service n'envoie plus de métriques

**Alerte** : « Service muet : plus aucune métrique reçue » (critique). Le service exportait ses compteurs dans
l'heure précédente et n'a rien envoyé depuis plus de 5 minutes.

**Impact** : soit le service est arrêté (tout ce qui en dépend échoue), soit il tourne mais n'est plus observable.
Les deux sont graves : dans le second cas, plus aucune autre alerte ne peut le concerner.

## 1. Le service tourne-t-il ?

```bash
oc get pods -l app.kubernetes.io/name=<service>
oc describe pod <pod>                       # événements : OOMKilled, image introuvable, sonde en échec
oc logs <pod> --previous --tail=100         # sortie du conteneur précédent s'il redémarre en boucle
```

| Constat | Action |
|---|---|
| `CrashLoopBackOff` | Lire `--previous` : la cause est dans les dernières lignes (exemple réel : [postmortem Temporal](../postmortems/2026-12-11-temporal-crashloop.md)) |
| `OOMKilled` | Relever `resources.limits.memory` (PR) ou chercher la fuite dans « Saturation — mémoire du runtime » |
| `ImagePullBackOff` | Image absente du registre interne : relancer le pipeline *Delivery* (étape de promotion) |
| Aucun pod | Le bac à sable a été réinitialisé ou le Deployment supprimé : [bac-a-sable-reinitialise.md](bac-a-sable-reinitialise.md) |
| Pod `Running` et prêt | Le service tourne mais n'exporte plus : section 2 |

## 2. Le service tourne mais ne parle plus

1. Le collecteur répond-il ? `oc get pods -l app.kubernetes.io/name=otel-lgtm`. Si `otel-lgtm` redémarre, **tous**
   les services se taisent en même temps : c'est lui qu'il faut traiter.
2. Le service atteint-il le collecteur ? Ses logs contiennent les erreurs d'export OTLP :
   `oc logs <pod> | grep -i -E "otlp|export"`.
3. Une NetworkPolicy récente bloque-t-elle le port 4317 ? `oc get networkpolicy`.

## 3. Clore

L'alerte se résout dès que les métriques reviennent. Si le service était réellement arrêté, vérifier aussi les
alertes de disponibilité des services qui l'appellent.
