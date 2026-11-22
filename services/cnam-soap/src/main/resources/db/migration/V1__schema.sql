-- =====================================================================================================================
-- cnam-soap — schema of the simulated CNAM legacy system and certified patient record (DPI).
-- Portable SQL (PostgreSQL 18 in production, H2 2.x in PostgreSQL mode for in-process tests).
-- Reference data and insured are loaded idempotently at start-up from contracts/seed/seed-data.yaml.
-- Amounts are integer millimes (1 TND = 1000 millimes).
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- Reference tables (configurable, seed referenceTables)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE ref_parameter (
    name        VARCHAR(64) PRIMARY KEY,
    param_value BIGINT      NOT NULL
);

CREATE TABLE ref_rate (
    prestation_type VARCHAR(32) PRIMARY KEY,
    rate_percent    INTEGER     NOT NULL CHECK (rate_percent BETWEEN 0 AND 100),
    outside_ceiling BOOLEAN     NOT NULL
);

CREATE TABLE ref_ceiling_filiere (
    filiere VARCHAR(16) PRIMARY KEY
);

CREATE TABLE ref_annual_ceiling (
    dependants       INTEGER PRIMARY KEY CHECK (dependants >= 0),
    ceiling_millimes BIGINT  NOT NULL CHECK (ceiling_millimes >= 0)
);

CREATE TABLE ref_key_letter (
    code           VARCHAR(16)  PRIMARY KEY,
    label          VARCHAR(200) NOT NULL,
    value_millimes BIGINT
);

CREATE TABLE ref_ke_band (
    coefficient_from  INTEGER PRIMARY KEY,
    coefficient_to    INTEGER NOT NULL,
    flat_fee_millimes BIGINT  NOT NULL
);

CREATE TABLE ref_act (
    code            VARCHAR(32)   PRIMARY KEY,
    label           VARCHAR(200)  NOT NULL,
    prestation_type VARCHAR(32)   NOT NULL,
    key_letter      VARCHAR(16)   NOT NULL,
    coefficient     NUMERIC(8, 2) NOT NULL,
    tariff_millimes BIGINT        NOT NULL
);

CREATE TABLE ref_apci (
    code  INTEGER      PRIMARY KEY CHECK (code BETWEEN 1 AND 24),
    label VARCHAR(200) NOT NULL
);

CREATE TABLE ref_medicine (
    code_pct                  VARCHAR(12)  PRIMARY KEY,
    brand_name                VARCHAR(120) NOT NULL,
    dci                       VARCHAR(120) NOT NULL,
    atc_code                  VARCHAR(16),
    category                  VARCHAR(20)  NOT NULL,
    public_price_millimes     BIGINT       NOT NULL,
    reference_tariff_millimes BIGINT       NOT NULL,
    prior_approval_required   BOOLEAN      NOT NULL
);

CREATE TABLE provider (
    code       VARCHAR(20)  PRIMARY KEY,
    kind       VARCHAR(20)  NOT NULL,
    name       VARCHAR(200) NOT NULL,
    sector     VARCHAR(10)  NOT NULL,
    specialty  VARCHAR(40),
    contracted BOOLEAN      NOT NULL
);

-- ---------------------------------------------------------------------------------------------------------------------
-- Insured register
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE insured (
    identifiant        VARCHAR(10) PRIMARY KEY,
    affiliation_fund   VARCHAR(8)  NOT NULL,
    filiere            VARCHAR(16) NOT NULL,
    family_doctor_code VARCHAR(20),
    rights_open        BOOLEAN     NOT NULL,
    closure_reason     VARCHAR(32),
    dependants         INTEGER     NOT NULL CHECK (dependants >= 0),
    card_number        VARCHAR(32) NOT NULL,
    card_colour        VARCHAR(8)  NOT NULL,
    card_valid_until   DATE        NOT NULL
);

CREATE TABLE apci_decision (
    decision_number      VARCHAR(16) PRIMARY KEY,
    identifiant          VARCHAR(10) NOT NULL REFERENCES insured (identifiant),
    apci_code            INTEGER     NOT NULL REFERENCES ref_apci (code),
    icd10_code           VARCHAR(8)  NOT NULL,
    start_date           DATE        NOT NULL,
    duration_months      INTEGER     NOT NULL CHECK (duration_months > 0),
    status               VARCHAR(16) NOT NULL,
    treating_doctor_code VARCHAR(20) NOT NULL
);
CREATE INDEX apci_decision_insured_idx ON apci_decision (identifiant);

-- Consumed amount at the opening of an exercise (seed balance). The current consumption is derived: opening balance
-- + ceiling imputations of the sheets issued by the service (care_sheet.ceiling_imputed_millimes, origin ISSUED).
CREATE TABLE ceiling_opening_balance (
    identifiant       VARCHAR(10) NOT NULL REFERENCES insured (identifiant),
    fiscal_year       INTEGER     NOT NULL,
    consumed_millimes BIGINT      NOT NULL CHECK (consumed_millimes >= 0),
    PRIMARY KEY (identifiant, fiscal_year)
);

-- ---------------------------------------------------------------------------------------------------------------------
-- Certified patient record (DPI)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE patient_record (
    identifiant VARCHAR(10)              PRIMARY KEY REFERENCES insured (identifiant),
    family_name VARCHAR(120)             NOT NULL,
    given_name  VARCHAR(120)             NOT NULL,
    birth_date  DATE                     NOT NULL,
    sex         VARCHAR(1)               NOT NULL,
    blood_group VARCHAR(4),
    updated_at  TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE TABLE medical_condition (
    identifiant VARCHAR(10)  NOT NULL REFERENCES patient_record (identifiant),
    ordinal     INTEGER      NOT NULL,
    icd10_code  VARCHAR(8)   NOT NULL,
    label       VARCHAR(200) NOT NULL,
    since       DATE,
    active      BOOLEAN      NOT NULL,
    apci        BOOLEAN      NOT NULL,
    PRIMARY KEY (identifiant, ordinal)
);

CREATE TABLE allergy (
    identifiant VARCHAR(10)  NOT NULL REFERENCES patient_record (identifiant),
    ordinal     INTEGER      NOT NULL,
    substance   VARCHAR(120) NOT NULL,
    reaction    VARCHAR(200),
    severity    VARCHAR(10)  NOT NULL,
    PRIMARY KEY (identifiant, ordinal)
);

CREATE TABLE prescription_line (
    prescription_id UUID         NOT NULL,
    line_number     INTEGER      NOT NULL,
    identifiant     VARCHAR(10)  NOT NULL REFERENCES patient_record (identifiant),
    code_pct        VARCHAR(12)  NOT NULL REFERENCES ref_medicine (code_pct),
    posology        VARCHAR(200) NOT NULL,
    start_date      DATE         NOT NULL,
    valid_until     DATE         NOT NULL,
    active          BOOLEAN      NOT NULL,
    PRIMARY KEY (prescription_id, line_number)
);
CREATE INDEX prescription_line_insured_idx ON prescription_line (identifiant);

-- ---------------------------------------------------------------------------------------------------------------------
-- Care sheets: historical extract of the seed (origin SEED) and sheets issued by the service (origin ISSUED)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE care_sheet (
    care_sheet_number        VARCHAR(14)  PRIMARY KEY,
    issuer_reference         VARCHAR(128) UNIQUE,
    identifiant              VARCHAR(10)  NOT NULL REFERENCES insured (identifiant),
    origin                   VARCHAR(8)   NOT NULL CHECK (origin IN ('SEED', 'ISSUED')),
    care_date                DATE         NOT NULL,
    deposit_date             DATE         NOT NULL,
    provider_code            VARCHAR(20)  NOT NULL,
    payment_mode             VARCHAR(16)  NOT NULL,
    emergency                BOOLEAN      NOT NULL,
    fiscal_year              INTEGER      NOT NULL,
    total_millimes           BIGINT       NOT NULL,
    cnam_share_millimes      BIGINT       NOT NULL,
    copayment_millimes       BIGINT       NOT NULL,
    remaining_after_millimes BIGINT,
    outside_ceiling          BOOLEAN      NOT NULL,
    ceiling_imputed_millimes BIGINT       NOT NULL,
    status                   VARCHAR(16)  NOT NULL,
    rejection_reason         VARCHAR(40),
    issued_at                TIMESTAMP WITH TIME ZONE,
    CHECK (total_millimes = cnam_share_millimes + copayment_millimes)
);
CREATE INDEX care_sheet_insured_date_idx ON care_sheet (identifiant, care_date);

-- One line per act or medicine; the liquidation columns are only filled for sheets issued by the service.
CREATE TABLE care_sheet_line (
    care_sheet_number   VARCHAR(14)   NOT NULL REFERENCES care_sheet (care_sheet_number),
    line_number         INTEGER       NOT NULL,
    line_type           VARCHAR(10)   NOT NULL CHECK (line_type IN ('ACTE', 'MEDICAMENT')),
    code                VARCHAR(32)   NOT NULL,
    label               VARCHAR(200),
    prestation_type     VARCHAR(32)   NOT NULL,
    key_letter          VARCHAR(16),
    coefficient         NUMERIC(8, 2),
    icd10_code          VARCHAR(8),
    billed_millimes     BIGINT,
    base_millimes       BIGINT,
    rate_percent        INTEGER,
    cnam_share_millimes BIGINT,
    remaining_millimes  BIGINT,
    outside_ceiling     BOOLEAN,
    PRIMARY KEY (care_sheet_number, line_number)
);

-- Sheet numbers: BS-<year>-<cnam.nextCareSheetSequence + nextval - 1>; certified extract references.
CREATE SEQUENCE care_sheet_seq START WITH 1;
CREATE SEQUENCE certification_seq START WITH 1;
