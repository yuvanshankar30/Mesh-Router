# Runs on the PC (send-skills.py starts it). Adds the sent skills to E:\ai\skills and links them, and
# the shared agents folder, into every Claude account. Replaces nothing that is already there.
$ErrorActionPreference = 'Stop'
$root = 'E:\ai'
$new = Join-Path $root ("dl\skills-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory $new | Out-Null
& "$env:SystemRoot\System32\tar.exe" -xzf "$root\dl\skills.tgz" -C $new
if ($LASTEXITCODE) { throw 'unpack failed' }

$added = 0
foreach ($kind in 'skills', 'skill-plugins') {
  if (-not (Test-Path "$new\$kind")) { continue }
  New-Item -ItemType Directory -Force "$root\$kind" | Out-Null
  foreach ($folder in Get-ChildItem "$new\$kind" -Directory) {
    if (Test-Path "$root\$kind\$($folder.Name)") { continue }
    Move-Item $folder.FullName "$root\$kind\$($folder.Name)"
    if ($kind -eq 'skills') { $added++ }
  }
}
if ((Test-Path "$new\agents") -and -not (Test-Path "$root\agents")) { Move-Item "$new\agents" "$root\agents" }
Remove-Item $new -Recurse -Force
Remove-Item "$root\dl\skills.tgz"

$linked = 0
foreach ($account in Get-ChildItem "$root\accounts\claude" -Directory) {
  $folder = "$($account.FullName)\skills"
  New-Item -ItemType Directory -Force $folder | Out-Null
  # Claude keeps the skills it syncs itself in `synced`; the same name twice would show twice.
  $synced = @(Get-ChildItem "$folder\synced\*\*" -Directory -ErrorAction SilentlyContinue | ForEach-Object Name)
  foreach ($skill in Get-ChildItem "$root\skills" -Directory) {
    $link = "$folder\$($skill.Name)"
    if ((Test-Path $link) -or $synced -contains $skill.Name) { continue }
    New-Item -ItemType Junction -Path $link -Target $skill.FullName | Out-Null
    $linked++
  }
  if ((Test-Path "$root\agents") -and -not (Test-Path "$($account.FullName)\agents")) {
    New-Item -ItemType Junction -Path "$($account.FullName)\agents" -Target "$root\agents" | Out-Null
  }
}
"added $added skills, $((Get-ChildItem "$root\skills" -Directory).Count) shared in all, $linked links for Claude"
