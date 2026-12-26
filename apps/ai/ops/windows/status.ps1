param([string]$Root = 'C:\meshrouter')
Get-ScheduledTask 'MeshRouter *' -ErrorAction SilentlyContinue | Format-Table TaskName, State -AutoSize
Get-NetTCPConnection -LocalPort 47820 -State Listen -ErrorAction SilentlyContinue | Format-Table LocalAddress, LocalPort, OwningProcess -AutoSize
foreach ($name in 'server', 'tunnel') {
  $file = "$root\logs\$name.log.err"
  if (Test-Path $file) { "--- $name errors"; Get-Content $file -Tail 10 }
}
