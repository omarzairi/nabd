-- telemetry (S4) — initial schema: recent vitals, alerts, transactional outbox.

-- Recent vital-sign measurements (retention 24 h). (device_id, sequence) deduplicates re-sent samples.
CREATE TABLE vitals (
    id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    device_id              text             NOT NULL,
    sequence               bigint           NOT NULL,
    patient_id             uuid             NOT NULL,
    effective_at           timestamptz      NOT NULL,
    vital_type             text             NOT NULL,
    loinc_code             text             NOT NULL,
    value                  double precision NOT NULL,
    unit                   text             NOT NULL,
    on_supplemental_oxygen boolean          NOT NULL DEFAULT false,
    received_at            timestamptz      NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX vitals_device_sequence ON vitals (device_id, sequence) WHERE sequence > 0;
CREATE INDEX vitals_patient_time ON vitals (patient_id, effective_at DESC);
CREATE INDEX vitals_time ON vitals (effective_at);

-- Clinical alerts (→ FHIR Flag / DetectedIssue). alert_id is the workflow id of the intervention.
CREATE TABLE alerts (
    alert_id        uuid        PRIMARY KEY,
    patient_id      uuid        NOT NULL,
    device_id       text        NOT NULL,
    alert_type      text        NOT NULL,
    risk            text        NOT NULL,
    status          text        NOT NULL CHECK (status IN ('ACTIVE', 'ACKNOWLEDGED', 'RESOLVED')),
    message         text        NOT NULL,
    news2           jsonb,
    evidence        jsonb       NOT NULL DEFAULT '[]'::jsonb,
    fall            jsonb,
    raised_at       timestamptz NOT NULL,
    acknowledged_at timestamptz,
    acknowledged_by text,
    ack_note        text
);
CREATE INDEX alerts_recent ON alerts (raised_at DESC, alert_id DESC);
CREATE INDEX alerts_patient_recent ON alerts (patient_id, raised_at DESC, alert_id DESC);

-- Transactional outbox: CloudEvents written with the state change, published by the relay.
CREATE TABLE outbox (
    event_id       uuid        PRIMARY KEY,
    topic          text        NOT NULL,
    message_key    text        NOT NULL,
    ce_type        text        NOT NULL,
    ce_source      text        NOT NULL,
    ce_subject     text        NOT NULL,
    ce_time        timestamptz NOT NULL,
    content_type   text        NOT NULL,
    correlation_id text        NOT NULL,
    traceparent    text        NOT NULL,
    payload        bytea       NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
    published_at   timestamptz
);
CREATE INDEX outbox_pending ON outbox (created_at) WHERE published_at IS NULL;
