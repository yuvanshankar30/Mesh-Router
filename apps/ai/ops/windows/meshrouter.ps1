# MeshRouter on this Windows PC, one command each. Run in an administrator PowerShell:
#   powershell -ExecutionPolicy Bypass -File meshrouter.ps1 <action>
#     install     checks what is needed, then builds, installs and starts it
#     update      gets the newest version and installs it
#     undo        goes back to the version before (run it again to go forward)
#     status      shows the version, tasks, port, gate token and last errors
#     renew       gives the gate a new token for this PC
#     uninstall   removes the tasks and the program, and keeps the accounts and tokens
# Chats and projects are never deleted. Every action is safe to run again. install, update and undo
# restart the server, which stops agents that are working right then.
# -Root picks the folder. Without it: where MeshRouter already is, or else C:\meshrouter.
param(
  [Parameter(Mandatory, Position = 0)]
  [ValidateSet('install', 'update', 'undo', 'status', 'renew', 'uninstall')][string]$Action,
  [string]$Root
)
$ErrorActionPreference = 'Stop'

function Stop-Here([string]$Text) { Write-Host $Text -ForegroundColor Red; exit 1 }

$user = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not ([Security.Principal.WindowsPrincipal]$user).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Stop-Here 'Open PowerShell with "Run as administrator" and run this again.'
}
if (-not $Root) {
  $task = Get-ScheduledTask 'MeshRouter Server' -ErrorAction SilentlyContinue
  $Root = if ($task -and $task.Actions[0].Arguments -match '-File "(.+)\\bin\\supervise\.ps1"') { $Matches[1] }
  else { 'C:\meshrouter' }
}
$Root = $Root.TrimEnd('\')
# Other characters could change the meaning of the commands that the scheduled tasks run.
if ($Root -notmatch '^[A-Za-z]:\\[\w .\\-]+$') { Stop-Here "Not a folder this can use: $Root. Example: D:\MeshRouter" }
$source = (Resolve-Path "$PSScriptRoot\..\..\meshrouter").Path
$address = 'http://127.0.0.1:47820/.well-known/t3/environment'
# Each version has its own folder in app, because pnpm's links on Windows break when a folder moves.
# These two files say which one runs and which one undo returns to.
$currentFile = "$Root\bin\server-path.txt"
$earlierFile = "$Root\bin\server-path.previous.txt"

function Read-Server([string]$File) {
  if (Test-Path $File) { return (Get-Content $File -Raw).Trim() }
  # Installs from before this script have one fixed folder.
  $fixed = "$Root\app\src\apps\server\dist\bin.mjs"
  if ($File -eq $currentFile -and (Test-Path $fixed)) { return $fixed }
}

function Get-ServerVersion([string]$Server) {
  $file = "$(Split-Path (Split-Path $Server))\meshrouter-version"
  if (Test-Path $file) { (Get-Content $file -Raw).Trim() } else { 'unknown version' }
}

function Get-ToolVersion([string]$Program) {
  if ("$(& $Program --version | Select-Object -First 1)" -match '\d+\.\d+\.\d+') { [version]$Matches[0] } else { [version]'0.0' }
}

function Find-Program([string]$Name) {
  Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
}

# uninstall deletes folders such as bin and app, so never use a folder that holds something else.
function Test-Ours { (Test-Path "$Root\t3") -or (Test-Path "$Root\secrets") }

function Test-Server {
  try { (Invoke-WebRequest $address -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch { $false }
}

# Says what is missing before anything is changed. Returns the programs to copy into the folder.
function Get-Needs {
  $missing = @()
  $copy = @{}
  if (-not (Find-Program 'git')) { $missing += 'Git. Run: winget install --id Git.Git -e' }

  $own = "$Root\node\node.exe"
  if (-not ((Test-Path $own) -and (Get-ToolVersion $own) -ge [version]'26.0')) {
    $found = Find-Program 'node'
    $folder = if ($found -and (Get-ToolVersion $found) -ge [version]'26.0') { Split-Path (& $found -p process.execPath) }
    if ($folder -and (Test-Path "$folder\node_modules\npm")) { $copy.Node = $folder }
    else { $missing += 'Node 26 or newer, with npm, from https://nodejs.org/en/download' }
  }
  if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) { $missing += 'pnpm. Run: npm install -g pnpm@12.26.0' }

  $own = "$Root\bin\cloudflared.exe"
  $best = @($own, (Find-Program 'cloudflared')) | Where-Object { $_ -and (Test-Path $_) } |
    Sort-Object { Get-ToolVersion $_ } -Descending | Select-Object -First 1
  if (-not $best -or (Get-ToolVersion $best) -lt [version]'2025.7.0') {
    $missing += 'cloudflared 2025.7.0 or newer. Run: winget install --id Cloudflare.cloudflared -e'
  } elseif ($best -ne $own) { $copy.Cloudflared = $best }

  $drive = Get-PSDrive ($Root.Substring(0, 1)) -ErrorAction SilentlyContinue
  if (-not $drive) { $missing += "A drive for $Root (or choose another folder with -Root)" }
  elseif ($drive.Free -lt 10GB) { $missing += "10 GB of free space on drive $($drive.Name)" }
  # Someone else's folder could hold programs that this script would then run as administrator.
  $trusted = $user.User.Value, 'S-1-5-18', 'S-1-5-32-544'
  if ((Test-Path $Root) -and (Get-Acl $Root).GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $trusted) {
    $missing += "A folder of your own: $Root belongs to another account (choose another with -Root)"
  }
  if ((Test-Path "$Root\*") -and -not (Test-Ours)) {
    $missing += "An empty folder: $Root holds other files (choose another with -Root)"
  }
  if (-not (Read-Server $currentFile) -and (Get-NetTCPConnection -LocalPort 47820 -State Listen -ErrorAction SilentlyContinue)) {
    $missing += 'Port 47820. Another program is using it'
  }
  if ($missing) {
    Write-Host 'Nothing was changed. This PC still needs:' -ForegroundColor Red
    $missing | ForEach-Object { Write-Host "  - $_" }
    Stop-Here 'Then open a new administrator PowerShell and run this again.'
  }
  $copy
}

function Protect-Root {
  New-Item -ItemType Directory -Force $Root, "$Root\bin", "$Root\secrets" | Out-Null
  # Before a token or program goes in: this user, SYSTEM and Administrators only.
  icacls $Root /inheritance:r /grant:r "$($user.Name):(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
  if ($LASTEXITCODE) { Stop-Here "Could not limit who can open $Root" }
}

function Request-TunnelToken {
  $file = "$Root\secrets\tunnel-token"
  if ((Test-Path $file) -or [Console]::IsInputRedirected) { return }
  Write-Host "`nTunnel token: lets the MeshRouter site reach this PC. In the Cloudflare dashboard, make a"
  Write-Host 'tunnel for this PC and copy the install command it shows. See apps\ai\ops\README.md.'
  $typed = Read-Host 'Paste it here (it stays hidden), or press Enter to do this later' -AsSecureString
  if ($typed.Length -eq 0) { return }
  $text = (New-Object Net.NetworkCredential('', $typed)).Password
  if ($text -notmatch 'eyJ[A-Za-z0-9+/=_-]{20,}') { Stop-Here 'That is not a tunnel token (they start with eyJ). Run install again to retry.' }
  [IO.File]::WriteAllText($file, $Matches[0])
}

function Build-Server([string]$Version) {
  $folder = "$Root\app\$(Get-Date -Format 'yyyyMMdd-HHmmss')"
  Push-Location $source
  try {
    pnpm install --frozen-lockfile | Out-Host
    if ($LASTEXITCODE) { Stop-Here 'Installing the packages failed. The installed version was not changed.' }
    $env:MESHROUTER_GATE = '0'
    pnpm build | Out-Host
    if ($LASTEXITCODE) { Stop-Here 'The build failed. The installed version was not changed.' }
    pnpm --filter ./apps/server deploy --prod --legacy --ignore-scripts $folder | Out-Host
    if ($LASTEXITCODE) { Stop-Here 'Packing the server failed. The installed version was not changed.' }
  } finally { Pop-Location }
  Set-Content "$folder\meshrouter-version" $Version
  "$folder\dist\bin.mjs"
}

# Installing the same version again must not replace the earlier version kept for undo.
function Set-Server([string]$Server) {
  $current = Read-Server $currentFile
  if ($current -and (Get-ServerVersion $current) -ne (Get-ServerVersion $Server)) { Set-Content $earlierFile $current }
  Set-Content $currentFile $Server
}

# Restarts everything with the version in $currentFile. Returns whether the server answers.
function Restart-MeshRouter([hashtable]$Copy = @{}) {
  foreach ($name in 'MeshRouter Server', 'MeshRouter Tunnel') {
    if (Get-ScheduledTask $name -ErrorAction SilentlyContinue) { Stop-ScheduledTask $name }
  }
  # Ending a task leaves its program running, and the old server would answer the check below.
  Get-CimInstance Win32_Process | Where-Object {
    $_.ExecutablePath -eq "$Root\bin\cloudflared.exe" -or
    ($_.ExecutablePath -eq "$Root\node\node.exe" -and $_.CommandLine -like '*\dist\bin.mjs" serve*')
  } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep 2
  if ($Copy.Node) {
    New-Item -ItemType Directory -Force "$Root\node\node_modules" | Out-Null
    Copy-Item "$($Copy.Node)\node.exe" "$Root\node\node.exe" -Force
    Copy-Item "$($Copy.Node)\node_modules\npm" "$Root\node\node_modules" -Recurse -Force
  }
  if ($Copy.Cloudflared) { Copy-Item $Copy.Cloudflared "$Root\bin\cloudflared.exe" -Force }
  & "$PSScriptRoot\install-service.ps1" -Root $Root | Out-Host
  for ($i = 0; $i -lt 90; $i++) {
    if (Test-Server) { return $true }
    Start-Sleep 1
  }
  $false
}

function Remove-OldVersions {
  $keep = (Read-Server $currentFile), (Read-Server $earlierFile)
  Get-ChildItem "$Root\app" -Directory |
    Where-Object { $_.Name -match '^\d{8}-\d{6}$' -and "$($_.FullName)\dist\bin.mjs" -notin $keep } |
    # rd removes a link itself; Remove-Item in Windows PowerShell can follow it into other folders.
    ForEach-Object { & "$env:SystemRoot\System32\cmd.exe" /d /c rd /s /q $_.FullName }
}

function Invoke-GateToken([string]$What) {
  & "$Root\node\node.exe" "$PSScriptRoot\..\gate-token.mjs" $What (Read-Server $currentFile) "$Root\t3" 'pc'
}

$installed = Read-Server $currentFile
if (-not $installed -and $Action -in 'undo', 'status', 'renew') { Stop-Here "MeshRouter is not installed in $Root." }

switch ($Action) {
  'install' {
    Write-Host "Folder: $Root"
    $copy = Get-Needs
    Protect-Root
    Request-TunnelToken
    if (-not $copy.Node) { $env:PATH = "$Root\node;$env:PATH" }
    # Only changes to the app itself make a new version.
    $version = git -C $source log -1 '--format=%h (%cs)' -- .
    if (git -C $source status --porcelain -- .) { $version += ' with local changes' }
    if ($installed -and $version -eq (Get-ServerVersion $installed) -and $version -notlike '*changes') {
      Write-Host "Version $version is already built. Setting up its services again."
    } else {
      Write-Host "Building version $version. This takes a few minutes."
      Set-Server (Build-Server $version)
    }
    if (-not (Restart-MeshRouter $copy)) {
      Stop-Here "The new version did not start. Your chats are safe. To go back: $PSCommandPath undo"
    }
    Remove-OldVersions
    Write-Host "Installed version $version."
    Invoke-GateToken 'check'
  }
  'update' {
    git -C $PSScriptRoot pull --ff-only
    if ($LASTEXITCODE) { Stop-Here 'Getting the newest version failed. Nothing was changed.' }
    # Started again, because this file may just have changed.
    & $PSCommandPath install -Root $Root
    exit $LASTEXITCODE
  }
  'undo' {
    $earlier = Read-Server $earlierFile
    if (-not $earlier -or -not (Test-Path $earlier)) { Stop-Here 'There is no earlier version to go back to.' }
    Set-Server $earlier
    if (Restart-MeshRouter) {
      Write-Host "Now on version $(Get-ServerVersion $earlier). Your chats are kept. Run undo again to return to $(Get-ServerVersion $installed)."
    } else {
      Set-Server $installed
      Restart-MeshRouter | Out-Null
      Stop-Here "The earlier version did not start, so $(Get-ServerVersion $installed) was put back. A common reason: an older version can't open chats that a newer one has upgraded."
    }
  }
  'status' {
    "folder:     $Root"
    "version:    $(Get-ServerVersion $installed)"
    $earlier = Read-Server $earlierFile
    if ($earlier) { "undo gives: $(Get-ServerVersion $earlier)" }
    "server:     $(if (Test-Server) { 'answers on port 47820' } else { 'NO ANSWER' })"
    Invoke-GateToken 'check'
    & "$PSScriptRoot\status.ps1" -Root $Root
  }
  'renew' {
    Invoke-GateToken 'renew'
    exit $LASTEXITCODE
  }
  'uninstall' {
    if (-not (Test-Ours)) { "MeshRouter is not installed in $Root."; exit 0 }
    & "$PSScriptRoot\uninstall.ps1" -Root $Root -RemoveProgram
    "Your chats, projects and accounts are still in $Root. Installing again picks them up."
  }
}
exit 0
