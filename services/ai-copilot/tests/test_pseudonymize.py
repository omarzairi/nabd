"""Privacy (design spec §8.1): nothing identifying a patient reaches a language model."""

from __future__ import annotations

import json
from datetime import date
from typing import Any

import pytest

from app.briefing.models import BriefingRequest
from app.privacy.pseudonymize import Pseudonymizer
from tests.conftest import AHMED_ID, SEED_PATH
from tests.fixtures import briefing_request_payload

IDENTIFIERS = ["Ahmed", "Ben Salah", "1987654301", "1959", "14/03", "+216", "20 000 001", "ahmed.bensalah@", "Sonia"]


@pytest.fixture(scope="module")
def pseudonymizer() -> Pseudonymizer:
    return Pseudonymizer.from_seed(SEED_PATH, today=date(2026, 11, 17))


def _leaky_request() -> BriefingRequest:
    payload = briefing_request_payload()
    payload["alert"]["message"] = (
        "Ahmed Ben Salah (CNAM 1987654301, né le 14/03/1959) : suspicion d'événement cardiaque — NEWS2 = 9"
    )
    payload["conditions"][0]["label"] = "Insuffisance cardiaque — suivi de M. Ben Salah"
    payload["allergies"][0]["reaction"] = "Éruption cutanée ; prévenir Sonia Ben Salah au +216 20 000 001"
    payload["treatments"][0]["dosage"] = "1 comprimé le matin (contact ahmed.bensalah@nabd.example)"
    return BriefingRequest.model_validate(payload)


def test_briefing_projection_removes_names_cnam_ids_and_birth_date(pseudonymizer: Pseudonymizer) -> None:
    projected = pseudonymizer.project_briefing(_leaky_request())
    text = json.dumps(projected, ensure_ascii=False)
    for identifier in IDENTIFIERS:
        assert identifier not in text, identifier


def test_briefing_projection_drops_patient_ref_and_intervention_id(pseudonymizer: Pseudonymizer) -> None:
    projected = pseudonymizer.project_briefing(_leaky_request())
    text = json.dumps(projected, ensure_ascii=False)
    assert "patient-7f3a91c2" not in text
    assert "0190a000-0000-7000-8005-000000000001" not in text
    assert "patientRef" not in projected
    assert "interventionId" not in projected


def test_briefing_projection_keeps_the_clinical_context(pseudonymizer: Pseudonymizer) -> None:
    projected = pseudonymizer.project_briefing(_leaky_request())
    assert projected["patient"] == {"age": 67, "sex": "MALE", "service": "CARDIOLOGY"}
    assert projected["news2"]["total"] == 9
    assert {a["type"] for a in projected["vitalsWindow"]["aggregates"]} >= {"HEART_RATE", "SPO2"}
    assert projected["conditions"][0]["icd10Code"] == "I50.9"
    assert "Insuffisance cardiaque" in projected["conditions"][0]["label"]
    assert "suspicion d'événement cardiaque" in projected["alert"]["message"]


def test_scrub_text_removes_identifiers_typed_by_a_patient(pseudonymizer: Pseudonymizer) -> None:
    text = pseudonymizer.scrub_text(
        "Bonjour, je suis Fatma Trabelsi, CNAM 1987654302, née le 1954-06-02, tél. +21620000002, "
        "mail fatma.trabelsi@nabd.example : quand est mon prochain rendez-vous ?"
    )
    for identifier in ["Fatma", "Trabelsi", "1987654302", "1954-06-02", "+21620000002", "fatma.trabelsi@"]:
        assert identifier not in text, identifier
    assert "prochain rendez-vous" in text


def _tool_result() -> dict[str, Any]:
    return {
        "patient": {
            "id": AHMED_ID,
            "cnamIdentifier": "1987654301",
            "givenName": "Ahmed",
            "familyName": "Ben Salah",
            "fullName": "Ahmed Ben Salah",
            "birthDate": "1959-03-14",
            "phone": "+21620000001",
            "email": "ahmed.bensalah@nabd.example",
            "address": {"line": "12 rue de la Liberté", "city": "Tunis"},
            "emergencyContact": {"name": "Sonia Ben Salah", "phone": "+21620000011"},
            "service": "CARDIOLOGY",
        },
        "upcomingAppointments": [
            {
                "start": "2026-11-18T08:00:00Z",
                "practitioner": "Dr Karim Belhadj",
                "reason": "Consultation de suivi — Ahmed Ben Salah",
            }
        ],
    }


def test_tool_payload_scrubbing_strips_identity_but_keeps_what_the_assistant_needs(
    pseudonymizer: Pseudonymizer,
) -> None:
    scrubbed = pseudonymizer.scrub_payload(_tool_result(), aliases={AHMED_ID: "patient-courant"})
    text = json.dumps(scrubbed, ensure_ascii=False)
    for identifier in [*IDENTIFIERS, "1959-03-14", "Liberté", AHMED_ID]:
        assert identifier not in text, identifier
    assert scrubbed["patient"]["id"] == "patient-courant"
    assert scrubbed["patient"]["age"] == 67
    appointment = scrubbed["upcomingAppointments"][0]
    assert appointment["start"] == "2026-11-18T08:00:00Z"
    assert appointment["practitioner"] == "Dr Karim Belhadj"


def test_redaction_counter_is_reported(pseudonymizer: Pseudonymizer) -> None:
    result = pseudonymizer.scrub_text_with_count("Ahmed Ben Salah, CNAM 1987654301")
    assert result.redactions >= 2
    assert "1987654301" not in result.text
