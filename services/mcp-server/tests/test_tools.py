"""The nine tools end-to-end over Streamable HTTP: least privilege, patient confinement, no token passthrough."""

from __future__ import annotations

import json
import re
from typing import Any

import httpx2
import pytest
from mcp.shared.exceptions import MCPError
from starlette.applications import Starlette

from app.tools import TOOL_NAMES
from tests.conftest import (
    AHMED_ID,
    BELHADJ_ID,
    FATMA_ID,
    REPO_ROOT,
    SLOT_ID,
    FakePlatform,
    TokenFactory,
    mcp_client,
)

PORTAL = "/api/portal/v1"


def portal_records(platform: FakePlatform) -> None:
    """Patient-portal routes of the fake gateway (shapes from contracts/openapi/patient-portal.v1.yaml)."""
    patient = {
        "id": AHMED_ID,
        "cnamIdentifier": "1987654301",
        "givenName": "Ahmed",
        "familyName": "Ben Salah",
        "birthDate": "1959-03-14",
        "sex": "MALE",
        "service": "CARDIOLOGY",
    }
    appointment = {
        "id": "0190a000-0000-7000-8003-000000000001",
        "patientId": AHMED_ID,
        "practitionerId": BELHADJ_ID,
        "slotId": "0190a000-0000-7000-8002-000000000001",
        "start": "2026-11-18T08:00:00Z",
        "end": "2026-11-18T08:30:00Z",
        "status": "BOOKED",
        "type": "ROUTINE",
        "mode": "IN_PERSON",
        "reason": "Consultation de suivi",
    }
    prescription = {
        "id": "0190a000-0000-7000-8004-000000000001",
        "status": "ACTIVE",
        "lines": [
            {"dci": "Bisoprolol", "brandName": "BISONABD 5 mg", "dosage": "1 comprimé le matin", "category": "E"}
        ],
    }
    practitioner = {
        "id": BELHADJ_ID,
        "title": "Dr",
        "givenName": "Karim",
        "familyName": "Belhadj",
        "role": "PHYSICIAN",
        "specialty": "CARDIOLOGY",
        "acceptsTeleconsultation": True,
    }
    slot = {
        "id": SLOT_ID,
        "practitionerId": BELHADJ_ID,
        "start": "2026-11-19T09:00:00Z",
        "end": "2026-11-19T09:30:00Z",
        "status": "FREE",
        "mode": "IN_PERSON",
        "emergencyReserved": False,
    }
    reserved = {**slot, "id": "0190a000-0000-7000-8002-000000000099", "emergencyReserved": True}

    def ok(body: Any, status: int = 200) -> Any:
        return lambda _: httpx2.Response(status, json=body)

    platform.routes.update(
        {
            ("GET", f"{PORTAL}/patients/{AHMED_ID}"): ok(patient),
            ("GET", f"{PORTAL}/patients/{AHMED_ID}/appointments"): ok({"items": [appointment], "nextCursor": None}),
            ("GET", f"{PORTAL}/patients/{AHMED_ID}/prescriptions"): ok({"items": [prescription], "nextCursor": None}),
            ("GET", f"{PORTAL}/practitioners"): ok({"items": [practitioner], "nextCursor": None}),
            ("GET", f"{PORTAL}/practitioners/{BELHADJ_ID}/slots"): ok({"items": [slot, reserved], "nextCursor": None}),
            ("POST", f"{PORTAL}/patients/{AHMED_ID}/appointments"): ok(
                {**appointment, "id": "0190a000-0000-7000-8003-000000000009", "start": slot["start"]}, 201
            ),
        }
    )


def text_of(result: Any) -> str:
    return "\n".join(block.text for block in result.content if block.type == "text")


def assert_no_passthrough(platform: FakePlatform, incoming: str) -> None:
    """Every downstream call carries the exchanged token — never the token the MCP client presented."""
    assert platform.gateway_requests, "the tool should have called the platform"
    for request in platform.gateway_requests:
        assert request.headers["authorization"].startswith("Bearer delegated::")
        assert incoming not in request.headers["authorization"]
    assert platform.exchange_forms[0]["subject_token"] == incoming
    assert platform.exchange_forms[0]["audience"] == "nabd-api"
    assert platform.exchange_forms[0]["grant_type"] == "urn:ietf:params:oauth:grant-type:token-exchange"


async def test_lists_the_nine_tools(app: Starlette, make_token: TokenFactory) -> None:
    token = make_token(roles=["medecin"])
    async with mcp_client(app, token) as client:
        tools = await client.list_tools()
    assert sorted(t.name for t in tools.tools) == sorted(TOOL_NAMES)
    assert len(tools.tools) == 9


async def test_patient_summary_reads_only_the_callers_record(
    app: Starlette, make_token: TokenFactory, platform: FakePlatform
) -> None:
    portal_records(platform)
    token = make_token(roles=["patient"], patient_id=AHMED_ID)
    async with mcp_client(app, token) as client:
        result = await client.call_tool("get_patient_summary", {})
    assert not result.is_error, text_of(result)
    assert "Prochain rendez-vous : mercredi 18 novembre à 9 h 00" in text_of(result)
    summary = result.structured_content
    assert summary["upcomingAppointments"][0]["practitioner"] == "Dr Karim Belhadj"
    assert summary["currentTreatment"][0]["dci"] == "Bisoprolol"
    assert {r.url.path for r in platform.gateway_requests} <= {
        f"{PORTAL}/patients/{AHMED_ID}",
        f"{PORTAL}/patients/{AHMED_ID}/appointments",
        f"{PORTAL}/patients/{AHMED_ID}/prescriptions",
        f"{PORTAL}/practitioners",
    }
    assert_no_passthrough(platform, token)


async def test_patient_cannot_read_another_patients_summary(
    app: Starlette, make_token: TokenFactory, platform: FakePlatform
) -> None:
    token = make_token(roles=["patient"], patient_id=AHMED_ID)
    async with mcp_client(app, token) as client:
        result = await client.call_tool("get_patient_summary", {"patientId": FATMA_ID})
    assert result.is_error
    assert "que pour lui-même" in text_of(result)
    assert platform.gateway_requests == []


async def test_patient_books_for_themselves(app: Starlette, make_token: TokenFactory, platform: FakePlatform) -> None:
    portal_records(platform)
    token = make_token(roles=["patient"], patient_id=AHMED_ID, subject="user-ahmed")
    async with mcp_client(app, token) as client:
        result = await client.call_tool("book_appointment", {"slotId": SLOT_ID, "reason": "Suivi cardiologique"})
    assert not result.is_error, text_of(result)
    assert "Rendez-vous réservé le jeudi 19 novembre à 10 h 00" in text_of(result)
    [booking] = [r for r in platform.gateway_requests if r.method == "POST"]
    assert booking.url.path == f"{PORTAL}/patients/{AHMED_ID}/appointments"
    assert json.loads(booking.content) == {"slotId": SLOT_ID, "reason": "Suivi cardiologique"}
    assert booking.headers["idempotency-key"]
    assert_no_passthrough(platform, token)


async def test_patient_cannot_book_for_someone_else(
    app: Starlette, make_token: TokenFactory, platform: FakePlatform
) -> None:
    portal_records(platform)
    token = make_token(roles=["patient"], patient_id=AHMED_ID)
    async with mcp_client(app, token) as client:
        result = await client.call_tool(
            "book_appointment", {"slotId": SLOT_ID, "reason": "Suivi", "patientId": FATMA_ID}
        )
    assert result.is_error
    assert "que pour lui-même" in text_of(result)
    assert [r for r in platform.gateway_requests if r.method == "POST"] == []


async def test_booking_retries_reuse_the_same_idempotency_key(
    app: Starlette, make_token: TokenFactory, platform: FakePlatform
) -> None:
    portal_records(platform)
    token = make_token(roles=["patient"], patient_id=AHMED_ID, subject="user-ahmed")
    async with mcp_client(app, token) as client:
        for request_id in ("turn-1", "turn-1", "turn-2"):
            await client.call_tool("book_appointment", {"slotId": SLOT_ID, "reason": "Suivi", "requestId": request_id})
        for _ in range(2):  # no request id: a later booking of the same slot (e.g. after a cancellation)
            await client.call_tool("book_appointment", {"slotId": SLOT_ID, "reason": "Suivi"})
    keys = [r.headers["idempotency-key"] for r in platform.gateway_requests if r.method == "POST"]
    assert keys[0] == keys[1], "a retry of the same request is idempotent"
    assert len(set(keys)) == 4, "a new request never replays an earlier booking"


async def test_slot_taken_meanwhile_is_reported_in_french(
    app: Starlette, make_token: TokenFactory, platform: FakePlatform
) -> None:
    portal_records(platform)
    platform.routes[("POST", f"{PORTAL}/patients/{AHMED_ID}/appointments")] = lambda _: httpx2.Response(
        409, json={"type": "https://nabd.tn/problems/conflict", "title": "Conflit", "status": 409}
    )
    token = make_token(roles=["patient"], patient_id=AHMED_ID)
    async with mcp_client(app, token) as client:
        result = await client.call_tool("book_appointment", {"slotId": SLOT_ID, "reason": "Suivi"})
    assert result.is_error
    assert "créneau n'est plus libre" in text_of(result)


async def test_free_slots_exclude_emergency_reserved_ones(
    app: Starlette, make_token: TokenFactory, platform: FakePlatform
) -> None:
    portal_records(platform)
    token = make_token(roles=["patient"], patient_id=AHMED_ID)
    async with mcp_client(app, token) as client:
        result = await client.call_tool("find_available_slots", {"specialty": "CARDIOLOGY"})
    assert not result.is_error, text_of(result)
    assert [s["slotId"] for s in result.structured_content["slots"]] == [SLOT_ID]
    assert "jeudi 19 novembre à 10 h 00 avec Dr Karim Belhadj" in text_of(result)
    assert_no_passthrough(platform, token)


async def test_clinical_tools_are_refused_to_patients_before_any_call(
    app: Starlette, make_token: TokenFactory, platform: FakePlatform
) -> None:
    token = make_token(roles=["patient"], patient_id=AHMED_ID)
    async with mcp_client(app, token) as client:
        for tool, arguments in [
            ("search_patients", {"search": "Trabelsi"}),
            ("get_latest_vitals", {"patientId": AHMED_ID}),
            ("list_active_alerts", {}),
            ("check_cnam_coverage", {"patientId": AHMED_ID}),
            ("get_intervention_status", {"interventionId": "0190a000-0000-7000-8005-000000000001"}),
            (
                "translate_message",
                {"sourceContentType": "application/json", "messageType": "CHECK_COVERAGE_REQUEST", "payload": "{}"},
            ),
        ]:
            result = await client.call_tool(tool, arguments)
            assert result.is_error, tool
            assert "Accès refusé" in text_of(result), tool
    assert platform.gateway_requests == []
    assert platform.exchange_forms == []


async def test_clinician_searches_patients_through_graphql(
    app: Starlette, make_token: TokenFactory, platform: FakePlatform
) -> None:
    seen: list[tuple[str, dict[str, Any]]] = []

    def graphql(query: str, variables: dict[str, Any]) -> dict[str, Any]:
        seen.append((query, variables))
        node = {
            "id": FATMA_ID,
            "fullName": "Fatma Trabelsi",
            "age": 72,
            "sex": "FEMALE",
            "service": "PNEUMOLOGY",
            "riskLevel": "MEDIUM",
            "news2": {"total": 5, "risk": "MEDIUM"},
            "conditions": [],
        }
        return {"patients": {"totalCount": 1, "edges": [{"node": node}]}}

    platform.graphql = graphql
    token = make_token(roles=["medecin"])
    async with mcp_client(app, token) as client:
        result = await client.call_tool("search_patients", {"search": "Trabelsi", "riskLevel": "MEDIUM"})
    assert not result.is_error, text_of(result)
    assert "Fatma Trabelsi (72 ans, PNEUMOLOGY) — NEWS2 5, risque moyen" in text_of(result)
    assert seen[0][1] == {"filter": {"search": "Trabelsi", "riskLevel": "MEDIUM"}, "first": 20}
    assert_no_passthrough(platform, token)


async def test_clinician_reads_latest_vitals(app: Starlette, make_token: TokenFactory, platform: FakePlatform) -> None:
    platform.graphql = lambda _q, _v: {
        "patient": {
            "id": AHMED_ID,
            "latestVitals": [
                {
                    "type": "HEART_RATE",
                    "loincCode": "8867-4",
                    "value": 132,
                    "unit": "/min",
                    "effectiveAt": "2026-11-17T10:20:30Z",
                },
                {
                    "type": "SPO2",
                    "loincCode": "59408-5",
                    "value": 93,
                    "unit": "%",
                    "effectiveAt": "2026-11-17T10:20:30Z",
                },
            ],
            "news2": {"total": 9, "risk": "HIGH", "complete": True},
        }
    }
    token = make_token(roles=["infirmier"])
    async with mcp_client(app, token) as client:
        result = await client.call_tool("get_latest_vitals", {"patientId": AHMED_ID})
    assert "FC 132/min, SpO2 93 %" in text_of(result)
    assert "NEWS2 = 9 (risque élevé)" in text_of(result)


async def test_clinician_must_name_the_patient_to_book(app: Starlette, make_token: TokenFactory) -> None:
    token = make_token(roles=["medecin"])
    async with mcp_client(app, token) as client:
        result = await client.call_tool("book_appointment", {"slotId": SLOT_ID, "reason": "Suivi"})
    assert result.is_error
    assert "patientId est obligatoire" in text_of(result)


async def test_closed_rights_are_explained(app: Starlette, make_token: TokenFactory, platform: FakePlatform) -> None:
    platform.routes[("POST", "/api/hub/fhir/CoverageEligibilityRequest/$check")] = lambda _: httpx2.Response(
        200,
        json={
            "resourceType": "CoverageEligibilityResponse",
            "outcome": "complete",
            "disposition": "Droits fermés : COTISATIONS_INSUFFISANTES",
            "insurance": [{"inforce": False}],
        },
    )
    token = make_token(roles=["medecin"])
    async with mcp_client(app, token) as client:
        result = await client.call_tool("check_cnam_coverage", {"patientId": "0190a000-0000-7000-8000-000000000006"})
    assert "Droits CNAM fermés" in text_of(result)
    assert "à régulariser" in text_of(result)
    assert result.structured_content["status"] == "CLOSED"
    [request] = platform.gateway_requests
    assert request.headers["content-type"] == "application/fhir+json"


def _xsd_prestation_types() -> list[str]:
    """`TypePrestation` of the CNAM contract (contracts/wsdl/cnam.xsd)."""
    source = (REPO_ROOT / "contracts" / "wsdl" / "cnam.xsd").read_text(encoding="utf-8")
    block = re.search(r'<xs:simpleType name="TypePrestation">(.*?)</xs:simpleType>', source, re.DOTALL)
    assert block is not None
    return re.findall(r'<xs:enumeration value="([^"]+)"', block.group(1))


def _hub_prestation_types() -> list[str]:
    """CNAM codes of the hub's `PrestationType` (the codes its FHIR mapper accepts)."""
    vocabulary = REPO_ROOT / "services" / "integration-hub" / "src" / "main" / "kotlin" / "tn" / "nabd" / "hub"
    source = (vocabulary / "domain" / "Vocabulary.kt").read_text(encoding="utf-8")
    block = re.search(r"enum class PrestationType\b.*?\{(.*?)\}", source, re.DOTALL)
    assert block is not None
    return re.findall(r'\w+\("([A-Z_]+)"\)', block.group(1))


async def test_coverage_tool_advertises_exactly_the_hub_prestation_types(
    app: Starlette, make_token: TokenFactory
) -> None:
    token = make_token(roles=["medecin"])
    async with mcp_client(app, token) as client:
        tools = await client.list_tools()
    [tool] = [t for t in tools.tools if t.name == "check_cnam_coverage"]
    advertised = tool.input_schema["properties"]["prestationType"]["enum"]
    assert advertised == _hub_prestation_types()
    assert advertised == _xsd_prestation_types()


async def test_every_tool_invocation_is_audited_without_personal_data(
    app: Starlette, make_token: TokenFactory, platform: FakePlatform, caplog: pytest.LogCaptureFixture
) -> None:
    portal_records(platform)
    token = make_token(roles=["patient"], patient_id=AHMED_ID, subject="user-ahmed")
    with caplog.at_level("INFO", logger="nabd.audit"):
        async with mcp_client(app, token) as client:
            await client.call_tool("get_patient_summary", {})
            await client.call_tool("search_patients", {"search": "Trabelsi"})
    audits = [r for r in caplog.records if r.name == "nabd.audit"]
    assert [(r.tool, r.outcome) for r in audits] == [  # type: ignore[attr-defined]
        ("get_patient_summary", "SUCCEEDED"),
        ("search_patients", "FAILED"),
    ]
    assert all(r.subject == "user-ahmed" and r.patient_scope == AHMED_ID for r in audits)  # type: ignore[attr-defined]
    assert all("Trabelsi" not in r.getMessage() and not hasattr(r, "arguments") for r in audits)


async def test_patient_id_comparison_ignores_uuid_spelling(
    app: Starlette, make_token: TokenFactory, platform: FakePlatform
) -> None:
    portal_records(platform)
    token = make_token(roles=["patient"], patient_id=AHMED_ID.upper())
    async with mcp_client(app, token) as client:
        result = await client.call_tool("get_patient_summary", {"patientId": AHMED_ID})
    assert not result.is_error, text_of(result)


async def test_audit_logs_only_well_formed_patient_identifiers(
    app: Starlette, make_token: TokenFactory, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level("INFO", logger="nabd.audit"):
        async with mcp_client(app, make_token(roles=["medecin"])) as client:
            await client.call_tool("get_latest_vitals", {"patientId": "Fatma Trabelsi 1987654302"})
    [record] = [r for r in caplog.records if r.name == "nabd.audit"]
    assert record.patient_scope is None  # type: ignore[attr-defined]


async def test_identifiers_cannot_rewrite_downstream_paths(
    app: Starlette, make_token: TokenFactory, platform: FakePlatform
) -> None:
    portal_records(platform)
    token = make_token(roles=["medecin"])
    async with mcp_client(app, token) as client:
        booking = await client.call_tool(
            "book_appointment",
            {"slotId": SLOT_ID, "reason": "x", "patientId": "../../emergency/ambulance-dispatches"},
        )
        slots = await client.call_tool("find_available_slots", {"practitionerId": f"{BELHADJ_ID}/../x?status=BOOKED"})
        vitals = await client.call_tool("get_latest_vitals", {"patientId": "not-a-uuid"})
        with pytest.raises(MCPError):
            await client.read_resource("nabd://patients/not-a-uuid/fhir")
    assert booking.is_error
    assert slots.is_error
    assert vitals.is_error
    assert platform.gateway_requests == []
