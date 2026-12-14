param([int]$ParentIssue)
$ErrorActionPreference = 'Stop'
$repo = 'mrdja026/sound-shenaniganz'
$tickets = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'tickets.json') | ConvertFrom-Json
$created = @{}
for ($i = 0; $i -lt $tickets.Count; $i++) {
    $ticket = $tickets[$i]
    $dependencies = @($ticket.blockedBy | ForEach-Object { if (-not $created.ContainsKey([int]$_)) { throw "Missing blocker $_" }; "- #$($created[[int]$_])" })
    $blocked = if ($dependencies.Count) { $dependencies -join "`n" } else { 'None (can start immediately).' }
    $parent = if ($ParentIssue -gt 0) { "## Parent`n`n#$ParentIssue`n`n" } else { '' }
    $body = $parent + $ticket.body + "`n`n## Blocked by`n`n" + $blocked + "`n"
    $tempFile = Join-Path ([IO.Path]::GetTempPath()) ("sound-ticket-" + [guid]::NewGuid().ToString() + '.md')
    try {
        [IO.File]::WriteAllText($tempFile, $body, [Text.UTF8Encoding]::new($false))
        $url = & gh issue create --repo $repo --title $ticket.title --body-file $tempFile
        if ($LASTEXITCODE -ne 0 -or $url -notmatch '/issues/(\d+)') { throw "Creation failed at ticket $($i + 1). Previously created issues: $($created.Values -join ', '). Do not rerun without removing duplicates." }
        $created[$i + 1] = [int]$Matches[1]
        Write-Host "Created $($i + 1): $url"
    } finally { Remove-Item -LiteralPath $tempFile -ErrorAction SilentlyContinue }
}
