param(
    [Parameter(Mandatory)] [string] $SnapshotPath,
    [Parameter(Mandatory)] [string] $CliPath,
    [switch] $Quick
)

$ErrorActionPreference = 'Stop'
$culture = [Globalization.CultureInfo]::InvariantCulture
if (!(Test-Path -LiteralPath $CliPath -PathType Leaf)) { throw 'TTFund CLI unavailable.' }
$snapshotDir = Split-Path -Parent $SnapshotPath
Get-ChildItem -LiteralPath $snapshotDir -Filter 'query-*.tmp' -File -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTimeUtc -lt [DateTime]::UtcNow.AddMinutes(-10) } |
    Remove-Item -Force -ErrorAction SilentlyContinue
$requestPath = Join-Path $snapshotDir ("query-" + [guid]::NewGuid() + ".tmp")

function Query([string] $Skill, [string] $Action, [object] $Payload) {
    [IO.File]::WriteAllText($requestPath, ($Payload | ConvertTo-Json -Depth 6 -Compress))
    $ErrorActionPreference = 'Continue'
    $response = & $CliPath invoke $Skill --action $Action --body $requestPath --json 2>&1
    if ($LASTEXITCODE -ne 0) { return $null }
    try {
        $json = [regex]::Match(($response -join [char]10), '(?ms)^\{\s*".*?^\}\s*$').Value
        $body = ($json | ConvertFrom-Json).data.raw_result.body
        if ($body.success -eq $true) { return $body }
    } catch {}
    return $null
}

function Money($inputValue) {
    $result = [decimal]0
    if ([decimal]::TryParse([string]$inputValue, [Globalization.NumberStyles]::Number, $culture, [ref]$result)) {
        return $result.ToString($culture)
    }
    return $null
}

try {
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $holding = (Query 'ACCOUNT_HOLDING' 'holding_total' @{}).holding_total_result
    $total = Money $holding.total
    if ($null -eq $total) { throw 'TTFund account holdings unavailable.' }
    $now = [DateTimeOffset]::UtcNow
    $today = $now.ToOffset([TimeSpan]::FromHours(8)).ToString('yyyy-MM-dd', $culture)
    $snapshot = [ordered]@{currency='CNY'; totalAssetsExcludingAccumulatedGold=$total; fetchedAtUtc=$now.ToString('o', $culture)}
    foreach ($field in 'reportTime','report_time','reportedAt','reported_at','dataReportTime') {
        $stamp = [string]$holding.$field
        if ($stamp -match '^(?:[0-9]{10}|[0-9]{13}|[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?(Z|[+-][0-9]{2}:[0-9]{2})?)$') {
            $snapshot['fundReportedAt'] = $stamp
            break
        }
    }
    $categories = [ordered]@{cashAssets='hqb'; fundAssets='fund'; advisorAssets='tg'; premiumAssets='gdlc'; pensionAssets='pension'; goldAssets='gold'}
    foreach ($key in $categories.Keys) { $snapshot[$key] = Money $holding.($categories[$key]) }
    $positions = Query 'ACCOUNT_HOLDING' 'holding_list' @{}
    if ($positions) {
        $rows = @($positions.holding_list_result | Where-Object pType -eq 'fund')
        $snapshot['fundHoldings'] = @($rows | ForEach-Object {
            if ($null -ne (Money $_.assetValue)) {
                [ordered]@{code=[string]$_.fundCode; name=[string]$_.fundName; value=(Money $_.assetValue); dailyProfit=(Money $_.dailyProfit)}
            }
        })
        $cash = @($positions.holding_list_result | Where-Object { $_.pType -eq 'hqb' -and $_.fundCode -eq 'hqb' })
        if ($cash.Count -eq 1) { $snapshot['cashDailyProfit'] = Money $cash[0].dailyProfit }
        $validProfit = @($rows | Where-Object { $null -ne (Money $_.dailyProfit) })
        if ($rows.Count -gt 0 -and $validProfit.Count -eq $rows.Count) {
            $sum = [decimal]0
            foreach ($item in $rows) { $sum += [decimal]::Parse((Money $item.dailyProfit), $culture) }
            $snapshot['fundDailyProfit'] = $sum.ToString($culture)
        }
    }
    $profit = Query 'ACCOUNT_PROFIT' 'period_profit' @{body=@{dateType=0}}
    $latest = $profit.period_profit_result | Where-Object {
        $_.date -match '^\d{4}-\d{2}-\d{2}$' -and $_.date -le $today -and $null -ne (Money $_.profit)
    } | Sort-Object date -Descending | Select-Object -First 1
    if ($latest) { $snapshot['dailyProfit'] = Money $latest.profit; $snapshot['dailyProfitDate'] = $latest.date }
    $previous = $null
    if (Test-Path -LiteralPath $SnapshotPath -PathType Leaf) {
        try { $previous = [IO.File]::ReadAllText($SnapshotPath) | ConvertFrom-Json } catch {}
    }
    $reusePeriods = $false
    if ($Quick -and $null -ne $previous -and $null -ne $previous.fetchedAtUtc) {
        try {
            $prevDay = [DateTimeOffset]::Parse([string]$previous.fetchedAtUtc).ToOffset([TimeSpan]::FromHours(8)).ToString('yyyy-MM-dd', $culture)
            if ($prevDay -eq $today -and $null -ne (Money $previous.lifetimeProfit)) { $reusePeriods = $true }
        } catch {}
    }
    foreach ($period in 'ITD','CM','CY','3M','6M','1Y','MR','YR') {
        $name = if ($period -eq 'ITD') { 'lifetimeProfit' } else { "profit$period" }
        if ($reusePeriods) {
            $cachedVal = Money $previous.$name
            if ($null -ne $cachedVal) { $snapshot[$name] = $cachedVal; continue }
        }
        $value = Money (Query 'ACCOUNT_PROFIT' 'total_profit' @{body=@{period=$period}}).total_profit_result.profit
        if ($null -ne $value) { $snapshot[$name] = $value }
    }
    $baselineDate = $today
    $baseline = $total
    if ($null -ne $previous) {
        try {
            if ([string]$previous.monthAssetBaselineDate -like ($today.Substring(0,7) + '-*') -and
                $null -ne (Money $previous.monthAssetBaseline)) {
                $baselineDate = $previous.monthAssetBaselineDate
                $baseline = Money $previous.monthAssetBaseline
            }
        } catch {}
    }
    $snapshot['monthAssetBaselineDate'] = $baselineDate
    $snapshot['monthAssetBaseline'] = $baseline
    if ($baselineDate.EndsWith('-01')) {
        $snapshot['monthlyAssetChange'] = ([decimal]::Parse($total,$culture) - [decimal]::Parse($baseline,$culture)).ToString($culture)
    }
    $pending = $SnapshotPath + '.' + [guid]::NewGuid() + '.tmp'
    try {
        [IO.File]::WriteAllText($pending, ($snapshot | ConvertTo-Json -Depth 6))
        if ([IO.File]::Exists($SnapshotPath)) { [IO.File]::Replace($pending, $SnapshotPath, [NullString]::Value) }
        else { [IO.File]::Move($pending, $SnapshotPath) }
    } finally { [IO.File]::Delete($pending) }
} finally { [IO.File]::Delete($requestPath) }
