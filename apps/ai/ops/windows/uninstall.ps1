# Removes the MeshRouter background tasks. Never deletes your work: C:\meshrouter\projects, C:\meshrouter\worktrees, or
# projects, scratch, workflows and worktrees in C:\meshrouter\data. -RemoveProgram is what meshrouter.ps1 uses: it
# keeps the chats, the accounts (Claude and Codex keep their side of each chat there) and the tokens.
param([switch]$RemoveProgram, [switch]$RemoveFiles, [switch]$RemoveData, [string]$Root = 'C:\meshrouter')
foreach ($task in 'MeshRouter Server', 'MeshRouter Tunnel', 'MeshRouter Token') {
  if (Get-ScheduledTask $task -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask $task
    Unregister-ScheduledTask $task -Confirm:$false
    "$task removed"
  }
}
# Ending a task can leave its children: stop only programs that run from C:\meshrouter's own node and cloudflared.
Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -in "$root\node\node.exe", "$root\bin\cloudflared.exe" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
# rd removes a junction itself; Remove-Item in Windows PowerShell can follow it into other folders.
function Remove-Folder([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  # cmd would run part of a name with these characters as a command.
  if ($Path -match '[&|<>^%()!,;=]') { Write-Warning "Not removed, unusual name: $Path"; return }
  & "$env:SystemRoot\System32\cmd.exe" /d /c rd /s /q "$Path"
}
if ($RemoveProgram) { foreach ($dir in 'app', 'node', 'bin', 'dl', 'logs') { Remove-Folder "$root\$dir" } }
# A new install is for this PC only again.
if ($RemoveProgram -or $RemoveFiles) { Remove-Item -LiteralPath "$root\lan" -Force -ErrorAction SilentlyContinue }
if ($RemoveFiles) { foreach ($dir in 'app', 'claude', 'node', 'bin', 'dl', 'logs', 'secrets', 'accounts', 'tools') { Remove-Folder "$root\$dir" } }
if ($RemoveData) {
  # MeshRouter keeps new projects, threads without a project, workflows and worktrees here, so they stay.
  # An older install keeps its data in a folder of another name.
  $old = ConvertFrom-StringData (Get-Content "$PSScriptRoot\..\old-names.env" -Raw -ErrorAction Stop)
  Get-ChildItem "$root\data", "$root\$($old.OLD_DATA_FOLDER)" -Force -ErrorAction SilentlyContinue | Where-Object Name -notin 'projects', 'scratch', 'workflows', 'worktrees' | ForEach-Object {
    if ($_.PSIsContainer) { Remove-Folder $_.FullName } else { Remove-Item -LiteralPath $_.FullName -Force }
  }
}
