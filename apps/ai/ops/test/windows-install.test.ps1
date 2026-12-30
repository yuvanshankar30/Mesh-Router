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
