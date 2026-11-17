# 03 — Healthcare Domain: Tunisian CNAM + International Standards (state as of 2026-11-17)

> **Scope:** domain facts we need to build credible data models for the four "Smart Healthcare" services:
> the SOAP service simulating the legacy CNAM / patient-record system (`verifierDroitsCNAM`, `emettreFeuilleDeSoins`,
> `consulterHistorique`), the REST patient portal, the GraphQL clinician dashboard and the gRPC IoT telemetry/alert service.
>
> **Method:** everything was checked live on 2026-11-17. On that date `www.cnam.nat.tn` served an incomplete TLS
> certificate chain, so official CNAM documents (decree, conventions, APCI list and form, tariff sheet, medicines list)
> were read from **Internet Archive copies of the files CNAM published under `cnam.nat.tn/doc/upload/`**. The Wayback
> links are given next to each claim. Tunisian legal texts in Arabic (JORT) were read from the page images.
>
> **Evidence tags used in this document:**
> - **[P]**: primary or official source, opened and read (CNAM/JORT documents, HL7, LOINC, RCP, WHO, AHA, HHS, GDPR text, ISO store listing).
> - **[S]**: secondary source, opened and read (CLEISS, the French social-security liaison body; Tunisian press; peer-reviewed papers).
> - **[R]**: seen only in search-result snippets, not opened in full. Lower confidence; re-check before quoting in the report.
> - **(unverified)**: could not be confirmed. What was found is stated instead.

---

## 0. Key takeaways

1. **The three CNAM *filières* are defined by Décret n° 2007-1367 (11 June 2007).** The patient chooses one of them for a full administrative year. The choice determines where the patient may be treated, who pays the provider (CNAM directly, i.e. *tiers payant*, or the patient who is then reimbursed) and the colour of the care card. [P] [Décret 2007-1367 (JORT n°47, 12/06/2007), archived CNAM copy](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/dec%201367-2007%20filieres%20A.pdf)
2. **Reimbursement rates come from article 13 of that decree:** consultations 70 %, medical and midwifery acts 80 %, paramedical acts 70 %, radiology 75 %, biology 75 %, dental 50 %, medicines **V/E/I = 100/85/40 %**. APCI conditions are covered at 100 % and sit outside the annual ceiling. [P] (same decree)
3. **Official CNAM key letters ("lettres clés") and their 2021 values in TND:** C = 30, Cs = 45, KE = 3.000/KE, KC = 6, Z = 1.500, E = 6, D = 3, B = 0.280, P = 0.280, APB = 1.500, one physiotherapy session = 11.500. [P] [CNAM tariff sheet](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/TARIFS-v1.pdf) and [Convention sectorielle des médecins, Nov 2020](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/conv_sect_med.pdf)
4. **APCI = a closed list of 24 conditions.** Admission goes through a CNAM form reviewed by the *médecin conseil*, who assigns a **Code APCI**, codes the diagnosis in **CIM-10 (ICD-10)** and sets a start date and a duration in months. [P] [APCI list](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/listeapci.pdf), [APCI form](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/Formul-APCI.pdf)
5. **The annual ambulatory ceiling has been 450 TND (single insured) up to 1 350 TND (insured + 4 or more dependants) since 1 Feb 2024.** [S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html), [La Presse via allAfrica, May 2026](https://fr.allafrica.com/stories/202605250344.html)
6. **FHIR:** R5 (5.0.0) is still the current published version. **R6 is in normative balloting:** 6.0.0-ballot5, the "2nd full ballot", was generated on 2026-07-17, and HL7 says another ballot will follow. [P] [hl7.org/fhir](https://hl7.org/fhir/), [R6 ballot5 intro](https://hl7.org/fhir/6.0.0-ballot5/ballot-intro.html)
7. **NEWS2 (RCP 2017):** the full scoring table and trigger thresholds are reproduced below from the RCP's own chart PDFs. RCP says NEWS2 must **not** be used for people under 16 or for pregnant women. [P] [RCP NEWS2 page](https://www.rcp.ac.uk/resources/national-early-warning-score-news-2/)

---

# PART A — Tunisian CNAM (Caisse Nationale d'Assurance Maladie)

## A.1 Legal basis and actors

| Item | Fact | Source |
|---|---|---|
| Founding law | Loi n° 2004-71 du 2 août 2004 instituting a health-insurance scheme: a compulsory **régime de base** plus optional complementary schemes | [P] referenced in the [Convention sectorielle médecins 2020, preamble](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/conv_sect_med.pdf); [S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html) |
| Implementing decree | Décret n° 2007-1367 du 11 juin 2007 (JORT n°47 of 12/06/2007, pp. 2047 onward): care modalities (filières), rates and ceilings | [P] [archived CNAM copy (Arabic)](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/dec%201367-2007%20filieres%20A.pdf) |
| Roll-out | First stage on **1 July 2007** (pregnant women and APCI patients). The full scheme, including "ordinary" illnesses, started on **1 July 2008** | [P] [CNAM Guide du médecin, June 2008](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/guide_med.pdf) |
| Who collects contributions and affiliates people | **CNSS** for private-sector salaried and self-employed workers and Tunisians abroad. **CNRPS** for civil servants and public-sector employees. **CNAM** manages health, maternity and work-accident insurance | [S] [EMHJ 2022 (WHO EMRO)](https://www.emro.who.int/emhj-volume-28-2022/volume-28-issue-6/sante-et-assurance-maladie-en-tunisien-les-enjeux-de-la-reforme-de-2004.html), [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html) |
| Affiliation | Employers must register employees with the CNSS within one month of hiring. The CNSS then issues an **"carte d'assuré social" carrying the "numéro d'immatriculation"** | [S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html) |
| Uptake by filière (2015) | Filière publique 54 %, filière privée 18.5 %, système de remboursement 21 % of CNAM insured | [S] [EMHJ 2022](https://www.emro.who.int/emhj-volume-28-2022/volume-28-issue-6/sante-et-assurance-maladie-en-tunisien-les-enjeux-de-la-reforme-de-2004.html) |
| Non-contributory schemes | AMG (free care or reduced tariffs) for poor households, outside CNAM's contributory scheme. CLEISS calls the current programme "AMEN" | [S] [EMHJ 2022](https://www.emro.who.int/emhj-volume-28-2022/volume-28-issue-6/sante-et-assurance-maladie-en-tunisien-les-enjeux-de-la-reforme-de-2004.html), [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html) |

## A.2 The three filières (care pathways)

Rules taken from Décret 2007-1367: art. 4 (three options), art. 5–6 (choice), art. 7–10 (public), art. 11–14 (private) and the reimbursement chapter. [P] [Décret 2007-1367](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/dec%201367-2007%20filieres%20A.pdf). Cross-checked with [S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html) and the [P] [CNAM 2008 doctor's guide](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/guide_med.pdf).

| | **Filière publique** (المنظومة العلاجية العمومية) | **Filière privée / médecin de famille** (المنظومة العلاجية الخاصة) | **Système de remboursement des frais** (نظام استرجاع المصاريف) |
|---|---|---|---|
| Where the patient is treated | Public facilities (Ministry of Health hospitals and outpatient clinics), CNSS polyclinics and other public structures under agreement with CNAM, for both ambulatory and hospital care | Private ambulatory care coordinated by a contracted **médecin de famille** that the insured chooses | Any **conventionné** (contracted) provider, public or private |
| Gatekeeping | Public pathway | Patient must first see their médecin de famille. **Exceptions:** gynaecology-obstetrics, ophthalmology, paediatrics, dentistry and APCI conditions | None |
| Who pays the provider | CNAM pays the public structures directly under a Ministry–CNAM agreement | **Tiers payant:** CNAM pays the provider directly. The patient pays only the **ticket modérateur (TM)**. Dentistry is the exception: the patient pays the full amount and is reimbursed | The patient pays the **full conventional tariff**, then CNAM reimburses at the same rates as the private filière, within the same ceilings |
| Patient's share | TM, **capped per year** at 1.5 × monthly salary for salaried workers (the average declared salary of the previous year), 1.5 × the declared monthly income bracket for non-salaried workers, and 1.5 × monthly pension for pensioners. The cap is pro-rated for a partial year | TM. Ambulatory spending counts against the **annual ceiling** (A.5) | The difference between the tariff and the reimbursement. Ambulatory spending counts against the annual ceiling |
| Claim deadline | n/a (provider billing) | Provider billing (doctors have **90 days** to send their *note d'honoraires*, convention art. 96) | Claim within **60 days** of the date of care ([S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html)) |
| Care-card colour (from 1 July 2008) | **Blue** | **Yellow** | **Green** |

**Choosing a filière (decree art. 5–6, 11):**
- The insured chooses within **30 days** of affiliation. If no choice is made, CNAM enrols the insured and dependants in the **filière publique** by default.
- The choice runs to the end of the administrative year and **renews tacitly**. To change it, the insured must write to CNAM **at least 3 months** before the year ends. The new choice takes effect on the first day of the next year.
- To change médecin de famille, the insured writes to CNAM at least 30 days before the year ends.

**Hospitalisation is the same in every filière.** In public hospitals the insured pays only a TM, which CLEISS says is "**plafonné à 80 TND**". In private clinics, CNAM covers listed surgical procedures and deliveries after **prior approval** (accord préalable). [S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html)

**CNAM's own definitions** of filière publique, filière privée, système de remboursement, *parcours de soins coordonné*, ticket modérateur and tiers payant are in the [P] [2008 Guide du médecin](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/guide_med.pdf). The [P] [2020 doctors' convention](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/conv_sect_med.pdf) repeats them. For example, the TM is "la différence entre les montants dus … conformément aux honoraires conventionnels et les montants pris en charge par le régime de base".

## A.3 Who is covered, identifiers, cards

| Topic | Fact | Source |
|---|---|---|
| Insured persons entitled to care | Salaried worker, non-salaried worker, pensioner, recipient of social aid, and *ayant droit* (dependant) | [S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html) |
| **Ayants droit** | (1) The non-divorced spouse who has no other compulsory health cover. (2) Children up to 20 if in university studies (CLEISS wording; 25 for social-aid beneficiaries), with no age limit if disabled. (3) A dependent ascendant (≥ 60, housed and fed by the insured, no other cover; no age condition for widows or incapacitated ascendants) | [S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html) |
| Eligibility (salaried) | At least 50 days of work in the last 2 calendar quarters, **or** 80 days in the last 4 quarters | [S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html) |
| **Identifiant unique / matricule** | Official definition: "*Identifiant du bénéficiaire (ou matricule): Numéro attribué par la sécurité sociale au bénéficiaire en vue de son identification*". Writing it on every insurance form is **mandatory**: it proves the provider checked the patient's identity and it is "le principal moyen pour la caisse d'identifier l'assuré ou son ayant droit" | [P] [Convention médecins 2020, definitions and art. 34](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/conv_sect_med.pdf) |
| Identifier on prescriptions | A prescription must carry the prescriber's **code conventionnel** (attributed by CNAM) **plus the patient's identifiant unique and *qualité*** (art. 71) | [P] (same) |
| **Qualité (beneficiary role) coding** | The CNAM APCI form has boxes for *L'assuré social / Le conjoint / L'enfant / L'ascendant*. Children are ranked "1er enfant = 01, 2ème = 02, 3ème = 03 …". Ascendants are coded "Père = 01, Mère = 02" | [P] [CNAM APCI form](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/Formul-APCI.pdf) |
| Identifier format | The APCI form prints the "IDENTIFIANT UNIQUE" as a **row of 10 character boxes**. That length is **inferred from the form layout**; no published format specification was found **(unverified)** | [P] (same form) |
| Care-access media | CNAM must give each beneficiary a "support d'accès aux soins" that identifies them and their rights (art. 33). At each visit the doctor checks identity, the **validity date** of that support and, if the patient is in the *parcours coordonné*, the **code of the médecin de famille** (art. 34). CLEISS: "La caisse délivre … une **carte et un carnet de soins**" | [P] [Convention médecins 2020](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/conv_sect_med.pdf); [S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html) |
| **Carte "Labess" (smart card)** | An electronic care card meant to replace the paper card. La Presse: launched **22 April 2019**, deployed nationwide since 2023, about **2.3 million** affiliates had received it; in 2026 cards can be printed at CNAM regional centres. It works in **public facilities** that have the reading software, and lets the facility see the affiliate's data, **annual ceiling and remaining balance in real time**. It is optional in the reimbursement filière, required for the private filière, but **not yet operational with private providers** pending a convention clause. Managers.tn instead says it was **launched in 2021** and that 1.5–1.7 million affiliates had not yet received it (Feb 2025). **The sources disagree on the launch year** | [S] [La Presse, 7 Jan 2026](https://www.lapresse.tn/?p=4305823), [Managers, 14 Feb 2025](https://managers.tn/2025/02/14/cnam-comment-recevoir-la-carte-labes) |

## A.4 APCI: Affections Prises en Charge Intégralement (100 %)

**The official CNAM list has 24 conditions.** [P] [CNAM `listeapci.pdf`](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/listeapci.pdf). It is consistent with the [S] [La Presse, 11 Jan 2026 ("24 maladies lourdes")](https://www.lapresse.tn/2026/01/11/apci-liste-complete-des-affections-graves-et-chroniques-couvertes-a-100-par-la-cnam/) and [S] [Tuniscope, 24 Jun 2026](https://www.tuniscope.com/article/434610/actualites/tunisie/cnam-apci-voici-les-maladies-chroniques-concernees-061911). The list is set by an *arrêté conjoint* of the health and social-security ministers ([P] [APCI form text](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/Formul-APCI.pdf)).

| # | Condition (official wording) | # | Condition |
|---|---|---|---|
| 1 | Diabète insulinodépendant ou non insulinodépendant ne pouvant être équilibré par le seul régime | 13 | Epilepsie |
| 2 | Dysthyroïdies | 14 | Maladie de Parkinson |
| 3 | Affections hypophysaires | 15 | Psychoses et névroses |
| 4 | Affections surrénaliennes | 16 | Insuffisance rénale chronique |
| 5 | HTA sévère | 17 | Rhumatismes inflammatoires chroniques |
| 6 | Cardiopathies congénitales et valvulopathies | 18 | Maladies auto-immunes |
| 7 | Insuffisance cardiaque et troubles du rythme | 19 | Tumeurs et hémopathies malignes |
| 8 | Affections coronariennes et leurs complications | 20 | Maladies inflammatoires chroniques de l'intestin |
| 9 | Phlébites | 21 | Hépatites chroniques actives |
| 10 | Tuberculose active | 22 | Cirrhoses et insuffisance hépatique |
| 11 | Insuffisance respiratoire chronique | 23 | Glaucome |
| 12 | Sclérose en plaques | 24 | Mucoviscidose |

**How recognition works:**
1. The *médecin traitant* fills in the "Demande d'admission en APCI" (initial request or renewal). It carries their **code conventionnel**, the patient's **identifiant**, the patient's *qualité* and a **confidential medical report** (diagnosis, clinical findings, planned treatment). [P] [form](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/Formul-APCI.pdf)
2. The insured files it at the nearest CNAM regional or local centre **within 15 days** of the doctor's signature. [P] (same). Idaraty lists the attachments: supporting medical documents, a payment-mode form with RIB, and a copy of the national ID card. [S] [Idaraty, updated 2026-08-08](https://www.idaraty.tn/fr/procedures/affections-prises-en-charge-integralementapci-cnam)
3. The CNAM **médecin conseil** accepts or refuses. On acceptance they record the **Code de l'APCI**, the diagnosis **"selon la CIM 10"**, the **start date** and the **duration in months**. On refusal they record a reason. [P] [form](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/Formul-APCI.pdf). La Presse describes the step as a decision by the competent medical commission. [S] [La Presse 2026](https://www.lapresse.tn/2026/01/11/apci-liste-complete-des-affections-graves-et-chroniques-couvertes-a-100-par-la-cnam/)
4. Effect: diagnosis, treatment and follow-up of the APCI are covered **in full and outside the annual ceiling**, in every filière. [P] decree art. 9 and 14; [S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html). An APCI patient may see their *médecin traitant* (specialist) directly, without going through the médecin de famille. [P] [Convention 2020](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/conv_sect_med.pdf)

## A.5 Ceilings, ticket modérateur and reimbursement rates

**Annual ceiling for ambulatory care** (the private filière and the reimbursement system). In force since **1 Feb 2024**. [S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html), [S] [La Presse via allAfrica, 24 May 2026](https://fr.allafrica.com/stories/202605250344.html)

| Household | Ceiling (TND / year) |
|---|---|
| Insured alone | 450 |
| + 1 dependant | 675 |
| + 2 dependants | 900 |
| + 3 dependants | 1 125 |
| + 4 or more dependants | 1 350 |
| Add-ons | **+100** per dependent ascendant; **+100** per dependent disabled child; **+150** for dental care. La Presse adds **+150** for pregnancy follow-up |

**Outside the ceiling** (all categories of insured): APCI care, cardiovascular surgery, hospitalisation including day hospitalisation, CT/MRI/scintigraphy, thermal cures, haemodialysis, appliances and prostheses, functional rehabilitation, and medical ambulance transport under conditions. Above the ceiling, non-APCI costs are paid by the insured. [S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html). La Presse also lists Cone Beam imaging and scintigraphy. [S] [allAfrica](https://fr.allafrica.com/stories/202605250344.html)

**Reimbursement rates (taux de prise en charge):**

| Category | **Décret 2007-1367, art. 13** [P] | **CLEISS 2025** [S] | Base the rate applies to |
|---|---|---|---|
| Consultations and visits (العيادات الطبية) | **70 %** | 70 % | Conventional tariff |
| Medical acts and midwifery/obstetric acts | **80 %** | 80 % | Conventional tariff |
| Paramedical acts | **70 %** | 70 % | Conventional tariff |
| Radiology | **75 %** | 75 % | Conventional tariff |
| Biological analyses | **75 %** | 75 % | Conventional tariff |
| Dental acts | **50 %** | **60 %** (looks like a later amendment; the amending text was not found) | Conventional tariff |
| Medicines, **Vital (V)** | **100 %** | 100 % | **Reference price based on the cheapest generic** (art. 13) |
| Medicines, **Essential (E)** | **85 %** | 85 % | Same |
| Medicines, **Intermediate (I)** | **40 %** | "40 % pour certains médicaments" | Same |
| Care for children aged 4–18 | not in art. 13 | 70 % | |
| Cardiovascular surgery, haemodialysis, prostheses and appliances, rehabilitation, thermal cures, justified medical transport | not in art. 13 | 100 % (under conditions) | |
| **APCI** | 100 %, outside the ceiling | 100 % | |

Sources: [P] [Décret 2007-1367](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/dec%201367-2007%20filieres%20A.pdf). [S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html). [S] EMHJ (2022) independently gives medicine coverage of "entre 40 et 70 % … basée sur le prix du générique le moins cher" ([EMHJ](https://www.emro.who.int/emhj-volume-28-2022/volume-28-issue-6/sante-et-assurance-maladie-en-tunisien-les-enjeux-de-la-reforme-de-2004.html)).

> **Illustrative calculation (our arithmetic on the cited values):** a GP consultation **C = 30.000 TND**.
> In the **reimbursement system**, the patient pays 30.000, CNAM refunds 70 % = **21.000**, and the patient bears **9.000**. The 21.000 counts against the 450–1 350 TND ceiling.
> In the **private filière** at the médecin de famille, the patient pays the TM of **9.000** and CNAM pays the doctor **21.000** (tiers payant).

**Context in 2025–2026 (tiers payant at pharmacies):** in December 2025 the pharmacists' union suspended tiers payant for ordinary illnesses. CNAM responded with an exceptional procedure: patients in the private filière file a refund form completed by the patient and the pharmacist, with the prescription, the invoice and the **"vignettes des médicaments"** (Business News calls them "étiquettes"). [S] [Africanmanager](https://africanmanager.com/la-cnam-autorise-le-remboursement-des-frais-des-medicaments/), [Business News, 10 Dec 2025](https://businessnews.com.tn/2025/12/10/tiers-payant-suspendu-la-cnam-met-en-place-un-mecanisme-exceptionnel-de-remboursement/1377825/)

## A.6 The bulletin de soins (feuille de soins / claim form)

- **Official definition:** "*Feuille de soins ou bulletin de soins: Support normalisé que tout professionnel de santé (médecin) conventionné doit remplir et délivrer au patient afin de lui permettre de percevoir les remboursements auxquels il peut prétendre.*" [P] [Convention médecins 2020](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/conv_sect_med.pdf)
- **Direct payment by the patient** (reimbursement system): the doctor writes on the feuille de soins **the fees received and the nature of the acts, with each act's code from the Nomenclature générale des actes professionnels** (art. 80). [P] (same)
- **Tiers payant:** the doctor sends CNAM a **note d'honoraires** listing, for each patient: date of care, **identifiant unique de l'assuré**, identity and *qualité* of the beneficiary, **nature and code of each act**, **TM collected**, **amount charged to CNAM**, and the period covered, with the total written out in words (art. 95). It must be filed **within 90 days** (art. 96). [P] (same)
- **Physiotherapy:** the physiotherapist writes on the bulletin de soins the amount received, the treatment start date and the number of sessions. The insured attaches the original **prior-approval decision** and the signed **session log** (*mémoire des séances*). [P] [Convention physiothérapeutes](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/conv_physio.pdf)
- **Medicines:** pharmacists fill in the bulletin de soins following CNAM procedures. The 2008 pharmacist guide says the procedures for APCI prescriptions apply equally to "maladie ordinaire". [P] [Guide du pharmacien 2008](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/guide_phar.pdf). Medicine **vignettes** go with refund claims ([S] A.5).
- **Deadline for the insured:** **60 days** from the date of care. [S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html)
- **A full field-by-field layout of the current CNAM bulletin de soins was not found online (unverified).** The fields above come from the conventions' billing rules.

## A.7 Medicines: the VEI list, CODE_PCT, prices and the "vignette"

| Topic | Fact | Source |
|---|---|---|
| Reimbursable list | The **"Liste des médicaments classés en V E I couverts par le régime de base"** is published by CNAM and updated often. The archive holds versions from 2018 to 2023, and a December 2025 update was reported in Jan 2026 | [P] [CNAM file index (Wayback)](https://web.archive.org/web/*/www.cnam.nat.tn/doc/upload/*); [S] [Managers, Jan 2026](https://managers.tn/2026/01/05/cnam-mise-a-jour-de-la-liste-des-medicaments-rembourses-au-regime-de-base/) |
| **Columns of the official list** | The CNAM spreadsheet of 24-01-2023 has the columns **`CODE_PCT`, `NOM_COMMERCIAL`, `PRIX_PUBLIC`, `TARIF_REFERENCE`, `CATEGORIE`, `DCI`, `AP`** (AP = accord préalable, prior approval). Read from the file's string table | [P] [CNAM VEI list 24-01-2023 (.xls)](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/LISTE%20DES%20MEDICAMENTS%20CLASSES%20EN%20V%20E%20I%20COUVERTS%20PAR%20LE%20REGIME%20DE%20BASE24-01-2023.xls) |
| Categories | **V = Vital** (fully covered), **E = Essentiel** (high rate), **I = Intermédiaire** (partial). Rates per A.5: 100/85/40 % | [S] [Managers](https://managers.tn/2026/01/05/cnam-mise-a-jour-de-la-liste-des-medicaments-rembourses-au-regime-de-base/); [P] decree art. 13 |
| CODE_PCT | Managers calls it "le **code officiel du médicament (CODE_PCT)**". PCT is the Pharmacie Centrale de Tunisie. **The code's format and check rules were not found (unverified)** | [S] [Managers](https://managers.tn/2026/01/05/cnam-mise-a-jour-de-la-liste-des-medicaments-rembourses-au-regime-de-base/) |
| Prices | The PCT publishes official wholesale, pharmacy and **public** prices. The latest revision is **Circulaire 2026/30 (July 2026)**, which covers 306 products | [S] [Idaraty dataset "Prix des médicaments (juillet 2026)"](https://idaraty.tn/fr/datasets/phct-prix-medicaments-07-2026) |
| Reference tariff versus public price | Reimbursement is computed on `TARIF_REFERENCE`, derived from the **cheapest generic**, and not on `PRIX_PUBLIC` | [P] decree art. 13; [P] column names above |
| AMM | The doctors' convention bans billing CNAM for medicines prescribed "hors AMM (Autorisation de Mise sur le Marché)" or outside the régime de base. **The AMM number format and the issuing agency's current name were not verified** | [P] [Convention médecins 2020, art. 51](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/conv_sect_med.pdf) |
| **"Vignette"** | Verified: CNAM requires the **medicine vignettes** as proof of dispensing in refund claims (Dec 2025 procedure). **Not verified:** what is printed on a Tunisian vignette (price? barcode? PCT code?). A third-party guide we could not open says vignettes must keep their **price and barcode** legible **[R]** | [S] [Africanmanager](https://africanmanager.com/la-cnam-autorise-le-remboursement-des-frais-des-medicaments/); [R] tunisiaone.com guide |

## A.8 Nomenclature and key letters (lettres clés)

**Definitions** (identical in the 2020 conventions for doctors, laboratories and dentists):
- *Lettre clé*: "Codage permettant d'identifier un acte médical et possédant une valeur exprimée en unité monétaire. Ce signe est porté par le professionnel de santé sur les feuilles de soins, **suivi d'un coefficient** valorisant l'acte pratiqué."
- *Nomenclature Générale des Actes médicaux et paramédicaux*: "Liste réglementaire limitative des actes … affectés de leur cotation … fixée par **arrêté du Ministre de la santé publique**."

Sources: [P] [Convention médecins (Nov 2020)](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/conv_sect_med.pdf), [Convention laboratoires (Dec 2020)](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/conventionSect_biologistes_converti.pdf)

**Conventional fees by key letter.** Values are the conventional fees of the 2020 sector conventions (effective 01/01/2021, then 01/09/2021 for doctors) and the CNAM tariff sheet.

| Letter | Meaning (official wording) | Value (TND) | Earlier value (TND) | Source |
|---|---|---|---|---|
| **C** | Consultation du médecin généraliste | **30.000** (from 01/09/2021) | 24.000 (01/01/2021) | [P] [Conv. médecins annex](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/conv_sect_med.pdf), [P] [CNAM tariff sheet](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/TARIFS-v1.pdf) |
| **Cs** | Consultation du médecin spécialiste | **45.000** | 37.500 | same |
| (no letter shown) | Consultation psychiatre ou neurologue | **50** | — | [P] [tariff sheet](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/TARIFS-v1.pdf) |
| **KE** | Acte en ambulatoire coté en KE, KE ≤ 40 | **3.000 per KE** | 2.500 | [P] conv. annex + tariff sheet |
| KE 41–50 / 51–60 / 61–70 / 71–80 / 81–90 | Flat fee per act | **135 / 150 / 157.5 / 165 / 172.5** | 112.5 / 125 / 131.25 / 137.5 / 143.75 | same |
| KE > 90 | Per KE (the convention applies it to certain imaging acts) | **1.800 per KE** | 1.500 | same |
| **KC** | Acte en ambulatoire coté en KC | **6.000 per KC** | 5.000 | same |
| **Z** | Acte d'imagerie médicale coté en Z | **1.500** (Z ≤ 25); **1.425** (Z > 25) | 1.250 / 1.190 | same |
| **E** | Acte d'imagerie médicale coté en E (pregnancy ultrasound is billed **E10**) | **6.000** | 5.000 | same |
| **Cd** | Consultation du médecin dentiste | **30.000** | 18.000 | [P] [Conv. médecins dentistes (17 Dec 2020)](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/NOU_CONV_MED_DENTISTE.pdf) |
| **Cds** | Consultation du médecin dentiste spécialiste (orthodontiste) | **45.000** | 30.000 | same |
| **D** | Acte réalisé par un médecin dentiste | **3.000** | 1.700 | same |
| **S** | *Meaning not given on the sheet* **(unverified)** | **10.000** (S = 10); **9.000** (S > 10) | — | [P] [tariff sheet](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/TARIFS-v1.pdf) |
| **I** | *Meaning not given on the sheet* **(unverified)** | **20.000** (I < 20); **18.000** (I ≥ 20) | — | same |
| **B** | Acte de biologie médicale | **0.280** | 0.220 | [P] [Conv. laboratoires annex](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/conventionSect_biologistes_converti.pdf) |
| **P** | Acte d'anatomie et de cytologie pathologique | **0.280** | 0.220 | same |
| **APB** | Acte de prélèvement de produits biologiques aux fins d'analyses | **1.500** | 1.200 | same |
| (flat fee) | Séance de kinésithérapie | **11.500 per session** | — | [P] [tariff sheet](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/TARIFS-v1.pdf) |

**Newer tariffs?** In 2025 CLEISS gave conventional consultation fees of **40–55 TND (GP)**, **55–80 TND (specialist)** and **60–85 TND (psychiatrist or neurologist)** ([S] [CLEISS](https://www.cleiss.fr/docs/regimes/regime_tunisie_salaries.html)). That suggests an amendment after 2021, but **the amending convention was not found (unverified)**. Use the 2021 values above as the documented baseline and make tariffs configurable.

**Letters requested but not found in Tunisian CNAM documents:** CNPSY, V/VS (visits), K, AMI, AMK and SF are **French NGAP letters**. Tunisian equivalents found:
- a separate psychiatrist/neurologist consultation fee (50 TND);
- KE and KC instead of K;
- a flat fee per physiotherapy session instead of AMK.

The doctors' convention mentions **home visits** with extra travel fees (art. 59), but no visit letter was found **(unverified)**.

**Hospital acts and flat fees ("forfaits").** In private clinics CNAM pays per-procedure flat fees under the **arrêté conjoint MASSTE-MSP du 29 juin 2007**. Each act has a **code**, for example `MJC030010` (vaginal delivery, single fetus, cephalic) and `MJC030040` (caesarean). The sheet also gives:
- a hospitalisation type, `HC`;
- a *forfait équipe médicale*, a *forfait clinique* and a *forfait global (FGC)*, each priced without anaesthesia, with general anaesthesia or with epidural;
- the **CNAM share (TFR)**, split between surgeon and clinic.

Example: single cephalic delivery, FGC 500/630/700 TND, CNAM share 350 TND (150 to the surgeon, 200 to the clinic). [P] [CNAM tariff sheet, p. 3](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/TARIFS-v1.pdf). Public-hospital billing to CNAM follows a **"protocole d'accord de la facturation hospitalière"**. [P] [CNAM statistics brochure 2021](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/assurance_maladie_fr_2021.pdf). **No Tunisian DRG/GHM system was found (unverified).**

## A.9 CNAM IT systems and e-services (public information only)

| Item | Fact | Source |
|---|---|---|
| Web portal spaces | `cnam.nat.tn` has an *Espace Assuré Social*, *Espace Prof de Santé*, *Espace Entreprises* and an "online services" link to **`https://centre.e-cnam.tn/login`**. The archived site also has `/Online/pages/authentif.jsp` | [P] [archived CNAM homepage, Aug 2025](https://web.archive.org/web/20250809185928/https://www.cnam.nat.tn/) |
| Known online pages | Archived URL paths include `/cnam/pages/login_assures.jsp`, `/cnam/pages/consultation_plafond_prof.jsp` (ceiling lookup for professionals) and `/cnam/pages/identification_apci.jsp` | [P] [Wayback URL index for cnam.nat.tn](https://web.archive.org/web/*/www.cnam.nat.tn/*) |
| Insured self-service | Insured people can log in to check their rights, follow submitted files and download forms. There is also an SMS service | [S] [Idaraty](https://www.idaraty.tn/fr/procedures/consultez-les-informations-sur-lassure-social-cnam) |
| **E-CNAM (July 2026)** | A new provider platform replaced the old web space for contracted providers (file tracking, consulting their information, new services). CNAM said the old platform's technology could no longer be maintained securely. Accounts migrate with existing credentials | [S] [La Presse via allAfrica, 10 Jul 2026](https://fr.allafrica.com/stories/202607100491.html) |
| Electronic data exchange | The 2020 doctors' convention sets the goal of "un système d'information permettant l'échange électronique des données entre la caisse et les médecins conventionnés" (art. 81). Its terms are left to a future amendment (art. 82) | [P] [Convention médecins 2020](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/conv_sect_med.pdf) |
| Real-time rights check | The Labess card lets a public hospital see in real time the ceiling and remaining balance (A.3) | [S] [La Presse, Jan 2026](https://www.lapresse.tn/?p=4305823) |
| Public web-service / API documentation (WSDL, REST) | **None found (unverified).** Our SOAP service is therefore a *simulation* modelled on the business rules above | — |

## A.10 Digital-health initiatives in Tunisia (2026)

| Initiative | Status reported | Source |
|---|---|---|
| **Identifiant Santé National (INS) / "Identifiant Unique de Santé"** | Being integrated into hospital information systems, e.g. CHU Mongi Slim (La Marsa), July 2026. The goal is one patient identity across facilities | [S] [La Presse via allAfrica, 9 Jul 2026](https://fr.allafrica.com/stories/202607090564.html) |
| **"Sahetna.tn"**, the national citizen health portal | Ministry announced its imminent launch on 21 Jul 2026. It is built on the Identifiant Unique de Santé, lets hospital patients manage their records online, and will later extend to the private sector | [S] [La Presse, 21 Jul 2026](https://www.lapresse.tn/2026/07/21/numerisation-de-la-sante-le-ministere-sapprete-a-lancer-le-portail-dacces-unique-sahetna-tn/) |
| "Pacte national pour la santé" | Signed 1 Oct 2026. Reported to accelerate roll-out of the identifier, the shared medical record and telemedicine | [R] [allAfrica, 2 Oct 2026](https://fr.allafrica.com/stories/202610020171.html) |
| **FHIR adoption** | 2026 survey summary: FHIR is used for "a few specific use cases" and is not the main exchange standard. No law mandates it. There is **no national standards body for health data, no core/base IG and no national terminology server**. The next step cited is a national FHIR data model after pilots | [S] [Simplifier "HL7 FHIR in Tunisia"](https://packages.fhir.org/jurisdictions/TN) |

## A.11 Personal-data law for health data

| Item | Fact | Source |
|---|---|---|
| **Loi organique n° 2004-63 du 27 juillet 2004** | Art. 14 prohibits processing data on health (and other sensitive categories) except with express written consent, if the data are manifestly public, for historical or scientific purposes, or to protect vital interests. Art. 15: processing of art. 14 data needs **INPDP authorization, except health data**, which fall under Chapter V | [P] [Law text (INS copy)](https://www.ins.tn/sites/default/files/2020-04/Loi%2063-2004%20Fr.pdf) |
| Health-data articles 62–65 | **Art. 62:** health data may be processed with the consent of the person (or heirs or tutor), when needed for purposes set by law or regulation, or for the development and protection of public health, among other grounds. **Art. 63:** processing **only by doctors or people bound by professional secrecy**. Doctors may pass health data to other people or establishments **only with INPDP authorization** (decision within one month). **Art. 64:** processing may not exceed the necessary duration. **Art. 65:** the INPDP may impose safeguards and may **forbid dissemination** of health data | [P] (same) |
| INPDP health deliberation | INPDP Délibération n° 4 du 5 septembre 2018 on health-data processing is cited by the INPDP's health toolbox | [R] [INPDP "Boîte à outils santé"](https://www.inpdp.tn/bos.pdf) (inpdp.tn was unreachable on 2026-11-17) |
| Council of Europe | Tunisia acceded to **Convention 108** and Additional Protocol 181 (in force for Tunisia 1 Nov 2017) and signed **Convention 108+** (CETS 223) in May 2019 | [R] [CoE news](https://coe.int/en/web/data-protection/newsroom/-/asset_publisher/7oll6Oj8pbV8/content/welcome-tunisia-new-party-to-convention-108), [CoE 108+](https://www.coe.int/fr/web/data-protection/-/tunisia-30th-country-to-sign-convention-108-) |
| **2024–2026 update** | A **new organic data-protection bill** was announced in Aug 2025. It provides for an independent authority, DPOs in public bodies and fines up to 200 000 TND. ARP hearings were held in Feb 2026, and the bill was still in committee in May 2026. **No adopted law or JORT publication was found as of 2026-11-17, so Law 2004-63 still applies** | [S] [La Presse via allAfrica, 5 Aug 2025](https://fr.allafrica.com/stories/202508050456.html); [R] [Business News, 18 Feb 2026](https://businessnews.com.tn/2026/02/18/arp-audition-autour-du-projet-de-loi-sur-la-protection-des-donnees-personnelles/1388983/); [R] [allAfrica, May 2026](https://fr.allafrica.com/stories/202605210089.html) |

---

# PART B — International standards for the data model and alerts

## B.1 HL7 FHIR: versions

| Fact | Source |
|---|---|
| **FHIR R5 (v5.0.0) is "the current published version"** (generated 2023-03-26). Its standards status is labelled "R5 - STU", and only some parts are normative | [P] [hl7.org/fhir](https://hl7.org/fhir/) |
| In R5, **Patient** and **Observation** are *normative* (FMM 5). Most other resources we need are *trial-use* (table below) | [P] R5 StructureDefinitions, e.g. [Patient](https://hl7.org/fhir/R5/patient.html) |
| **R6 is not yet published.** `6.0.0-ballot5` is the "R6 Ballot (2nd Full Ballot)", a **normative** ballot of the whole specification, generated **2026-07-17**. HL7 states "There is certain to be another ballot after this". Breaking changes from R5 are allowed because R5 was not normative | [P] [R6 ballot5 intro](https://hl7.org/fhir/6.0.0-ballot5/ballot-intro.html) |
| R6 moves immature resources into incubator IGs: ChargeItem(Definition), Contract, DeviceUsage, EnrollmentRequest/Response, InsurancePlan, InsuranceProduct, Invoice, Linkage and others. **All resources we plan to use stay in R6 core**; every page returned HTTP 200 in ballot5 | [P] same, plus a page check of each resource |
| Expected final R6 publication date | **(unverified)**. Vendor and blog estimates range from late 2026 to H1 2027 [R] |

**Recommendation:** model against **R5 (or R4 for library support)**. Keep resource names and shapes close to R5 so that a later R6 move is mechanical.

## B.2 FHIR resource map

Descriptions are quoted or condensed from each resource's R5 StructureDefinition (`https://hl7.org/fhir/R5/<name>.html`). [P]

| Resource | What it models (R5 definition) | R5 FMM / status | Our service(s) |
|---|---|---|---|
| **Patient** | Demographics and other administrative information about an individual receiving care | 5 / **normative** | all |
| **Coverage** | "Financial instrument which may be used to reimburse or pay for health care products and services" → a CNAM affiliation plus its filière | 4 / trial-use | SOAP |
| **CoverageEligibilityRequest / Response** | The provider asks the insurer whether coverage "is valid and in-force"; the response gives eligibility and plan details → `verifierDroitsCNAM` | 4 / trial-use | SOAP |
| **Claim** | "A provider issued list of professional services and products … sent to an insurer for reimbursement" → feuille de soins / note d'honoraires | 2 / trial-use | SOAP |
| **ClaimResponse** | Adjudication details of a Claim → CNAM decision (part CNAM, TM, rejection reason) | 2 / trial-use | SOAP |
| **ExplanationOfBenefit** | Claim details plus adjudication plus account balance, for the subscriber → `consulterHistorique` and remaining ceiling | 2 / trial-use | SOAP, REST |
| **Encounter** | "An interaction between healthcare provider(s), and/or patient(s) for the purpose of providing healthcare service(s) or assessing the health status" | 4 / trial-use | REST, GraphQL |
| **Appointment** | "A booking of a healthcare event … for a specific date/time" | 3 / trial-use | REST |
| **Slot** | "A slot of time on a schedule that may be available for booking appointments" | 3 / trial-use | REST |
| **Schedule** | "A container for slots of time that may be available for booking appointments" | 3 / trial-use | REST |
| **MedicationRequest** | "An order or request for both supply of the medication and the instructions for administration" → e-prescription | 4 / trial-use | REST, SOAP |
| **Observation** | "Measurements and simple assertions made about a patient, device or other subject" → vital signs, NEWS2 components | 5 / **normative** | gRPC, GraphQL |
| **Device** | Properties, administrative data (manufacturer, model, serial, firmware) and type of a physical unit → the home sensor | 2 / trial-use | gRPC |
| **DeviceMetric** | "A measurement, calculation or setting capability of a device", **derived from ISO/IEEE 11073-10201** | 1 / trial-use | gRPC |
| **DetectedIssue** | "An actual or potential clinical issue with or between one or more active or proposed clinical actions" (drug interactions, gaps in care…) → clinical-rule findings | 2 / trial-use | GraphQL |
| **Flag** | "Prospective warnings of potential issues when providing care to the patient" → a banner such as "high fall risk" or "NEWS2 ≥ 7" | 1 / trial-use | GraphQL |
| **RiskAssessment** | "An assessment of the likely outcome(s) … and the likelihood of each" → NEWS2 score and risk band | 2 / trial-use | GraphQL, gRPC |
| **CarePlan** | How practitioners intend to deliver care for a patient over a period → remote-monitoring plan and thresholds | 2 / trial-use | GraphQL |
| **Practitioner** | "A person who is directly or indirectly involved in the provisioning of healthcare" → doctor with a CNAM *code conventionnel* | 5 / trial-use | all |
| **Organization** | A formally recognised grouping, including "payer/insurer" → CNAM, CNSS, CNRPS, clinics | 5 / trial-use | all |
| **Communication** | "A clinical or business level record of information being transmitted … e.g. an alert that was sent to a responsible provider" → alert delivery log | 2 / trial-use | gRPC, GraphQL |
| Condition | Problem or diagnosis → APCI diagnosis (CIM-10 coded) | 5 / trial-use | SOAP, GraphQL |
| Consent / AuditEvent / Provenance | Patient choices; security-relevant event log; data origin | 2 / 4 / 4, trial-use | cross-cutting |
| Subscription (+ SubscriptionTopic) | A client's request to be notified about a SubscriptionTopic → push alerts to the dashboard | 3 / trial-use | GraphQL |

FHIR also defines a **GraphQL interface**, which returns JSON that is not a FHIR resource. [P] [R5 graphql.html](https://hl7.org/fhir/R5/graphql.html)

## B.3 LOINC codes for home vital signs

Each code's display name was checked on loinc.org (all "Active" except where noted). [P] `https://loinc.org/<code>/`. The FHIR **Vital Signs profile** requires: `status`, `category = vital-signs`, a LOINC "magic value" code, the subject, the effective time, and a numeric value with a **UCUM** unit, or else a `dataAbsentReason`. A blood-pressure Observation must have **both systolic and diastolic components**. [P] [FHIR R5 observation-vitalsigns](https://hl7.org/fhir/R5/observation-vitalsigns.html)

| Measurement | LOINC | LOINC name | UCUM | Notes |
|---|---|---|---|---|
| Vital-signs panel | **85353-1** | Vital signs, weight, height, head circumference, oxygen saturation and BMI panel | — | FHIR panel (`hasMember`) |
| Heart rate | **8867-4** | Heart rate | `/min` | FHIR vital-signs code |
| Heart rate by pulse oximetry | 8889-8 | Heart rate by Pulse oximetry | `/min` | Extra coding for oximeter-derived HR |
| Heart rate beat-to-beat by ECG | 76282-3 | Heart rate.beat-to-beat by EKG | `/min` | ECG-derived HR |
| Heart-rate variability (SDNN) | 80404-7 | R-R interval.standard deviation (Heart rate variability) | `ms` | Optional |
| Respiratory rate | **9279-1** | Respiratory rate | `/min` | FHIR vital-signs code |
| SpO2 | **2708-6** | Oxygen saturation in Arterial blood | `%` | FHIR primary code. FHIR says **59408-5 MAY be added** |
| SpO2 by pulse oximetry | 59408-5 | Oxygen saturation in Arterial blood by Pulse oximetry | `%` | Use as the second coding |
| Blood-pressure panel | **85354-9** | Blood pressure panel with all children optional | — | FHIR BP profile; components below |
| Systolic BP | **8480-6** | Systolic blood pressure | `mm[Hg]` | Component |
| Diastolic BP | **8462-4** | Diastolic blood pressure | `mm[Hg]` | Component |
| Mean BP | 8478-0 | Mean blood pressure | `mm[Hg]` | Optional |
| Body temperature | **8310-5** | Body temperature | `Cel` | FHIR lists `Cel` and `[degF]` |
| Oral temperature | 8331-1 | Oral temperature | `Cel` | Site-specific |
| Glucose, capillary (glucometer) | **41653-7** | Glucose [Mass/volume] in Capillary blood by Glucometer | `mg/dL` | **Best fit for home glucometers** |
| Glucose, blood (mass) | 2339-0 | Glucose [Mass/volume] in Blood | `mg/dL` | |
| Glucose, blood (molar) | 15074-8 | Glucose [Moles/volume] in Blood | `mmol/L` | |
| Glucose, serum/plasma | 2345-7 | Glucose [Mass/volume] in Serum or Plasma | `mg/dL` | Lab use |
| ECG study | 11524-6 | EKG study | — | Container for an ECG report |
| ECG impression | 8601-7 | EKG impression | — | Free-text or coded interpretation |
| Body weight | 29463-7 | Body weight | `kg` | |
| *Avoid* | 55284-4 | Blood pressure systolic and diastolic | — | **Discouraged** on loinc.org |

Use `valueSampledData` for **ECG waveforms**, as the HL7 PHD IG does for 11073 waveforms (B.6). **A LOINC code for the NEWS2 total score could not be verified**, because loinc.org started returning bot-protection pages mid-session **(unverified)**. Use a local code or `RiskAssessment.prediction` until it is verified.

## B.4 NEWS2 (National Early Warning Score 2, Royal College of Physicians, 2017)

**Official source:** RCP resource page and Charts 1, 2 and 4 (PDFs), "© Royal College of Physicians 2017". [P] [RCP NEWS2](https://www.rcp.ac.uk/resources/national-early-warning-score-news-2/), [Chart 1](https://www.rcp.ac.uk/media/alxev00t/news2-chart-1_the-news-scoring-system_0_0.pdf), [Chart 2](https://www.rcp.ac.uk/media/2acdezkd/news2-chart-2_news-thresholds-and-triggers_0.pdf), [Chart 4](https://www.rcp.ac.uk/media/mrllczrj/news2-chart-4_clinical-response-to-news-trigger-thresholds_0.pdf)

**Chart 1: scoring table**

| Parameter | 3 | 2 | 1 | **0** | 1 | 2 | 3 |
|---|---|---|---|---|---|---|---|
| Respiration rate (/min) | ≤ 8 | | 9–11 | **12–20** | | 21–24 | ≥ 25 |
| SpO2 Scale 1 (%) | ≤ 91 | 92–93 | 94–95 | **≥ 96** | | | |
| SpO2 Scale 2 (%)¹ | ≤ 83 | 84–85 | 86–87 | **88–92, or ≥ 93 on air** | 93–94 on oxygen | 95–96 on oxygen | ≥ 97 on oxygen |
| Air or oxygen? | | Oxygen | | **Air** | | | |
| Systolic BP (mmHg) | ≤ 90 | 91–100 | 101–110 | **111–219** | | | ≥ 220 |
| Pulse (/min) | ≤ 40 | | 41–50 | **51–90** | 91–110 | 111–130 | ≥ 131 |
| Consciousness | | | | **Alert** | | | **CVPU**² |
| Temperature (°C) | ≤ 35.0 | | 35.1–36.0 | **36.1–38.0** | 38.1–39.0 | ≥ 39.1 | |

¹ Scale 2 applies only to patients with **confirmed hypercapnic respiratory failure** (target 88–92 %), chosen by the treating clinician (from the RCP chart; see also [R] BTS below). ² CVPU = new **C**onfusion, **V**oice, **P**ain, **U**nresponsive. RCP added new-onset confusion to AVPU. [P] [NEWS2 executive summary](https://www.rcp.ac.uk/media/ctulqqbn/news2-executive-summary_0.pdf)

**Chart 2 (thresholds and triggers) and Chart 4 (clinical response):**

| NEWS2 | Clinical risk | Response | Minimum monitoring frequency |
|---|---|---|---|
| **0** | Low | Ward-based response; continue routine NEWS monitoring | **Every 12 h** |
| **1–4** | Low | Ward-based response; a registered nurse assesses and decides whether to increase monitoring or escalate | **Every 4–6 h** |
| **3 in any single parameter** ("red score") | **Low–medium** | **Urgent ward-based response**: the nurse informs the medical team, who decide on escalation | **Every hour** |
| **5–6** (urgent response threshold) | **Medium** | **Key threshold for urgent response**: the nurse immediately informs the medical team and requests urgent assessment by a clinician competent in acute illness; care in a monitored environment | **Every hour** |
| **≥ 7** (emergency response threshold) | **High** | **Urgent or emergency response**: at least specialist-registrar level, a team with critical-care and airway skills; consider transfer to level 2/3 care (HDU/ICU) | **Continuous** |

**Scope limits (RCP):** "The NEWS should **not** be used in children (ie aged < 16 years) or in women who are pregnant". It "may be unreliable" in spinal-cord injury. RCP recommends NEWS for acute hospital presentation, ambulance pre-hospital assessment and in-hospital surveillance, and says it "should be **evaluated** with a view to extending its use to primary care". Automated calculation and alerting in EHRs or apps are acceptable, but "the standardised scoring systems and alert thresholds … [must] remain unaltered". [P] [NEWS2 executive summary](https://www.rcp.ac.uk/media/ctulqqbn/news2-executive-summary_0.pdf)

**Remote and home monitoring:**
- RCP's 2024 *Clinical Medicine* series includes "NEWS2 in out-of-hospital settings" and "Digital NEWS? How to amplify the benefits of NEWS in a digital health care system" (linked from the RCP page) [P] [RCP page](https://www.rcp.ac.uk/resources/national-early-warning-score-news-2/).
- No RCP-validated home-NEWS2 protocol was found.
- Published evidence is limited: a home-care telemonitoring pilot using electronic NEWS (Taiwan, 28 participants) [R] [PMC11694153](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC11694153/); a retrospective UK virtual-ward cohort whose NEWS2 distribution resembled acute admissions [R] [Univ. of Bristol](https://research-information.bris.ac.uk/en/publications/clinical-acuity-and-national-early-warning-scores-news2-of-remote/); and an in-hospital wearable study in which **86 % of wearable NEWS2 ≥ 5 alerts were false positives** [R] [record](https://library.kab.ac.ug/Record/doaj-art-96156b058b844b1b835d3602176fd8e1/Description).
- **Design implication:** at home, compute NEWS2 only when all six parameters are available, including a consciousness answer. Label the result "NEWS2-derived (home)". Add **persistence and debounce rules** to limit false alarms.

## B.5 Clinical alert thresholds and fall detection

| Alert | Threshold(s) | Source |
|---|---|---|
| **Tachycardia** (adult) | Resting HR **> 100 bpm** (normal 60–100) | [P] [AHA: Tachycardia](https://www.heart.org/en/health-topics/arrhythmia/about-arrhythmia/tachycardia--fast-heart-rate) |
| **Bradycardia** (adult) | HR **< 60 bpm**. It can be normal during sleep and in athletes | [P] [AHA: Bradycardia](https://www.heart.org/en/health-topics/arrhythmia/about-arrhythmia/bradycardia--slow-heart-rate) |
| Pulse in NEWS2 terms | ≥ 131 → 3; 111–130 → 2; 91–110 → 1; 41–50 → 1; ≤ 40 → 3 | [P] RCP Chart 1 |
| **Hypoxaemia** | NEWS2 Scale 1: **≤ 91 % → 3 points** (a red score on its own). BTS 2017: target **94–98 %** for most acutely ill patients and **88–92 %** if at risk of hypercapnic failure. SpO2 **≤ 92 %** is "a defining feature of severe" acute COVID-19 needing urgent referral (BMJ 2021). WHO severe-disease criterion: **SpO2 < 90 % on room air** | [P] RCP; [R] [BTS guideline](https://www.brit-thoracic.org.uk/quality-improvement/guidelines/emergency-oxygen/); [R] [Greenhalgh et al., BMJ 2021;372:n677](https://www.bmj.com/content/372/bmj.n677); [R] [WHO COVID-19 clinical care bundle](https://opencriticalcare.org/wp-content/uploads/2021/05/COVID19-clinical-care-training-bundle-nj5f7r.pdf) |
| **Respiratory distress / tachypnoea** | NEWS2: **RR ≥ 25 → 3**, 21–24 → 2, ≤ 8 → 3. WHO severe pneumonia: **RR > 30/min**, severe respiratory distress, or SpO2 < 90 % | [P] RCP; [R] WHO bundle (above) |
| **Fall (accelerometer)** | The standard approach is **multi-phase**: (1) **free fall**, where the acceleration magnitude drops toward **0 g** for about **120–800 ms** (values reported across studies); (2) **impact**, a peak in resultant acceleration. Bourke et al. found a trunk **upper fall threshold of 3.52 g** gave the best specificity. (3) **Post-fall posture / inactivity** (resting phase), then recovery. Kangas et al. found that even simple threshold algorithms on a **waist- or head-worn** triaxial accelerometer reached **97–98 % sensitivity and 100 % specificity** in lab falls. They concluded that a waist device recognising **impact + post-fall posture** "might be optimal", and that the wrist was not a suitable site | [P] [Bourke 2007 (PubMed)](https://pubmed.ncbi.nlm.nih.gov/17101272/), [Kangas 2008 (PubMed)](https://pubmed.ncbi.nlm.nih.gov/18294851/), [Hsieh 2017, PMC5335954](https://pmc.ncbi.nlm.nih.gov/articles/PMC5335954/) (source of the 3.52 g and 120–800 ms figures) |
| Fall (gyroscope variant) | Fall detected if the resultant angular velocity is **> 3.1 rad/s**, the angular acceleration is **> 0.05 rad/s²** and the trunk-angle change is **> 0.59 rad** | [P] [Bourke & Lyons 2008](https://pubmed.ncbi.nlm.nih.gov/17222579/) |
| "Heart attack" | **Design note (our recommendation, not a clinical claim):** HR, SpO2 and accelerometer data cannot diagnose myocardial infarction. Raise a **"suspected cardiac event"** only from combinations (e.g. extreme tachycardia or bradycardia with desaturation, or an arrhythmia flag from an ECG-capable device), and require clinician confirmation | — |

**Simulator defaults (our parameters, to be tuned; not clinical standards):**
- `freeFallG < 0.5` for ≥ 100 ms. A patent example uses "< 0.5 G for ≥ 0.2 s" [R].
- `impactG ≥ 3.5`, from Bourke's 3.52 g trunk threshold.
- `inactivityWindow = 30 s` of low movement plus a near-horizontal orientation.

## B.6 Device and telemetry standards

| Standard | What it is | Source |
|---|---|---|
| **ISO/IEEE 11073-20601** (Optimized Exchange Protocol) | The application profile for personal health devices. Current edition **ISO/IEEE 11073-20601:2022** | [R] [IEEE SA](https://standards.ieee.org/ieee/11073-20601/11104/), [R] [SCC listing](https://scc-ccn.ca/standardsdb/standards/8184911) |
| ISO/IEEE 11073-10206 (ACOM) | The newer abstract content model that succeeds 20601's model; the PHD IG references it | [P] [HL7 PHD IG (CI build)](https://build.fhir.org/ig/HL7/phd/en/index.html) |
| ISO/IEEE 11073-10101 / 10201 | **Nomenclature (MDC codes)** and the **Domain Information Model**. FHIR **DeviceMetric** is derived from 10201 | [P] [PHD IG](https://build.fhir.org/ig/HL7/phd/en/index.html), [FHIR DeviceMetric](https://hl7.org/fhir/R5/devicemetric.html) |
| **ISO/IEEE 11073-10471:2024** (Independent living activity hub) | A hub for binary sensors. The first release covers a **fall sensor**, motion, door, bed/chair occupancy, PERS and other sensors | [R] [ISO 88165](https://www.iso.org/standard/88165.html) |
| **HL7 FHIR Personal Health Device (PHD) IG** | **v2.0.1, STU 2, based on FHIR R4**. Maps 11073 PHD data to **Patient, Device, Observation**, typically inside a home gateway (PHG). Scalars go to `valueQuantity`, waveforms to `valueSampledData`, and 11073 units to UCUM | [P] [hl7.org/fhir/uv/phd](https://hl7.org/fhir/uv/phd/); [R] [Technical guidance](https://www.hl7.org/fhir/uv/phd/TechnicalImplementationGuidance.html) |
| **Continua** (PCHA Design Guidelines = ITU-T **H.810** series) | Interoperability design guidelines for personal connected health. HL7 notes that the PCHA certification programme "failed to gain a significant market position and is **no longer operational**" | [P] [ITU-T H.810](https://www.itu.int/rec/T-REC-H.810), [P] [PHD IG history](https://build.fhir.org/ig/HL7/phd/en/index.html) |
| **IHE PCD-01 "Communicate PCD Data"** (Device Enterprise Communication profile, DEC) | Device Observation Reporter → Device Observation Consumer, using an **HL7 v2 ORU^R01** message with 11073-10101 codes (e.g. `150456^MDC_PULS_OXIM_SAT_O2^MDC`). DEC also has an optional publish/subscribe mechanism and patient-identity binding. The IHE PCD domain is now **IHE Devices (DEV)** | [P] [IHE wiki: DEC](https://wiki.ihe.net/index.php/Device_Enterprise_Communication); [R] [IHE DEV TF Vol 2](https://www.ihe.net/uploadedFiles/Documents/DEV/IHE_DEV_TF_Vol2.pdf), [PCD transaction list](https://wiki.ihe.net/index.php/PCD_Transaction_List) |
| **Is FHIR used for device data?** | Yes. **Device** (the unit), **DeviceMetric** (a measurement capability) and **Observation** (the readings, `device` reference) are the standard trio | [P] R5 definitions (B.2) |

## B.7 Clinical code systems

| System | Status | Source |
|---|---|---|
| **ICD-11** | Adopted by the World Health Assembly in 2019; **came into effect on 1 January 2022**. In Feb 2022, 35 countries were using it. The WHO 2026 fact sheet cites 132 countries at some stage of implementation | [P] [WHO ICD](https://www.who.int/standards/classifications/classification-of-diseases), [P] [WHO news 2022](https://www.who.int/news/item/11-02-2022-icd-11-2022-release); [R] WHO ICD-11 fact sheet 2026 |
| **What Tunisia uses** | **ICD-10 (CIM-10).** The CNAM APCI form asks for the diagnosis code "**selon la CIM 10**". National cause-of-death reporting (INSP) uses ICD-10 chapters. **No Tunisian ICD-11 transition plan was found** | [P] [CNAM APCI form](https://web.archive.org/web/2024/https://www.cnam.nat.tn/doc/upload/Formul-APCI.pdf); [R] [INSP report](https://tunisia.unfpa.org/sites/default/files/pub-pdf/rapport_insp.pdf) |
| **SNOMED CT** | **Tunisia is not a SNOMED International member.** The members page lists 54 member pages including Jordan, Qatar, Saudi Arabia and UAE, but not Tunisia. Use in non-member territories needs an **Affiliate Licence** via MLDS. "Charges may apply … calculated based on use as well as the territory as determined by the World Bank". Fee exemptions are possible | [P] [snomed.org/members](https://www.snomed.org/members), [P] [Get SNOMED CT](https://www.snomed.org/get-snomed) |
| **ATC** (WHO Collaborating Centre, Oslo) | A 5-level hierarchy with 14 anatomical main groups. Example: `A` → `A10` → `A10B` → `A10BA` → **`A10BA02` metformin** | [P] [WHOCC ATC structure](https://atcddd.fhi.no/atc/structure_and_principles/) |
| LOINC, UCUM | Observations and units (B.3) | [P] |
| Tunisian local codes | CODE_PCT (medicines), CNAM key letters (acts), MASSTE-MSP hospital codes (e.g. MJC030010), Code APCI (1–24) | [P] Part A |

## B.8 SMART on FHIR (App Launch 2.x)

The **SMART App Launch IG is at v2.2.0 (STU 2.2, based on FHIR R4)**. [P] [hl7.org/fhir/smart-app-launch](https://hl7.org/fhir/smart-app-launch/)

Scopes take the form `{patient|user|system}/{ResourceType|*}.{c r u d s}`. The permission letters are a subset of the in-order string `cruds`: `patient/Observation.rs` lets the app read and search the current patient's observations, and `patient/Observation.cu` lets it create and update them.

SMART 2.x can narrow a scope with search parameters, e.g. `patient/Observation.rs?category=http://terminology.hl7.org/CodeSystem/observation-category|laboratory`. Other scopes:
- `openid fhirUser`: identity of the logged-in user;
- `launch` and `launch/patient`: launch context;
- `offline_access` and `online_access`: refresh tokens.

Servers should advertise the `permission-v1` capability for backward compatibility with SMART 1.0 `.read/.write` scopes. [P] [Scopes and launch context](https://hl7.org/fhir/smart-app-launch/scopes-and-launch-context.html)

Mapping for us:
- portal: `patient/Appointment.cruds`, `patient/MedicationRequest.rs`;
- dashboard: `user/Observation.rs`, `user/Flag.cru`;
- telemetry ingest: `system/Observation.c` with client-credentials (SMART Backend Services).

## B.9 Security and privacy references

| Reference | Key point for us | Source |
|---|---|---|
| **HIPAA** (US) | The Privacy Rule protects **PHI** held by covered entities and business associates, including the **minimum necessary** principle. The Security Rule requires **administrative, physical and technical safeguards** for **ePHI**. HHS has a Security Rule NPRM pending | [P] [HHS Privacy Rule summary](https://www.hhs.gov/hipaa/for-professionals/privacy/laws-regulations/index.html), [P] [HHS Security Rule summary](https://www.hhs.gov/hipaa/for-professionals/security/laws-regulations/index.html) |
| **GDPR Art. 9** (EU) | Processing "data concerning health" is **prohibited** unless an exception applies, e.g. **explicit consent** (9(2)(a)) or **9(2)(h)**: preventive medicine, medical diagnosis, provision of health or social care, or management of health systems, under law or a contract with a health professional | [P] [GDPR Art. 9](https://gdpr-info.eu/art-9-gdpr/) |
| **ISO 27799:2025** | Third edition, "*Health informatics — Information security **controls** in health based on ISO/IEC 27002*". It replaces the 2016 "management" edition and is aligned with ISO/IEC 27002:2022 | [P] [NSAI listing of ISO 27799:2025 (Current)](https://shop.standards.ie/en-ie/standards/iso-27799-2025-576217_saig_iso_iso_3778940) |
| **HL7 security labels** | `meta.security` carries labels. Confidentiality codes (`v3-Confidentiality`): **U** unrestricted, **L** low, **M** moderate, **N** normal, **R** restricted, **V** very restricted. Info-type sensitivity codes include **ETH**, **HIV**, **PSY**, **SDV**. A Bundle is "as confidential as the most confidential resource" in it | [P] [FHIR R5 security labels](https://hl7.org/fhir/R5/security-labels.html), [P] [v3-Confidentiality code system](https://terminology.hl7.org/CodeSystem-v3-Confidentiality.html) |
| **Tunisia** | Law 2004-63, art. 62–65: health data processed only by doctors or people under professional secrecy, and onward communication needs INPDP authorization (A.11) | [P] [Law text](https://www.ins.tn/sites/default/files/2020-04/Loi%2063-2004%20Fr.pdf) |

---

# C. What could NOT be verified (and what was found instead)

| Item | Status |
|---|---|
| Exact format of the CNAM **identifiant unique / matricule** | Not published. The APCI form shows a **10-box** field (inferred) |
| Field-by-field layout of the **current bulletin de soins** | Not found. Fields were reconstructed from conventions (art. 80, 95) |
| Contents of the **medicine vignette** (price? barcode? CODE_PCT?) | Not verified. CNAM requires vignettes in refund claims; a third-party guide mentions price and barcode [R] |
| **CODE_PCT** format and the AMM number format | Not found |
| Post-2021 **amended consultation tariffs** (CLEISS 2025 gives GP 40–55, specialist 55–80, psychiatrist/neurologist 60–85 TND) | The amending convention was not found |
| Meaning of key letters **S** and **I** on the CNAM tariff sheet | Not stated in the sheet |
| French letters **CNPSY, V, VS, K, AMI, AMK, SF** | Not used in the Tunisian CNAM documents found (Tunisian equivalents in A.8) |
| Dental rate (50 % in the 2007 decree vs 60 % per CLEISS 2025) | The amending text was not found |
| Labess launch year (2019 per La Presse vs 2021 per Managers) | The sources disagree |
| Any **public CNAM web-service/API** (WSDL/REST) | None found |
| A Tunisian **DRG/GHM** system | None found. Private clinics use flat fees per coded act (MASSTE-MSP 2007) |
| **LOINC code for the NEWS2 total score** | Could not be checked (loinc.org bot protection) |
| **R6 final publication date** | Only vendor estimates (late 2026 – H1 2027) [R] |
| INPDP health deliberation 2018, Convention 108/108+ dates, data-protection bill status | Search-level only [R]. inpdp.tn and coe.int were unreachable or blocked |

---

# D. Proposed domain model hints for our services

> These are **design proposals** built on the facts above. Names are French to match the CNAM vocabulary.
> Monetary amounts are TND with 3 decimals (millimes), e.g. `30.000`. Store them as integer millimes or as decimal(10,3).

## D.1 Shared identifiers and enumerations (all services)

| Concept | Type / values | Basis |
|---|---|---|
| `identifiantUnique` (assuré CNAM) | `string`, regex left configurable (default `^[0-9A-Z]{10}$`, assumption) | A.3 |
| `identifiantSanteNational` (INS) | `string`, optional. Future national health ID | A.10 |
| `qualite` | `ASSURE_SOCIAL`, `CONJOINT`, `ENFANT` (+ `rang` 01..n), `ASCENDANT` (+ `PERE=01`, `MERE=02`) | A.3 (APCI form) |
| `caisseAffiliation` | `CNSS`, `CNRPS` | A.1 |
| `filiere` | `PUBLIQUE` (blue card), `PRIVEE` (yellow card, `codeMedecinFamille` required), `REMBOURSEMENT` (green card) | A.2 |
| `codeConventionnel` | Provider code attributed by CNAM (`string`) | A.3 (art. 71) |
| `lettreCle` | `C, Cs, KE, KC, Z, E, Cd, Cds, D, S, I, B, P, APB, KINE_SEANCE` | A.8 |
| `categorieMedicament` | `V`, `E`, `I` (plus `NON_REMBOURSABLE`) | A.7 |
| `codeAPCI` | `1..24` (enum with official labels) + `diagnosticCIM10` | A.4 |
| `typePrestation` → rate | `CONSULTATION 70`, `ACTE_MEDICAL 80`, `PARAMEDICAL 70`, `RADIOLOGIE 75`, `BIOLOGIE 75`, `DENTAIRE 50 (configurable 60)`, `MED_V 100`, `MED_E 85`, `MED_I 40`, `APCI 100` | A.5 |

## D.2 SOAP service: CNAM legacy simulation (`CnamService`)

**Entities (XSD complex types):**
- `Assure` { identifiantUnique, nom, prenom, dateNaissance, caisseAffiliation, matriculeCaisse, filiere, codeMedecinFamille?, carteSoins{numero, couleur, dateValidite}, carteLabess?{numero, dateValidite} }
- `Beneficiaire` { identifiantUnique (of the insured), qualite, rang, nom, prenom, dateNaissance, handicape:boolean }
- `DroitsAssurance` { droitsOuverts:boolean, motifFermeture?, filiere, exerciceAnnuel, plafondAnnuel, montantConsomme, reliquat, ticketModerateurPlafondPublic?, apciActives[] }
- `DecisionAPCI` { numeroDecision, codeAPCI, libelle, diagnosticCIM10, dateDebut, dureeMois, statut(ACCORDEE|REFUSEE|EN_COURS|EXPIREE), medecinTraitantCode }
- `ActeMedical` { codeActe (nomenclature), lettreCle, coefficient, valeurLettre, montantHonoraires, dateActe, codeConventionnelPrestataire }
- `LigneMedicament` { codePCT, nomCommercial, dci, codeATC?, categorie(V|E|I), prixPublic, tarifReference, accordPrealableRequis, quantite, vignetteJointe:boolean }
- `FeuilleDeSoins` (bulletin de soins) { numeroBS, identifiantUnique, beneficiaire{qualite, rang}, filiere, modePaiement(TIERS_PAYANT|REMBOURSEMENT), actes[], medicaments[], dateSoins, dateDepot, montantTotal, partCNAM, ticketModerateur, apciRef?, horsPlafond:boolean, statut, motifRejet? }

**Operations:**
1. `verifierDroitsCNAM(identifiantUnique, qualite, rang, dateSoins, codeConventionnel)` → `DroitsAssurance`. Mirrors the art. 34 checks: identity, validity date of the access media, coordinated-pathway membership and médecin de famille code. Maps to FHIR **CoverageEligibilityRequest/Response**.
2. `emettreFeuilleDeSoins(FeuilleDeSoins)` → `{numeroBS, partCNAM, ticketModerateur, reliquatApres, statut}`. Maps to **Claim → ClaimResponse**. Business rules:
   - `partCNAM(acte) = taux(typePrestation) × min(montantFacture, tarifConventionnel)`, where `tarifConventionnel = coefficient × valeurLettre` (or the KE band flat fee).
   - `partCNAM(médicament) = taux(categorie) × tarifReference × quantite` (reference price = cheapest generic, decree art. 13).
   - APCI-linked lines → 100 % and `horsPlafond = true`. Otherwise cap the CNAM share at the remaining ceiling.
   - Filière PRIVÉE without `orienteParMedecinFamille` for a specialist outside {gynéco-obstétrique, ophtalmo, pédiatrie, dentaire, APCI} → reject.
   - REMBOURSEMENT claims with `dateDepot − dateSoins > 60 days` → reject. Tiers-payant `note d'honoraires` older than 90 days → reject.
   - Medicine with `accordPrealableRequis` and no approval reference → reject.
3. `consulterHistorique(identifiantUnique, dateDebut, dateFin, qualite?)` → list of BS with adjudication, plus ceiling consumption. Maps to **ExplanationOfBenefit**.
4. Suggested extras: `consulterPlafond`, `deposerDemandeAPCI` / `consulterDecisionAPCI`, `rechercherMedicament(codePCT|dci)`.

**SOAP faults (`detail/codeErreur`):** `ASSURE_INCONNU`, `DROITS_FERMES`, `CARTE_EXPIREE`, `PLAFOND_ATTEINT`, `DELAI_DEPOT_DEPASSE`, `MEDECIN_FAMILLE_REQUIS`, `ACCORD_PREALABLE_REQUIS`, `PRESTATAIRE_NON_CONVENTIONNE`, `MEDICAMENT_NON_REMBOURSABLE`.

**Seed data:** tariffs from A.8 (2021 values), ceilings from A.5 (2024 values), the 24 APCI labels, and a dozen medicines in V/E/I. Use **fictitious** CODE_PCT values and label them as fictitious, since the real format is unverified.

## D.3 REST patient portal

- Resources: `/patients/{id}`, `/patients/{id}/appointments`, `/practitioners`, `/schedules/{id}/slots`, `/patients/{id}/prescriptions`, `/patients/{id}/coverage` (proxied from SOAP `verifierDroitsCNAM`), `/patients/{id}/claims` (proxied from `consulterHistorique`).
- Shape the JSON after FHIR **Patient, Practitioner (with `identifier` = CNAM code conventionnel), Schedule/Slot/Appointment, MedicationRequest, Coverage, ExplanationOfBenefit**.
- `MedicationRequest.medication` codings: CODE_PCT (local system URI, e.g. `urn:tn:pct`) + ATC + DCI text. Add `category` (V/E/I) as an extension.
- Show patients their **filière, card colour, remaining ceiling, active APCI** and **TM estimates**.
- Auth: OAuth2/OIDC with SMART-style scopes (`patient/Appointment.cruds`, `patient/MedicationRequest.rs`). Record **Consent** for sharing home-monitoring data with clinicians.

## D.4 GraphQL clinician dashboard

- Types: `Patient` { identifiers (CNAM, INS), conditions (`Condition` with CIM-10 code + APCI flag), latestVitals: [Observation], news2: RiskAssessment, alerts(status): [Flag], issues: [DetectedIssue], carePlan: CarePlan, devices: [Device] }.
- `Observation` fields: `loinc`, `value`, `ucum`, `effective`, `device`, `news2Points`.
- `RiskAssessment` { score 0–20, band(LOW|LOW_MEDIUM|MEDIUM|HIGH), redScoreParameter?, monitoringFrequency (12h / 4–6h / 1h / continuous), computedFrom: [Observation] }. The bands follow RCP Charts 2 and 4 exactly.
- Subscriptions: `alertRaised(patientId?)`, `news2Changed`. These mirror FHIR R5 SubscriptionTopic semantics.
- Use `DetectedIssue` for rule-engine findings (e.g. "SpO2 ≤ 91 % sustained 5 min"). Use `Flag` for persistent banners ("fall risk", "NEWS2 ≥ 7"). Use `Communication` to log who was notified.
- Field-level security: tag psychiatric APCI (#15) and HIV-related data with `meta.security` **R** or **V** and the PSY/HIV sensitivity codes. Hide them unless the role allows.

## D.5 gRPC IoT telemetry and alerts

```proto
syntax = "proto3";
package smarthealth.telemetry.v1;
import "google/protobuf/timestamp.proto";

message VitalSample {             // -> FHIR Observation (vital-signs profile)
  string patient_id = 1;          // platform id (INS when available)
  string device_id = 2;           // -> FHIR Device / DeviceMetric
  google.protobuf.Timestamp effective_time = 3;
  string loinc_code = 4;          // 8867-4, 9279-1, 2708-6(+59408-5), 8480-6/8462-4, 8310-5, 41653-7
  double value = 5;
  string ucum_unit = 6;           // "/min", "%", "mm[Hg]", "Cel", "mg/dL"
  bool on_supplemental_o2 = 7;    // NEWS2 "Air or oxygen?"
}
message AccelSample { string device_id = 1; int64 t_ms = 2; float ax_g = 3; float ay_g = 4; float az_g = 5; }
message EcgChunk { string device_id = 1; int64 start_ms = 2; float sample_hz = 3; repeated sint32 samples_uv = 4; } // -> valueSampledData

enum AlertType { ALERT_TYPE_UNSPECIFIED = 0; TACHYCARDIA = 1; BRADYCARDIA = 2; HYPOXEMIA = 3;
  RESPIRATORY_DISTRESS = 4; FALL = 5; SUSPECTED_CARDIAC_EVENT = 6; NEWS2_THRESHOLD = 7; }
enum ClinicalRisk { RISK_UNSPECIFIED = 0; LOW = 1; LOW_MEDIUM = 2; MEDIUM = 3; HIGH = 4; } // RCP Chart 2
message Alert { string alert_id = 1; string patient_id = 2; AlertType type = 3; ClinicalRisk risk = 4;
  int32 news2_score = 5; repeated string evidence_observation_ids = 6; google.protobuf.Timestamp raised_at = 7; }

service Telemetry {
  rpc StreamVitals(stream VitalSample) returns (stream Alert);    // bidirectional: ingest + push alerts
  rpc StreamMotion(stream AccelSample) returns (stream Alert);    // fall detection
  rpc UploadEcg(stream EcgChunk) returns (UploadAck);
}
message UploadAck { int64 accepted = 1; }
```

Rules (config-driven):
- **Single-parameter rules:** HR > 100 / < 60 at rest (AHA), SpO2 ≤ 91 % (NEWS2 3 points), RR ≥ 25 (NEWS2 3 points).
- **Aggregate NEWS2:** only with a full parameter set, including consciousness (patient-app prompt) and the `on_supplemental_o2` flag. Bands 0 / 1–4 / single-3 / 5–6 / ≥ 7.
- **Fall:** a three-phase state machine (free fall → impact ≥ 3.5 g → inactivity 30 s) with an "I'm OK" cancel window.
- **Persistence and debounce** (e.g. N consecutive samples or T seconds) to limit wearable false positives.
- Every alert becomes a FHIR **Flag/DetectedIssue + Communication** for the dashboard.
- Device metadata maps to **Device** and **DeviceMetric** (11073 MDC codes where the device exposes them). Document **IEEE 11073 / IHE PCD-01** as the "real world" equivalents of our gRPC stream.

## D.6 Cross-cutting security and compliance

- Treat all health data as sensitive (Law 2004-63 art. 14 and 62–65). Only **clinician roles** may read clinical data, consistent with art. 63 ("médecins ou personnes soumises au secret professionnel"). Log every access as an **AuditEvent** and keep **Provenance** for device data.
- Apply **HL7 security labels** (`N` by default; `R`/`V` plus PSY/HIV/ETH where relevant). Make a Bundle or GraphQL response as restricted as its most restricted item.
- Use **SMART-style scopes** at the API gateway, mTLS between services, and encryption at rest. Cite **ISO 27799:2025** controls, **GDPR art. 9(2)(h)** and the **HIPAA safeguards** triad as the international benchmarks in the report.
- Keep the **CNAM rules (rates, ceilings, tariffs) in versioned reference tables** with an `effectiveFrom` date. The 2007 / 2021 / 2024 values and the unverified post-2021 tariff amendment show these numbers change.
