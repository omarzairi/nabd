# =====================================================================================================================
# Nabd - developer helper for the local Docker Compose stack (Windows PowerShell 5.1+ / PowerShell 7).
# Bash twin: scripts/dev.sh (same commands).
#
#   scripts\dev.ps1 init                    create deploy\compose\.env with random secrets (once)
#   scripts\dev.ps1 up [profile...]         start core infra (+ profiles: observability tools ai-local apps)
#   scripts\dev.ps1 down                    stop every container, keep volumes
#   scripts\dev.ps1 reset -Yes              stop and DELETE volumes (databases, topics, realm) - fresh start
#   scripts\dev.ps1 ps | logs [service...]  status / follow logs
#   scripts\dev.ps1 seed                    re-run the idempotent Kafka topic provisioning
#   scripts\dev.ps1 config                  validate the compose file (all profiles)
#   scripts\dev.ps1 verify                  end-to-end platform checks (issuer, tokens, topics, gateway)
# =====================================================================================================================
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [string]$Command = 'help',
    [Parameter(Position = 1, ValueFromRemainingArguments = $true)]
    [string[]]$Arguments = @(),
    [switch]$Yes
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

$Root = Split-Path -Parent $PSScriptRoot
$ComposeDir = Join-Path $Root 'deploy\compose'
$ComposeFile = Join-Path $ComposeDir 'compose.yaml'
$EnvFile = Join-Path $ComposeDir '.env'
$EnvTemplate = Join-Path $ComposeDir '.env.example'
$AsyncApi = Join-Path $Root 'contracts\asyncapi\nabd-events.v1.yaml'
$AllProfiles = @('observability', 'tools', 'ai-local', 'apps')

$Gateway = if ($env:NABD_GATEWAY) { $env:NABD_GATEWAY } else { 'http://localhost:8000' }
$Issuer = 'http://localhost:8000/auth/realms/nabd'
$TokenUrl = "$Gateway/auth/realms/nabd/protocol/openid-connect/token"
# Demo credentials (dev only, documented in deploy/compose/README.md).
$StaffPassword = if ($env:NABD_STAFF_PASSWORD) { $env:NABD_STAFF_PASSWORD } else { 'nabd-demo-2026' }
$AdminPassword = if ($env:NABD_ADMIN_PASSWORD) { $env:NABD_ADMIN_PASSWORD } else { 'nabd-admin-2026' }
$PatientPassword = if ($env:NABD_PATIENT_PASSWORD) { $env:NABD_PATIENT_PASSWORD } else { 'nabd-patient-2026' }

function Invoke-Compose {
    param([string[]]$ComposeArgs)
    & docker compose -f $ComposeFile @ComposeArgs
    if ($LASTEXITCODE -ne 0) { throw "docker compose $($ComposeArgs -join ' ') failed ($LASTEXITCODE)" }
}

function Get-ProfileArgs {
    param([string[]]$Profiles)
    $result = @()
    foreach ($p in $Profiles) { $result += @('--profile', $p) }
    return $result
}

function New-RandomSecret {
    $bytes = New-Object byte[] 24
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

function Initialize-Env {
    if (Test-Path $EnvFile) {
        Write-Output 'deploy\compose\.env already exists - left untouched.'
        return
    }
    $lines = foreach ($line in [IO.File]::ReadAllLines($EnvTemplate)) {
        if ($line -match '^([A-Z0-9_]+)=change-me-') { "$($Matches[1])=$(New-RandomSecret)" } else { $line }
    }
    # UTF-8 without BOM, LF line endings: the file is also read by Compose and by scripts/dev.sh.
    [IO.File]::WriteAllText($EnvFile, (($lines -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
    Write-Output 'deploy\compose\.env created with random secrets (git-ignored).'
}

function Start-Stack {
    param([string[]]$Profiles)
    if (-not (Test-Path $EnvFile)) { Initialize-Env }
    $profileArgs = Get-ProfileArgs $Profiles
    Invoke-Compose ($profileArgs + @('up', '-d'))
    Invoke-Compose ($profileArgs + @('ps', '--format', 'table {{.Service}}\t{{.Status}}'))
    Write-Output 'Gateway: http://localhost:8000   Keycloak admin: http://localhost:8000/auth/admin/   Temporal UI: http://localhost:8233/ops/temporal/'
}

function Get-EnvValue {
    param([string]$Key)
    $line = [IO.File]::ReadAllLines($EnvFile) | Where-Object { $_ -like "$Key=*" } | Select-Object -Last 1
    if (-not $line) { return '' }
    return $line.Substring($Key.Length + 1).Trim()
}

# --- verify -----------------------------------------------------------------------------------------------------------
$script:Failures = 0
function Test-Check {
    param([string]$Description, [bool]$Condition)
    if ($Condition) { Write-Output "  PASS  $Description" }
    else { Write-Output "  FAIL  $Description"; $script:Failures++ }
}

function ConvertFrom-Jwt {
    param([string]$Token)
    if (-not $Token) { return $null }
    $payload = $Token.Split('.')[1].Replace('-', '+').Replace('_', '/')
    switch ($payload.Length % 4) { 2 { $payload += '==' } 3 { $payload += '=' } }
    return [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
}

function Get-AccessToken {
    param([hashtable]$Form)
    try { return (Invoke-RestMethod -Method Post -Uri $TokenUrl -Body $Form -TimeoutSec 20).access_token }
    catch { return $null }
}

function Get-PasswordToken {
    param([string]$Username, [string]$Password, [string]$Scope = '')
    return Get-AccessToken @{ grant_type = 'password'; client_id = 'nabd-e2e'; username = $Username; password = $Password; scope = "openid $Scope" }
}

function Get-ExchangedToken {
    param([string]$ClientId, [string]$Secret, [string]$SubjectToken, [string]$Audience, [string]$Scope = '')
    $form = @{
        grant_type         = 'urn:ietf:params:oauth:grant-type:token-exchange'
        client_id          = $ClientId
        client_secret      = $Secret
        subject_token      = $SubjectToken
        subject_token_type = 'urn:ietf:params:oauth:token-type:access_token'
        audience           = $Audience
    }
    if ($Scope) { $form.scope = $Scope }
    return Get-AccessToken $form
}

function Get-HttpStatus {
    param([string]$Uri, [string]$Method = 'GET', [string]$Token, [string]$Body)
    # 60 s: a route whose service is not running answers 503 only after Docker Desktop's DNS gives up (~20 s).
    $params = @{ Uri = $Uri; Method = $Method; UseBasicParsing = $true; TimeoutSec = 60; Headers = @{} }
    if ($Token) { $params.Headers['Authorization'] = "Bearer $Token" }
    if ($Body) { $params.Body = $Body; $params.ContentType = 'application/json' }
    try { return [int](Invoke-WebRequest @params).StatusCode }
    catch {
        $response = $_.Exception.PSObject.Properties['Response']
        if ($null -ne $response -and $null -ne $response.Value) { return [int]$response.Value.StatusCode }
        return 0
    }
}

function Get-Claim {
    param($Claims, [string]$Name)
    if ($null -eq $Claims) { return $null }
    $property = $Claims.PSObject.Properties[$Name]
    if ($null -eq $property) { return $null }
    return $property.Value
}
function Test-Audience { param($Claims, [string]$Audience) return @(Get-Claim $Claims 'aud') -contains $Audience }
function Test-Role { param($Claims, [string]$Role) return @(Get-Claim (Get-Claim $Claims 'realm_access') 'roles') -contains $Role }

# Expected topics, derived from the AsyncAPI contract: every channel address + one DLQ per `receive` operation.
function Get-ExpectedTopics {
    $section = ''; $channelKey = ''; $map = @{}; $topics = New-Object System.Collections.Generic.List[string]
    $op = @{ action = ''; channel = ''; service = '' }
    $flush = {
        if ($op.action -eq 'receive' -and $op.channel -and $op.service) { $topics.Add("$($map[$op.channel]).dlq.$($op.service)") }
        $op.action = ''; $op.channel = ''; $op.service = ''
    }
    foreach ($line in [IO.File]::ReadAllLines($AsyncApi)) {
        if ($line -match '^channels:') { $section = 'ch'; continue }
        if ($line -match '^operations:') { $section = 'op'; continue }
        if ($line -match '^components:') { & $flush; $section = ''; continue }
        if ($section -eq 'ch') {
            if ($line -match '^  ([A-Za-z0-9]+):\s*$') { $channelKey = $Matches[1]; continue }
            if ($line -match "^    address:\s*'?([^'\s]+)'?") {
                $address = $Matches[1]
                if ($address -notmatch '\{') { $map[$channelKey] = $address; $topics.Add($address) }
            }
        }
        elseif ($section -eq 'op') {
            if ($line -match '^  ([A-Za-z0-9]+):\s*$') { & $flush; continue }
            if ($line -match '^    action:\s*(\S+)') { $op.action = $Matches[1] }
            if (-not $op.channel -and $line -match "^      \`$ref: '#/channels/([A-Za-z0-9]+)'") { $op.channel = $Matches[1] }
            if ($line -match '^    x-nabd-service:\s*(\S+)') { $op.service = $Matches[1] }
        }
    }
    & $flush
    return @($topics | Sort-Object -Unique)
}

function Invoke-Verify {
    if (-not (Test-Path $EnvFile)) { throw 'deploy\compose\.env missing: run scripts\dev.ps1 init' }
    # Windows PowerShell 5.1 turns every stderr line of a redirected native command (`docker inspect` on a missing
    # container, `2>$null`) into an ErrorRecord, which the script-wide 'Stop' makes terminating: the verifier would
    # crash on the first absent container instead of reporting a failed check. Function scope only.
    $ErrorActionPreference = 'Continue'
    $orchestratorSecret = Get-EnvValue 'SVC_ORCHESTRATOR_CLIENT_SECRET'
    $mcpSecret = Get-EnvValue 'SVC_MCP_CLIENT_SECRET'
    $aiSecret = Get-EnvValue 'SVC_AI_CLIENT_SECRET'

    Write-Output '== Compose'
    $profileArgs = @(Get-ProfileArgs $AllProfiles)
    & docker compose -f $ComposeFile @profileArgs config --quiet
    Test-Check 'compose.yaml valid (all profiles)' ($LASTEXITCODE -eq 0)
    foreach ($service in @('postgres', 'kafka', 'temporal', 'keycloak', 'api-gateway')) {
        $state = (& docker inspect --format '{{.State.Health.Status}}' "nabd-$service-1" 2>$null)
        Test-Check "$service is healthy ($state)" ($state -eq 'healthy')
    }
    $state = (& docker inspect --format '{{.State.Status}}/{{.State.ExitCode}}' 'nabd-kafka-init-1' 2>$null)
    Test-Check "kafka-init completed ($state)" ($state -eq 'exited/0')

    Write-Output '== Keycloak through the gateway'
    $discovery = $null
    try { $discovery = Invoke-RestMethod -Uri "$Gateway/auth/realms/nabd/.well-known/openid-configuration" -TimeoutSec 20 } catch { }
    Test-Check "discovery issuer = $Issuer" (($null -ne $discovery) -and ($discovery.issuer -eq $Issuer))

    $medecinToken = Get-PasswordToken 'dr.belhadj' $StaffPassword
    $claims = ConvertFrom-Jwt $medecinToken
    Test-Check 'dr.belhadj: password grant (nabd-e2e) returns a JWT' ([bool]$medecinToken)
    Test-Check "dr.belhadj: iss = $Issuer" ((Get-Claim $claims 'iss') -eq $Issuer)
    Test-Check 'dr.belhadj: aud contains nabd-api' (Test-Audience $claims 'nabd-api')
    Test-Check 'dr.belhadj: realm role medecin' (Test-Role $claims 'medecin')
    Test-Check 'dr.belhadj: staff_id claim' ((Get-Claim $claims 'staff_id') -eq '0190a000-0000-7000-8001-000000000001')

    $patientToken = Get-PasswordToken 'ahmed.bensalah' $PatientPassword 'delegate-mcp'
    $claims = ConvertFrom-Jwt $patientToken
    Test-Check 'ahmed.bensalah: realm role patient' (Test-Role $claims 'patient')
    Test-Check 'ahmed.bensalah: no realm role medecin' (-not (Test-Role $claims 'medecin'))
    Test-Check 'ahmed.bensalah: patient_id claim' ((Get-Claim $claims 'patient_id') -eq '0190a000-0000-7000-8000-000000000001')
    Test-Check 'ahmed.bensalah (scope delegate-mcp): aud contains svc-mcp' (Test-Audience $claims 'svc-mcp')

    $token = Get-AccessToken @{ grant_type = 'client_credentials'; client_id = 'svc-orchestrator'; client_secret = $orchestratorSecret }
    $claims = ConvertFrom-Jwt $token
    Test-Check 'svc-orchestrator: client credentials return a JWT' ([bool]$token)
    Test-Check 'svc-orchestrator: realm role service' (Test-Role $claims 'service')
    Test-Check 'svc-orchestrator: aud contains nabd-api' (Test-Audience $claims 'nabd-api')

    $token = Get-ExchangedToken 'svc-mcp' $mcpSecret $patientToken 'nabd-api'
    $claims = ConvertFrom-Jwt $token
    Test-Check 'svc-mcp: token exchange (RFC 8693) of the patient token' ([bool]$token)
    Test-Check 'exchanged token: aud = nabd-api only' ((Get-Claim $claims 'aud') -eq 'nabd-api')
    Test-Check 'exchanged token: azp = svc-mcp' ((Get-Claim $claims 'azp') -eq 'svc-mcp')
    Test-Check 'exchanged token: patient_id preserved' ((Get-Claim $claims 'patient_id') -eq '0190a000-0000-7000-8000-000000000001')

    # Delegation chain of the patient assistant: ai-copilot -> (exchange, aud svc-mcp) -> mcp-server -> (exchange) -> APIs.
    $userToken = Get-PasswordToken 'ahmed.bensalah' $PatientPassword 'delegate-ai'
    $mcpBoundToken = Get-ExchangedToken 'svc-ai' $aiSecret $userToken 'svc-mcp' 'delegate-mcp'
    Test-Check 'svc-ai: token exchange to audience svc-mcp (aud = svc-mcp only)' ((Get-Claim (ConvertFrom-Jwt $mcpBoundToken) 'aud') -eq 'svc-mcp')
    $claims = ConvertFrom-Jwt (Get-ExchangedToken 'svc-mcp' $mcpSecret $mcpBoundToken 'nabd-api')
    Test-Check 'svc-mcp: re-exchange of the svc-ai token -> aud nabd-api, patient_id kept' ((Get-Claim $claims 'patient_id') -eq '0190a000-0000-7000-8000-000000000001')

    $adminToken = Get-PasswordToken 'admin.nabd' $AdminPassword
    Test-Check 'admin.nabd: realm role admin' (Test-Role (ConvertFrom-Jwt $adminToken) 'admin')

    Write-Output '== Kafka topics (contract: contracts/asyncapi/nabd-events.v1.yaml)'
    $expected = Get-ExpectedTopics
    $actual = @(& docker compose -f $ComposeFile run --rm --no-deps -T --entrypoint /opt/kafka/bin/kafka-topics.sh kafka-init `
            --bootstrap-server kafka:9092 --list 2>$null | ForEach-Object { $_.Trim() } | Where-Object { $_ -and -not $_.StartsWith('__') } | Sort-Object -Unique)
    $diff = Compare-Object -ReferenceObject $expected -DifferenceObject $actual
    Test-Check "broker topics = AsyncAPI channels + DLQs ($($expected.Count) expected)" ($null -eq $diff)
    if ($diff) { $diff | ForEach-Object { Write-Output "        $($_.SideIndicator) $($_.InputObject)" } }

    Write-Output "== Gateway ($Gateway)"
    $code = Get-HttpStatus "$Gateway/api/portal/v1/patients"
    Test-Check "GET /api/portal/v1/patients without token -> 401 ($code)" ($code -eq 401)
    $code = Get-HttpStatus "$Gateway/api/portal/v1/patients" -Token 'not-a-jwt'
    Test-Check "GET /api/portal/v1/patients with a forged token -> 401 ($code)" ($code -eq 401)
    $code = Get-HttpStatus "$Gateway/api/portal/v1/patients" -Token $mcpBoundToken
    Test-Check "GET /api/portal/v1/patients with a token for another audience (svc-mcp) -> 403 ($code)" ($code -eq 403)
    $code = Get-HttpStatus "$Gateway/api/portal/v1/patients" -Token $medecinToken
    Test-Check "GET /api/portal/v1/patients with a medecin token passes the edge (${code}: upstream answer)" ($code -ne 401 -and $code -ne 403 -and $code -ne 0)
    $code = Get-HttpStatus "$Gateway/soap/cnam" -Method POST -Token $medecinToken
    Test-Check "POST /soap/cnam with a medecin token -> 401 (admin only) ($code)" ($code -eq 401)
    $code = Get-HttpStatus "$Gateway/soap/cnam" -Method POST -Token $adminToken
    Test-Check "POST /soap/cnam with an admin token passes the edge ($code)" ($code -ne 401 -and $code -ne 403 -and $code -ne 0)
    $code = Get-HttpStatus "$Gateway/soap/cnam/soap12" -Method POST -Token $medecinToken
    Test-Check "POST /soap/cnam/soap12 (SOAP 1.2 port) with a medecin token -> 401 (admin only) ($code)" ($code -eq 401)
    $code = Get-HttpStatus "$Gateway/api/simulator/scenarios/x" -Method POST -Token $medecinToken
    Test-Check "POST /api/simulator/... with a medecin token -> 401 (admin only) ($code)" ($code -eq 401)
    $code = Get-HttpStatus "$Gateway/api/cnam-json/droits" -Method POST -Token $patientToken -Body '{"identifiantUnique":"1987654301"}'
    Test-Check "POST /api/cnam-json/droits with a patient token -> 401 (staff only) ($code)" ($code -eq 401)
    $code = Get-HttpStatus "$Gateway/api/cnam-json/droits" -Method POST -Token $medecinToken -Body '{"identifiantUnique":"bad"}'
    Test-Check "POST /api/cnam-json/droits with an invalid body -> 400 (edge validation) ($code)" ($code -eq 400)

    Write-Output ''
    if ($script:Failures -gt 0) { Write-Output "$($script:Failures) check(s) failed."; exit 1 }
    Write-Output 'All platform checks passed.'
}

switch ($Command) {
    'init' { Initialize-Env }
    'up' { Start-Stack $Arguments }
    'down' { Invoke-Compose ((Get-ProfileArgs $AllProfiles) + @('down', '--remove-orphans')) }
    'reset' {
        if (-not $Yes) {
            Write-Output 'This deletes every Nabd volume (databases, Kafka topics, Keycloak realm, Temporal history).'
            Write-Output 'Re-run with: scripts\dev.ps1 reset -Yes'
            exit 1
        }
        Invoke-Compose ((Get-ProfileArgs $AllProfiles) + @('down', '--remove-orphans', '--volumes'))
    }
    'ps' { Invoke-Compose ((Get-ProfileArgs $AllProfiles) + @('ps', '--all', '--format', 'table {{.Service}}\t{{.Status}}\t{{.Ports}}')) }
    'logs' { Invoke-Compose ((Get-ProfileArgs $AllProfiles) + @('logs', '--follow', '--tail=200') + $Arguments) }
    'seed' {
        Invoke-Compose @('run', '--rm', 'kafka-init')
        Write-Output "Keycloak realm 'nabd' is imported on the first start of an empty database (scripts\dev.ps1 reset -Yes to re-import)."
        Write-Output 'Application data is seeded by each service from contracts/seed/seed-data.yaml (its own migrations).'
    }
    'config' {
        if (-not (Test-Path $EnvFile)) { Initialize-Env }
        Invoke-Compose ((Get-ProfileArgs $AllProfiles) + @('config', '--quiet'))
        Write-Output 'compose.yaml is valid (all profiles).'
    }
    'verify' { Invoke-Verify }
    default { Get-Content $PSCommandPath -TotalCount 13 | Select-Object -Skip 1 | ForEach-Object { $_ -replace '^# ?', '' } }
}
