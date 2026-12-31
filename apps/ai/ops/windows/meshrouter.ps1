# MeshRouter on this Windows PC, one command each. Run in an administrator PowerShell:
#   powershell -ExecutionPolicy Bypass -File meshrouter.ps1 <action>
#     install     checks what is needed, then builds, installs and starts it
#     update      gets the newest version of main and installs it
#     undo        goes back to the version before (run it again to go forward)
#     status      shows the version, tasks, port, lan, gate token and last errors
#     link        shows a code and link for a phone or another computer
#                 (-Tailscale or -Address URL, or first: lan on)
#     lan on|off  lets phones on your network reach this PC, or stops that (off at first)
#     renew       gives the gate a new token for this PC
#     uninstall   removes the tasks and the program, and keeps the accounts and tokens
# Chats and projects are never deleted. Every action is safe to run again. install, update and undo
# back up the chats before the version changes, and restart the server, which stops agents that are
# working right then. So does lan.
# -Lan, -Tailscale, -Address URL: install ends with a code for a phone.
# -Root picks the folder. Without it: where MeshRouter already is, or else C:\meshrouter.
# -Computer is this PC's name at the gate, for renew. Without it: pc.
# -Replace: a MeshRouter task that this script did not set up is otherwise left alone, and install,
# update, undo, lan and uninstall stop and say so.
param(
  [Parameter(Mandatory, Position = 0)]
  [ValidateSet('install', 'update', 'undo', 'status', 'link', 'lan', 'renew', 'uninstall')][string]$Action,
  # on or off, for lan.
  [Parameter(Position = 1)][string]$Setting,
  [string]$Root,
  [string]$Computer = 'pc',
  [switch]$Replace,
  [switch]$Lan,
  [switch]$Tailscale,
  [string]$Address
)
$ErrorActionPreference = 'Stop'

function Stop-Here([string]$Text) { Write-Host $Text -ForegroundColor Red; exit 1 }

$user = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not ([Security.Principal.WindowsPrincipal]$user).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Stop-Here 'Open PowerShell with "Run as administrator" and run this again.'
}
if ($Action -eq 'lan' -and $Setting -notin 'on', 'off') { Stop-Here 'Use: meshrouter.ps1 lan on, or meshrouter.ps1 lan off' }
if ($Action -ne 'lan' -and $Setting) { Stop-Here "Not understood: $Setting" }
if ($Tailscale -and $Address) { Stop-Here 'Use -Tailscale or -Address, not both.' }
if (-not $Root) {
  $task = Get-ScheduledTask 'MeshRouter Server' -ErrorAction SilentlyContinue
  $Root = if ($task -and $task.Actions[0].Arguments -match '-File "(.+)\\bin\\supervise\.ps1"') { $Matches[1] }
  else { 'C:\meshrouter' }
}
$Root = $Root.TrimEnd('\')
# Other characters could change the meaning of the commands that the scheduled tasks run.
if ($Root -notmatch '^[A-Za-z]:\\[\w .\\-]+$') { Stop-Here "Not a folder this can use: $Root. Example: D:\MeshRouter" }
$source = (Resolve-Path "$PSScriptRoot\..\..\meshrouter").Path
$oldNames = "$PSScriptRoot\..\old-names.env"
if (-not (Test-Path $oldNames)) { Stop-Here "$oldNames is missing. Get this copy again." }
$old = ConvertFrom-StringData (Get-Content $oldNames -Raw)
# Not called address: PowerShell does not tell that apart from -Address.
$health = "http://127.0.0.1:47820$($old.OLD_WELL_KNOWN)environment"
# Where the chats are: an older install keeps its own folder.
$data = "$Root\$($old.OLD_DATA_FOLDER)"
if (-not (Test-Path $data)) { $data = "$Root\data" }
# Each version has its own folder in app, because pnpm's links on Windows break when a folder moves.
# These two files say which one runs and which one undo returns to.
$currentFile = "$Root\bin\server-path.txt"
$earlierFile = "$Root\bin\server-path.previous.txt"
# While the version changes: the program before, the one after, and the backup. Cleared once a server answers.
$switchFile = "$Root\bin\switch.txt"
# This user, SYSTEM and Administrators.
$trusted = $user.User.Value, 'S-1-5-18', 'S-1-5-32-544'

# All commands use the install folder. Check it before reading a version, recovering a
# stopped update or asking the installed programs for their versions as administrator.
foreach ($path in $Root, "$Root\bin", "$Root\node", "$Root\app", "$Root\secrets",
    "$Root\node\node.exe", "$Root\bin\cloudflared.exe", "$Root\secrets\tunnel-token",
    $currentFile, $earlierFile, $switchFile, "$Root\lan") {
  if (-not (Test-Path -LiteralPath $path)) { continue }
  if ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    Stop-Here "Nothing was changed: $path is a link."
  }
  if ((Get-Acl -LiteralPath $path).GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $trusted) {
    Stop-Here "Nothing was changed: $path belongs to another account."
  }
}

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
function Test-Ours { (Test-Path $data) -or (Test-Path "$Root\secrets") }

function Test-Server {
  try { (Invoke-WebRequest $health -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch { $false }
}

$ourTasks = 'MeshRouter Server', 'MeshRouter Tunnel', 'MeshRouter Token'

# Whether a task has one of this script's names and runs exactly what install-service.ps1 registers
# for this folder. An install by hand leaves no server-path.txt.
function Test-OurTask($Task) {
  if ($Task.TaskPath -ne '\' -or @($Task.Actions).Count -ne 1 -or $Task.Actions[0].Execute -ne 'powershell.exe') { return $false }
  $arguments = "$($Task.Actions[0].Arguments)"
  $supervisor = "-File `"$Root\bin\supervise.ps1`" -Name"
  switch ($Task.TaskName) {
    'MeshRouter Server' { (Test-Path $currentFile) -and $arguments.EndsWith("$supervisor server", 'OrdinalIgnoreCase') }
    'MeshRouter Tunnel' { (Test-Path $currentFile) -and $arguments.EndsWith("$supervisor tunnel", 'OrdinalIgnoreCase') }
    'MeshRouter Token' { $arguments.IndexOf("-Command `"& '$Root\node\node.exe' '$Root\bin\gate-token.mjs' remind ", [StringComparison]::OrdinalIgnoreCase) -ge 0 }
    default { $false }
  }
}

# MeshRouter tasks that this script did not set up. A disabled one counts when it has one of this
# script's names, because installing would overwrite it.
function Get-OtherTasks {
  Get-ScheduledTask | Where-Object { $_.TaskName -like '*MeshRouter*' -and ($_.State -ne 'Disabled' -or $_.TaskName -in $ourTasks) } |
    Where-Object { -not (Test-OurTask $_) }
}

function Deny-OtherTasks {
  $found = @(Get-OtherTasks)
  if (-not $found -or $Replace) { return }
  Write-Host 'Nothing was changed. This PC already has a MeshRouter task that this script did not set up:' -ForegroundColor Red
  $found | ForEach-Object { Write-Host "  - $($_.TaskName)" }
  Stop-Here 'To stop it and use this install instead, run this again with -Replace.'
}

# Only with -Replace. Each task is saved to a file first and disabled, so it can be put back.
function Disable-OtherTasks {
  if (-not $Replace) { return }
  New-Item -ItemType Directory -Force $Root | Out-Null
  foreach ($task in @(Get-OtherTasks)) {
    Write-Host "Stopping $($task.TaskName), which this install replaces."
    Export-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath |
      Set-Content "$Root\replaced-task $($task.TaskName).xml"
    $task | Stop-ScheduledTask
    $task | Disable-ScheduledTask | Out-Null
    # Ending a task leaves its program running, which would keep the port.
    if ($task.Actions[0].Arguments -match '-File "(.+)\\bin\\supervise\.ps1"') {
      $programs = "$($Matches[1])\node\node.exe", "$($Matches[1])\bin\cloudflared.exe"
      Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -in $programs } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    }
  }
}

# Backs up the chats before the version changes, with the first of the given servers that has the
# command: the newer one first, which has the newer backup and can read an older database.
function Backup-Chats([string[]]$Servers, [string]$NodeFolder) {
  if (-not (Test-Path $data)) { return }
  $node = "$Root\node\node.exe"
  if (-not (Test-Path $node)) { $node = "$NodeFolder\node.exe" }
  foreach ($server in $Servers) {
    if (-not $server -or -not (Test-Path $server)) { continue }
    # A version without the command prints other help. Without --help it would start a server.
    if ("$(& $node $server backup --help | Out-String)" -notlike '*--keep*') { continue }
    Write-Host 'Backing up the chats first.'
    $before = $env:CLAUDE_CONFIG_DIR, $env:CODEX_HOME
    # The same accounts the server sees: see supervise.ps1.
    $env:CLAUDE_CONFIG_DIR = "$Root\accounts\claude\default"
    $env:CODEX_HOME = "$Root\accounts\codex\default"
    try { & $node $server backup --base-dir $data | Out-Host }
    finally { $env:CLAUDE_CONFIG_DIR, $env:CODEX_HOME = $before }
    if ($LASTEXITCODE) { Stop-Here 'The backup failed, so the installed version was not changed.' }
    return
  }
  Stop-Here 'Neither version can back up the chats, so the installed version was not changed.'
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
  if ((Test-Path "$Root\*") -and -not (Test-Ours)) {
    $missing += "An empty folder: $Root holds other files (choose another with -Root)"
  }
  if (-not (Read-Server $currentFile) -and -not ($Replace -and @(Get-OtherTasks)) -and (Get-NetTCPConnection -LocalPort 47820 -State Listen -ErrorAction SilentlyContinue)) {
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
  New-Item -ItemType Directory -Force $Root | Out-Null
  # Before a token or program goes in: this user, SYSTEM and Administrators only.
  icacls $Root /inheritance:r /grant:r "$($user.Name):(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
  if ($LASTEXITCODE) { Stop-Here "Could not limit who can open $Root" }
  # Made only now, so that a new folder is closed to others from the start.
  New-Item -ItemType Directory -Force "$Root\bin", "$Root\secrets" | Out-Null
  # The token folder may carry permissions of its own, so it is reset and then read back.
  $secrets = "$Root\secrets"
  if ((Get-Item $secrets -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { Stop-Here "Nothing was saved: $secrets is a link." }
  icacls $secrets /reset /t | Out-Null
  if ($LASTEXITCODE) { Stop-Here "Could not limit who can open $secrets" }
  icacls $secrets /inheritance:r /grant:r "$($user.Name):(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
  if ($LASTEXITCODE) { Stop-Here "Could not limit who can open $secrets" }
  $acl = Get-Acl $secrets
  $others = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) |
      Where-Object { $_.AccessControlType -eq 'Allow' -and $_.IdentityReference.Value -notin $trusted })
  if ($others -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $trusted) {
    Stop-Here "Nothing was saved: other accounts can still open or own $secrets."
  }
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
  # Written beside it and moved into place. A new file takes the closed folder's permissions.
  Remove-Item "$file.new" -Force -ErrorAction SilentlyContinue
  [IO.File]::WriteAllText("$file.new", $Matches[0])
  Move-Item "$file.new" $file
}

function Build-Server([string]$Version) {
  $folder = "$Root\app\$(Get-Date -Format 'yyyyMMdd-HHmmss')"
  Push-Location $source
  try {
    # The iPhone app's packages are a third of all, and the server needs none.
    pnpm install --frozen-lockfile --filter '!@meshrouter/mobile' | Out-Host
    if ($LASTEXITCODE) { Stop-Here 'Installing the packages failed. The installed version was not changed.' }
    $env:MESHROUTER_GATE = '0'
    pnpm build | Out-Host
    if ($LASTEXITCODE) { Stop-Here 'The build failed. The installed version was not changed.' }
    pnpm --filter ./apps/server deploy --prod --legacy --ignore-scripts $folder | Out-Host
    if ($LASTEXITCODE) { Stop-Here 'Packing the server failed. The installed version was not changed.' }
    node scripts/trim-server-install.ts $folder | Out-Host
    if ($LASTEXITCODE) { Stop-Here 'Packing the server failed. The installed version was not changed.' }
  } finally { Pop-Location }
  Set-Content "$folder\meshrouter-version" $Version
  "$folder\dist\bin.mjs"
}

# Written beside the file and moved into place, so a stopped run never leaves half a path.
function Write-Whole([string]$File, [string[]]$Lines) {
  Set-Content "$File.tmp" $Lines
  Move-Item "$File.tmp" $File -Force
}

# Installing the same version again must not replace the earlier version kept for undo.
function Set-Server([string]$Server) {
  $current = Read-Server $currentFile
  if ($current -and (Get-ServerVersion $current) -ne (Get-ServerVersion $Server)) { Write-Whole $earlierFile $current }
  Write-Whole $currentFile $Server
}

# Noted before the switch. An earlier note stays: it names the last program seen to work.
function Start-Switch([string]$New) {
  if (-not $installed -or (Test-Path $switchFile) -or (Get-ServerVersion $installed) -eq (Get-ServerVersion $New)) { return }
  $backup = Get-ChildItem "$data\backups" -Directory -Filter 'meshrouter-backup-*' -ErrorAction SilentlyContinue |
    Sort-Object Name | Select-Object -Last 1 -ExpandProperty FullName
  Write-Whole $switchFile $installed, $New, "$backup"
}

function Restore-Previous {
  $old = @(Get-Content $switchFile)[0]
  if (-not (Test-Path $old)) { return $false }
  Set-Server $old
  Restart-MeshRouter
}

# The program before did not start either: says how to go back to the chats as they were, and ends.
function Exit-WithRestoreSteps {
  $old, $new, $backup = @(Get-Content $switchFile)
  Write-Host "Version $(Get-ServerVersion $old) did not start. Your chats are safe. See $Root\logs" -ForegroundColor Red
  if (-not $backup) { Stop-Here 'No backup from before the change was noted.' }
  $leaf = Split-Path $data -Leaf
  $kept = "$data.upgraded\backups\$(Split-Path $backup -Leaf)"
  Write-Host "If it can't open chats that the newer version upgraded, go back to the backup from before the change."
  Write-Host "What was written since stays in $leaf.upgraded. Run:"
  Write-Host "  Disable-ScheduledTask 'MeshRouter Server'; Stop-ScheduledTask 'MeshRouter Server'"
  Write-Host "  Get-Process node | Where-Object Path -eq '$Root\node\node.exe' | Stop-Process -Force"
  Write-Host "  Rename-Item '$data' '$leaf.upgraded'"
  Write-Host "  & '$Root\node\node.exe' '$new' restore '$kept' --into '$data'"
  Stop-Here 'Then run meshrouter.ps1 install, and sign in to your accounts again.'
}

# An install or undo that stopped halfway left a note. The next run finishes going back first.
function Complete-Switch {
  if (-not (Test-Path $switchFile)) { return }
  $old, $new = @(Get-Content $switchFile)
  Write-Host "An earlier change from $(Get-ServerVersion $old) to $(Get-ServerVersion $new) stopped halfway. Going back."
  Disable-OtherTasks
  if (Restore-Previous) { Stop-Here "Version $(Get-ServerVersion $old) is back. Run this again to make the change." }
  Exit-WithRestoreSteps
}

# Restarts everything with the version in $currentFile. Returns whether the server answers. A step
# that fails counts as no answer, so that the caller still goes back.
function Restart-MeshRouter([hashtable]$Copy = @{}) {
  try {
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
    if (Test-Server) {
      Remove-Item $switchFile -ErrorAction SilentlyContinue
      return $true
    }
    Start-Sleep 1
  }
  } catch { Write-Host "$_" -ForegroundColor Red }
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
  & "$Root\node\node.exe" "$PSScriptRoot\..\gate-token.mjs" $What (Read-Server $currentFile) $data $Computer
}

# Whether the network can reach the server. The lan file is only read when the server task starts,
# so what listens on the port now goes first.
function Test-Lan {
  $listeners = @(Get-NetTCPConnection -LocalPort 47820 -State Listen -ErrorAction SilentlyContinue)
  if (-not $listeners) { return (Test-Path "$Root\lan") }
  [bool]@($listeners | Where-Object { $_.LocalAddress -notin '127.0.0.1', '::1' })
}

# Tailscale keeps passing its address on to this port, also after an update or uninstall.
function Show-TailscaleNote {
  if (-not (Get-Command tailscale -ErrorAction SilentlyContinue)) { return }
  # An error it prints must not end this script.
  $ErrorActionPreference = 'Continue'
  if ("$(tailscale serve status 2>$null)" -like '*127.0.0.1:47820*') {
    Write-Host 'Devices in your tailnet can still open port 47820. To stop that: tailscale serve --https=443 --set-path=/ off'
  }
}

# supervise.ps1 reads the lan file when the server task starts, so only that task restarts.
function Restart-ServerTask {
  Stop-ScheduledTask 'MeshRouter Server'
  # Ending a task leaves its program running, and the old server would answer in its place.
  Get-CimInstance Win32_Process |
    Where-Object { $_.ExecutablePath -eq "$Root\node\node.exe" -and $_.CommandLine -like '*\dist\bin.mjs" serve*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep 2
  Start-ScheduledTask 'MeshRouter Server'
}

# Returns whether the server answers again.
function Restart-Server {
  try {
    Restart-ServerTask
    for ($i = 0; $i -lt 90; $i++) {
      if (Test-Server) { return $true }
      Start-Sleep 1
    }
  } catch { Write-Host "$_" -ForegroundColor Red }
  $false
}

# Takes back -Lan after a failed start. The task started with the lan file there, and would let the
# network in once the server does come up.
function Undo-Lan {
  Remove-Item "$Root\lan" -Force -ErrorAction SilentlyContinue
  try { Restart-ServerTask } catch { Write-Host "$_" -ForegroundColor Red }
}

# This script, ready to copy into PowerShell.
$command = "powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`""

# The ways a phone or another computer can get to this one.
function Show-Choices([string]$Heading) {
  Write-Host $Heading
  Write-Host "  With Tailscale on both devices (safest, works anywhere):  $command link -Tailscale"
  Write-Host "  On the same network, not encrypted:                       $command lan on, then $command link"
  Write-Host "  With an address of your own:                              $command link -Address https://..."
}

function Invoke-Server([string[]]$Arguments) {
  & "$Root\node\node.exe" (Read-Server $currentFile) @Arguments
}

# A code and link for a phone or another computer. The server's pair command makes them. Sets
# $linked. Nothing captures the output, so that the QR code reaches the screen as it is.
function Show-Link {
  $script:linked = $false
  if (-not (Test-Server)) { Write-Host "MeshRouter is not running. Look at: $command status"; return }
  $how = @()
  if ($Tailscale) { $how = @('--tailscale') }
  elseif ($Address) { $how = @('--address', $Address) }
  elseif (-not (Test-Lan)) {
    Show-Choices "Other devices can't reach this computer yet. Pick one:"
    return
  }
  # The QR code is drawn with UTF-8 characters.
  try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
  Invoke-Server (@('pair', '--base-dir', $data) + $how)
  $script:linked = -not $LASTEXITCODE
}

# How install ends: with a code, or with how to get one. A code that fails leaves the install be.
function Show-Offer {
  if ($Tailscale -or $Address -or (Test-Lan)) {
    # update sets this: it shows no code.
    if ($env:MESHROUTER_NO_LINK) { return }
    Show-Link
    if (-not $script:linked) {
      $how = if ($Tailscale) { ' -Tailscale' } elseif ($Address) { " -Address $Address" }
      Write-Host "MeshRouter is installed, but there is no code yet (see above). Try again: $command link$how"
    }
  } elseif (-not (Test-Path "$Root\secrets\tunnel-token")) {
    # A website connects phones itself.
    Show-TailscaleNote
    Show-Choices 'It is not open to your network. For a phone: meshrouter.ps1 lan on, or pick another way:'
  }
}

function Set-Lan([bool]$On) {
  if ($On) { New-Item -ItemType File -Force "$Root\lan" | Out-Null }
  else { Remove-Item "$Root\lan" -Force -ErrorAction SilentlyContinue }
  if (-not (Restart-Server)) { Stop-Here "MeshRouter did not start. See $Root\logs" }
  if ($On) {
    Write-Host 'Phones on your network can now reach this PC. What they send is not encrypted there.'
    Write-Host "If a phone can't connect, allow $Root\node\node.exe on private networks in Windows Firewall."
    Write-Host "For a code: $command link"
  } else {
    Write-Host 'It is closed to your network now. A link made with -Tailscale or -Address still works.'
    Show-TailscaleNote
  }
}

$installed = Read-Server $currentFile
if (-not $installed -and $Action -in 'undo', 'status', 'link', 'lan', 'renew') { Stop-Here "MeshRouter is not installed in $Root." }

switch ($Action) {
  'install' {
    Write-Host "Folder: $Root"
    Deny-OtherTasks
    # Before anything that can refuse to go on: the service may be down.
    Complete-Switch
    $copy = Get-Needs
    Protect-Root
    Request-TunnelToken
    if (-not $copy.Node) { $env:PATH = "$Root\node;$env:PATH" }
    # Only changes to the app itself make a new version.
    $version = git -C $source log -1 '--format=%h (%cs)' -- .
    if (git -C $source status --porcelain -- .) { $version += ' with local changes' }
    $built = $null
    if ($installed -and $version -eq (Get-ServerVersion $installed) -and $version -notlike '*changes') {
      Write-Host "Version $version is already built. Setting up its services again."
    } else {
      Write-Host "Building version $version. This takes a few minutes."
      $built = Build-Server $version
      Backup-Chats $built, $installed $copy.Node
    }
    Disable-OtherTasks
    if ($built) {
      Start-Switch $built
      Set-Server $built
    }
    # -Lan is turned on with this version, and taken back if it does not start.
    $hadLan = Test-Path "$Root\lan"
    if ($Lan) { New-Item -ItemType File -Force "$Root\lan" | Out-Null }
    if (-not (Restart-MeshRouter $copy)) {
      if ($Lan -and -not $hadLan) { Undo-Lan }
      if (Test-Path $switchFile) {
        Write-Host "Version $version did not start, so $(Get-ServerVersion $installed) is being put back."
        if (Restore-Previous) {
          Stop-Here "The update failed. Still on version $(Get-ServerVersion $installed). Your chats are safe."
        }
        Exit-WithRestoreSteps
      }
      Stop-Here "Version $version did not start. Your chats are safe. See $Root\logs"
    }
    Remove-OldVersions
    if (Test-Path "$Root\lan") { Write-Host 'Phones on your network can reach it. To stop that: meshrouter.ps1 lan off' }
    Write-Host "Installed version $version."
    Invoke-GateToken 'check'
    Show-Offer
  }
  'update' {
    Deny-OtherTasks
    Complete-Switch
    # Updates come from main only, so a half-finished branch never becomes the installed version.
    $branch = git -C $PSScriptRoot symbolic-ref --short -q HEAD
    if ($branch -ne 'main') { Stop-Here "Nothing was changed. Update installs only main, and this copy is on $(if ($branch) { $branch } else { 'no branch' })." }
    $changes = git -C $PSScriptRoot status --porcelain
    if ($LASTEXITCODE) { Stop-Here 'Nothing was changed. Git could not read this copy.' }
    if ($changes) { Stop-Here 'Nothing was changed. Update needs a clean copy, and this one has changes of its own.' }
    git -C $PSScriptRoot pull --ff-only
    if ($LASTEXITCODE) { Stop-Here 'Getting the newest version failed. Nothing was installed.' }
    # Started again, because this file may just have changed. An update shows no code.
    $env:MESHROUTER_NO_LINK = '1'
    try { & $PSCommandPath install -Root $Root -Replace:$Replace }
    finally { Remove-Item Env:MESHROUTER_NO_LINK -ErrorAction SilentlyContinue }
    exit $LASTEXITCODE
  }
  'undo' {
    Deny-OtherTasks
    Complete-Switch
    $earlier = Read-Server $earlierFile
    if (-not $earlier -or -not (Test-Path $earlier)) { Stop-Here 'There is no earlier version to go back to.' }
    Backup-Chats $installed, $earlier
    Disable-OtherTasks
    Start-Switch $earlier
    Set-Server $earlier
    if (Restart-MeshRouter) {
      Write-Host "Now on version $(Get-ServerVersion $earlier). Your chats are kept. Run undo again to return to $(Get-ServerVersion $installed)."
    } else {
      if (-not (Restore-Previous)) { Exit-WithRestoreSteps }
      Stop-Here "The earlier version did not start, so $(Get-ServerVersion $installed) was put back. A common reason: an older version can't open chats that a newer one has upgraded."
    }
  }
  'status' {
    "folder:     $Root"
    "chats:      $data"
    "version:    $(Get-ServerVersion $installed)"
    $earlier = Read-Server $earlierFile
    if ($earlier) { "undo gives: $(Get-ServerVersion $earlier)" }
    if (Test-Path $switchFile) { 'A change of version stopped halfway. Run install to finish going back.' }
    "server:     $(if (Test-Server) { 'answers on port 47820' } else { 'NO ANSWER' })"
    "lan:        $(if (Test-Lan) { 'on' } else { 'off' })"
    Invoke-GateToken 'check'
    & "$PSScriptRoot\status.ps1" -Root $Root
  }
  'link' {
    Show-Link
    if (-not $linked) { exit 1 }
  }
  'lan' {
    Deny-OtherTasks
    Complete-Switch
    Disable-OtherTasks
    Set-Lan ($Setting -eq 'on')
  }
  'renew' {
    Invoke-GateToken 'renew'
    exit $LASTEXITCODE
  }
  'uninstall' {
    if (-not (Test-Ours)) { "MeshRouter is not installed in $Root."; exit 0 }
    # uninstall.ps1 removes the tasks by name, wherever they run from.
    Deny-OtherTasks
    Disable-OtherTasks
    & "$PSScriptRoot\uninstall.ps1" -Root $Root -RemoveProgram
    "Your chats, projects and accounts are still in $Root. Installing again picks them up."
    Show-TailscaleNote
  }
}
exit 0
