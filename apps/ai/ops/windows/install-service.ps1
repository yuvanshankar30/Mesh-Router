# Registers the MeshRouter background tasks. Run as administrator. Safe to run again.
# meshrouter.ps1 runs this after it builds the server.
param([string]$Root = 'C:\meshrouter')
$ErrorActionPreference = 'Stop'
$oldNames = "$PSScriptRoot\..\old-names.env"
if (-not (Test-Path $oldNames)) { throw "$oldNames is missing. Get this copy again." }
# Where the chats are: an older install keeps its own folder.
$data = "$Root\$((ConvertFrom-StringData (Get-Content $oldNames -Raw)).OLD_DATA_FOLDER)"
if (-not (Test-Path $data)) { $data = "$Root\data" }
# Over SSH, USERDOMAIN is not the computer name, so ask Windows who this is.
$me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
# SYSTEM and Administrators by number, because Windows translates their names.
icacls $root /inheritance:r /grant:r "${me}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not limit the folder permissions' }
# meshrouter.ps1 records the version in use here. Older installs have one fixed folder.
$server = if (Test-Path "$root\bin\server-path.txt") { (Get-Content "$root\bin\server-path.txt" -Raw).Trim() } else { "$root\app\src\apps\server\dist\bin.mjs" }
foreach ($path in "$root\node\node.exe", "$root\bin\cloudflared.exe", $server) {
  if (-not (Test-Path $path)) { throw "Missing $path. Follow Install in apps\ai\ops\windows\README.md first." }
}
# This account's command prompt has an AutoRun entry that opens WSL. npm's own launchers start a
# second prompt, which then waits forever, so this private Node gets launchers that do not.
foreach ($tool in 'npm', 'npx') {
  Set-Content "$root\node\$tool.cmd" "@`"%~dp0node.exe`" `"%~dp0node_modules\npm\bin\$tool-cli.js`" %*"
}
New-Item -ItemType Directory -Force "$root\secrets", "$root\logs", "$root\projects" | Out-Null
Copy-Item $oldNames "$root\bin\old-names.env" -Force
Copy-Item "$PSScriptRoot\supervise.ps1" "$root\bin\supervise.ps1" -Force
$tools = foreach ($tool in 'claude', 'git', 'gh') {
  $found = Get-Command $tool -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($found) { Split-Path $found.Source } else { Write-Warning "$tool was not found" }
}
# MeshRouter's own Claude Code comes first, so the copy other programs use stays as it is.
$own = "$root\claude\node_modules\@anthropic-ai\claude-code\bin"
if (Test-Path "$own\claude.exe") { $tools = @($own) + $tools }
Set-Content "$root\bin\tool-path.txt" (($tools | Select-Object -Unique) -join ';')

function Register-MeshRouterTask([string]$TaskName, [string]$Name) {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory "$root\projects" `
    -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$root\bin\supervise.ps1`" -Name $Name"
  # The repeating trigger starts the task again if its supervisor is ever killed.
  $boot = New-ScheduledTaskTrigger -AtStartup
  $repeat = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1)
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -Priority 5 -Hidden
  $principal = New-ScheduledTaskPrincipal -UserId $me -LogonType S4U -RunLevel Limited
  if (Get-ScheduledTask $TaskName -ErrorAction SilentlyContinue) { Stop-ScheduledTask $TaskName }
  Register-ScheduledTask $TaskName -Action $action -Trigger $boot, $repeat -Settings $settings -Principal $principal -Force | Out-Null
  Start-ScheduledTask $TaskName
  "$TaskName registered and started"
}
Register-MeshRouterTask 'MeshRouter Server' 'server'
if (Test-Path "$root\secrets\tunnel-token") { Register-MeshRouterTask 'MeshRouter Tunnel' 'tunnel' }
else { 'No tunnel token yet: the tunnel task was not registered' }
# Once a day, opens a message when the gate's token is in its last week. It needs the signed-in user's
# screen, so unlike the other two it only runs while that user is signed in.
Copy-Item "$PSScriptRoot\..\gate-token.mjs" "$root\bin\gate-token.mjs" -Force
$remind = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -WindowStyle Hidden -Command `"& '$root\node\node.exe' '$root\bin\gate-token.mjs' remind '$server' '$data'`""
Register-ScheduledTask 'MeshRouter Token' -Action $remind -Trigger (New-ScheduledTaskTrigger -Daily -At '10:00') `
  -Settings (New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable) `
  -Principal (New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited) -Force | Out-Null
