# Keeps one MeshRouter process running. Started by a scheduled task, not by hand.
param([Parameter(Mandatory)][ValidateSet('server','tunnel')][string]$Name)
# install-service.ps1 puts this file in the bin folder of the install.
$root = Split-Path $PSScriptRoot
$log = "$root\logs\$Name.log"
if (-not (Test-Path "$PSScriptRoot\old-names.env")) {
  Add-Content "$log.err" "$PSScriptRoot\old-names.env is missing. Run install again."
  exit 1
}
$old = ConvertFrom-StringData (Get-Content "$PSScriptRoot\old-names.env" -Raw)
$env:PATH = "$root\node;$root\bin;" + (Get-Content "$root\bin\tool-path.txt" -Raw).Trim() + ";$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\WindowsPowerShell\v1.0;$env:SystemRoot\System32\OpenSSH"
if ($Name -eq 'server') {
  # Where the chats are: an older install keeps its own folder.
  $data = "$root\$($old.OLD_DATA_FOLDER)"
  if (-not (Test-Path $data)) { $data = "$root\data" }
  $settings = @{ HOME = $data; HOST = '127.0.0.1'; PORT = '47820'; NO_BROWSER = '1'; TELEMETRY_ENABLED = 'false' }
  # A file named lan in the install folder lets phones on your network in. A set host would win
  # over LAN, so there is then none.
  if (Test-Path "$root\lan") {
    $settings.LAN = 'true'
    $settings.HOST = $null
  }
  # Under the old names too: undo starts the version before with this same file.
  foreach ($setting in $settings.GetEnumerator()) {
    Set-Item "env:MESHROUTER_$($setting.Key)" $setting.Value
    Set-Item "env:$($old.OLD_ENV)$($setting.Key)" $setting.Value
  }
  $env:DO_NOT_TRACK = '1'
  # Anything started without an account (a terminal tab) keeps its sessions under C:\meshrouter.
  $env:CLAUDE_CONFIG_DIR = "$root\accounts\claude\default"
  $env:CODEX_HOME = "$root\accounts\codex\default"
  $env:XDG_DATA_HOME = "$root\accounts\opencode\data"
  $env:XDG_STATE_HOME = "$root\accounts\opencode\state"
  $env:XDG_CACHE_HOME = "$root\accounts\opencode\cache"
  # meshrouter.ps1 records the version in use here. Older installs have one fixed folder.
  $server = if (Test-Path "$root\bin\server-path.txt") { (Get-Content "$root\bin\server-path.txt" -Raw).Trim() } else { "$root\app\src\apps\server\dist\bin.mjs" }
  $exe = "$root\node\node.exe"
  $arguments = "`"$server`" serve"
} else {
  $exe = "$root\bin\cloudflared.exe"
  $arguments = "tunnel --no-autoupdate run --token-file `"$root\secrets\tunnel-token`""
}
# A supervisor that was stopped leaves its program running, and that would hold the port.
$marker = if ($Name -eq 'server') { '*\dist\bin.mjs" serve*' } else { '*--token-file*' }
Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $exe -and $_.CommandLine -like $marker } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
# The server prints a one-time pairing code when it starts, so its output is not kept.
$output = if ($Name -eq 'server') { 'NUL' } else { "`"$log`"" }
$delay = 2
while ($true) {
  foreach ($file in $log, "$log.err") {
    if ((Test-Path $file) -and (Get-Item $file).Length -gt 10MB) { Move-Item $file "$file.1" -Force }
  }
  $started = Get-Date
  # cmd appends, so a restart keeps the log that explains the crash.
  $child = Start-Process "$env:SystemRoot\System32\cmd.exe" -ArgumentList "/d /s /c `"`"$exe`" $arguments >> $output 2>> `"$log.err`"`"" -WorkingDirectory "$root\projects" -WindowStyle Hidden -PassThru
  $child.WaitForExit()
  if (((Get-Date) - $started).TotalSeconds -gt 60) { $delay = 2 } else { $delay = [Math]::Min($delay * 2, 60) }
  Add-Content "$log.err" "$(Get-Date -Format s) $Name ended with code $($child.ExitCode); starting again in $delay s"
  Start-Sleep $delay
}
