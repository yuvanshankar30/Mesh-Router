# Use only the installer's preflight, with stand-ins for Windows and the install folder.
$ErrorActionPreference = 'Stop'
$windows = Join-Path $PSScriptRoot '../windows'
$source = Get-Content "$windows/meshrouter.ps1" -Raw
$start = $source.IndexOf('$currentFile =')
$end = $source.IndexOf('if (-not $installed -and $Action')
if ($start -lt 0 -or $end -le $start) { throw 'Could not find the installer preflight' }
$preflight = [scriptblock]::Create($source.Substring($start, $end - $start))

$Root = 'C:\example'
$user = @{ User = @{ Value = 'installer' } }
function Stop-Here($Text) { throw $Text }
function Test-Path { $true }
function Get-Item($LiteralPath) {
  if ($LiteralPath -eq $target) { return @{ Attributes = [IO.FileAttributes]$attributes } }
  @{ Attributes = [IO.FileAttributes]::Normal }
}
function Get-Acl($LiteralPath) {
  $acl = [pscustomobject]@{ Owner = if ($LiteralPath -eq $target) { $owner } else { 'installer' } }
  $acl | Add-Member ScriptMethod GetOwner { @{ Value = $this.Owner } }
  $acl
}
function Get-Content { throw 'Read the version file' }

function Check-Preflight($owner, $attributes, $expected, $target = $Root) {
  try { & $preflight } catch {
    if ($_.Exception.Message -like $expected) { return }
    throw
  }
  throw "Expected $expected"
}

Check-Preflight 'other' 'Directory' '*belongs to another account*'
Check-Preflight 'installer' 'ReparsePoint' '*is a link*'
Check-Preflight 'other' 'Normal' '*belongs to another account*' "$Root\node\node.exe"
Check-Preflight 'installer' 'ReparsePoint' '*is a link*' "$Root\bin\server-path.txt"
Check-Preflight 'installer' 'Directory' 'Read the version file'
Check-Preflight 'S-1-5-18' 'Directory' 'Read the version file'
Check-Preflight 'S-1-5-32-544' 'Directory' 'Read the version file'
'Windows install preflight passed.'

# The server's address: this PC only, unless the install folder holds a file named lan.
# The real Get-Content, past the stand-in above.
$source = & (Get-Command Get-Content -CommandType Cmdlet) "$windows/supervise.ps1" -Raw
$start = $source.IndexOf("if (`$Name -eq 'server') {")
$end = $source.IndexOf('# A supervisor')
if ($start -lt 0 -or $end -le $start) { throw 'Could not find the server settings' }
$settings = [scriptblock]::Create($source.Substring($start, $end - $start))
function Test-Path($Path) { ($lan -and $Path -eq "$root\lan") -or ($older -and $Path -eq "$root\$($old.OLD_DATA_FOLDER)") }
$old = ConvertFrom-StringData (& (Get-Command Get-Content -CommandType Cmdlet) "$windows/../old-names.env" -Raw)
$Name = 'server'
$root = 'C:\example'
$older = $false
foreach ($lan in $false, $true) {
  # Under the old names too, for the version that undo goes back to.
  foreach ($start in 'MESHROUTER_', $old.OLD_ENV) {
    Remove-Item "env:${start}HOST", "env:${start}LAN" -ErrorAction SilentlyContinue
    & $settings
    $expected = if ($lan) { '/true' } else { '127.0.0.1/' }
    $given = "$([Environment]::GetEnvironmentVariable("${start}HOST"))/$([Environment]::GetEnvironmentVariable("${start}LAN"))"
    if ($given -ne $expected) { throw "lan $lan gave $start host/lan $given" }
  }
}
'Windows server address passed.'

# The chats: an older install keeps its own folder, and both names of the setting point there.
foreach ($older in $false, $true) {
  & $settings
  $expected = "C:\example\$(if ($older) { $old.OLD_DATA_FOLDER } else { 'data' })"
  foreach ($start in 'MESHROUTER_', $old.OLD_ENV) {
    $given = [Environment]::GetEnvironmentVariable("${start}HOME")
    if ($given -ne $expected) { throw "older $older gave ${start}HOME $given" }
  }
}
'Windows data folder passed.'

# link and lan: the script's own functions, with stand-ins for the server, the files and the tasks.
$ast = [System.Management.Automation.Language.Parser]::ParseFile("$windows/meshrouter.ps1", [ref]$null, [ref]$null)
$ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $false) |
  Where-Object Name -in 'Show-Choices', 'Show-Link', 'Show-Offer', 'Set-Lan', 'Undo-Lan', 'Test-Lan', 'Show-TailscaleNote' |
  ForEach-Object { . ([scriptblock]::Create($_.Extent.Text)) }

# PowerShell reads $address and $Address as one variable, so the script must not set it itself.
$sets = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.AssignmentStatementAst] -and "$($node.Left)" -eq '$address' }, $true)
if ($sets) { throw 'The script replaces what -Address was given' }

$command = 'meshrouter'
$files = @{}
function Test-Path($Path) { $files.ContainsKey("$Path") }
function New-Item { $files["$($args[-1])"] = $true }
function Remove-Item($Path) { $files.Remove("$Path") }
function Test-Server { $script:answers }
function Invoke-Server([string[]]$Arguments) { $script:pairs += , ($Arguments -join ' '); $global:LASTEXITCODE = $script:pairExit }
function Restart-ServerTask { $script:restarts++ }
function Get-NetTCPConnection { if ($listens) { [pscustomobject]@{ LocalAddress = $listens } } }
function tailscale { $script:serves }
function Restart-Server { $script:restarts++; $script:answers }
function Write-Host($Text) { $script:said += "$Text`n" }
function Stop-Here($Text) { throw $Text }

function Reset {
  $script:answers = $true; $script:pairExit = 0; $script:pairs = @(); $script:restarts = 0; $script:said = ''; $script:listens = ''; $script:serves = 'No serve config'
  $files.Clear()
  $script:Tailscale = $false; $script:Address = ''; $env:MESHROUTER_NO_LINK = $null
}
function Check($What, $Ok) { if (-not $Ok) { throw "$What. Said: $script:said Pairs: $script:pairs" } }
$data = 'C:\example\data'
$pair = "pair --base-dir $data"

Reset; Show-Link
Check 'link with nothing open shows the choices' (-not $linked -and -not $pairs -and $said -like '*link -Tailscale*lan on*link -Address*')
Reset; $Tailscale = $true; Show-Link
Check 'link -Tailscale asks pair for Tailscale' ($linked -and $pairs[0] -eq "$pair --tailscale")
Reset; $Address = 'https://vm.example.com'; Show-Link
Check 'link -Address passes it on' ($linked -and $pairs[0] -eq "$pair --address https://vm.example.com")
Reset; $files["$root\lan"] = $true; Show-Link
Check 'with lan on, link needs no switch' ($linked -and $pairs[0] -eq $pair)
Reset; $answers = $false; $Tailscale = $true; Show-Link
Check 'link with the server down says where to look' (-not $linked -and -not $pairs -and $said -like '*not running*status*')

Reset; Show-Offer
Check 'a plain install gives the choices and no code' (-not $pairs -and $said -like '*For a phone:*link -Tailscale*')
Reset; $files["$root\secrets\tunnel-token"] = $true; Show-Offer
Check 'a website install gives no choices' (-not $pairs -and -not $said)
Reset; $files["$root\lan"] = $true; Show-Offer
Check 'install with lan on ends with a code' ($pairs[0] -eq $pair)
Reset; $files["$root\lan"] = $true; $env:MESHROUTER_NO_LINK = '1'; Show-Offer
Check 'update shows no code' (-not $pairs)
Reset; $Tailscale = $true; $pairExit = 1; Show-Offer
Check 'a failed link says the server is installed' ($said -like '*installed, but there is no code yet*link -Tailscale*')

Reset; Set-Lan $true
Check 'lan on writes the file and restarts the server' ($files.ContainsKey("$root\lan") -and $restarts -eq 1 -and $said -like '*For a code:*')
$said = ''; Set-Lan $false
Check 'lan off removes it and restarts the server' (-not $files.ContainsKey("$root\lan") -and $restarts -eq 2 -and $said -like '*closed to your network*')
Reset; $answers = $false; $failed = ''
try { Set-Lan $true } catch { $failed = "$_" }
Check 'lan on with a server that does not start fails' ($failed -like '*did not start*')
Reset; $files["$root\lan"] = $true; Undo-Lan
Check 'a failed install -Lan restarts the task without the file' (-not $files.ContainsKey("$root\lan") -and $restarts -eq 1)
Reset; $listens = '0.0.0.0'
Check 'a server that still listens to the network counts as lan on' (Test-Lan)
Reset; $listens = '127.0.0.1'; $files["$root\lan"] = $true
Check 'one that listens to this PC only does not' (-not (Test-Lan))
Reset; $serves = '|-- / proxy http://127.0.0.1:47820'; Show-Offer
Check 'a plain install says what Tailscale still passes on' ($said -like '*tailnet*--https=443 --set-path=/ off*')
Reset; Show-Offer
Check 'and nothing about it otherwise' ($said -notlike '*tailnet*')
'Windows link and lan passed.'

# Build-Server: trims the packed server, and a failed step stops before the version is named.
$ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $false) |
  Where-Object Name -eq 'Build-Server' | ForEach-Object { . ([scriptblock]::Create($_.Extent.Text)) }
$source = $PSScriptRoot
function pnpm { $script:steps += "pnpm $args"; $global:LASTEXITCODE = 0 }
function node { $script:steps += "node $args"; $global:LASTEXITCODE = $script:trimExit }
function Set-Content($Path, $Value) { $script:steps += "version $Value" }
$steps = @(); $trimExit = 0
$program = Build-Server 'v1'
$folder = $program -replace '\\dist\\bin\.mjs$'
Check 'the iPhone app''s packages are not fetched' ($steps[0] -eq 'pnpm install --frozen-lockfile --filter !@meshrouter/mobile')
Check 'the packed server is trimmed' ($steps[-3] -like "pnpm*deploy*$folder" -and $steps[-2] -eq "node scripts/trim-server-install.ts $folder")
Check 'and then named' ($steps[-1] -eq 'version v1')
$steps = @(); $trimExit = 1; $failed = ''
try { Build-Server 'v2' } catch { $failed = "$_" }
Check 'a failed trim stops the install' ($failed -like 'Packing the server failed*' -and $steps -notcontains 'version v2')
'Windows build passed.'
