# Scénario de soutenance — 10 minutes

Déroulé oral pour le jury : ce qu'on montre, ce qu'on dit, et l'argument à tenir pour chaque décision
d'architecture. Les manipulations détaillées sont dans le [README racine](../../README.md#scénario-de-démonstration-pour-le-jury) ;
les justifications complètes dans le [dossier d'architecture](../architecture/nabd-architecture.pdf) et les
[ADR](../adr/README.md).

## Avant d'entrer

- [ ] `scripts/dev.sh up apps observability` lancé depuis au moins 3 minutes (Keycloak est lent au premier
      démarrage), puis `scripts/dev.sh verify` vert.
- [ ] Trois fenêtres de navigateur sur `http://localhost:8000`, déjà connectées : `admin.nabd`, `dr.belhadj`,
      `ahmed.bensalah`.
- [ ] Onglets prêts : interface Temporal (`:8233/ops/temporal/`), Grafana (`:3000`), le PDF ouvert sur le diagramme de conteneurs.
- [ ] Décider si l'on montre l'IA avec le modèle ou en repli. **Sans réseau, ne rien changer** : le repli par règles
      est le comportement prévu, et c'est un argument.
- [ ] Plan B si la pile ne démarre pas : dérouler le même récit sur le PDF (séquence « urgence de bout en bout » et
      BPMN) et lancer les tests d'un service en direct (`go test ./...` dans `services/care-orchestrator`).

## Déroulé

| Temps | Séquence | À l'écran |
|---|---|---|
| 0:00 – 1:00 | Le problème et l'idée | Diagramme de contexte |
| 1:00 – 2:30 | L'architecture | Diagramme de conteneurs |
| 2:30 – 6:00 | Démonstration : l'infarctus d'Ahmed | Client Web, BPMN, Temporal |
| 6:00 – 7:00 | Démonstration : Salma, droits fermés | Client Web |
| 7:00 – 8:00 | Traduction de protocoles | Laboratoire de protocoles |
| 8:00 – 9:00 | IA et MCP | Assistant patient ou Claude Desktop |
| 9:00 – 10:00 | Qualité, limites, conclusion | Table des tests, chapitre « Limites » |

### 0:00 – 1:00 · Le problème et l'idée

**Dire.** « Un hôpital ne choisit pas ses protocoles : l'assurance maladie parle SOAP, le portail patient REST, le
tableau de bord GraphQL, les capteurs gRPC. Nabd les fait coopérer sans les uniformiser. Notre fil rouge : un
capteur détecte un infarctus à domicile, et en quelques secondes une ambulance part et le médecin a une fiche
d'intervention sous les yeux. »

**Message à faire passer.** Le sujet demande quatre services et un orchestrateur ; nous avons traité la vraie
difficulté, qui est ce qui se passe **entre** les services.

### 1:00 – 2:30 · L'architecture

**Montrer** le diagramme de conteneurs. Pointer, dans l'ordre : les quatre services du sujet, la passerelle, puis
les trois pièces ajoutées — le hub de médiation, l'orchestrateur, Kafka.

**Dire.** « Nous avons écarté deux architectures. Le bus central par lequel tout transite : c'est un goulot et un
point de défaillance unique. Et la chorégraphie pure : le sujet exige un service qui modélise le processus. Nous
avons retenu des microservices qui gardent leur protocole natif, une traduction **seulement aux frontières**, et
des événements pour les faits métier. »

### 2:30 – 6:00 · L'infarctus d'Ahmed

1. Fenêtre médecin : dossier d'Ahmed, constantes en direct. **Dire :** « Ce graphique est un flux gRPC ; le
   navigateur ne sait pas faire de gRPC, la passerelle convertit gRPC-Web. »
2. Fenêtre administrateur : lancer le scénario `CARDIAC_EVENT`. **Dire :** « Le capteur est un programme Rust,
   comme un vrai micrologiciel. Le serveur lui répond : quand le patient se dégrade, il lui ordonne d'échantillonner
   plus vite. Le flux est réellement bidirectionnel. »
3. Fenêtre médecin : l'alerte arrive. **Dire :** « L'alerte est décidée par le score clinique NEWS2, une règle
   déterministe. Aucune IA ne décide d'une alerte. »
4. Suivre le **BPMN** qui s'anime. Nommer chaque protocole au passage : « dossier certifié — gRPC vers le hub, qui
   traduit en SOAP ; ambulance — REST avec une clé d'idempotence ; fiche — publiée en GraphQL. »
5. **Acquitter.** Montrer la feuille de soins émise, puis l'exécution dans Temporal.

**Dire.** « Si l'orchestrateur redémarre maintenant, le processus reprend à cette étape. Si l'alerte est livrée
deux fois, il n'y a qu'une ambulance : l'identifiant du processus est celui de l'alerte. »

### 6:00 – 7:00 · Salma, droits fermés

Lancer un scénario pour Salma Jaziri. La fiche affiche **« à régulariser »**.

**Dire.** « Salma n'a plus de droits ouverts à la CNAM. Un système de facturation la refuserait. Ici, des droits
fermés sont une information dans la réponse, pas une erreur : une urgence n'est jamais refusée. Et si la fiche IA
ou la facturation tombe en panne, l'ambulance n'est pas annulée. Seul un médecin, en déclarant une fausse alerte,
déclenche une compensation. »

C'est le moment le plus fort de la soutenance : une décision d'architecture dictée par l'éthique du domaine.

### 7:00 – 8:00 · Traduction de protocoles

Laboratoire de protocoles : soumettre un message SOAP, montrer les cinq représentations.

**Dire.** « Avec cinq formats, traduire chaque format vers chaque autre demande vingt traducteurs. Avec un pivot,
dix. Notre pivot est HL7 FHIR R5, le standard international du domaine. Et ce pivot reste dans le hub : nous ne
l'imposons pas à tout le système. »

### 8:00 – 9:00 · IA et MCP

Fenêtre patient : demander un rendez-vous à l'assistant (ou, si Claude Desktop est prêt : « Quelles alertes sont
actives ? »).

**Dire.** « L'assistant n'a aucun accès privilégié. Il passe par le même serveur MCP qu'un agent externe, avec un
jeton échangé qui porte l'identité du patient et rien de plus : il ne peut voir que ses données. Et sans clé d'API
ou sans réseau, un repli par règles prend le relais. »

### 9:00 – 10:00 · Qualité, limites, conclusion

**Dire.** « Les contrats ont été écrits avant le code : c'est ce qui a permis de développer neuf services en
parallèle. Chacun se teste sans infrastructure — 1 294 tests au total. Chaque décision est consignée dans un ADR
avec ses alternatives et ses sources. »

**Dire aussi, sans attendre la question.** « Nos limites sont écrites dans le dossier : une seule instance
PostgreSQL, un seul nœud Kafka, un serveur Temporal de développement — c'est un poste de démonstration, pas une
production. La CNAM et les capteurs sont simulés. »

Si la pile n'a pas été validée de bout en bout en conteneurs avant la soutenance, le dire tel quel : les tests
d'intégration sur infrastructure réelle, les scénarios Playwright, les tests de charge k6 et l'intégration continue
sont écrits, pas encore exécutés.

## Arguments par décision

Une phrase à dire, et la question probable du jury.

| Décision | L'argument en une phrase | Question probable → réponse |
|---|---|---|
| [0001](../adr/0001-microservices-evenementiels-et-mediation-aux-frontieres.md) Approche | « Des services intelligents, des tuyaux simples : la traduction est un service aux frontières, pas un bus par lequel tout passe. » | *Le hub n'est-il pas un ESB ?* → Non : seul le trafic vers la CNAM le traverse. Le portail, la télémétrie et le tableau de bord ne passent pas par lui. |
| [0002](../adr/0002-repartition-polyglotte.md) Polyglotte | « Chaque langage est choisi pour la maturité de son écosystème sur le protocole du service. » | *Pourquoi sept langages ?* → Java pour SOAP et WS-Security, Go pour gRPC, TypeScript pour GraphQL, Rust pour un capteur : c'est la réalité d'un SI hospitalier, et les contrats sont le seul couplage. |
| [0003](../adr/0003-contrats-d-abord.md) Contrats d'abord | « Le contrat est écrit et relu avant le code, et le code est généré à partir de lui. » | *Quel bénéfice concret ?* → Neuf services développés en parallèle sans se bloquer ; un renommage tardif aurait coûté huit fois plus cher. |
| [0004](../adr/0004-temporal-pour-l-orchestration.md) Temporal | « Une urgence ne doit pas se perdre si un serveur redémarre : il faut une exécution durable. » | *Pourquoi pas Camunda, qui exécute du BPMN ?* → Camunda 8 n'est plus libre (licence non-production), Camunda 7 est en fin de vie. Nous gardons BPMN comme modèle : les étapes du code portent les identifiants du diagramme. |
| [0005](../adr/0005-kafka-comme-bus-d-evenements.md) Kafka | « Plusieurs lecteurs indépendants du même fait, ordonné par patient, et rejouable. » | *Pourquoi pas RabbitMQ ?* → Très bon pour des files de travail ; ici l'orchestrateur et le tableau de bord lisent la même alerte chacun à son rythme, et nous voulons pouvoir rejouer. |
| [0006](../adr/0006-apisix-comme-passerelle.md) APISIX | « La seule passerelle libre qui couvre gRPC-Web, SOAP, JWT et OpenTelemetry sans module payant. » | *Pourquoi pas Kong ?* → La version libre est figée et l'OIDC y est payant. *La passerelle contient-elle du métier ?* → Non, routage et contrôles transverses seulement. |
| [0007](../adr/0007-fhir-r5-modele-canonique.md) FHIR | « Un pivot standard plutôt que N×(N−1) traducteurs. » | *Pourquoi ne pas utiliser FHIR partout ?* → Imposer un modèle canonique à tous les services, c'est reconstruire un ESB. Il reste dans la couche anti-corruption. |
| [0008](../adr/0008-cloudevents-mode-binaire.md) CloudEvents | « Une enveloppe standard dans les en-têtes : on route, on déduplique et on trace sans lire la charge utile. » | *Pourquoi le mode binaire ?* → Il laisse la charge utile intacte : JSON pour les événements métier, Protobuf pour le flux de constantes. |
| [0009](../adr/0009-keycloak-echange-de-jeton-et-audience-par-ressource.md) Identité | « Chaque service revérifie le jeton ; un jeton n'ouvre que la ressource pour laquelle il a été émis. » | *La passerelle ne suffit-elle pas ?* → Non : défense en profondeur. Un patient ne lit que ses données parce que le service le vérifie, pas seulement la passerelle. |
| [0010](../adr/0010-place-de-l-ia-et-garde-fous.md) IA | « L'IA rédige, elle ne décide pas ; et elle peut tomber en panne sans conséquence. » | *Et si le modèle hallucine ?* → La fiche est une aide validée par le médecin ; chaque affirmation doit référencer une donnée du contexte, sinon elle est rejetée ; la décision d'alerte est une règle clinique. |
| [0011](../adr/0011-serveur-mcp-sans-etat.md) MCP | « Le serveur MCP ne détient ni donnée ni règle : c'est une façade qui appelle la passerelle sous l'identité de l'utilisateur. » | *Quel risque avec un agent IA ?* → Il n'a jamais plus de droits que l'utilisateur ; le jeton entrant n'est jamais relayé ; les réservations sont idempotentes. |
| [0012](../adr/0012-une-base-par-service-sur-une-instance-postgresql.md) Données | « Une base et un rôle par service : la propriété des données est garantie par les droits PostgreSQL. » | *Une seule instance, n'est-ce pas une base partagée ?* → Non : aucun service ne peut se connecter à la base d'un autre. C'est un compromis mémoire assumé, réversible en changeant une URL. |
| [0013](../adr/0013-saga-et-securite-du-patient.md) Saga | « La sécurité du patient passe avant la symétrie transactionnelle. » | *Une saga ne doit-elle pas tout compenser ?* → Pas ici : une panne de la facturation n'annule pas une ambulance. Seule une décision clinique compense. |
| [0014](../adr/0014-une-urgence-n-est-jamais-refusee.md) Couverture | « Un résultat métier n'est pas une erreur. » | *Pourquoi ne pas renvoyer une erreur pour des droits fermés ?* → Une erreur déclenche des réessais et des blocages. Une valeur de réponse laisse le processus continuer et informe le médecin. |

## Questions transverses à préparer

| Question | Réponse courte |
|---|---|
| Où est chaque livrable du sujet ? | WSDL, OpenAPI, SDL, `.proto` dans `contracts/` ; un Dockerfile par service ; table de couverture au chapitre 2 du PDF. |
| Que se passe-t-il si la CNAM est en panne ? | Disjoncteur dans le hub, quatre tentatives dans l'orchestrateur, puis couverture « inconnue » : les secours partent, la facturation est à régulariser. |
| Que se passe-t-il si Kafka est lent ? | Les événements d'étape sortent par une boîte d'envoi interne au processus : le chemin de soins ne les attend pas. |
| Comment suivre une requête de bout en bout ? | OpenTelemetry et l'en-tête W3C `traceparent`, propagé par HTTP, gRPC, SOAP et Kafka ; trace visible dans Grafana. |
| Comment passer en production ? | Kubernetes, Kafka à trois courtiers, cluster Temporal, une base par service ; les services sont déjà sans état et dotés de sondes. Non réalisé. |
| Qu'est-ce qui n'est pas fait ? | La liste est écrite : chapitre « Limites et perspectives » du PDF, section 11 d'arc42. |
