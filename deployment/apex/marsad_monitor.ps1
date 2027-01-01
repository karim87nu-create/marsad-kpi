$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$self = $MyInvocation.MyCommand.Path
$selfStamp = (Get-Item $self).LastWriteTimeUtc
Set-Location $here

# ===== settings =====
$PollSeconds     = 60
$LateMinutes     = 30
$VeryLateMinutes = 45
$DiscPctPlatform = 35
$DiscPctHotline  = 20
$DupWindowMin    = 3
$SplitWindowMin  = 20       # minutes between two orders of one customer that count as one split order
$DayStartHour    = 9
$ServerUrl       = 'https://marsad-v2.karim87nu.chatgpt.site'
# The order serial the staff see on the screen/receipt (an Orders_M_Daily column name). Empty = not sent yet.
$SerialCol       = 'ShiftSerial'

$logFile = Join-Path $here 'monitor_log.txt'
function L($m){
  try {
    if ((Test-Path $logFile) -and (Get-Item $logFile).Length -gt 5MB) { Move-Item $logFile ($logFile + '.old') -Force }
    Add-Content $logFile ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $m) -Encoding UTF8
  } catch {}
}

# ===== the server's address (Karim 11-17: the move to Cloudflare without stopping work) =====
# Follows server.json on the GitHub page every 5 minutes and keeps it in server_url.txt; only Marsad addresses.
$SwitchUrl = 'https://karim87nu-create.github.io/marsad-kpi/server.json'
$UrlFile = Join-Path $here 'server_url.txt'
function Test-MarsadUrl([string]$u) { return $u -cmatch '^https://(marsad-v2\.karim87nu\.chatgpt\.site|marsad\.[a-z0-9-]+\.workers\.dev)$' }
try { if (Test-Path $UrlFile) { $u0 = (Get-Content $UrlFile -Raw).Trim(); if (Test-MarsadUrl $u0) { $ServerUrl = $u0 } } } catch {}
$script:switchAt = [datetime]::MinValue
$script:MirrorUrl = $null
function Mirror-Send([string]$path, [byte[]]$bytes) {
  if (-not $script:MirrorUrl -or -not $OrdersKey) { return }
  try {
    if (-not $script:mirrorClient) { Add-Type -AssemblyName System.Net.Http; $script:mirrorClient = New-Object System.Net.Http.HttpClient; $script:mirrorClient.Timeout = [TimeSpan]::FromSeconds(25) }
    $req = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, ($script:MirrorUrl + $path))
    $req.Content = New-Object System.Net.Http.ByteArrayContent(,$bytes)
    $req.Content.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::Parse('application/json; charset=utf-8')
    [void]$req.Headers.TryAddWithoutValidation('x-orders-token', $OrdersKey)
    [void]$script:mirrorClient.SendAsync($req)   # not awaited: the real server never waits for the copy
  } catch {}
}
function Follow-Switch {
  if (((Get-Date) - $script:switchAt).TotalMinutes -lt 5) { return }
  $script:switchAt = Get-Date
  try {
    $j = Invoke-RestMethod -Uri ($SwitchUrl + '?t=' + [DateTime]::UtcNow.Ticks) -TimeoutSec 15
    $u = ([string]$j.api).TrimEnd('/')
    if ((Test-MarsadUrl $u) -and $u -ne $script:ServerUrl) { L "server switched: $($script:ServerUrl) -> $u"; $script:ServerUrl = $u; Set-Content -Path $UrlFile -Value $u -Encoding ASCII }
    # A second server that gets a copy of what is sent (the Cloudflare trial, Karim 11-17); never waited for.
    $m = ([string]$j.mirror).TrimEnd('/')
    if ((Test-MarsadUrl $m) -and $m -ne $script:ServerUrl) { if ($m -ne $script:MirrorUrl) { L "mirror on: $m" }; $script:MirrorUrl = $m }
    elseif ($script:MirrorUrl) { L 'mirror off'; $script:MirrorUrl = $null }
  } catch {}
}

# ===== one copy only (the watchdog task starts this every few minutes) =====
$created = $false
# Global (Karim 11-17): one copy across the logged-on session and the start-up run that needs no logon.
try { $mutex = New-Object System.Threading.Mutex($true, 'Global\MarsadOrdersMonitor', [ref]$created) } catch { $mutex = New-Object System.Threading.Mutex($true, 'Local\MarsadOrdersMonitor', [ref]$created) }
if (-not $created) { exit 0 }

# ===== hang guard (Karim 11-16: the read from Apex hung 08:35-09:03 when the line to the Apex server dropped) =====
# A read from Apex that is still waiting after 2 minutes has its connection closed (the read fails and the next cycle
# connects again); and if the loop itself makes no progress for 10 minutes the monitor stops, and the watchdog task
# starts it again within 5 minutes. .NET timers, because a stuck read never returns to PowerShell.
if (-not ('MarsadGuard' -as [type])) { try {
  Add-Type -ReferencedAssemblies System.Data -TypeDefinition @'
using System; using System.IO; using System.Threading; using System.Data.SqlClient;
public static class MarsadGuard {
  public static Timer Arm(SqlConnection c, SqlCommand cmd, int ms) {
    return new Timer(delegate(object o) { try { cmd.Cancel(); } catch {} try { c.Close(); } catch {} }, null, ms, Timeout.Infinite);
  }
  static Timer beat; static string log;
  public static void Beat(string logFile, int ms) {
    log = logFile;
    if (beat == null) beat = new Timer(delegate(object o) {
      try { File.AppendAllText(log, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  hang guard: no progress - stopping (the watchdog starts it again)\r\n"); } catch {}
      Environment.Exit(3);
    }, null, ms, Timeout.Infinite);
    else beat.Change(ms, Timeout.Infinite);
  }
}
'@
} catch { L "hang guard not available: $($_.Exception.Message)" } }

# ===== keys saved by setup (encrypted for this Windows user) =====
function ReadSecret($file){
  if (-not (Test-Path $file)) { return $null }
  return ((Get-Content $file -Raw).Trim() | ConvertTo-SecureString)
}
function Plain($sec){ return [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)) }
$sqlSec = ReadSecret (Join-Path $here 'cred.dat')
$keySec = ReadSecret (Join-Path $here 'orders_key.dat')
if (-not $sqlSec) { L 'FATAL: cred.dat missing - run setup'; exit 1 }
$sqlSec.MakeReadOnly()
$sqlCred = New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $sqlSec)
$OrdersKey = $null; if ($keySec) { $OrdersKey = Plain $keySec }
if (-not $OrdersKey) { L 'warning: orders_key.dat missing - nothing will be sent to the server' }

# ===== DB (SELECT only) =====
$servers = @('196.218.94.154','192.168.1.15')
$script:conn = $null
# The server hears how the night copy went (Telegram alert when it stops; the 10 AM report shows it).
function Send-CopyStatus($body) {
  try {
    $drive = (Get-Item $here).PSDrive
    if ($drive -and $drive.Free) { $body.freeGb = [math]::Round($drive.Free / 1GB, 1) }
    $body.pcTime = (Get-Date).ToString('o')   # the server compares this PC's clock with its own (Karim 11-17)
    Invoke-RestMethod -Method Post -Uri "$ServerUrl/api/archive/status" -Headers @{ 'x-orders-token' = $OrdersKey } -Body ([Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Compress -Depth 4))) -ContentType 'application/json; charset=utf-8' -TimeoutSec 20 | Out-Null
  } catch { L "copy status: $($_.Exception.Message)" }
}
# Disk (Karim 09-11: «مساحة جهاز الكاشير مش مستحملة»). Every copy on this PC is gzip-compressed (JSON shrinks ~10x),
# the old uncompressed copies are compressed in place (checked before the original goes), and nothing is copied
# when the drive has less than $MinFreeGb left — the server then hears it and Telegram says so.
$MinFreeGb = 3
function FreeGb { try { $d = (Get-Item $here).PSDrive; return [math]::Round($d.Free / 1GB, 1) } catch { return $null } }
function Write-Gz([string]$path, [string]$text) {
  $tmp = $path + '.part'
  $fs = [IO.File]::Create($tmp)
  try { $gz = New-Object IO.Compression.GZipStream($fs, [IO.Compression.CompressionLevel]::Optimal)
    try { $b = (New-Object Text.UTF8Encoding($false)).GetBytes($text); $gz.Write($b, 0, $b.Length) } finally { $gz.Dispose() }
  } finally { $fs.Dispose() }
  Move-Item $tmp $path -Force
}
# One old file per call: compress, read the compressed copy back, and remove the original only if every byte matches in length.
function Compress-OldCopy {
  $f = Get-ChildItem (Join-Path $here 'backups') -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in '.json', '.jsonl' -and $_.Name -ne 'cursor.json' -and $_.LastWriteTime -lt (Get-Date).AddMinutes(-10) } | Sort-Object Length -Descending | Select-Object -First 1
  if (-not $f) { return $false }
  $gzPath = $f.FullName + '.gz'; $tmp = $gzPath + '.part'
  $in = [IO.File]::OpenRead($f.FullName); $out = [IO.File]::Create($tmp)
  try { $gz = New-Object IO.Compression.GZipStream($out, [IO.Compression.CompressionLevel]::Optimal); try { $in.CopyTo($gz) } finally { $gz.Dispose() } } finally { $in.Dispose(); $out.Dispose() }
  $chk = [IO.File]::OpenRead($tmp); $n = 0
  try { $gz = New-Object IO.Compression.GZipStream($chk, [IO.Compression.CompressionMode]::Decompress); $buf = New-Object byte[] 1048576
    try { while (($k = $gz.Read($buf, 0, $buf.Length)) -gt 0) { $n += $k } } finally { $gz.Dispose() } } finally { $chk.Dispose() }
  if ($n -ne $f.Length) { Remove-Item $tmp -Force; L "compress: check failed for $($f.Name) ($n of $($f.Length) bytes) - original kept"; return $false }
  Move-Item $tmp $gzPath -Force; $was = $f.Length; Remove-Item $f.FullName -Force
  L ("compress: " + $f.FullName.Substring($here.Length + 1) + " " + [math]::Round($was / 1MB, 1) + " MB -> " + [math]::Round((Get-Item $gzPath).Length / 1MB, 1) + " MB")
  return $true
}
function Write-DiskStatus {
  try {
    $lines = @((Get-Date -Format 'yyyy-MM-dd HH:mm') + '  المساحة الفاضية')
    foreach($d in (Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Used -or $_.Free })){ $lines += ('{0}:  فاضي {1} جيجا من {2} جيجا' -f $d.Name, [math]::Round($d.Free / 1GB, 1), [math]::Round(($d.Used + $d.Free) / 1GB, 1)) }
    $b = Join-Path $here 'backups'
    if (Test-Path $b) { $lines += ('النسخ الاحتياطية: ' + [math]::Round(((Get-ChildItem $b -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum) / 1MB, 1) + ' ميجا') }
    Set-Content (Join-Path $here 'disk.txt') ($lines -join "`r`n") -Encoding UTF8
  } catch {}
}

# When the server answers an error: what it said (its own JSON, or the hosting's page — e.g. «exceeded resource limits»)
# goes in the log, and the server's own last errors (/api/health/errors of the copy this PC reaches) into
# health_errors.txt, at most every 5 minutes. No keys or data are in either.
function Note-ServerError($err, [string]$what) {
  try {
    $body = ''
    $resp = $err.Exception.Response
    if ($resp) { $sr = New-Object IO.StreamReader($resp.GetResponseStream()); $body = $sr.ReadToEnd(); $sr.Dispose() }
    $body = ($body -replace '<[^>]+>', ' ' -replace '\s+', ' ').Trim()
    if ($body.Length -gt 300) { $body = $body.Substring(0, 300) }
    L "$what server said: $body"
  } catch {}
  if ($script:healthAt -and ((Get-Date) - $script:healthAt).TotalMinutes -lt 5) { return }
  $script:healthAt = Get-Date
  try {
    $h = Invoke-WebRequest -UseBasicParsing -Uri "$ServerUrl/api/health/errors" -Headers @{ 'x-orders-token' = $OrdersKey } -TimeoutSec 15
    Set-Content (Join-Path $here 'health_errors.txt') ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + "`r`n" + $h.Content) -Encoding UTF8
  } catch {}
}

function Connect-Db {
  foreach($s in $servers){
    try {
      $c = New-Object System.Data.SqlClient.SqlConnection("Server=$s;Database=Resturant;Application Name=MarsadOrders-RO;Connect Timeout=10", $sqlCred)
      $c.Open(); $script:conn = $c; L "connected to $s"; return $true
    } catch { L "connect $s failed: $($_.Exception.Message)" }
  }
  return $false
}
$deny = '\b(insert|update|delete|drop|alter|create|truncate|merge|exec|execute|grant|revoke|deny|backup|restore|dbcc|into)\b'
function Q([string]$q, $params){
  if ($q -notmatch '^\s*(select|with)\b' -or $q -match $deny) { throw 'blocked non-select query' }
  if ($script:conn -eq $null -or $script:conn.State -ne 'Open') { if (-not (Connect-Db)) { throw 'no db connection' } }
  $c = $script:conn.CreateCommand(); $c.CommandTimeout = 60
  $c.CommandText = 'SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; ' + $q
  if ($params) { foreach($k in $params.Keys){ [void]$c.Parameters.AddWithValue($k, $params[$k]) } }
  $da = New-Object System.Data.SqlClient.SqlDataAdapter($c); $dt = New-Object System.Data.DataTable
  $sqlTimer = [Diagnostics.Stopwatch]::StartNew()
  $guard = $null; if ('MarsadGuard' -as [type]) { $guard = [MarsadGuard]::Arm($script:conn, $c, 120000) }
  try { [void]$da.Fill($dt) }
  finally {
    if ($guard) { $guard.Dispose() }
    if ($script:conn.State -ne 'Open') { L "SQL read stopped after $([int]($sqlTimer.ElapsedMilliseconds / 1000)) s - connecting again next cycle"; try { $script:conn.Dispose() } catch {}; $script:conn = $null }
    $sqlTimer.Stop()
    if ($null -ne $script:cycleSqlMs) { $script:cycleSqlMs += $sqlTimer.ElapsedMilliseconds }
    if ($sqlTimer.ElapsedMilliseconds -ge 1000) {
      $sourceTable = 'unknown'
      if ($q -match '(?i)\bFROM\s+([A-Za-z0-9_\.\[\]]+)') { $sourceTable = $matches[1] }
      L "slow SQL read [$sourceTable]: $($sqlTimer.ElapsedMilliseconds) ms"
    }
  }
  return ,$dt
}

# ===== helpers =====
$inv = [Globalization.CultureInfo]::InvariantCulture
function S($v){ if ($v -is [DBNull] -or $v -eq $null) { return '' } return ("$v").Trim() }
function N($v){ if ($v -is [DBNull] -or $v -eq $null -or "$v".Trim() -eq '') { return 0 } return [double]$v }
function ParseT($t, [datetime]$day){
  $t = S $t
  if (-not $t) { return $null }
  $t = $t.Replace([string][char]0x0635,'AM').Replace([string][char]0x0645,'PM')
  $d = [datetime]::MinValue
  if (-not [datetime]::TryParseExact($t, 'hh:mm:ss tt', $inv, 'AllowWhiteSpaces', [ref]$d)) { return $null }
  $r = $day.Date.Add($d.TimeOfDay)
  if ($d.Hour -lt $DayStartHour) { $r = $r.AddDays(1) }
  return $r
}
# Karim 11-11: the customer's number as a short one-way key (the same as the server's phKey in perf.js), so calls and
# orders are linked without the number ever leaving this PC: the last 10 digits, SHA-256 of 'm1:' + them, first 12 hex.
$script:Sha = [System.Security.Cryptography.SHA256]::Create()
function PhKey([string]$raw){
  $d = [regex]::Replace([string]$raw, '\D', '')
  if ($d.StartsWith('0020')) { $d = $d.Substring(4) } elseif ($d.StartsWith('20') -and $d.Length -eq 12) { $d = $d.Substring(2) }
  if ($d.StartsWith('0')) { $d = $d.Substring(1) }
  if ($d.Length -lt 7) { return $null }
  if ($d.Length -gt 10) { $d = $d.Substring($d.Length - 10) }
  $h = $script:Sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes('m1:' + $d))
  return (($h | ForEach-Object { $_.ToString('x2') }) -join '').Substring(0, 12)
}
function Mins($a, $b){ if ($a -eq $null -or $b -eq $null) { return $null } return [math]::Round(($b - $a).TotalMinutes, 0) }
function IsoT($d){ if ($d -eq $null) { return $null } return ([DateTimeOffset][datetime]$d).ToString('yyyy-MM-ddTHH:mm:sszzz', $inv) }
function R2($v){ if ($v -eq $null) { return 0 } return [math]::Round([double]$v, 2) }
# Order amount as the customer pays it: after discount, with tax, service (delivery) and additions.
function AmtOf($r){ return (N $r.SubTotal) - (N $r.Discount) + (N $r.Tax) + (N $r.Service) + (N $r.Addition) }
function SnOf($v){ $t = S $v; if (-not $t) { return $null } if ($t -match '^\d+(\.0+)?$') { return [int64][double]$t } return $t }
# Read only fields present in the documented schema. CustNo is an Apex account ID, NOT a phone.
function FirstText($r, [string[]]$columns){
  foreach($cn in $columns){ if ($r.Table.Columns.Contains($cn)) { $v = S $r[$cn]; if ($v) { return $v } } }
  return ''
}
# Where a Hotline order was taken (Karim 11-16; 01-01): «واتساب» / «بيدج» written with the customer. Every name field is
# looked at, not only the first one with text: the tag can sit in the person's name while o_CustName has the customer's.
$script:WaWords = '(?i)وا?تس|واتز|whats'
$script:PageWords = '(?i)(?<!\p{L})(?:ال)?(?:بيدج|بيج|فيس)|page|facebook'
function SourceOf($r){
  $txt = @(); foreach($cn in @('o_CustName','o_PersonName','PersonName','NameTxt','NameTxt2','NameTxt3','o_Sign')){ $v = FirstText $r @($cn); if ($v) { $txt += $v } }
  $txt = $txt -join ' | '
  if ($txt -match $script:WaWords) { return 'whatsapp' }
  if ($txt -match $script:PageWords) { return 'page' }
  return ''
}
# One branch's orders by source: how many and their money (as the customer pays). waNotes: the word is only in the
# order's comment («ابعت اللوكيشن واتساب») — told apart, never counted.
function SourcesOf($orders){
  $hot = @($orders | Where-Object { $_.Kind -eq 'Hotline' })
  $wa = @($hot | Where-Object { $_.Src -eq 'whatsapp' }); $pg = @($hot | Where-Object { $_.Src -eq 'page' })
  return [ordered]@{ whatsapp = $wa.Count; page = $pg.Count; whatsappSales = SumOf $wa 'Amt'; pageSales = SumOf $pg 'Amt'
    waNotes = @($hot | Where-Object { -not $_.Src -and "$($_.Note)" -match $script:WaWords }).Count }
}
function CustomerOf($r){
  $address = @(); foreach($cn in @('o_Address','o_BuildingNo','o_FloorNo','o_FlatNo')){
    $v = FirstText $r @($cn); if ($v) { $address += $v }
  }
  return [ordered]@{
    accountNo = FirstText $r @('CustNo')
    name = FirstText $r @('o_CustName','o_PersonName','PersonName','NameTxt','NameTxt2','NameTxt3')
    phone = FirstText $r @('o_Phone')
    mobile = FirstText $r @('o_Mobile','MobileNo')
    address = (($address -join ' ').Trim())
    specialMark = FirstText $r @('o_Sign')
  }
}
# An order for a set time: the time written next to the customer's name. Karim 10-11 («نفس الكلام بالنسبه لمواعيد
# الاوردرات»): however staff write it — seen in 90 days of Apex orders: «الساعه 3 ونص», «س5», «س 4.30», «4.30س»,
# «يوصل6ونص», «استلام 3 ونص», «4 الا ربع», «12 الاتلت», «س7مساء», «2 ضهرا», «س4عصرا», «12باليل», «الاعه 4ونص»;
# and also «الساعه تسعه», «بعد ساعة», «بعد نص ساعه», «بكره 2», «الاربعاء الساعه 7».
# Customer fields are sent only with online orders for reconciliation; never put in alerts. Returns the appointment as a datetime, or $null.
$script:SchedNum = @{ 'واحده'=1; 'واحد'=1; 'اتنين'=2; 'اثنين'=2; 'تلاته'=3; 'ثلاثه'=3; 'تلات'=3; 'اربعه'=4; 'اربع'=4; 'خمسه'=5; 'خمس'=5; 'سته'=6; 'ست'=6;
  'سبعه'=7; 'سبع'=7; 'تمانيه'=8; 'ثمانيه'=8; 'تمنيه'=8; 'تسعه'=9; 'تسع'=9; 'عشره'=10; 'عشر'=10; 'حداشر'=11; 'احداشر'=11; 'اتناشر'=12; 'اثناشر'=12 }
$script:SchedNumP = (@($script:SchedNum.Keys) | Sort-Object { -$_.Length }) -join '|'
$script:SchedDay = @{ 'سبت'=6; 'احد'=0; 'حد'=0; 'اتنين'=1; 'اثنين'=1; 'تلاتاء'=2; 'ثلاثاء'=2; 'تلات'=2; 'ثلاث'=2; 'اربعاء'=3; 'اربع'=3; 'خميس'=4; 'جمعه'=5 }
function SchedText([string]$txt){
  $t = ' ' + $txt + ' '
  for($i=0; $i -lt 10; $i++){ $t = $t.Replace([string][char](0x0660 + $i), "$i").Replace([string][char](0x06F0 + $i), "$i") }
  $t = [regex]::Replace($t, '#\s*\d+', ' ')
  $t = [regex]::Replace($t, '\d{5,}', ' ')                                   # phone numbers
  $t = [regex]::Replace($t, '[ً-ْـ]', '')                     # tashkeel, tatweel
  $t = $t.Replace('أ', 'ا').Replace('إ', 'ا').Replace('آ', 'ا').Replace('ة', 'ه').Replace('ى', 'ي')
  $L = '(?<![ء-ي])'; $R = '(?![ء-ي])'
  $key = "(?:(?:ال|ل|الا)?ساعه|$L(?:الا|ل)?اعه|$L(?:ال)?(?:ميعاد|معاد|موعد)|$L(?:ال)?(?:يوصل|توصيل|استلام)|$L" + 'س(?=\s*\d))'
  # Numbers in words, next to a time word or before «ونص/وربع/الا/مساء…».
  $t = [regex]::Replace($t, "($key[\s.:/\\-]*)($script:SchedNumP)$R", { param($m) $m.Groups[1].Value + $script:SchedNum[$m.Groups[2].Value] })
  $t = [regex]::Replace($t, "$L($script:SchedNumP)(?=\s*(?:و\s*(?:نص|ربع|تلت|ثلث)|الا|مساء|مسا|بالليل|باليل|بليل|الصبح|صباحا|ضهرا|ظهرا|عصرا|العصر)$R)", { param($m) [string]$script:SchedNum[$m.Groups[1].Value] })
  # In a while: «بعد ساعة», «بعد نص ساعه», «بعد 40 دقيقه» → {R minutes}.
  $t = [regex]::Replace($t, 'بعد\s*(?:نص|نصف)\s*ساعه', ' {R30} ')
  $t = [regex]::Replace($t, 'بعد\s*ربع\s*ساعه', ' {R15} ')
  $t = [regex]::Replace($t, 'بعد\s*(?:تلت|ثلث)\s*ساعه', ' {R20} ')
  $t = [regex]::Replace($t, 'بعد\s*ساعتين\s*و\s*نص', ' {R150} ')
  $t = [regex]::Replace($t, 'بعد\s*ساعتين', ' {R120} ')
  $t = [regex]::Replace($t, 'بعد\s*ساعه\s*و\s*نص', ' {R90} ')
  $t = [regex]::Replace($t, 'بعد\s*ساعه\s*و\s*ربع', ' {R75} ')
  $t = [regex]::Replace($t, 'بعد\s*ساعه\s*الا\s*ربع', ' {R45} ')
  $t = [regex]::Replace($t, 'بعد\s*ساعه', ' {R60} ')
  $t = [regex]::Replace($t, 'بعد\s*(\d{1,2})\s*ساع', { param($m) ' {R' + (60 * [int]$m.Groups[1].Value) + '} ' })
  $t = [regex]::Replace($t, "بعد\s*(\d{1,3})\s*(?:دقيقه|دقايق|دقيقة|د)$R", { param($m) ' {R' + [int]$m.Groups[1].Value + '} ' })
  # Another day: «بكره», «الاربعاء» → {D days} / {W weekday}.
  $t = [regex]::Replace($t, "$L(?:بكره|بكرا|غدا)$R", ' {D1} ')
  $t = [regex]::Replace($t, "$L(?:يوم\s*)?ال(سبت|احد|حد|اتنين|اثنين|تلاتاء|ثلاثاء|تلات|ثلاث|اربعاء|اربع|خميس|جمعه)$R", { param($m) ' {W' + $script:SchedDay[$m.Groups[1].Value] + '} ' })
  # Halves and quarters: «3 ونص» → 3:30, «4 الا ربع» → 3:45.
  $t = [regex]::Replace($t, "(\d{1,2})\s*و\s*(?:نص|نصف)$R", '$1:30')
  $t = [regex]::Replace($t, "(\d{1,2})\s*و\s*ربع$R", '$1:15')
  $t = [regex]::Replace($t, "(\d{1,2})\s*و\s*(?:تلت|ثلث)$R", '$1:20')
  $t = [regex]::Replace($t, "(\d{1,2})\s*الا\s*(ربع|تلت|ثلث)$R", { param($m) $h = [int]$m.Groups[1].Value - 1; if ($h -le 0) { $h += 12 }; "${h}:" + $(if ($m.Groups[2].Value -eq 'ربع') { '45' } else { '40' }) })
  # Morning / evening words after the number → ص / م (noon: 10–11 ظهرا is morning).
  # «12 بالليل / 12 مساء» is midnight, «2 بالليل» after midnight.
  $t = [regex]::Replace($t, "(\d{1,2})((?:\s*[:.]\s*\d{2})?)\s*(?:(بعد\s*ال(?:ضهر|ظهر)|مساءا|مساء|مسا|عصرا|العصر|عصر|المغرب|مغرب|العشا|عشاء)|(ضهرا|ظهرا|الضهر|الظهر|ضهر|ظهر|ظ)|(صباحا|الصباح|صباح|الصبح|صبحا)|(بعد\s*(?:منتصف|نص)\s*الليل|بالليل|باليل|بليل|الليل|ليلا))$R", {
    param($m) $h = [int]$m.Groups[1].Value
    $ap = $(if ($m.Groups[6].Success) { $(if ($h -eq 12 -or $h -le 5) { 'ص' } else { 'م' }) } elseif ($m.Groups[3].Success) { $(if ($h -eq 12) { 'ص' } else { 'م' }) } elseif ($m.Groups[5].Success) { 'ص' } elseif ($h -eq 12) { 'ظ' } elseif ($h -ge 10 -and $h -le 11) { 'ص' } else { 'م' })
    $m.Groups[1].Value + $m.Groups[2].Value + ' ' + $ap + ' ' })
  # Time words → «@»; a «س» after the number too («4.30س», «ال3 سا»).
  $t = [regex]::Replace($t, $key, ' @ ')
  $t = [regex]::Replace($t, "(?<=\d)\s*سا?$R", ' @ ')
  return $t
}
function ScheduleOf([string]$txt, $entry){
  if (-not $txt -or $entry -eq $null) { return $null }
  try { $t = SchedText $txt } catch { return (ScheduleOfOld $txt $entry) }
  $ar = '(?![ء-ي])'
  $m = [regex]::Match($t, '(?<![\d])(\d{1,2})\s*[:.]\s*(\d{2})(?!\d)\s*(ص|م|ظ|am|pm)?' + $ar, 'IgnoreCase')
  # After «الساعه/س/يوصل» the number is the hour even when a word sticks to it («الساعه12و…»).
  if (-not $m.Success) { $m = [regex]::Match($t, '@[\s.:/\\\-@]*(\d{1,2})(?:\s*[:.]\s*(\d{2}))?(?!\d)(?:\s*(ص|م|ظ|am|pm)' + $ar + ')?', 'IgnoreCase') }
  if (-not $m.Success) { $m = [regex]::Match($t, '(?<![\d:.])(\d{1,2})(?:\s*[:.]\s*(\d{2}))?\s*@(?:\s*(ص|م|ظ|am|pm)' + $ar + ')?', 'IgnoreCase') }
  if (-not $m.Success) { $m = [regex]::Match($t, '(?<![\d:.])(\d{1,2})()\s*(ص|م|ظ|am|pm)' + $ar, 'IgnoreCase') }
  $days = $null; $dm = [regex]::Match($t, '\{D(\d)\}'); if ($dm.Success) { $days = [int]$dm.Groups[1].Value }
  $wm = [regex]::Match($t, '\{W(\d)\}'); if ($wm.Success -and $days -eq $null) { $days = ([int]$wm.Groups[1].Value - [int]$entry.DayOfWeek + 7) % 7 }
  if (-not $m.Success) {
    # «بعد ساعة» with no clock time: from when it was entered.
    $rm = [regex]::Match($t, '\{R(\d+)\}')
    if ($rm.Success -and [int]$rm.Groups[1].Value -le 600) { $script:SchedHit = 'بعد ' + $rm.Groups[1].Value + ' دقيقة'; return $entry.AddMinutes([int]$rm.Groups[1].Value) }
    return $null
  }
  $script:SchedHit = ($m.Value -replace '@', 'الساعة').Trim() + $(if ($days) { " (بعد $days يوم)" } else { '' })   # only digits and time words: never the name
  $h = [int]$m.Groups[1].Value; $mi = $(if ($m.Groups[2].Value) { [int]$m.Groups[2].Value } else { 0 }); $ap = $m.Groups[3].Value.ToLower()
  if ($h -gt 23 -or $mi -gt 59) { return $null }
  $hours = @($h)
  if ($ap -in @('ص','am')) { if ($h -gt 12) { return $null }; $hours = @($h % 12) }
  elseif ($ap -eq 'ظ') { if ($h -gt 12) { return $null }; $hours = @($(if ($h -eq 12) { 12; 0 } else { $h + 12 })) }   # «12 ضهرا» written after noon: midnight
  elseif ($ap -in @('م','pm')) { if ($h -gt 12) { return $null }; $hours = @($(if ($h -eq 12) { 0 } else { $h + 12 })) }   # «12 م» = midnight; noon is «12 ضهرا»
  elseif ($h -le 12) { $h0 = $h % 12; $hours = @($h0, ($h0 + 12)) }
  if ($days) {
    # Another day: the restaurant's hours decide «7» (evening) or «10» (morning).
    $hh = $hours[0]; if ($hours.Count -gt 1) { $hh = $(if ($h -ge 9 -and $h -le 11) { $h } elseif ($h -eq 12) { 12 } else { ($h % 12) + 12 }) }
    return $entry.Date.AddDays($days).AddHours($hh).AddMinutes($mi)
  }
  $best = $null
  foreach($d in @(0, 1)){ foreach($hh in $hours){
    $c = $entry.Date.AddDays($d).AddHours($hh).AddMinutes($mi)
    if ($c -ge $entry.AddMinutes(-10) -and ($best -eq $null -or $c -lt $best)) { $best = $c } } }
  if ($best -eq $null -or ($best - $entry).TotalHours -gt 18) { return $null }
  return $best
}
# Self-check on the cashier PC, once per version of this file: the wordings above → sched_selftest.txt, and the
# last 30 days of orders read the old way and the new way (times only, never names) → sched_compare.txt.
function Test-Schedule {
  try {
    $stampFile = Join-Path $here 'sched_selftest.txt'
    if ((Test-Path $stampFile) -and (Get-Item $stampFile).LastWriteTimeUtc -gt $selfStamp) { return }
    $e = [datetime]'2026-11-10 13:00'   # a Tuesday
    $cases = @(
      @('احمد/الساعه 3 ونص', '15:30'), @('منى.س5.', '17:00'), @('ياسر/ س4.30.', '16:30'), @('القاضي.\ 4.30س.', '16:30'),
      @('طفي// يوصل6ونص.', '18:30'), @('دهم / استلام 3 ونص.', '15:30'), @('سلوى.\س4 الا ربع.', '15:45'), @('محمد\12 الاتلت \\.', '23:40'),
      @('بدران.س7مساء.', '19:00'), @('مينا\\الساعه 2 ضهرا.', '14:00'), @('صلاح.س4عصرا.', '16:00'), @('عمر / الساعه 12باليل', '00:00+1'),
      @('احمد.الاعه 4ونص.', '16:30'), @('هدى الساعه تسعه', '21:00'), @('هدى الساعه تسعه ونص بالليل', '21:30'), @('رانيا بعد ساعة', '14:00'),
      @('رانيا بعد نص ساعه', '13:30'), @('منال بكره الساعه 2', '14:00+1'), @('محروس\\الساعه7 الاربعاء', '19:00+1'), @('ولاء.// الساعه 10:30', '22:30'),
      @('ندى / الساعه 12 ص.', '00:00+1'), @('منار / الساعه 1 ظهرا', '13:00'), @('منار / الساعه 12 ظهرا', '00:00+1'), @('منار / الساعه 12 ظهرا', '12:00', '11:00'), @('شركه\\الساعه12ونض', '00:00+1'), @('مصطفى 1ونص بعد نص الليل', '01:30+1'), @('سيد الساعه 12 م', '00:00+1'), @('سيد س 12 ظ', '00:00+1'), @('فرحات.س10صباح', '-'), @('عمر 2 بالليل', '02:00+1'), @('بسام.12.30مساء.', '00:30+1'), @('ميرفت//الساعه 12 ونص', '00:30+1'),
      @('صباح//اطلب//كاش#7690', '-'), @('الاء\اطلب\مدفوع#4555', '-'), @('عباس محمد', '-'), @('ست هدى', '-'), @('اللواء/صلاح المغربي/', '-'),
      @('الساعه ٥', '17:00'), @('عمرو\ فيزاالساعه 3.', '15:00'), @('رانيا \فيزا الساعه.4', '16:00'), @('/فيزا/س 11 ونص', '23:30'), @('ح/اطلبس 5.30.\مد', '17:30')
    )
    $out = @("فحص قراءة الميعاد — $((Get-Date).ToString('yyyy-MM-dd HH:mm')) (الأوردر متضرب الثلاثاء 13:00)"); $bad = 0
    foreach($c in $cases){
      $ce = $(if ($c.Count -gt 2) { [datetime]('2026-11-10 ' + $c[2]) } else { $e })
      $script:SchedHit = ''; $v = ScheduleOf $c[0] $ce
      $got = $(if ($v -eq $null) { '-' } else { $v.ToString('HH:mm') + $(if ($v.Date -gt $ce.Date) { '+' + ($v.Date - $ce.Date).Days } else { '' }) })
      $ok = $got -eq $c[1]; if (-not $ok) { $bad++ }
      $out += "$(if ($ok) { 'OK ' } else { 'XX ' }) متوقع $($c[1]) | طلع $got | «$($script:SchedHit)» | $($c[0])"
    }
    $out = @($out[0], "غلط: $bad من $($cases.Count)") + $out[1..($out.Count - 1)]
    # The last 30 days: what the old reading and the new one give, with when the order really left.
    $cmp = @(); $n = 0; $changed = 0
    $rows = Q "SELECT OrderDate, TimeIn, OrderTime, WaiterNo, ISNULL(o_CustName,'') AS N1 FROM Orders_M WITH (NOLOCK) WHERE OrderDate >= DATEADD(day, -30, GETDATE()) AND TransType = 'Delivery' AND (o_CustName LIKE N'%[0-9]%' OR o_CustName LIKE N'%ساع%')"
    foreach($r in $rows.Rows){
      $day = [datetime]$r.OrderDate; $en = ParseT $r.TimeIn $day; if ($en -eq $null) { continue }
      $txt = S $r.N1; $n++
      $script:SchedHit = ''; $a = ScheduleOfOld $txt $en; $ha = $script:SchedHit
      $script:SchedHit = ''; $b = ScheduleOf $txt $en; $hb = $script:SchedHit
      if ("$a" -eq "$b") { continue }
      $changed++
      $lo = ParseT $r.OrderTime $day
      $mask = [regex]::Replace((SchedText $txt), '[\u0621-\u064A]+', { param($w) if ($w.Value -match '^(?:ال|ل|الا|و|ب)?(?:ساعه|ساعتين|اعه|ميعاد|معاد|موعد|يوصل|توصيل|استلام|نص|نصف|ربع|تلت|ثلث|الا|مساء|مساءا|مسا|ليل|ليلا|ليل|ضهر|ظهر|ضهرا|ظهرا|عصر|عصرا|صباح|صباحا|صبح|صبحا|مغرب|عشا|عشاء|بكره|بكرا|غدا|بعد|دقيقه|دقايق|س|م|ص|ظ|سا)$' -or $script:SchedNum.ContainsKey($w.Value)) { $w.Value } else { '…' } })
      $cmp += "اتضرب $($en.ToString('MM-dd HH:mm')) | خرج $(if ($lo) { $lo.ToString('HH:mm') } else { '-' }) | قديم $(if ($a) { $a.ToString('HH:mm') } else { '-' }) «$ha» | جديد $(if ($b) { $b.ToString('MM-dd HH:mm') } else { '-' }) «$hb» | $($mask -replace '\s+', ' ')"
    }
    Set-Content (Join-Path $here 'sched_compare.txt') (@("آخر 30 يوم: $n أوردر فيهم أرقام، $changed اتغيرت قرايتهم") + $cmp) -Encoding UTF8
    Set-Content $stampFile $out -Encoding UTF8
  } catch { try { Set-Content (Join-Path $here 'sched_selftest.txt') ("فشل الفحص: " + $_.Exception.Message + " @ " + $_.InvocationInfo.ScriptLineNumber) -Encoding UTF8 } catch {} }
}
# The reading before 10-11, kept for the self-check's comparison.
function ScheduleOfOld([string]$txt, $entry){
  if (-not $txt -or $entry -eq $null) { return $null }
  $t = $txt; for($i=0; $i -lt 10; $i++){ $t = $t.Replace([string][char](0x0660 + $i), "$i").Replace([string][char](0x06F0 + $i), "$i") }
  $t = [regex]::Replace($t, '#\s*\d+', ' ')
  $ar = '(?![\u0621-\u064A])'
  $m = [regex]::Match($t, '(?<![\d])(\d{1,2})\s*[:.]\s*(\d{2})(?!\d)\s*(ص|م|am|pm)?' + $ar, 'IgnoreCase')
  if (-not $m.Success) { $m = [regex]::Match($t, '(?:الساعة|الساعه|ساعة|ساعه|الميعاد|ميعاد|معاد)\s*(\d{1,2})(?:\s*[:.]\s*(\d{2}))?\s*(ص|م|am|pm)?' + $ar, 'IgnoreCase') }
  if (-not $m.Success) { $m = [regex]::Match($t, '(?<![\d:.])(\d{1,2})()\s*(ص|م|am|pm)' + $ar, 'IgnoreCase') }
  if (-not $m.Success) { return $null }
  $script:SchedHit = $m.Value.Trim()   # only digits and ص/م/«الساعة»/«ميعاد»: never the name
  $h = [int]$m.Groups[1].Value; $mi = $(if ($m.Groups[2].Value) { [int]$m.Groups[2].Value } else { 0 }); $ap = $m.Groups[3].Value.ToLower()
  if ($h -gt 23 -or $mi -gt 59) { return $null }
  $hours = @($h)
  if ($ap -in @('ص','am')) { if ($h -gt 12) { return $null }; $hours = @($h % 12) }
  elseif ($ap -in @('م','pm')) { if ($h -gt 12) { return $null }; $h0 = $h % 12; $hours = @($h0 + 12) }
  elseif ($h -le 12) { $h0 = $h % 12; $hours = @($h0, ($h0 + 12)) }
  $best = $null
  foreach($d in @(0, 1)){ foreach($hh in $hours){
    $c = $entry.Date.AddDays($d).AddHours($hh).AddMinutes($mi)
    if ($c -ge $entry.AddMinutes(-10) -and ($best -eq $null -or $c -lt $best)) { $best = $c } } }
  if ($best -eq $null -or ($best - $entry).TotalHours -gt 18) { return $null }
  return $best
}
# The order's comment for the branch: long digit runs (phone numbers) are removed, kept short.
function CleanNote([string]$t){
  if (-not $t) { return '' }
  $t = [regex]::Replace($t, '\d[\d\s-]{6,}\d', '…').Trim()
  if ($t.Length -gt 150) { $t = $t.Substring(0, 150) + '…' }
  return $t
}
# The Talabat code the employee writes on Apex: «#8403» anywhere, or the bare number next to the customer's name
# («8403», sometimes cut to «843»). Only the digits leave this PC, never the name; phone numbers are skipped.
function TagOf($r){
  foreach($c in $r.Table.Columns){
    if ($c.DataType -ne [string] -or $c.ColumnName -match '(?i)phone|mobile|tel') { continue }
    $m = [regex]::Match((S $r[$c.ColumnName]), '#\s*(\d{3,12})'); if ($m.Success) { return $m.Groups[1].Value }
  }
  foreach($cn in @('o_CustName', 'o_PersonName', 'PersonName')){
    if (-not $r.Table.Columns.Contains($cn)) { continue }
    foreach($m in [regex]::Matches((S $r[$cn]), '(?<!\d)(\d{3,12})(?!\d)')){ if ($m.Value -notmatch '^0?1[0125]\d{8}$') { return $m.Value } }
  }
  return $null
}
# A comment worth sending: not only a #code or numbers.
function NoteWorth([string]$n){ return [bool]($n -and ([regex]::Replace($n, '#\s*\d+|[\d\s\p{P}…]', '')).Length -ge 3) }
# Our naming: anything without an online mark is a Hotline order.
# Karim 11-14: the website's orders go in on the ordinary menu with no online kind; the Marsad label in the customer's
# name («…/موقع/كاش/#31088») still says they are the website's.
$SiteLabel = '/موقع/(?:كاش|مدفوع|؟)'
function KindOf([string]$online, [string]$name = ''){
  if (-not $online -and $name -match $SiteLabel) { return 'الموقع' }
  if ($online -match '(?i)talabat|talbat') { return 'طلبات' }
  if ($online -match 'موقعنا') { return 'الموقع' }
  if ($online -match '(?i)waffarha') { return 'وفرها' }
  if ($online -match '(?i)elmenus') { return 'المنيوز' }
  if ($online) { return $online }
  return 'Hotline'
}
# A clock time the way people read it: 08:30 م
function Tm($d){ if ($d -eq $null) { return '' } return $d.ToString('hh:mm', [Globalization.CultureInfo]::InvariantCulture) + ' ' + $(if ($d.Hour -lt 12) { 'ص' } else { 'م' }) }
function KindAr($k){ if ($k -eq 'Hotline') { return 'هوتلاين' } return $k }
$KINDS = @('Hotline','طلبات','الموقع','وفرها','المنيوز')
function NewCounts(){ $h = [ordered]@{}; foreach($k in $KINDS){ $h[$k] = 0 }; return $h }
function Bump($h, $k){ if (-not $h.Contains($k)) { $h[$k] = 0 }; $h[$k]++ }
function AvgOf($items, $prop){ $a = @($items); if (-not $a.Count) { return $null } return R2 (($a | Measure-Object $prop -Average).Average) }
function SumOf($items, $prop){ $a = @($items); if (-not $a.Count) { return 0 } return R2 (($a | Measure-Object $prop -Sum).Sum) }

# ===== reference data =====
while (-not (Connect-Db)) { Start-Sleep 30 }
$script:Users = @{}; $script:Branches = @{}
function LoadRefs {
  $u = @{}; foreach($r in (Q 'SELECT UserNo, UserName FROM Users').Rows){ $u[[int](N $r.UserNo)] = S $r.UserName }
  $b = @{}; foreach($r in (Q 'SELECT BranchNo, BranchName FROM Branches').Rows){ $b[[int](N $r.BranchNo)] = S $r.BranchName }
  $script:Users = $u; $script:Branches = $b
  $rs = @{}
  try {
    foreach($t in (Q "SELECT c.TABLE_NAME, MAX(CASE WHEN c.DATA_TYPE IN ('varchar','nvarchar','char','nchar') AND c.COLUMN_NAME LIKE '%Name%' THEN c.COLUMN_NAME END) AS txt FROM INFORMATION_SCHEMA.COLUMNS c WHERE c.TABLE_NAME IN (SELECT TABLE_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE COLUMN_NAME = 'ReasonNo') AND c.TABLE_NAME NOT LIKE '%Order%' AND c.TABLE_NAME NOT LIKE '%Message%' AND c.TABLE_NAME NOT LIKE '%Compl%' GROUP BY c.TABLE_NAME HAVING COUNT(*) <= 6 ORDER BY CASE WHEN c.TABLE_NAME = 'Reasons' THEN 0 ELSE 1 END").Rows){
      if (-not (S $t.txt)) { continue }
      foreach($x in (Q "SELECT TOP 200 ReasonNo, [$(S $t.txt)] AS nm FROM [$(S $t.TABLE_NAME)]").Rows){ $k = [int](N $x.ReasonNo); if ($k -gt 0 -and -not $rs.ContainsKey($k) -and (S $x.nm)) { $rs[$k] = S $x.nm } }
      L "reasons: $(S $t.TABLE_NAME).$(S $t.txt) = $($rs.Count)"
    }
  } catch { L "reasons: $($_.Exception.Message)" }
  $script:Reasons = $rs
  # Delivery areas (the order's location number → its name), from whichever Apex table holds them.
  $ls = @{}
  # The areas in use now are in LocationServices (Location only has the old ones; Karim 01-11: Talabat orders in
  # Madinaty and Tagamoa showed no area). Its names first; the older table only adds numbers it lacks.
  try { foreach($x in (Q "SELECT LocationNo, RTRIM(LocationName) AS nm FROM LocationServices WITH (NOLOCK)").Rows){ $k = [int](N $x.LocationNo); if ($k -gt 0 -and -not $ls.ContainsKey($k) -and (S $x.nm)) { $ls[$k] = S $x.nm } }; L "locations: LocationServices = $($ls.Count)" } catch { L "locations (LocationServices): $($_.Exception.Message)" }
  $base = $ls.Count
  try {
    foreach($t in (Q "SELECT c.TABLE_NAME, MAX(CASE WHEN c.DATA_TYPE IN ('varchar','nvarchar','char','nchar') AND c.COLUMN_NAME LIKE '%Name%' THEN c.COLUMN_NAME END) AS txt FROM INFORMATION_SCHEMA.COLUMNS c WHERE c.TABLE_NAME IN (SELECT TABLE_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE COLUMN_NAME = 'LocationNo') AND c.TABLE_NAME NOT LIKE '%Order%' AND c.TABLE_NAME NOT LIKE '%Cust%' GROUP BY c.TABLE_NAME HAVING COUNT(*) <= 8 ORDER BY CASE WHEN c.TABLE_NAME LIKE 'Location%' THEN 0 ELSE 1 END").Rows){
      if (-not (S $t.txt)) { continue }
      foreach($x in (Q "SELECT TOP 2000 LocationNo, [$(S $t.txt)] AS nm FROM [$(S $t.TABLE_NAME)]").Rows){ $k = [int](N $x.LocationNo); if ($k -gt 0 -and -not $ls.ContainsKey($k) -and (S $x.nm)) { $ls[$k] = S $x.nm } }
      L "locations: $(S $t.TABLE_NAME).$(S $t.txt) = $($ls.Count)"
      if ($ls.Count -gt $base) { break }
    }
  } catch { L "locations: $($_.Exception.Message)" }
  $script:Locations = $ls
}
LoadRefs
if ($SerialCol -and $SerialCol -notmatch '^\w+$') { L "bad SerialCol '$SerialCol' - ignored"; $SerialCol = '' }
$script:SerialDel = $false
if ($SerialCol) { try { $script:SerialDel = [int](Q "SELECT COUNT(*) AS n FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = 'DOrders_M' AND COLUMN_NAME = @c" @{ '@c' = $SerialCol }).Rows[0].n -gt 0 } catch {} ; L "serial column: $SerialCol (cancels: $($script:SerialDel))" }
# ===== where Apex keeps order items (looked up once per start, read-only; only table and column names are written) =====
try {
  $cols = Q "SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME IN (SELECT TABLE_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE COLUMN_NAME IN ('OrderNo','ItemNo','ItemCode')) ORDER BY TABLE_NAME, ORDINAL_POSITION"
  $lines = @($cols.Rows | Group-Object TABLE_NAME | ForEach-Object { $_.Name + ': ' + (($_.Group | ForEach-Object { $_.COLUMN_NAME + '(' + $_.DATA_TYPE + ')' }) -join ', ') })
  Set-Content (Join-Path $here 'schema_log.txt') ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + "`r`n" + ($lines -join "`r`n")) -Encoding UTF8
} catch { L "schema scan: $($_.Exception.Message)" }
# ===== probe (once per start, read-only, no customer columns): are platform order numbers and item names in Apex? =====
try {
  $out = New-Object System.Collections.ArrayList
  $day0 = [datetime](Q 'SELECT MAX(OrderDate) AS d FROM Orders_M_Daily').Rows[0].d
  $pp = @{ '@d' = $day0 }
  $r = (Q "SELECT COUNT(*) AS n, SUM(CASE WHEN ISNULL(Otlob_OrderNo,'') <> '' THEN 1 ELSE 0 END) AS otlob, SUM(CASE WHEN ISNULL(OnlineOrderId,0) <> 0 THEN 1 ELSE 0 END) AS onl, SUM(CASE WHEN ISNULL(PrepareTime,'') <> '' THEN 1 ELSE 0 END) AS prep, SUM(CASE WHEN ISNULL(PickupTime,'') <> '' THEN 1 ELSE 0 END) AS pick, SUM(CASE WHEN ISNULL(ReceiveTime,'') <> '' THEN 1 ELSE 0 END) AS recv FROM Orders_M_Daily WHERE OrderDate = @d" $pp).Rows[0]
  [void]$out.Add("Orders_M_Daily $($day0.ToString('yyyy-MM-dd')): rows=$($r.n) Otlob_OrderNo=$($r.otlob) OnlineOrderId=$($r.onl) PrepareTime=$($r.prep) PickupTime=$($r.pick) ReceiveTime=$($r.recv)")
  foreach($x in (Q "SELECT TOP 8 OrderNo, OnlineType, Otlob_OrderNo, OnlineOrderId, ReceiveTime, PrepareTime, PickupTime, Pickup, Prepared, StateUser, Accepted FROM Orders_M_Daily WHERE OrderDate = @d AND ISNULL(OnlineType,'') <> '' ORDER BY OrderNo DESC" $pp).Rows){
    [void]$out.Add("  online: no=$($x.OrderNo) type=$(S $x.OnlineType) otlob=$(S $x.Otlob_OrderNo) onlineId=$(S $x.OnlineOrderId) recv=$(S $x.ReceiveTime) prep=$(S $x.PrepareTime) pick=$(S $x.PickupTime) pickup=$(S $x.Pickup) prepared=$(S $x.Prepared) stateUser=$(S $x.StateUser) accepted=$(S $x.Accepted)") }
  foreach($t in @('TalabatOrders_M','OnlineOrders_M')){
    $idc = if ($t -eq 'TalabatOrders_M') { 'TalabatOrderId' } else { 'OnlineOrderId' }
    $c = (Q "SELECT COUNT(*) AS n, MAX(OrderDate) AS last FROM $t").Rows[0]
    [void]$out.Add("${t}: rows=$($c.n) last=$(S $c.last)")
    foreach($x in (Q "SELECT TOP 5 OrderNo, OrderDate, $idc AS pid, DisplayId, StoreId, BranchNo, SubTotal FROM $t ORDER BY OrderDate DESC, OrderNo DESC").Rows){ [void]$out.Add("  $t no=$($x.OrderNo) date=$(S $x.OrderDate) id=$(S $x.pid) display=$(S $x.DisplayId) store=$(S $x.StoreId) branch=$($x.BranchNo) sub=$($x.SubTotal)") }
  }
  foreach($x in (Q "SELECT TOP 15 d.ItemNo, d.Qty, d.Price, d.Description, i.ItemName, i.Description AS IDesc, i.DisplayDescription, i.KeyDescription FROM Orders_D_daily d JOIN Orders_M_Daily m ON m.OrderNo = d.OrderNo LEFT JOIN Items i ON i.ItemNo = d.ItemNo WHERE m.OrderDate = @d AND ISNULL(m.OnlineType,'') <> '' ORDER BY d.OrderNo DESC" $pp).Rows){
    [void]$out.Add("  item: no=$(S $x.ItemNo) qty=$($x.Qty) price=$($x.Price) desc=$(S $x.Description) name=$(S $x.ItemName) idesc=$(S $x.IDesc) display=$(S $x.DisplayDescription) key=$(S $x.KeyDescription)") }
  # The menu as sold online yesterday (item names and prices, for the Talabat ↔ Apex item names).
  foreach($x in (Q "SELECT d.ItemNo, MAX(i.ItemName) AS name, COUNT(*) AS n, AVG(d.Price) AS price FROM Orders_D_daily d JOIN Orders_M_Daily m ON m.OrderNo = d.OrderNo LEFT JOIN Items i ON i.ItemNo = d.ItemNo WHERE m.OrderDate = @d AND ISNULL(m.OnlineType,'') <> '' GROUP BY d.ItemNo ORDER BY COUNT(*) DESC" $pp).Rows){
    [void]$out.Add("  menu: no=$(S $x.ItemNo) n=$($x.n) price=$([math]::Round([double]$x.price,2)) name=$(S $x.name)") }
  # The last 25 orders with their number columns and money columns (no customer columns), to find the serial the staff see
  # and to check that the amount = SubTotal - Discount + Tax + Service + Addition equals CashPayment + VisaPayment.
  [void]$out.Add('--- last 25 orders: OrderNo | ShiftSerial | TypeSerial | SNo | RecieveNo | SerialNo | BranchOrderNo | BranchShiftSerial | PosSerial | CallCenterNo | TaxInvoiceNo | Trans_Serial | OrderNo_Int | CheckNo | BranchNo | TimeIn | SubTotal | Tax | Service | Discount | Addition | CashPayment | VisaPayment || amount | cash+visa | diff')
  $nOk = 0; $nBad = 0
  foreach($x in (Q "SELECT TOP 25 OrderNo, ShiftSerial, TypeSerial, SNo, RecieveNo, SerialNo, BranchOrderNo, BranchShiftSerial, PosSerial, CallCenterNo, TaxInvoiceNo, Trans_Serial, OrderNo_Int, CheckNo, BranchNo, TimeIn, SubTotal, Tax, Service, Discount, Addition, CashPayment, VisaPayment FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderDate = @d ORDER BY OrderNo DESC" $pp).Rows){
    $amt = R2 (AmtOf $x); $paid = R2 ((N $x.CashPayment) + (N $x.VisaPayment)); $diff = R2 ($amt - $paid)
    if ([math]::Abs($diff) -lt 0.05) { $nOk++ } else { $nBad++ }
    $vals = foreach($cn in @('OrderNo','ShiftSerial','TypeSerial','SNo','RecieveNo','SerialNo','BranchOrderNo','BranchShiftSerial','PosSerial','CallCenterNo','TaxInvoiceNo','Trans_Serial','OrderNo_Int','CheckNo','BranchNo','TimeIn')) { S $x[$cn] }
    $money = foreach($cn in @('SubTotal','Tax','Service','Discount','Addition','CashPayment','VisaPayment')) { R2 (N $x[$cn]) }
    [void]$out.Add('  ' + (($vals + $money) -join ' | ') + " || $amt | $paid | $diff") }
  [void]$out.Add("--- amount = cash+visa: $nOk ok, $nBad different")
  # Talabat orders: where the Talabat code is written (only the numbers in each text column; names are never written).
  [void]$out.Add('--- talabat orders: no | sn | TimeIn | branch | sub | numbers per text column')
  $tq = Q "SELECT TOP 40 * FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderDate = @d AND (OnlineType LIKE '%talabat%' OR OnlineType LIKE '%talbat%' OR OnlineType LIKE N'%موقع%') ORDER BY CASE WHEN OnlineType LIKE N'%موقع%' THEN 0 ELSE 1 END, OrderNo DESC" $pp
  foreach($x in $tq.Rows){
    $nums = @(); foreach($c in $tq.Columns){ if ($c.DataType -ne [string] -or $c.ColumnName -match '(?i)phone|mobile|tel|address|flat|floor|building|sign') { continue }; $v = S $x[$c.ColumnName]; $ds = @([regex]::Matches($v, '\d{3,12}') | ForEach-Object { $_.Value } | Where-Object { $_ -notmatch '^0?1[0125]\d{8}$' }); if ($ds.Count) { $nums += ($c.ColumnName + '=' + ($ds -join ',')) } }
    [void]$out.Add("  $(S $x.OrderNo) | $(S $x.ShiftSerial) | $(S $x.TimeIn) | $(S $x.BranchNo) | $(S $x.SubTotal) | $(KindOf (S $x.OnlineType)) | " + ($nums -join ' ; ')) }
  Add-Content (Join-Path $here 'schema_log.txt') ("`r`n=== probe ===`r`n" + ($out -join "`r`n")) -Encoding UTF8
} catch { L "probe: $($_.Exception.Message)" }
# ===== probe 2 (once per start, read-only, numbers only, no customer columns): how Apex numbers and prints a call-center order =====
try {
  $o2 = New-Object System.Collections.ArrayList
  $d2 = [datetime](Q 'SELECT MAX(OrderDate) AS d FROM Orders_M_Daily').Rows[0].d
  $p2 = @{ '@d' = $d2 }
  [void]$o2.Add("day=$($d2.ToString('yyyy-MM-dd'))")
  [void]$o2.Add('--- Counter: num | OrderNo | PosSerial | SerialNo | ShiftOrderNo | OrderDate | ShiftNo | BranchNo | BranchOrderNo | DeliverySerial | OrderCounter')
  foreach($x in (Q 'SELECT num, OrderNo, PosSerial, SerialNo, ShiftOrderNo, OrderDate, ShiftNo, BranchNo, BranchOrderNo, DeliverySerial, OrderCounter FROM Counter WITH (NOLOCK) ORDER BY num').Rows){
    [void]$o2.Add('  ' + ((@('num','OrderNo','PosSerial','SerialNo','ShiftOrderNo','OrderDate','ShiftNo','BranchNo','BranchOrderNo','DeliverySerial','OrderCounter') | ForEach-Object { S $x[$_] }) -join ' | ')) }
  [void]$o2.Add('--- per POS: PosNo | orders | minPosSerial | maxPosSerial | branches | shifts | online')
  foreach($x in (Q "SELECT PosNo, COUNT(*) n, MIN(PosSerial) a, MAX(PosSerial) b, COUNT(DISTINCT BranchNo) br, COUNT(DISTINCT ShiftNo) sh, SUM(CASE WHEN ISNULL(OnlineType,'')<>'' THEN 1 ELSE 0 END) onl FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderDate=@d GROUP BY PosNo ORDER BY PosNo" $p2).Rows){
    [void]$o2.Add("  $(S $x.PosNo) | $($x.n) | $(S $x.a) | $(S $x.b) | $($x.br) | $($x.sh) | $($x.onl)") }
  [void]$o2.Add('--- BranchOrderNo per branch: BranchNo | orders | distinct | even | min | max | duplicated values | POSes')
  foreach($x in (Q "SELECT BranchNo, COUNT(*) n, COUNT(DISTINCT BranchOrderNo) dn, SUM(CASE WHEN CAST(BranchOrderNo AS bigint)%2=0 THEN 1 ELSE 0 END) ev, MIN(BranchOrderNo) a, MAX(BranchOrderNo) b, COUNT(DISTINCT PosNo) np FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderDate=@d GROUP BY BranchNo ORDER BY BranchNo" $p2).Rows){
    [void]$o2.Add("  $(S $x.BranchNo) | $($x.n) | $($x.dn) | $($x.ev) | $(S $x.a) | $(S $x.b) | $($x.n - $x.dn) | $($x.np)") }
  [void]$o2.Add('--- branch 1 sequence (BranchOrderNo:PosNo:ShiftSerial:TimeIn), oldest first, last 40')
  $seq = (Q "SELECT TOP 40 BranchOrderNo, PosNo, ShiftSerial, BranchShiftSerial, TimeIn FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderDate=@d AND BranchNo=1 ORDER BY BranchOrderNo DESC" $p2).Rows | ForEach-Object { "$(S $_.BranchOrderNo):$(S $_.PosNo):$(S $_.ShiftSerial):$(S $_.BranchShiftSerial):$(S $_.TimeIn)" }
  [void]$o2.Add('  ' + ((@($seq))[-1..-(@($seq).Count)] -join ' , '))
  [void]$o2.Add('--- TypeSerial: PayWay | orders | min | max | distinct')
  foreach($x in (Q "SELECT RTRIM(PayWay) pw, COUNT(*) n, MIN(TypeSerial) a, MAX(TypeSerial) b, COUNT(DISTINCT TypeSerial) dn FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderDate=@d GROUP BY RTRIM(PayWay)" $p2).Rows){ [void]$o2.Add("  $(S $x.pw) | $($x.n) | $(S $x.a) | $(S $x.b) | $($x.dn)") }
  [void]$o2.Add('--- printing (by PosNo): PosNo | has PrintedOrders row | Printed | Modified | OrderPrinted | orders')
  foreach($x in (Q "SELECT m.PosNo, CASE WHEN p.OrderNo IS NULL THEN 0 ELSE 1 END hp, ISNULL(p.Printed,-1) pr, ISNULL(p.Modified,-1) md, ISNULL(m.OrderPrinted,-1) op, COUNT(*) n FROM Orders_M_Daily m WITH (NOLOCK) LEFT JOIN PrintedOrders p WITH (NOLOCK) ON p.OrderNo=m.OrderNo WHERE m.OrderDate=@d GROUP BY m.PosNo, CASE WHEN p.OrderNo IS NULL THEN 0 ELSE 1 END, ISNULL(p.Printed,-1), ISNULL(p.Modified,-1), ISNULL(m.OrderPrinted,-1) ORDER BY 1,2" $p2).Rows){
    [void]$o2.Add("  $(S $x.PosNo) | $($x.hp) | $(S $x.pr) | $(S $x.md) | $(S $x.op) | $($x.n)") }
  [void]$o2.Add('--- detail flags (by PosNo): PosNo | Printed | PrintedSlip | SentBy | Finished | rows')
  foreach($x in (Q "SELECT m.PosNo, ISNULL(d.Printed,-1) pr, ISNULL(d.PrintedSlip,-1) ps, ISNULL(d.SentBy,-1) sb, ISNULL(d.Finished,-1) fi, COUNT(*) n FROM Orders_D_Daily d WITH (NOLOCK) JOIN Orders_M_Daily m WITH (NOLOCK) ON m.OrderNo=d.OrderNo WHERE m.OrderDate=@d GROUP BY m.PosNo, ISNULL(d.Printed,-1), ISNULL(d.PrintedSlip,-1), ISNULL(d.SentBy,-1), ISNULL(d.Finished,-1) ORDER BY 1" $p2).Rows){
    [void]$o2.Add("  $(S $x.PosNo) | $(S $x.pr) | $(S $x.ps) | $(S $x.sb) | $(S $x.fi) | $($x.n)") }
  [void]$o2.Add('--- PrintedOrders overall: rows for this day | min/max OrderNo')
  $po = (Q "SELECT COUNT(*) n, MIN(OrderNo) a, MAX(OrderNo) b FROM PrintedOrders WITH (NOLOCK) WHERE OrderDate=@d" $p2).Rows[0]
  [void]$o2.Add("  $($po.n) | $(S $po.a) | $(S $po.b)")
  [void]$o2.Add('--- triggers: table | trigger | disabled')
  foreach($x in (Q "SELECT OBJECT_NAME(parent_id) t, name, is_disabled FROM sys.triggers WHERE parent_class=1 ORDER BY 1").Rows){ [void]$o2.Add("  $(S $x.t) | $(S $x.name) | $(S $x.is_disabled)") }
  [void]$o2.Add('--- online customers: OnlineType | PayWay | orders | distinct CustNo | top CustNo (count)')
  foreach($x in (Q "SELECT OnlineType, RTRIM(PayWay) pw, COUNT(*) n, COUNT(DISTINCT CustNo) dc FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderDate=@d AND ISNULL(OnlineType,'')<>'' GROUP BY OnlineType, RTRIM(PayWay)" $p2).Rows){
    $top = (Q "SELECT TOP 3 CustNo, COUNT(*) n FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderDate=@d AND OnlineType=@t GROUP BY CustNo ORDER BY COUNT(*) DESC" @{ '@d'=$d2; '@t'=(S $x.OnlineType) }).Rows | ForEach-Object { "$(S $_.CustNo)($($_.n))" }
    [void]$o2.Add("  $(KindOf (S $x.OnlineType)) [$((S $x.OnlineType).Length)ch] | $(S $x.pw) | $($x.n) | $($x.dc) | $($top -join ' ')") }
  [void]$o2.Add('--- online add-ons: Modify rows | Components rows | sample Modify (ItemNo:TypeNo:Price:Qty)')
  $mc = (Q "SELECT COUNT(*) n FROM Orders_Modify_Daily x WITH (NOLOCK) JOIN Orders_M_Daily m WITH (NOLOCK) ON m.OrderNo=x.OrderNo WHERE m.OrderDate=@d AND ISNULL(m.OnlineType,'')<>''" $p2).Rows[0].n
  $cc = (Q "SELECT COUNT(*) n FROM Orders_Components_Daily x WITH (NOLOCK) JOIN Orders_M_Daily m WITH (NOLOCK) ON m.OrderNo=x.OrderNo WHERE m.OrderDate=@d AND ISNULL(m.OnlineType,'')<>''" $p2).Rows[0].n
  $ms = (Q "SELECT TOP 12 x.ItemNo, x.TypeNo, x.Price, x.Qty FROM Orders_Modify_Daily x WITH (NOLOCK) JOIN Orders_M_Daily m WITH (NOLOCK) ON m.OrderNo=x.OrderNo WHERE m.OrderDate=@d AND ISNULL(m.OnlineType,'')<>''" $p2).Rows | ForEach-Object { "$(S $_.ItemNo):$(S $_.TypeNo):$(S $_.Price):$(S $_.Qty)" }
  [void]$o2.Add("  $mc | $cc | $($ms -join ' ')")
  [void]$o2.Add('--- online detail fields: ItemDetailNo / Rank / ItemsCombo / Combo / Weight non-empty counts')
  $r2 = (Q "SELECT COUNT(*) n, SUM(CASE WHEN ISNULL(d.ItemDetailNo,'')<>'' THEN 1 ELSE 0 END) idn, SUM(CASE WHEN ISNULL(d.Rank,'')<>'' THEN 1 ELSE 0 END) rk, SUM(CASE WHEN ISNULL(d.ItemsCombo,'')<>'' THEN 1 ELSE 0 END) ic, SUM(CASE WHEN ISNULL(d.Combo,'0')<>'0' THEN 1 ELSE 0 END) cb, SUM(CASE WHEN ISNULL(d.Weight,0)<>0 THEN 1 ELSE 0 END) wt FROM Orders_D_Daily d WITH (NOLOCK) JOIN Orders_M_Daily m WITH (NOLOCK) ON m.OrderNo=d.OrderNo WHERE m.OrderDate=@d AND ISNULL(m.OnlineType,'')<>''" $p2).Rows[0]
  [void]$o2.Add("  rows=$($r2.n) ItemDetailNo=$($r2.idn) Rank=$($r2.rk) ItemsCombo=$($r2.ic) Combo=$($r2.cb) Weight=$($r2.wt)")
  try { $bt = Q "SELECT * FROM Branches"; [void]$o2.Add('--- Branches columns: ' + (($bt.Columns | ForEach-Object { $_.ColumnName }) -join ','))
    foreach($x in $bt.Rows){ $nm = ($bt.Columns | Where-Object { $_.ColumnName -match '(?i)name' } | Select-Object -First 1); [void]$o2.Add("  $(S $x.BranchNo) | $(if($nm){S $x[$nm.ColumnName]})") } } catch { [void]$o2.Add('branches: ' + $_.Exception.Message) }
  [void]$o2.Add('--- write contract columns: table | column | type | nullable | identity | default')
  foreach($x in (Q "SELECT t.name AS tb, c.name AS cn, ty.name AS tp, c.is_nullable AS nl, c.is_identity AS idn, OBJECT_DEFINITION(c.default_object_id) AS df FROM sys.columns c JOIN sys.tables t ON t.object_id = c.object_id JOIN sys.types ty ON ty.user_type_id = c.user_type_id WHERE t.name IN ('Customers','Orders_M_Daily','Orders_D_Daily','Counter','PrintedOrders','Orders_Serials','Orders_Checks','OrderLog','Orders_M_Prints','Orders_D_Prints','CLedges','Orders_Modify_Daily','Orders_Components_Daily') ORDER BY t.name, c.column_id").Rows){
    [void]$o2.Add("  $(S $x.tb) | $(S $x.cn) | $(S $x.tp) | $(S $x.nl) | $(S $x.idn) | $(S $x.df)") }
  [void]$o2.Add('--- keys and indexes: table | index | unique | pk | columns')
  foreach($x in (Q "SELECT t.name AS tb, i.name AS ix, i.is_unique AS u, i.is_primary_key AS pk, STUFF((SELECT ',' + c.name FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id ORDER BY ic.key_ordinal FOR XML PATH('')),1,1,'') AS cols FROM sys.indexes i JOIN sys.tables t ON t.object_id = i.object_id WHERE i.index_id > 0 AND t.name IN ('Customers','Orders_M_Daily','Orders_D_Daily','Counter','PrintedOrders','Orders_Serials','Orders_Checks','Orders_M','CustomersPhones')").Rows){
    [void]$o2.Add("  $(S $x.tb) | $(S $x.ix) | $(S $x.u) | $(S $x.pk) | $(S $x.cols)") }
  [void]$o2.Add('--- customers numbering: max CustNo | customers | created today (by CustNo above yesterday max is unknown; count of CustNo used today not in yesterday)')
  $cs = (Q "SELECT MAX(CustNo) mx, COUNT(*) n FROM Customers WITH (NOLOCK)").Rows[0]
  [void]$o2.Add("  $(S $cs.mx) | $($cs.n)")
  [void]$o2.Add('--- online orders CustNo vs max: CustNo values of the last 10 Talabat orders by check (numbers only)')
  $cn = (Q "SELECT TOP 10 CustNo, CheckNo FROM Orders_M_Daily WITH (NOLOCK) WHERE ISNULL(OnlineType,'') <> '' ORDER BY CheckNo DESC").Rows | ForEach-Object { "$(S $_.CustNo)@$(S $_.CheckNo)" }
  [void]$o2.Add('  ' + ($cn -join ' '))
  [void]$o2.Add('--- online line prices vs price lists: OnlineType | PayWay | lines | =Items.DeliveryPrice | =Items.Tableprice | =Items.OnlinePrice | =ItemsBranches.Price | =ItemsBranches.OnPrice | =ItemsOnlineTypes.Price')
  foreach($x in (Q "SELECT m.OnlineType AS ot, RTRIM(m.PayWay) AS pw, COUNT(*) AS n, SUM(CASE WHEN ABS(d.Price - i.DeliveryPrice) < 0.01 THEN 1 ELSE 0 END) AS dp, SUM(CASE WHEN ABS(d.Price - i.Tableprice) < 0.01 THEN 1 ELSE 0 END) AS tp, SUM(CASE WHEN ABS(d.Price - i.OnlinePrice) < 0.01 THEN 1 ELSE 0 END) AS op, SUM(CASE WHEN ABS(d.Price - ib.Price) < 0.01 THEN 1 ELSE 0 END) AS bp, SUM(CASE WHEN ABS(d.Price - ib.OnPrice) < 0.01 THEN 1 ELSE 0 END) AS bo, SUM(CASE WHEN ABS(d.Price - it.p) < 0.01 OR ABS(d.Price - it.q) < 0.01 THEN 1 ELSE 0 END) AS it FROM Orders_D_Daily d WITH (NOLOCK) JOIN Orders_M_Daily m WITH (NOLOCK) ON m.OrderNo = d.OrderNo LEFT JOIN Items i WITH (NOLOCK) ON i.ItemNo = d.ItemNo LEFT JOIN (SELECT ItemNo, BranchNo, MIN(Price) AS Price, MIN(OnPrice) AS OnPrice FROM ItemsBranches WITH (NOLOCK) GROUP BY ItemNo, BranchNo) ib ON ib.ItemNo = d.ItemNo AND ib.BranchNo = m.BranchNo LEFT JOIN (SELECT ItemNo, BranchNo, MIN(Price) AS p, MAX(Price) AS q FROM ItemsOnlineTypes WITH (NOLOCK) GROUP BY ItemNo, BranchNo) it ON it.ItemNo = d.ItemNo AND it.BranchNo = m.BranchNo WHERE m.OrderDate = @d GROUP BY m.OnlineType, RTRIM(m.PayWay)" $p2).Rows){
    [void]$o2.Add("  $(KindOf (S $x.ot)) [$((S $x.ot).Length)] | $(S $x.pw) | $($x.n) | $($x.dp) | $($x.tp) | $($x.op) | $($x.bp) | $($x.bo) | $($x.it)") }
  foreach($x in (Q "SELECT OnlineTypeNo AS t, COUNT(*) AS n, COUNT(DISTINCT BranchNo) AS b FROM ItemsOnlineTypes WITH (NOLOCK) GROUP BY OnlineTypeNo").Rows){ [void]$o2.Add("  ItemsOnlineTypes type=$(S $x.t) rows=$($x.n) branches=$($x.b)") }
  [void]$o2.Add('--- OnlineType values (exact text, these are labels not customer data) | orders')
  foreach($x in (Q "SELECT OnlineType AS ot, COUNT(*) AS n FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderDate = @d GROUP BY OnlineType" $p2).Rows){ [void]$o2.Add("  [$(S $x.ot)] | $($x.n)") }
  [void]$o2.Add('--- online header shape (Talabat cash, newest 5): TransType | Otlob | DiscountType | Discount | TaxRatio | ServiceRatio | Service | Addition | CashPayment | CustPayment | UserNo | HallNo | TakeAwayLoc | Closed | State | Payed | o_Sign length | o_CustName length | PersonName length | o_PersonName length')
  foreach($x in (Q "SELECT TOP 5 TransType, Otlob, DiscountType, Discount, TaxRatio, ServiceRatio, Service, Addition, CashPayment, CustPayment, UserNo, HallNo, TakeAwayLoc, Closed, State, Payed, LEN(o_Sign) AS ls, LEN(o_CustName) AS lc, LEN(PersonName) AS lp, LEN(o_PersonName) AS lo FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderDate = @d AND ISNULL(OnlineType,'') <> '' AND RTRIM(PayWay) = 'Cash' ORDER BY CheckNo DESC" $p2).Rows){
    [void]$o2.Add('  ' + ((@('TransType','Otlob','DiscountType','Discount','TaxRatio','ServiceRatio','Service','Addition','CashPayment','CustPayment','UserNo','HallNo','TakeAwayLoc','Closed','State','Payed','ls','lc','lp','lo') | ForEach-Object { S $x[$_] }) -join ' | ')) }
  [void]$o2.Add('--- online detail sample: ItemNo | SerialNo | Qty | Price | Description | Combo | ItemDetailNo | Rank | ItemsCombo | ItemDiscount | OpenDesc | TimeVal | ItemTax | ItemService | Weight | ItemsNo || Items.VariantWeight | Items.IWeight | Items.PiecesNo | Items.ItemName')
  foreach($x in (Q "SELECT TOP 12 d.ItemNo, d.SerialNo, d.Qty, d.Price, d.Description, d.Combo, d.ItemDetailNo, d.Rank, d.ItemsCombo, d.ItemDiscount, d.OpenDesc, d.TimeVal, d.ItemTax, d.ItemService, d.Weight, d.ItemsNo, i.VariantWeight, i.IWeight, i.PiecesNo, i.ItemName FROM Orders_D_Daily d WITH (NOLOCK) JOIN Orders_M_Daily m WITH (NOLOCK) ON m.OrderNo = d.OrderNo LEFT JOIN Items i WITH (NOLOCK) ON i.ItemNo = d.ItemNo WHERE m.OrderDate = @d AND ISNULL(m.OnlineType,'') <> '' ORDER BY m.CheckNo DESC, d.SerialNo" $p2).Rows){
    [void]$o2.Add('  ' + ((@('ItemNo','SerialNo','Qty','Price','Description','Combo','ItemDetailNo','Rank','ItemsCombo','ItemDiscount','OpenDesc','TimeVal','ItemTax','ItemService','Weight','ItemsNo') | ForEach-Object { S $x[$_] }) -join ' | ') + ' || ' + ((@('VariantWeight','IWeight','PiecesNo','ItemName') | ForEach-Object { S $x[$_] }) -join ' | ')) }
  # How the staff write an online order (names hidden: only known label words, # codes and amounts are kept; other words become ▢).
  $keep = '^(?:#?\d{1,6}|#|/|-|\+|:|\(|\)|%|اطلب|أطلب|اطلب/كاش|طلبات|كاش|نقدي|مدفوع|مدفوعه|مدفوعة|فيزا|خصم|الخصم|ممول|مموله|ممولة|من|على|عرض|كوبون|موقع|موقعنا|الموقع|طلب|توصيل|خدمة|ج|جنيه|cash|visa|paid|talabat|voucher|off|online|discount)$'
  $mask = { param($v) $v = [regex]::Replace([string]$v, '(?:\+?20|0)?1[0125]\d{8}', '[phone]'); (($v -split '\s+') | Where-Object { $_ } | ForEach-Object { $w = $_; if ($w -match $keep -or $w -eq '[phone]' -or $w -match '^#\d+$' -or $w -match '^\d+(?:\.\d+)?$') { $w } elseif ($w -match '^(اطلب|كاش|مدفوع|خصم|طلبات)[/#\d]*') { $w } else { '▢' } }) -join ' ' }
  [void]$o2.Add('--- how online orders are written (newest 30; names hidden): OnlineType | PayWay | o_CustName | PersonName | o_PersonName | o_Sign | Remarks | DiscountType | Discount | line discounts | Service | SubTotal | lines | service line')
  foreach($x in (Q "SELECT TOP 30 m.OnlineType, RTRIM(m.PayWay) AS pw, m.o_CustName, m.PersonName, m.o_PersonName, m.o_Sign, m.Remarks, m.DiscountType, m.Discount, m.Service, m.SubTotal, (SELECT SUM(ISNULL(d.ItemDiscount,0)) FROM Orders_D_Daily d WITH (NOLOCK) WHERE d.OrderNo = m.OrderNo) AS idisc, (SELECT COUNT(*) FROM Orders_D_Daily d WITH (NOLOCK) WHERE d.OrderNo = m.OrderNo) AS n, (SELECT COUNT(*) FROM Orders_D_Daily d WITH (NOLOCK) WHERE d.OrderNo = m.OrderNo AND RTRIM(d.ItemNo) = '0114006') AS svc FROM Orders_M_Daily m WITH (NOLOCK) WHERE m.OrderDate = @d AND ISNULL(m.OnlineType,'') <> '' ORDER BY m.CheckNo DESC" $p2).Rows){
    [void]$o2.Add("  $(S $x.OnlineType) | $(S $x.pw) | $(& $mask (S $x.o_CustName)) | $(& $mask (S $x.PersonName)) | $(& $mask (S $x.o_PersonName)) | $(& $mask (S $x.o_Sign)) | $(& $mask (S $x.Remarks)) | $(S $x.DiscountType) | $(S $x.Discount) | $(S $x.idisc) | $(S $x.Service) | $(S $x.SubTotal) | $($x.n) | $($x.svc)") }
  [void]$o2.Add('--- service line 0114006 in Talabat orders: orders | with the line')
  $sv = (Q "SELECT COUNT(DISTINCT m.OrderNo) AS n, COUNT(DISTINCT d.OrderNo) AS w FROM Orders_M_Daily m WITH (NOLOCK) LEFT JOIN Orders_D_Daily d WITH (NOLOCK) ON d.OrderNo = m.OrderNo AND RTRIM(d.ItemNo) = '0114006' WHERE m.OrderDate = @d AND m.OnlineType LIKE 'TALABAT%'" $p2).Rows[0]
  [void]$o2.Add("  $($sv.n) | $(S $sv.w)")
  [void]$o2.Add('--- service (delivery) by branch and location, online orders: BranchNo | o_LocationNo | Service values (count)')
  foreach($x in (Q "SELECT BranchNo AS b, ISNULL(o_LocationNo, -1) AS l, Service AS s, COUNT(*) AS n FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderDate = @d GROUP BY BranchNo, ISNULL(o_LocationNo, -1), Service ORDER BY 1, 2" $p2).Rows){ [void]$o2.Add("  $(S $x.b) | $(S $x.l) | $(S $x.s) | $($x.n)") }
  try { $lt = Q "SELECT TOP 5 * FROM Location WITH (NOLOCK)"; [void]$o2.Add('--- Location columns: ' + (($lt.Columns | ForEach-Object { $_.ColumnName }) -join ','))
    foreach($x in $lt.Rows){ [void]$o2.Add('  ' + (($lt.Columns | ForEach-Object { S $x[$_.ColumnName] }) -join ' | ')) } } catch { [void]$o2.Add('location: ' + $_.Exception.Message) }
  [void]$o2.Add('--- restaurant discount lines: which line carries ItemDiscount (online, newest 15 discounted orders): serial of discounted line / lines | discount | that line price x qty | top-priced line?')
  foreach($x in (Q "SELECT TOP 15 m.OrderNo, (SELECT COUNT(*) FROM Orders_D_Daily d WITH (NOLOCK) WHERE d.OrderNo = m.OrderNo) AS n, (SELECT TOP 1 CAST(d.SerialNo AS varchar(5)) + ':' + RTRIM(d.ItemNo) + ':' + CAST(d.ItemDiscount AS varchar(20)) + ':' + CAST(d.Price * d.Qty AS varchar(20)) FROM Orders_D_Daily d WITH (NOLOCK) WHERE d.OrderNo = m.OrderNo AND ISNULL(d.ItemDiscount,0) <> 0 ORDER BY d.ItemDiscount DESC) AS dl, (SELECT COUNT(*) FROM Orders_D_Daily d WITH (NOLOCK) WHERE d.OrderNo = m.OrderNo AND ISNULL(d.ItemDiscount,0) <> 0) AS dn, (SELECT TOP 1 CAST(d.SerialNo AS varchar(5)) FROM Orders_D_Daily d WITH (NOLOCK) WHERE d.OrderNo = m.OrderNo ORDER BY d.Price * d.Qty DESC) AS top1 FROM Orders_M_Daily m WITH (NOLOCK) WHERE m.OrderDate = @d AND ISNULL(m.OnlineType,'') <> '' AND ISNULL(m.Discount,0) <> 0 ORDER BY m.CheckNo DESC" $p2).Rows){
    [void]$o2.Add("  lines=$($x.n) discountedLines=$($x.dn) first=$(S $x.dl) topPricedSerial=$(S $x.top1)") }
  [void]$o2.Add('--- prepaid (Ledge) online orders and their CLedges rows (numbers only): OnlineType | CashPayment | VisaPayment | CustPayment | total | rows | CL.CustNo=order | PayType | TotalCash | Payments | Reminder | PosNo=order | UserNo=order | BranchNo=order | SNo | HourNo | PayTime | PayDate=OrderDate | Remarks length | ShiftNo')
  foreach($x in (Q "SELECT TOP 12 m.OnlineType, m.CashPayment, m.VisaPayment, m.CustPayment, (m.SubTotal - m.Discount + m.Tax + m.Service + m.Addition) AS tot, (SELECT COUNT(*) FROM CLedges c WITH (NOLOCK) WHERE c.OrderNo = m.OrderNo) AS n, c.CustNo AS ccust, m.CustNo AS mcust, c.PayType, c.TotalCash, c.Payments, c.Reminder, c.PosNo AS cpos, m.PosNo AS mpos, c.UserNo AS cuser, m.UserNo AS muser, c.BranchNo AS cb, m.BranchNo AS mb, c.SNo, c.HourNo, c.PayTime, c.PayDate, m.OrderDate, LEN(c.Remarks) AS lr, c.ShiftNo FROM Orders_M_Daily m WITH (NOLOCK) LEFT JOIN CLedges c WITH (NOLOCK) ON c.OrderNo = m.OrderNo WHERE m.OrderDate = @d AND RTRIM(m.PayWay) = 'Ledge' AND ISNULL(m.OnlineType,'') <> '' ORDER BY m.CheckNo DESC" $p2).Rows){
    [void]$o2.Add("  $(S $x.OnlineType) | $(S $x.CashPayment) | $(S $x.VisaPayment) | $(S $x.CustPayment) | $(S $x.tot) | $($x.n) | $((S $x.ccust) -eq (S $x.mcust)) | $(S $x.PayType) | $(S $x.TotalCash) | $(S $x.Payments) | $(S $x.Reminder) | $((S $x.cpos) -eq (S $x.mpos)) | $((S $x.cuser) -eq (S $x.muser)) | $((S $x.cb) -eq (S $x.mb)) | $(S $x.SNo) | $(S $x.HourNo) | $(S $x.PayTime) | $((S $x.PayDate) -eq (S $x.OrderDate)) | $(S $x.lr) | $(S $x.ShiftNo)") }
  [void]$o2.Add('--- prepaid order headers: DiscountType | TypeSerial in Cash/Ledge/Visa sequence | Closed | Payed | State')
  foreach($x in (Q "SELECT TOP 3 DiscountType, TypeSerial, Closed, Payed, State, Otlob FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderDate = @d AND RTRIM(PayWay) = 'Ledge' AND ISNULL(OnlineType,'') <> '' ORDER BY CheckNo DESC" $p2).Rows){ [void]$o2.Add("  $(S $x.DiscountType) | $(S $x.TypeSerial) | $(S $x.Closed) | $(S $x.Payed) | $(S $x.State) | $(S $x.Otlob)") }
  [void]$o2.Add('--- tables with customer phone columns: table | columns')
  foreach($x in (Q "SELECT t.name AS tb, STUFF((SELECT ',' + c2.name FROM sys.columns c2 WHERE c2.object_id = t.object_id AND (c2.name LIKE '%phone%' OR c2.name LIKE '%mobile%' OR c2.name LIKE '%tel%') FOR XML PATH('')),1,1,'') AS cols FROM sys.tables t WHERE t.name LIKE 'Cust%' OR t.name LIKE '%Phone%' OR t.name LIKE '%Address%'").Rows){
    [void]$o2.Add("  $(S $x.tb) | $(S $x.cols)") }
  Add-Content (Join-Path $here 'schema_log.txt') ("`r`n=== probe2 ===`r`n" + ($o2 -join "`r`n")) -Encoding UTF8
} catch { Add-Content (Join-Path $here 'schema_log.txt') ("`r`n=== probe2 (stopped: " + $_.Exception.Message + ") ===`r`n" + ($o2 -join "`r`n")) -Encoding UTF8 }

function UName($n){ $k=[int](N $n); if ($script:Users.ContainsKey($k)) { return $script:Users[$k] } if ($k -eq 0) { return '' } return "#$k" }
function BName($n){ $k=[int](N $n); if ($script:Branches.ContainsKey($k)) { return $script:Branches[$k] } return "فرع $k" }

# ===== alert state (survives restarts) =====
$stateFile = Join-Path $here 'alerted.txt'
$alerted = New-Object 'System.Collections.Generic.HashSet[string]'
$stateDay = ''
$script:firstCycle = -not (Test-Path $stateFile)
if (Test-Path $stateFile) {
  $lines = @(Get-Content $stateFile -Encoding UTF8)
  if ($lines.Count -gt 0) { $stateDay = $lines[0]; foreach($x in ($lines | Select-Object -Skip 1)){ [void]$alerted.Add($x) } }
}
$pending = New-Object System.Collections.ArrayList
$outboxFile = Join-Path $here 'alerts-outbox.json'
function ReadOutbox {
  if (-not (Test-Path $outboxFile)) { return @() }
  $wire = Get-Content $outboxFile -Raw -Encoding UTF8
  if ($wire.Trim() -eq '[]') { return @() }
  return @(ConvertFrom-Json $wire)
}
if (Test-Path $outboxFile) {
  # A corrupt or unreadable queue must stop startup, never silently discard unacknowledged alerts.
  # Karim 10-11 review: entries read back from the file are objects, not tables — `$entry['key']` on them was empty, so after a
  # restart every waiting alert was saved back as nulls (25 found) and never sent. Read each field by name; drop the empty ones.
  foreach ($entry in (ReadOutbox)) {
    if (-not $entry -or -not $entry.key -or -not $entry.day) { continue }
    $o = [ordered]@{}
    foreach ($field in @('day','key','kind','text','branch','sn','status')) { $o[$field] = $entry.$field }
    if ($entry.cancels) { $o['cancels'] = @($entry.cancels) }
    if ($entry.orders) { $o['orders'] = [int]$entry.orders }
    [void]$pending.Add($o)
  }
}
function SaveOutbox {
  $tmp = $outboxFile + '.tmp'
  Add-Type -AssemblyName System.Web.Extensions
  $serializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
  $serializer.MaxJsonLength = [int]::MaxValue
  $wire = New-Object 'System.Collections.Generic.List[object]'
  foreach ($entry in $pending) {
    if (-not $entry.key -or -not $entry.day) { continue }
    $item = New-Object 'System.Collections.Generic.Dictionary[string,object]'
    foreach ($field in @('day','key','kind','text','branch','sn','status')) {
      $value = $entry.$field
      if ($field -eq 'sn' -and $null -ne $value) { $value = [long]$value }
      elseif ($null -ne $value) { $value = [string]$value }
      $item.Add($field, $value)
    }
    # The closing report's cancellations and order count travel with it (kept across a restart).
    if ($entry.cancels) { $item.Add('cancels', (ConvertTo-JsonPlain -value @($entry.cancels))) }
    if ($entry.orders) { $item.Add('orders', [int]$entry.orders) }
    [void]$wire.Add($item)
  }
  $json = $serializer.Serialize($wire)
  [IO.File]::WriteAllText($tmp, $json, [Text.UTF8Encoding]::new($false))
  if (Test-Path $outboxFile) { [IO.File]::Replace($tmp, $outboxFile, [System.Management.Automation.Language.NullString]::Value) } else { [IO.File]::Move($tmp, $outboxFile) }
}
function Raise($key, $kind, $text, [bool]$silent, $branch, $sn, $status){
  if ($alerted.Contains($key)) { return }
  if (-not $silent -and -not @($pending | Where-Object { $_.key -eq $key -and $_.day -eq $script:stateDay }).Count) {
    [void]$pending.Add([ordered]@{ day = $script:stateDay; key = $key; kind = $kind; text = $text; branch = $branch; sn = $sn; status = $(if ($status) { $status } else { 'active' }) })
    # Persist before the legacy seen marker. A crash between writes reuses the same queue key.
  }
  if (-not $silent) { SaveOutbox }
  [void]$alerted.Add($key)
  Add-Content $stateFile $key -Encoding UTF8
}

$script:pushFails = 0
$script:pushAttempt = 0
$script:OfficerValues = @()
$script:ServerFollow = $false   # the server answers follow-ups (status changes, reminders) only once updated
function Measure-PayloadNode([object]$value,[string]$path,[int]$depth){
  if ($null -eq $value) { return }
  if ($value -is [string]) { $script:probeStrings++; $script:probeChars += $value.Length; if ($value.Length -gt $script:probeMax) { $script:probeMax = $value.Length; $script:probeMaxPath = $path }; return }
  if ($depth -ge 12) { return }
  $script:probeNodes++
  if ($script:probeNodes -gt 100000) { $script:probeCapped = $true; return }
  if ($value -is [System.Collections.IDictionary]) { foreach($key in $value.Keys){ Measure-PayloadNode $value[$key] ($path + '.' + [string]$key) ($depth + 1); if($script:probeCapped){return} }; return }
  if ($value -is [System.Collections.IEnumerable]) { $i=0; foreach($item in $value){ Measure-PayloadNode $item ($path + '[' + $i + ']') ($depth + 1); $i++; if($script:probeCapped){return} }; return }
  if ($value -is [pscustomobject]) { foreach($prop in $value.PSObject.Properties){ if($prop.MemberType -match 'Property|NoteProperty|AliasProperty|ScriptProperty'){ Measure-PayloadNode $prop.Value ($path + '.' + $prop.Name) ($depth + 1); if($script:probeCapped){return} } } }
}
function Probe-Payload($payload){
  $script:probeStrings=0; $script:probeChars=0L; $script:probeMax=0; $script:probeMaxPath=''; $script:probeNodes=0; $script:probeCapped=$false
  foreach($key in $payload.Keys){ Measure-PayloadNode $payload[$key] ([string]$key) 0; if($script:probeCapped){break} }
  L ("push shape (no values): sections={0}; nodes={1}; strings={2}; chars={3}; maxString={4} at {5}; capped={6}" -f $payload.Count,$script:probeNodes,$script:probeStrings,$script:probeChars,$script:probeMax,$script:probeMaxPath,$script:probeCapped)
  return (-not $script:probeCapped -and $script:probeChars -le 700000)
}function ConvertTo-JsonPlain([object]$value,[int]$depth=0){
  if ($null -eq $value -or $value -is [DBNull]) { return $null }
  if ($depth -gt 12) { throw 'payload nesting exceeded safe JSON depth' }
  if ($value -is [string]) { return $value }
  if ($value -is [datetime] -or $value -is [datetimeoffset]) { return ([DateTimeOffset][datetime]$value).ToString('yyyy-MM-ddTHH:mm:sszzz',$inv) }
  if ($value -is [System.Collections.IDictionary]) {
    $d=New-Object 'System.Collections.Generic.Dictionary[string,object]'
    foreach($key in $value.Keys){ $d.Add([string]$key,(ConvertTo-JsonPlain -value $value[$key] -depth ($depth + 1))) }
    return ,$d
  }
  if ($value -is [System.Collections.IEnumerable]) {
    $a=New-Object 'System.Collections.Generic.List[object]'
    foreach($item in $value){ [void]$a.Add((ConvertTo-JsonPlain -value $item -depth ($depth + 1))) }
    return ,$a
  }
  if ($value -is [pscustomobject]) {
    $d=New-Object 'System.Collections.Generic.Dictionary[string,object]'
    foreach($prop in $value.PSObject.Properties){ if($prop.MemberType -in @('Property','NoteProperty','AliasProperty','ScriptProperty')){ $d[[string]$prop.Name]=ConvertTo-JsonPlain -value $prop.Value -depth ($depth + 1) } }
    return ,$d
  }
  if ($value.GetType().IsPrimitive -or $value -is [decimal]) { return $value }
  return [string]$value
}function Push($payload){
  if (-not $OrdersKey) { return }
  $script:pushAttempt++
  $tracePush = ($script:pushAttempt -le 3 -or $script:pushFails -gt 0)
  $serializeTimer = [Diagnostics.Stopwatch]::StartNew()
  if (-not (Probe-Payload $payload)) { $script:pushFails++; L "push withheld by safety guard before serialization; outbox retained"; return }
  Add-Type -AssemblyName System.Web.Extensions
  $serializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
  $serializer.MaxJsonLength = [int]::MaxValue
  # Karim 11-16 «مش كل يوم ومع كل ضغط شغل»: by the afternoon the day's online orders with their item lines made every
  # push ~180 KB each minute, and the server failed under it at the rush. An order's items, customer and source
  # references go once; afterwards only when they change (the server keeps the ones it has). Everything again every 30
  # minutes and at a new day.
  $sendPayload = $payload; $sentNow = $null
  try {
    $full = ($script:sentDay -ne $payload.day -or -not $script:sentAt -or ((Get-Date) - $script:sentAt).TotalMinutes -ge 30 -or -not $script:sentRows)
    $sentNow = @{}
    $sendPayload = [ordered]@{}; foreach ($k in @($payload.Keys)) { $sendPayload[$k] = $payload[$k] }
    $same = [ordered]@{}
    foreach ($list in @('online', 'lateOut')) {
      if (-not $payload[$list]) { continue }
      $rows = New-Object System.Collections.ArrayList; $nos = New-Object System.Collections.ArrayList
      foreach ($o in @($payload[$list])) {
        $no = "$($o['no'])"
        $hRow = $serializer.Serialize((ConvertTo-JsonPlain -value $o)); $sentNow["$list|$no"] = $hRow
        # A server that keeps unchanged rows (answers «same»): only the number of an order that did not change.
        if (-not $full -and $script:serverSame -and $script:sentRows["$list|$no"] -eq $hRow) { [void]$nos.Add($o['no']); continue }
        if ($list -eq 'online') {
          $hIt = $serializer.Serialize((ConvertTo-JsonPlain -value @($o['items'], $o['customer'], $o['sourceRefs']))); $sentNow["it|$no"] = $hIt
          if (-not $full -and $script:sentRows["it|$no"] -eq $hIt) { $x = [ordered]@{}; foreach ($k in @($o.Keys)) { if ($k -notin @('items', 'customer', 'sourceRefs')) { $x[$k] = $o[$k] } }; [void]$rows.Add($x); continue }
        }
        [void]$rows.Add($o)
      }
      $sendPayload[$list] = @($rows); if ($nos.Count) { $same[$list] = @($nos) }
    }
    if ($same.Count) { $sendPayload['same'] = $same }
    # The Apex areas (read every 30 minutes) go when read again; the server keeps the last ones.
    if (-not $full -and $script:serverSame -and $script:locsAt -and $script:locsSentAt -eq $script:locsAt) { $sendPayload.Remove('locations') }
    if ($full) { $sentNow['__full'] = '1' }
  } catch { $sendPayload = $payload; $sentNow = $null; L "push slim: $($_.Exception.Message)" }
  $wire = ConvertTo-JsonPlain -value $sendPayload
  $json = $serializer.Serialize($wire)
  $bodyBytes = [Text.Encoding]::UTF8.GetBytes($json)
  if ($tracePush) { L "push payload ready: $($bodyBytes.Length) bytes; JSON $($serializeTimer.ElapsedMilliseconds) ms" }
  # Which part of the push weighs what (bytes per section), once at start and every 30 minutes, to keep it light.
  try {
    if (-not $script:sizesAt -or ((Get-Date) - $script:sizesAt).TotalMinutes -ge 30) {
      $script:sizesAt = Get-Date
      $parts = foreach ($k in @($sendPayload.Keys)) { "$k=" + [Text.Encoding]::UTF8.GetByteCount($serializer.Serialize((ConvertTo-JsonPlain -value $sendPayload[$k]))) }
      L ("push sizes: " + ($parts -join ' '))
    }
  } catch {}
  if ($bodyBytes.Length -gt 900000) { $script:pushFails++; L "push withheld after serialization safety limit: $($bodyBytes.Length) bytes; outbox retained"; return }
  try {
    try {
            $requestTimer = [Diagnostics.Stopwatch]::StartNew()
      $resp = Invoke-RestMethod -Method Post -Uri "$ServerUrl/api/orders/push" -Headers @{ 'x-orders-token' = $OrdersKey } -Body $bodyBytes -ContentType 'application/json; charset=utf-8' -TimeoutSec 20
      Mirror-Send '/api/orders/push' $bodyBytes
      if ($tracePush) { L "push response received: $($requestTimer.ElapsedMilliseconds) ms" }
    } catch {
      if ($tracePush -and $requestTimer) { L "push request failed after $($requestTimer.ElapsedMilliseconds) ms" }
      Note-ServerError $_ 'push'
      # Server error: try once more at once with a lighter day (online orders without their item lines), and say so in the log.
      if ("$($_.Exception.Message)" -notmatch '\(500\)' -or -not $payload.online) { throw }
      # 11-16: from what was about to go (the lighter push), not from the whole day — the whole day without items
      # was bigger (197 KB against 143 KB). The orders whose items are left out now go with them next time.
      $light = [ordered]@{}; foreach($k in $sendPayload.Keys){ $light[$k] = $sendPayload[$k] }
      $light['online'] = @($sendPayload['online'] | ForEach-Object { $x = [ordered]@{}; foreach($k in $_.Keys){ if ($k -ne 'items') { $x[$k] = $_[$k] } }
        if ($sentNow -and $_.Contains('items')) { $sentNow.Remove("it|$($_['no'])"); $sentNow.Remove("online|$($_['no'])") }; $x })
      $json2 = $serializer.Serialize((ConvertTo-JsonPlain -value $light))
      $resp = Invoke-RestMethod -Method Post -Uri "$ServerUrl/api/orders/push" -Headers @{ 'x-orders-token' = $OrdersKey } -Body ([Text.Encoding]::UTF8.GetBytes($json2)) -ContentType 'application/json; charset=utf-8' -TimeoutSec 20
      if (-not $script:lightLogged) { L "push ok only without online item lines (full $([Text.Encoding]::UTF8.GetByteCount($json)) bytes, light $([Text.Encoding]::UTF8.GetByteCount($json2)) bytes)"; $script:lightLogged = $true }
    }
    # Values the admin marked as officer (not sales) come back with every push.
    $script:ServerFollow = [bool]($resp -and $resp.follow)
    if ($resp -and $resp.officer) { $script:OfficerValues = @($resp.officer | ForEach-Object { "$_".Trim() }) }
    if (-not $resp.ok -or $resp.ignored) { throw 'Snapshot was not accepted; pending alerts retained' }
    # New server explicitly acknowledges persisted alerts. Older servers cannot retire this queue.
    foreach ($key in @($resp.acknowledgedAlerts)) {
      for ($i = $pending.Count - 1; $i -ge 0; $i--) { if ($pending[$i].day -eq $payload.day -and $pending[$i].key -eq $key) { $pending.RemoveAt($i) } }
    }
    SaveOutbox
    # What the server now has: next pushes leave those out.
    if ($sentNow) { if ($sentNow.ContainsKey('__full')) { $script:sentAt = Get-Date; $script:sentDay = $payload.day; $sentNow.Remove('__full') }; $script:sentRows = $sentNow } else { $script:sentRows = $null }
    $script:serverSame = [bool]($resp -and $resp.same)
    if ($resp -and $resp.missingSame) { $script:sentRows = $null; L "push: the server did not have $(@($resp.missingSame).Count) rows - everything again next time" }
    if ($sendPayload.Contains('locations')) { $script:locsSentAt = $script:locsAt }
    if ($script:pushFails -gt 0) { L "push ok again after $($script:pushFails) failures" }
    $script:pushFails = 0
  } catch {
    if ($tracePush -and $requestTimer) { L "push attempt ended after $($requestTimer.ElapsedMilliseconds) ms" }
    $script:pushFails++
    $body = ''; try { if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $body = $_.ErrorDetails.Message } } catch {}
    if (-not $body) { try { $rs = $_.Exception.Response.GetResponseStream(); $body = (New-Object IO.StreamReader($rs, [Text.Encoding]::UTF8)).ReadToEnd(); } catch {} }
    if ($body.Length -gt 300) { $body = $body.Substring(0, 300) }
    # Do not persist the customer payload in failed-push diagnostics.
    if ($script:pushFails -le 3 -or $script:pushFails % 40 -eq 0) { L "push failed ($($script:pushFails)): $($_.Exception.Message) $body" }
    # No size-based eviction: failed deliveries remain durable until acknowledged.
  }
}

# Finalization is after the operational day has ended (09:00 to 02:00 Cairo time).
# Never infer that a branch has finished just because there are temporarily zero open orders.
function EndOfDayReady([datetime]$day, [datetime]$now, [int]$openDelivery, $lastAction) {
  $earliest = $day.Date.AddDays(1).AddHours(2).AddMinutes(15)
  if ($now -lt $earliest -or $openDelivery -gt 0) { return $false }
  if ($lastAction -and $now -lt $lastAction.AddMinutes(15)) { return $false }
  return $true
}

# Attribution is intentionally conservative. Only a clearly documented restaurant cause
# is counted in its KPI. Customer/platform/external causes appear separately; a missing,
# contradictory or vague reason is marked for review rather than blamed on the branch.
# Apex's own cancel reasons (Reasons, group Void) — who each one is on (Karim 08-11: «مش بتقرا كل الأسباب»).
$CancelByCode = @{
  6 = 'external'; 185 = 'external'; 188 = 'external'                                     # طلب العميل، خارج نطاق التوصيل، عدم رد
  182 = 'restaurant'; 183 = 'restaurant'; 184 = 'restaurant'; 186 = 'restaurant'; 187 = 'restaurant'   # تأخير، جودة، صنف خاطئ، عدم توافر منتج، الفرع مشغول
  2 = 'restaurant'; 3 = 'restaurant'; 7 = 'restaurant'; 8 = 'restaurant'; 11 = 'restaurant'; 12 = 'restaurant'
  13 = 'restaurant'; 14 = 'restaurant'; 15 = 'restaurant'; 16 = 'restaurant'; 21 = 'restaurant'          # لعدم وجود صنف، تأخير وبارد
}
function CancelByText([string]$msg) {
  $external = $msg -match '(?i)طلب\s*العميل|العميل\s*(?:طلب\s*)?(?:ال)?[اإ]?لغ[اى]|[اإ]لغاء\s*من\s*العميل|العميل\s*غير\s*ر[اأ]يه|تغيير\s*ر[اأ]ي\s*العميل|رفض\s*العميل|العميل\s*رفض|العميل\s*(?:مش\s*بيرد|لا\s*يرد|مبيردش)|عدم\s*(?:ال)?رد|مبيردش|مغلق|عنوان\s*(?:العميل\s*)?(?:خط[أا]|غلط)|خارج\s*(?:نطاق|منطقة)\s*التوصيل|مكرر|customer\s*(?:request|cancel|changed|refused)|no\s*answer|out\s*of\s*(?:delivery\s*)?(?:area|zone)'
  $restaurant = $msg -match '(?i)ت[أا]خ(?:ي)?ر|اتأخر|اتاخر|متأخر|متاخر|بارد|جود[هة]|كوال?يتي|صنف\s*(?:خاطئ|غلط)|(?:اوردر|أوردر|الطلب)\s*(?:خاطئ|غلط)|غلط|ناقص|نفاد|(?:عدم|لعدم)\s*(?:تو[ا]?فر|وجود)|مش\s*متوفر|غير\s*متوفر|الفرع\s*مشغول|مشغول|خط[أا]\s*(?:المطعم|الفرع|المطبخ)|سي[ئء]|محروق|مش\s*مستوي|out\s*of\s*stock|busy|late|delay|quality|wrong'
  if ($external -and $restaurant) { return 'review' }
  if ($external) { return 'external' }
  if ($restaurant) { return 'restaurant' }
  return 'review'
}
# Apex's reason code decides; a note that clearly says the opposite sends it to review, never silently to the branch.
function CancelResponsibility([string]$reason, [string]$note, [int]$code = 0) {
  $byName = CancelByText $reason
  $base = $(if ($code -gt 0 -and $CancelByCode.ContainsKey($code)) { $CancelByCode[$code] } else { $byName })
  $n = (S $note).Trim()
  if (-not $n -or $n -eq $reason.Trim()) { return $base }
  $byNote = CancelByText $n
  if ($base -eq 'review') { return $byNote }
  if ($byNote -ne 'review' -and $byNote -ne $base) { return 'review' }
  return $base
}

# ===== one reading of Apex -> one summary =====
# Karim 10-11 («كل شويه هتقولي معاك حق؟»): every order the Marsad put on Apex that someone changed afterwards by hand —
# a discount, a removed or added item, a cancel, a price — is listed the same day with what changed and the total the
# writer had recorded, so each mistake is found by us, not by a complaint. Read only. Re-read every 5 minutes.
$script:fixesAt = [datetime]::MinValue; $script:fixes = @()
function Get-Fixes([datetime]$day, [datetime]$now) {
  if (($now - $script:fixesAt).TotalMinutes -lt 5) { return $script:fixes }
  $script:fixesAt = $now
  try {
    $sn = $(if ($SerialCol) { "o.[$SerialCol]" } else { 'NULL' })
    $rows = Q @"
SELECT d.OrderNo, d.SerialNo, d.ItemTime, RTRIM(ISNULL(d.Status,'')) AS st, RTRIM(ISNULL(d.Description,'')) AS ds, d.Qty, RTRIM(ISNULL(d.UserName,'')) AS un,
  $sn AS sn, CONVERT(nvarchar(120), o.o_CustName) AS nm, o.BranchNo, RTRIM(ISNULL(o.PayWay,'')) AS pw, o.SubTotal, o.Discount, o.Tax, o.Service, o.Addition
FROM OrderLog d WITH (NOLOCK) LEFT JOIN Orders_M_Daily o WITH (NOLOCK) ON o.OrderNo = d.OrderNo
WHERE d.OrderDate = @d AND d.UserName <> 'MARSAD'
  AND d.Status NOT LIKE 'Asign Order%' AND d.Status NOT LIKE 'Print Copy%' AND d.Status NOT LIKE 'Change Pilot%' AND RTRIM(d.Status) NOT IN ('Follow Order', 'Check Out')
  AND NOT (RTRIM(d.Status) = 'New Order' AND ISNULL(d.Qty, 0) = 0)
  AND EXISTS (SELECT 1 FROM OrderLog m WITH (NOLOCK) WHERE m.OrderNo = d.OrderNo AND m.UserName = 'MARSAD' AND m.Description LIKE 'MT:%')
ORDER BY d.OrderNo, d.SerialNo
"@ @{ '@d' = $day }
    # What the writer recorded (its own log next door): total and the Talabat order.
    $wrote = @{}
    $wl = Join-Path $here 'apex-writer\writer_log.txt'
    if (Test-Path $wl) {
      foreach ($line in (Get-Content $wl -Tail 4000 -Encoding UTF8)) {
        if ($line -match '"orderNo":(\d+)' ) { $no = $matches[1]; if ($line -match '"total":([\d.]+)') { $wrote[$no] = @{ total = [double]$matches[1]; gap = $(if ($line -match '"gap":([\d.]+)') { [double]$matches[1] } else { 0 }) } } }
      }
    }
    $by = [ordered]@{}
    foreach ($r in $rows.Rows) {
      $no = [string][int64](N $r.OrderNo)
      if (-not $by.Contains($no)) {
        $code = $(if ((S $r.nm) -match '#\s*(\d+)') { $matches[1] } else { '' })
        $by[$no] = [ordered]@{ no = $no; sn = SnOf $r.sn; code = $code; branch = BName $r.BranchNo; pay = S $r.pw; by = @(); what = @(); now = R2 (AmtOf $r); wrote = $(if ($wrote[$no]) { $wrote[$no].total } else { $null }); gap = $(if ($wrote[$no]) { $wrote[$no].gap } else { $null }) }
      }
      $x = $by[$no]; $st = S $r.st; $ds = S $r.ds
      $w = $(if ($st -like 'Make Discount*') { 'خصم ' + ($st -replace '^Make Discount\s*', '') } elseif ($st -like 'Void*') { 'شال صنف' + $(if ($ds) { ': ' + $ds } else { '' }) } elseif ($st -eq 'New Order') { 'زوّد صنف' + $(if ($ds) { ': ' + $ds } else { '' }) } else { $st + $(if ($ds) { ': ' + $ds } else { '' }) })
      $x.what += ((S $r.ItemTime) + ' ' + $w)
      if ($x.by -notcontains (S $r.un)) { $x.by += (S $r.un) }
    }
    $script:fixes = @($by.Values | ForEach-Object { [ordered]@{ no = $_.no; sn = $_.sn; code = $_.code; branch = $_.branch; pay = $_.pay; by = ($_.by -join '، '); what = @($_.what); now = $_.now; wrote = $_.wrote; gap = $_.gap } })
    $txt = @("تعديلات بإيد على أوردرات المرصد — $($day.ToString('yyyy-MM-dd')) (آخر قراءة $($now.ToString('HH:mm')))")
    foreach ($f in $script:fixes) { $txt += "رقم $($f.sn) #$($f.code) [$($f.branch) / $($f.pay)] بواسطة $($f.by): $(@($f.what) -join ' ، ') | المرصد سجّل $($f.wrote) والفرق اللي اتخصم $($f.gap) → دلوقتي $($f.now)" }
    Set-Content (Join-Path $here 'marsad_fixes.txt') $txt -Encoding UTF8
  } catch { L "fixes: $($_.Exception.Message)" }
  return $script:fixes
}

function Cycle {
  $now = [datetime](Q 'SELECT GETDATE() AS n').Rows[0].n
  $dayRow = (Q 'SELECT MAX(OrderDate) AS d FROM Orders_M_Daily').Rows[0].d
  if ($dayRow -is [DBNull]) { return $null }
  $day = [datetime]$dayRow
  $dayKey = $day.ToString('yyyy-MM-dd')
  if ($script:stateDay -ne $dayKey) {
    $alerted.Clear(); $script:stateDay = $dayKey
    Set-Content $stateFile $dayKey -Encoding UTF8
  }
  $p = @{ '@d' = $day }
  $selSn = $(if ($SerialCol) { ", [$SerialCol] AS SnX" } else { '' })
  $delSn = $(if ($SerialCol -and $script:SerialDel) { ", [$SerialCol] AS SnX" } else { '' })
  $orders = Q @"
SELECT OrderNo, BranchNo, PosNo, UserNo, TransType, PayWay, OnlineType, TimeIn, SendDate, OrderTime, ReturnTime,
       WaiterNo, SubTotal, Discount, Tax, Service, Addition$selSn,
       o_LocationNo, Remarks,
       ISNULL(o_CustName,'') AS NameTxt, ISNULL(o_PersonName,'') AS NameTxt2, ISNULL(PersonName,'') AS NameTxt3, CustNo, o_Phone, o_Address, o_BuildingNo, o_FloorNo, o_FlatNo, o_Sign
FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderDate = @d
"@ $p
  $dels = Q @"
SELECT OrderNo, BranchNo, UserNo, DelUserNo, WaiterNo, TransType, OnlineType, TimeIn, OrderTime, DeleteTime, SubTotal, Discount, Tax, Service, Addition, Remarks, ReasonNo, o_LocationNo, CustNo, o_Phone, o_CustName, o_PersonName, o_Address, o_BuildingNo, o_FloorNo, o_FlatNo, o_Sign$delSn
FROM DOrders_M WITH (NOLOCK) WHERE OrderDate = @d
"@ $p

  $list = New-Object System.Collections.ArrayList
  $schedCheck = New-Object System.Collections.ArrayList
  $salesRefs = @{}
  foreach($r in $orders.Rows){
    $entry = $null
    if (-not ($r.SendDate -is [DBNull])) { $entry = [datetime]$r.SendDate } else { $entry = ParseT $r.TimeIn $day }
    $waiter = [int](N $r.WaiterNo)
    $outT = $null; if ($waiter -gt 0) { $outT = ParseT $r.OrderTime $day }
    $online = S $r.OnlineType
    $o = [pscustomobject]@{
      No = [int64](N $r.OrderNo); Branch = [int](N $r.BranchNo); User = [int](N $r.UserNo); Trans = S $r.TransType; Pay = S $r.PayWay
      Online = $online; Kind = KindOf $online (S $r.NameTxt); Entry = $entry; Out = $outT; Waiter = $waiter; Sub = N $r.SubTotal; Disc = N $r.Discount; Amt = AmtOf $r
      Phone = ((S $r.o_Phone) -replace '\D', '')
      Sn = $(if ($selSn) { SnOf $r.SnX } else { $null })
      WaitMin = $null; Open = $false; Sched = $null; Over = $null
      Loc = $(if ($script:Locations) { $script:Locations[[int](N $r.o_LocationNo)] } else { $null })
      Customer = CustomerOf $r; Src = SourceOf $r
      Note = (CleanNote (S $r.Remarks))
    }
    if ($o.Kind -eq 'Hotline' -and $entry) {
      # Only explicit customer-name tags; bare numbers and phone numbers are not platform identifiers.
      $refs = @([regex]::Matches(((S $r.NameTxt) + ' ' + (S $r.NameTxt2) + ' ' + (S $r.NameTxt3)), '#\s*([0-9]{3,12})(?![0-9])') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique)
      if ($refs.Count -eq 1) { $salesRefs[$o.No] = $refs[0] }
    }
    $o | Add-Member -NotePropertyName Disp -NotePropertyValue $(if ($o.Sn -ne $null) { $o.Sn } else { $o.No })
    $o.WaitMin = $(if ($o.Out) { Mins $o.Entry $o.Out } else { Mins $o.Entry $now })
    $o.Open = ($o.Trans -eq 'Delivery' -and -not $o.Out)
    # Karim 12-29: a branch pickup («استلام فرع ...» area or pilot), loaded or not, is never late and is in no delay number.
    $o | Add-Member -NotePropertyName Pickup -NotePropertyValue ([bool](($o.Loc -and $o.Loc -match 'استلام') -or ($o.Waiter -and (UName $o.Waiter) -match '^\s*استلام')))
    # The set time, from the name fields one by one (which field and the matched bit are kept for the check file).
    foreach($f in @(@('o_CustName', $r.NameTxt), @('o_PersonName', $r.NameTxt2), @('PersonName', $r.NameTxt3))){
      $script:SchedHit = ''; $sv = ScheduleOf (S $f[1]) $entry
      if ($sv) { $o.Sched = $sv; [void]$schedCheck.Add("$($o.No) | رقم $($o.Sn) | اتضرب $($entry.ToString('HH:mm')) | الميعاد $($sv.ToString('yyyy-MM-dd HH:mm')) | الخانة $($f[0]) | اللي اتقرا: «$($script:SchedHit)»"); break }
    }
    # Lateness: 30 minutes from entry; an order for a set time is late when it has not left 30 minutes before its time.
    # Over = minutes on that clock (late at 30, very late at 45), so both kinds follow the same limits.
    if ($o.Entry -and -not $o.Pickup) {
      $due = $o.Entry.AddMinutes($LateMinutes)
      if ($o.Sched -and $o.Sched.AddMinutes(-30) -gt $due) { $due = $o.Sched.AddMinutes(-30) }
      $o.Over = Mins ($due.AddMinutes(-$LateMinutes)) $(if ($o.Out) { $o.Out } else { $now })
    }
    [void]$list.Add($o)
  }
  # Orders read as having a set time: written for checking on this PC only (no names), when the list changes.
  try { $sc = ($schedCheck -join "`r`n"); if ($sc -ne $script:lastSchedCheck) { Set-Content (Join-Path $here 'sched_check.txt') ("الأوردرات اللي اتقرالها ميعاد — " + $now.ToString('yyyy-MM-dd HH:mm') + "`r`n" + $sc) -Encoding UTF8; $script:lastSchedCheck = $sc } } catch {}
  # Officer orders (staff / officer meals) are not sales: kept aside, out of every total.
  foreach($o in $list){ $o | Add-Member -NotePropertyName Officer -NotePropertyValue (((' ' + $o.Pay + ' ' + $o.Trans + ' ' + $o.Online + ' ') -match '(?i)officer|اوفيسر|أوفيسر|افيسر|ضباط') -or ($script:OfficerValues -contains $o.Pay) -or ($script:OfficerValues -contains $o.Trans) -or ($script:OfficerValues -contains $o.Online)) }
  $officer = @($list | Where-Object { $_.Officer })
  $list = [System.Collections.ArrayList]@($list | Where-Object { -not $_.Officer })
  # Cancellations count only after the order was given to a pilot.
  $cancels = New-Object System.Collections.ArrayList
  foreach($r in $dels.Rows){
    if ((N $r.WaiterNo) -le 0) { continue }
    [void]$cancels.Add([pscustomobject]@{
      No = [int64](N $r.OrderNo); Branch = [int](N $r.BranchNo); User = [int](N $r.UserNo); Del = [int](N $r.DelUserNo); Pilot = [int](N $r.WaiterNo)
      Kind = KindOf (S $r.OnlineType) (S $r.o_CustName); Entry = ParseT $r.TimeIn $day; Out = ParseT $r.OrderTime $day; DelT = ParseT $r.DeleteTime $day; Sched = $null; RateEligible = $false; LateForRate = $false
      Sub = N $r.SubTotal; Amt = AmtOf $r; Sn = $(if ($delSn) { SnOf $r.SnX } else { $null }); Loc = $(if ($script:Locations) { $script:Locations[[int](N $r.o_LocationNo)] } else { $null }); Customer = CustomerOf $r; Why = S $r.Remarks; ReasonNo = [int](N $r.ReasonNo) })
    $c = $cancels[$cancels.Count - 1]
    $c | Add-Member -NotePropertyName Disp -NotePropertyValue $(if ($c.Sn -ne $null) { $c.Sn } else { $c.No })
    # Cancellation delay uses the pilot loading/exit timestamp (OrderTime), NEVER DeleteTime.
    # WaiterNo > 0 is required above. Missing/impossible timestamps are excluded from the rate, not guessed.
    $c | Add-Member -NotePropertyName Pickup -NotePropertyValue ([bool](($c.Loc -and $c.Loc -match 'استلام') -or ((UName $c.Pilot) -match '^\s*استلام')))
    if (-not $c.Pickup -and $c.Entry -and $c.Out -and $c.Out -ge $c.Entry) {
      foreach($nameField in @((S $r.o_CustName), (S $r.o_PersonName))){
        $scheduled = ScheduleOf $nameField $c.Entry
        if ($scheduled) { $c.Sched = $scheduled; break }
      }
      $due = $c.Entry.AddMinutes($LateMinutes)
      if ($c.Sched -and $c.Sched.AddMinutes(-30) -gt $due) { $due = $c.Sched.AddMinutes(-30) }
      $c.RateEligible = $true
      $c.LateForRate = ($c.Out -ge $due)
    }
  }

  $script:cancelledByNote = New-Object System.Collections.ArrayList
  if (-not $script:cxSeen) { $script:cxSeen = @{} }
  $script:cxNotes = New-Object System.Collections.ArrayList
  # ---- comments on the items (e.g. «بدون بصل»), per order ----
  $itemNotes = @{}
  try {
    foreach($x in (Q "SELECT d.OrderNo, d.Qty, i.ItemName, d.Description, d.OpenDesc FROM Orders_D_daily d WITH (NOLOCK) JOIN Orders_M_Daily m WITH (NOLOCK) ON m.OrderNo = d.OrderNo LEFT JOIN Items i ON i.ItemNo = d.ItemNo WHERE m.OrderDate = @d AND (ISNULL(d.OpenDesc,'') <> '' OR ISNULL(d.Description,'') <> '')" $p).Rows){
      $nm = S $x.ItemName; $parts = @()
      foreach($v in @((S $x.OpenDesc), (S $x.Description))){ $c = CleanNote $v; if ($c -and $c -ne $nm -and $parts -notcontains $c) { $parts += $c } }
      if (-not $parts.Count) { continue }
      $k = [int64](N $x.OrderNo); if (-not $itemNotes.ContainsKey($k)) { $itemNotes[$k] = New-Object System.Collections.ArrayList }
      [void]$itemNotes[$k].Add(("• $([math]::Round((N $x.Qty),0))× " + $nm + ": " + ($parts -join ' — ')))
    }
  } catch { if (-not $script:itemNoteErr) { L "item comments: $($_.Exception.Message)"; $script:itemNoteErr = $true } }
  # Comments sent on the order after it was entered (Apex «Messages»): text, who and when.
  try {
    foreach($m in (Q "SELECT RowID, MessageTime, Message, OrderNo, UserNo FROM Messages WITH (NOLOCK) WHERE MessageDate >= @d AND MessageDate < DATEADD(day, 2, @d) AND ISNULL(OrderNo, 0) <> 0 ORDER BY RowID" $p).Rows){
      $txt = CleanNote (S $m.Message); if (-not $txt) { continue }
      $k = [int64](N $m.OrderNo); $mt = ParseT $m.MessageTime $day
      if (-not $itemNotes.ContainsKey("m$k")) { $itemNotes["m$k"] = New-Object System.Collections.ArrayList }
      [void]$itemNotes["m$k"].Add("• " + $txt + " (" + (UName $m.UserNo) + $(if ($mt) { ' ' + (Tm $mt) }) + ")")
    }
  } catch { if (-not $script:msgErr) { L "messages: $($_.Exception.Message)"; $script:msgErr = $true } }
  foreach($o in $list){ $o | Add-Member -NotePropertyName Msgs -NotePropertyValue ([string[]]@($itemNotes["m$($o.No)"] | Where-Object { $_ })) -Force }
  foreach($o in $list){ $o | Add-Member -NotePropertyName ItemNotes -NotePropertyValue ([string[]]@($itemNotes[$o.No] | Where-Object { $_ })) -Force }
  # Karim 11-11: an order whose comment (the order's note or a message sent on it) says it is cancelled leaves the branch
  # alerts: no new warning, out of the branch's counts, and a warning already sent is closed quietly.
  $cancelWords = '(?i)ملغ[يىا]|اتلغ[يىا]|(?:^|[\s.،,])لغ[يى](?:$|[\s.،,])|اتكنسل|كنسل|cancel|(?:الغاء|إلغاء)\s*(?:ال)?(?:اوردر|أوردر|طلب)'
  foreach($o in $list){
    $said = (@($o.Note) + @($o.Msgs)) -join ' '
    # «لا!!!!!غيييي»: letters only, a letter said many times once, then the words.
    $plain = [regex]::Replace([regex]::Replace($said, '[^\p{L}\s]', ''), '(\p{L})\1+', '$1')
    $isCx = ($said -match $cancelWords) -or ($plain -match $cancelWords) -or ($plain -match '(?<!\p{L})لاغ[يى](?!\p{L})')
    # Karim 11-11: an order whose comment says cancelled goes to the server with when it was first seen; 5 minutes after,
    # the server has the Apex writer cancel it (or tells the branch and online) — apex-cancel.js.
    if ($isCx) {
      if (-not $script:cxSeen.ContainsKey($o.No)) { $script:cxSeen[$o.No] = $now }
      [void]$script:cxNotes.Add([ordered]@{ no = $o.No; sn = $o.Sn; branch = (BName $o.Branch); seenAt = (IsoT $script:cxSeen[$o.No]); out = [bool]$o.Out; text = (($said -replace '\s+', ' ').Trim()) })
    }
    if (-not $o.Open) { continue }
    if ($isCx) {
      $o.Open = $false
      foreach($wk in @("late:$($o.No)", "vlate:$($o.No)")) { if ($alerted.Contains($wk)) { [void]$script:cancelledByNote.Add([ordered]@{ key = $wk; kind = 'ordersLate'; follow = $true; status = 'deleted'; sn = $o.Sn; branch = (BName $o.Branch); text = "🖥️ Apex | أوردر $($o.Disp) اتكتب في تعليقه إنه ملغي" }) } }
    }
  }

  # ---- alerts ----
  $script:follow = New-Object System.Collections.ArrayList
  foreach($x in $script:cancelledByNote) { [void]$script:follow.Add($x) }
  # The branch as it is now, written under every branch message.
  $bstat = @{}; $script:branchStatus = @{}
  foreach($g in ($list | Group-Object Branch)){
    $bo = @($g.Group); $op = @($bo | Where-Object { $_.Open -and $_.Over -ne $null })
    $vl = @($op | Where-Object { $_.Over -ge $VeryLateMinutes }).Count
    $lt = @($op | Where-Object { $_.Over -ge $LateMinutes -and $_.Over -lt $VeryLateMinutes }).Count
    $sc = @($op | Where-Object { $_.Sched -and $_.Over -lt $LateMinutes }).Count
    $ok = @($op | Where-Object { -not $_.Sched -and $_.Over -lt $LateMinutes }).Count
    $out = @($bo | Where-Object { $_.Out }); $outD = @($out | Where-Object { -not $_.Pickup }); $outN = @($outD | Where-Object { -not $_.Sched -and $_.WaitMin -ne $null })
    $outL = @($out | Where-Object { $_.Over -ge $LateMinutes }).Count
    $bcRate = @($cancels | Where-Object { $_.Branch -eq [int]$g.Name -and $_.RateEligible })
    $bcLate = @($bcRate | Where-Object { $_.LateForRate }).Count
    $rateCount = $outD.Count + $bcRate.Count
    $rateLate = $outL + $bcLate
    $avg = $(if ($outN.Count) { [math]::Round((($outN | Measure-Object WaitMin -Average).Average), 0) } else { $null })
    $bstat[[int]$g.Name] = $bline = "`n`n📊 حالة الفرع دلوقتي: $($op.Count) أوردر لسه ماخرجوش" +
      "`n🔴 $vl عدّى 45 د · 🟠 $lt عدّى 30 د · 🟢 $ok لسه في وقت التحضير · 🕒 $sc بمواعيد لسه في وقتها" +
      "`nالنهارده: خرج $($out.Count) أوردر · ملغي بعد تحميله على طيار $($bcRate.Count)$(if ($rateCount) { " · نسبة التأخير $([math]::Round($rateLate * 100 / $rateCount, 0))% ($rateLate متأخر، منهم $bcLate ملغي)" })"
    $bline = $bstat[[int]$g.Name]; $script:branchStatus[(BName $g.Name)] = $bline.TrimStart("`n")
  }
  function Extra($o){ $x = ''; if ($o.Loc) { $x += "`n📍 المنطقة: $($o.Loc)" }; if (NoteWorth $o.Note) { $x += "`n💬 ملاحظة الأوردر: $($o.Note)" }; if (@($o.ItemNotes).Count) { $x += "`n🍽️ تعليقات على الأصناف:`n" + (@($o.ItemNotes) -join "`n") }; if (@($o.Msgs).Count) { $x += "`n📨 كومنتات اتبعتت بعد الضرب:`n" + (@($o.Msgs) -join "`n") }; return $x }
  $issues = New-Object System.Collections.ArrayList
  foreach($o in $list){
    $b = BName $o.Branch; $who = UName $o.User
    if ($o.Open -and $o.Entry) {
      $w = Mins $o.Entry $now; $v = $o.Over
      $sch = ''
      if ($o.Sched) { $left = Mins $now $o.Sched; $sch = "`nالميعاد المطلوب: $((Tm $o.Sched)) — " + $(if ($left -gt 0) { "فاضل $left دقيقة" } else { "الميعاد عدّى بـ $(-$left) دقيقة" }) }
      $head = $(if ($o.Sched) { 'أوردر بميعاد لسه ماخرجش من الفرع' } elseif ($v -ge $VeryLateMinutes) { 'أوردر عدّى 45 دقيقة ولسه ماخرجش من الفرع' } else { 'أوردر عدّى 30 دقيقة ولسه ماخرجش من الفرع' })
      $body = "`nالفرع: $b`nرقم الأوردر: $($o.Disp) ($(KindAr $o.Kind))`nاتضرب الساعة $((Tm $o.Entry))، وبقاله $w دقيقة$sch`nقيمة الأوردر: $([math]::Round($o.Amt,0)) ج$(Extra $o)$($bstat[$o.Branch])"
      if ($v -ge $VeryLateMinutes) { Raise "vlate:$($o.No)" 'ordersLate' ("🖥️ Apex | 🔴 $head$body") $false $b $o.Sn }
      elseif ($v -ge $LateMinutes) { Raise "late:$($o.No)" 'ordersLate' ("🖥️ Apex | 🟠 $head$body") $false $b $o.Sn }
      # Still not out: a reminder under the warning every 15 minutes after «very late».
      if ($v -ge $VeryLateMinutes + 15) {
        $n = [math]::Floor(($v - $VeryLateMinutes) / 15)
        $wk = $(if ($alerted.Contains("late:$($o.No)")) { "late:$($o.No)" } else { "vlate:$($o.No)" })
        if ($alerted.Contains($wk) -and -not @($pending | Where-Object { $_.key -eq $wk }).Count) { [void]$script:follow.Add([ordered]@{ key = $wk; kind = 'ordersLate'; follow = $true; status = "r$n"; sn = $o.Sn; branch = $b
          text = "🖥️ Apex | ⏰ تذكير: أوردر $($o.Disp) لسه ماخرجش من الفرع`nالفرع: $b`nبقاله $w دقيقة من وقت الضرب$sch$(Extra $o)$($bstat[$o.Branch])" }) }
      }
    }
    $thr = if ($o.Kind -eq 'Hotline' -or $o.Kind -eq 'الموقع') { $DiscPctHotline } else { $DiscPctPlatform }
    if ($o.Sub -gt 0 -and $o.Disc -gt 0 -and (100 * $o.Disc / $o.Sub) -ge $thr) {
      $pct = [math]::Round(100 * $o.Disc / $o.Sub, 0)
      Raise "disc:$($o.No)" 'ordersDiscount' ("🖥️ Apex | 💸 خصم كبير على أوردر`nالفرع: $b`nرقم الأوردر: $($o.Disp) ($(KindAr $o.Kind))`nالحساب قبل الخصم: $([math]::Round($o.Sub,0)) ج`nالخصم: $([math]::Round($o.Disc,0)) ج ($pct%)`nالمطلوب من العميل: $([math]::Round($o.Amt,0)) ج$(if (($o.Amt - ($o.Sub - $o.Disc)) -ge 1) { ' (منها خدمة التوصيل والضريبة والإضافات ' + [math]::Round($o.Amt - ($o.Sub - $o.Disc),0) + ' ج)' })`nاللي ضرب الأوردر: $who$(Extra $o)$($bstat[$o.Branch])") $script:firstCycle $b $o.Sn ('d' + [math]::Round($o.Disc,0))
    }
    $bad = $null
    if ($o.Online -match '(?i)talabat\s*visa' -and $o.Pay -ne 'Ledge') { $bad = "الأوردر نوعه TALABAT VISA بس طريقة الدفع على Apex مكتوبة $($o.Pay) (المفروض Ledge)" }
    if ($o.Online -match '(?i)talabat\s*cash' -and $o.Pay -ne 'Cash') { $bad = "الأوردر نوعه TALABAT CASH بس طريقة الدفع على Apex مكتوبة $($o.Pay) (المفروض Cash)" }
    if ($bad) {
      [void]$issues.Add([ordered]@{ type = 'دفع'; no = $o.No; sn = $o.Sn; branch = $b; kind = $o.Kind; user = $who; at = IsoT $o.Entry; detail = $bad })
      Raise "pay:$($o.No)" 'ordersEntry' ("🖥️ Apex | ⚠️ طريقة الدفع مش مظبوطة في أوردر`nالفرع: $b`nرقم الأوردر: $($o.Disp)`nالمشكلة: $bad`nاللي ضرب الأوردر: $who$(Extra $o)$($bstat[$o.Branch])") $script:firstCycle $b $o.Sn
    }
  }
  $groups = @($list | Where-Object { $_.Entry -and $_.Sub -gt 0 } | Group-Object { "$($_.Branch)|$([math]::Round($_.Amt,2))|$($_.Kind)" } | Where-Object { $_.Count -gt 1 })
  foreach($g in $groups){
    $sorted = @($g.Group | Sort-Object Entry)
    for($i=1; $i -lt $sorted.Count; $i++){
      $a = $sorted[$i-1]; $c = $sorted[$i]; $gap = Mins $a.Entry $c.Entry
      if ($gap -le $DupWindowMin) {
        [void]$issues.Add([ordered]@{ type = 'تكرار'; no = $c.No; sn = $c.Sn; branch = BName $c.Branch; kind = $c.Kind; user = UName $c.User; at = IsoT $c.Entry; detail = "نفس مبلغ أوردر $($a.Disp) ($([math]::Round($c.Amt,0)) ج) بعد $gap دقيقة" })
        Raise "dup:$($c.No)" 'ordersEntry' ("🖥️ Apex | 🔁 أوردر ممكن يكون متضرب مرتين`nالفرع: $(BName $c.Branch)`nالأوردرين: $($a.Disp) و $($c.Disp) ($(KindAr $c.Kind)) بنفس المبلغ $([math]::Round($c.Amt,0)) ج`nالفرق بينهم: $gap دقيقة`nاللي ضربهم: $(UName $a.User) / $(UName $c.User)$(Extra $c)$($bstat[$c.Branch])") $script:firstCycle (BName $c.Branch) $c.Sn
      }
    }
  }
  # One customer split into several orders on one branch (Karim 02-11: «ياسمين / وفرها» — 9 orders in 10 minutes, one per
  # Waffarha voucher plus one for the delivery; the branch got one delivery, so its order count no longer matched ours).
  # Told at the second order, while it can still be put together before the branch gets it.
  $byPhone = @($list | Where-Object { $_.Entry -and $_.Phone.Length -ge 8 } | Group-Object { "$($_.Branch)|$($_.Phone)" } | Where-Object { $_.Count -gt 1 })
  foreach($g in $byPhone){
    $sorted = @($g.Group | Sort-Object Entry); $run = @($sorted[0])
    for($i=1; $i -le $sorted.Count; $i++){
      $c = $(if ($i -lt $sorted.Count) { $sorted[$i] } else { $null })
      if ($c -and (Mins $run[-1].Entry $c.Entry) -le $SplitWindowMin) { $run += $c; continue }
      if ($run.Count -gt 1) {
        $f = $run[0]; $span = Mins $f.Entry $run[-1].Entry
        [void]$issues.Add([ordered]@{ type = 'تقسيم'; no = $run[-1].No; sn = $run[-1].Sn; branch = BName $f.Branch; kind = $f.Kind; user = UName $f.User; at = IsoT $run[-1].Entry; detail = "نفس العميل $($run.Count) أوردرات في $span دقيقة" })
        Raise "split:$($f.No)" 'ordersEntry' ("🖥️ Apex | ✂️ نفس العميل اتعمله $($run.Count) أوردرات في $span دقيقة`nالفرع: $(BName $f.Branch)`nالأوردرات: $((@($run | ForEach-Object { $_.Disp })) -join '، ')`nالموظف: $(UName $f.User)`nكل رقم أوردر مستقل لازم يوصل للفرع بنفس أصنافه وكمياته — لا تجمع الطلبات ولا تنقص عددها بسبب تشابه العميل أو القيمة")
      }
      if ($c) { $run = @($c) }
    }
  }
  foreach($c in $cancels){
    $after = ''; if ($c.Out -and $c.DelT) { $after = " بعد $(Mins $c.Out $c.DelT) دقيقة من تحميله" }
    Raise "del:$($c.No)" 'ordersCancel' ("🖥️ Apex | ❌ أوردر اتلغى بعد ما اتحمّل على الطيار — $(BName $c.Branch)`nأوردر $($c.Disp) ($($c.Kind)) · $([math]::Round($c.Amt,0)) ج · الطيار: $(UName $c.Pilot)`nلغاه: $(UName $c.Del)$after`nالسبب: $($c.Why)$(Extra $c)$($bstat[$c.Branch])") $true (BName $c.Branch) $c.Sn   # Apex cancellations: listed on the page, not sent to Telegram (only Talabat cancellations are sent)
  }
  # Comments are not sent on their own: they ride with the order's alerts (see Extra).
  $script:firstCycle = $false

  # ---- follow-ups: the current state of every order already warned about (the server answers the warning when it changes) ----
  $byNo = @{}; foreach($o in @($list) + @($officer)){ $byNo[$o.No] = $o }
  $delAll = @{}; foreach($r in $dels.Rows){ $delAll[[int64](N $r.OrderNo)] = $r }
  foreach($k in @($alerted)){
    $m = [regex]::Match($k, '^(late|vlate|disc|pay|dup):(\d+)$'); if (-not $m.Success) { continue }
    $t = $m.Groups[1].Value; $no = [int64]$m.Groups[2].Value
    if ($t -eq 'vlate' -and $alerted.Contains("late:$no")) { continue }   # answered under the late warning
    $kind = @{ late = 'ordersLate'; vlate = 'ordersLate'; disc = 'ordersDiscount'; pay = 'ordersEntry'; dup = 'ordersEntry' }[$t]
    if (-not $byNo.ContainsKey($no) -and $delAll.ContainsKey($no)) {
      $d = $delAll[$no]; $sn = $(if ($delSn) { SnOf $d.SnX } else { $null }); $shown = $(if ($sn -ne $null) { $sn } else { $no })
      $dt = ParseT $d.DeleteTime $day; $why = S $d.Remarks
      [void]$script:follow.Add([ordered]@{ key = $k; kind = $kind; follow = $true; status = 'deleted'; sn = $sn; branch = BName $d.BranchNo
        text = "🖥️ Apex | 🔄 أوردر $shown اتلغى بعد التنبيه — لغاه: $(UName $d.DelUserNo)$(if ($dt) { ' الساعة ' + (Tm $dt) })$(if ($why) { "`nالسبب: $why" })" })
      continue
    }
    if ($t -eq 'disc' -and $byNo.ContainsKey($no)) {
      $o = $byNo[$no]; $pct = $(if ($o.Sub -gt 0) { [math]::Round(100 * $o.Disc / $o.Sub, 0) } else { 0 })
      $txt = $(if ($o.Disc -le 0) { "🖥️ Apex | ✅ الخصم اتشال من أوردر $($o.Disp) — المطلوب من العميل دلوقتي $([math]::Round($o.Amt,0)) ج" } else { "🖥️ Apex | ✏️ الخصم اتغيّر على أوردر $($o.Disp) — بقى $([math]::Round($o.Disc,0)) ج ($pct%) من $([math]::Round($o.Sub,0)) ج · المطلوب من العميل $([math]::Round($o.Amt,0)) ج" })
      [void]$script:follow.Add([ordered]@{ key = $k; kind = $kind; follow = $true; status = ('d' + [math]::Round($o.Disc,0)); sn = $o.Sn; branch = BName $o.Branch; text = $txt })
    }
  }

  # ---- the same details for the server's messages (website and Talabat orders): area and comments per Apex order ----
  $details = @{}
  foreach($o in $list){
    if ($o.Kind -eq 'Hotline') { continue }   # only website / platform orders: the server writes those messages
    $hasN = NoteWorth $o.Note
    if (-not ($o.Loc -or $hasN -or @($o.ItemNotes).Count -or @($o.Msgs).Count)) { continue }
    $details["$($o.No)"] = [ordered]@{ loc = $o.Loc; note = $(if ($hasN) { $o.Note } else { $null }); items = @($o.ItemNotes); msgs = @($o.Msgs) }
  }

  # ---- summary ----
  $openAll = @($list | Where-Object { $_.Open })
  $outd = @($list | Where-Object { $_.Out -and $_.WaitMin -ne $null -and -not $_.Pickup })
  $outN = @($outd | Where-Object { -not $_.Sched })   # averages: set-time orders would only inflate them
  $cancelRate = @($cancels | Where-Object { $_.RateEligible })
  $cancelLate = @($cancelRate | Where-Object { $_.LateForRate }).Count
  $allOutLate = @($outd | Where-Object { $_.Over -ge $LateMinutes }).Count
  $totKinds = NewCounts; foreach($o in $list){ Bump $totKinds $o.Kind }
  $branchesOut = @()
  # Even a branch whose every order was cancelled BEFORE rider assignment needs its own closeout.
  $branchIds = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach($row in $list) { if ([int]$row.Branch -gt 0) { [void]$branchIds.Add([int]$row.Branch) } }
  foreach($row in $dels.Rows) { $id = [int](N $row.BranchNo); if ($id -gt 0) { [void]$branchIds.Add($id) } }
  foreach($bn in @($branchIds | Sort-Object)){
    $bo = @($list | Where-Object { $_.Branch -eq $bn })
    $open = @($bo | Where-Object { $_.Open })
    $bout = @($bo | Where-Object { $_.Out -and $_.WaitMin -ne $null -and -not $_.Pickup })
    $boutN = @($bout | Where-Object { -not $_.Sched })
    $bk = NewCounts; foreach($o in $bo){ Bump $bk $o.Kind }
    # Karim 11-16: a Hotline order taken on WhatsApp / the Facebook page has «واتساب» / «بيدج» written next to the customer's name.
    $bsrc = SourcesOf $bo
    $bc = @($cancels | Where-Object { $_.Branch -eq $bn })
    $bcRate = @($bc | Where-Object { $_.RateEligible })
    $bcLate = @($bcRate | Where-Object { $_.LateForRate }).Count
    $outLateCount = @($bout | Where-Object { $_.Over -ge $LateMinutes }).Count
    $branchesOut += [ordered]@{
      no = $bn; name = BName $bn; orders = $bo.Count; sales = SumOf $bo 'Amt'; kinds = $bk; sources = $bsrc
      open = $open.Count; late = @($open | Where-Object { $_.Over -ge $LateMinutes }).Count; veryLate = @($open | Where-Object { $_.Over -ge $VeryLateMinutes }).Count
      avgOut = AvgOf $boutN 'WaitMin'; outLate = $outLateCount; outCount = $bout.Count
      delayRateCount = $bout.Count + $bcRate.Count; delayRateLate = $outLateCount + $bcLate; cancelLoadedCount = $bcRate.Count; cancelLoadedLate = $bcLate
      cancels = $bc.Count; cancelSales = SumOf $bc 'Amt'
    }
  }
  $openList = @($openAll | Sort-Object Entry | ForEach-Object {
    [ordered]@{ no = $_.No; sn = $_.Sn; branch = BName $_.Branch; kind = $_.Kind; at = IsoT $_.Entry; wait = $_.WaitMin; sched = IsoT $_.Sched; late = ($_.Over -ge $LateMinutes); user = UName $_.User; amount = R2 $_.Amt } })
  $staff = @()
  foreach($g in ($list | Group-Object User | Sort-Object Count -Descending)){
    $uo = @($g.Group); $uk = NewCounts; foreach($o in $uo){ Bump $uk $o.Kind }
    $uname = UName $g.Name
    $staff += [ordered]@{
      name = $uname; orders = $uo.Count; kinds = $uk; sales = SumOf $uo 'Amt'; discounts = SumOf $uo 'Disc'
      issues = @($issues | Where-Object { $_.user -eq $uname }).Count; cancels = @($cancels | Where-Object { $_.User -eq [int]$g.Name }).Count
      first = IsoT (($uo | Measure-Object Entry -Minimum).Minimum); last = IsoT (($uo | Measure-Object Entry -Maximum).Maximum)
    }
  }
  $hours = @()
  foreach($hgrp in ($list | Where-Object { $_.Entry } | Group-Object { $_.Entry.Hour })){
    $ho = @($hgrp.Group); $hk = NewCounts; foreach($o in $ho){ Bump $hk $o.Kind }
    $hours += [ordered]@{ h = [int]$hgrp.Name; orders = $ho.Count; kinds = $hk; avgOut = AvgOf @($ho | Where-Object { $_.Out -and $_.WaitMin -ne $null -and -not $_.Sched -and -not $_.Pickup }) 'WaitMin' }
  }
  $hours = @($hours | Sort-Object { ($_.h - $DayStartHour + 24) % 24 })
  # Orders that left with the pilot after the late limit (the branch report lists them).
  $lateOut = @($list | Where-Object { $_.Out -and $_.Over -ne $null -and $_.Over -ge $LateMinutes } | Sort-Object Over -Descending | Select-Object -First 300 | ForEach-Object {
    [ordered]@{ no = $_.No; sn = $_.Sn; branch = BName $_.Branch; kind = $_.Kind; at = IsoT $_.Entry; out = IsoT $_.Out; wait = $_.WaitMin; sched = IsoT $_.Sched; over = $_.Over - $LateMinutes; pilot = UName $_.Waiter; user = UName $_.User; amount = R2 $_.Amt } })
  # The #code the employee writes next to the customer (Talabat's short code or full number): searched in every text
  # column of the online orders, so it is found wherever it is written. Only the digits are sent, never the name.
  $tags = @{}; $script:tagCols = @{}
  try {
    $raw = Q "SELECT * FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderDate = @d AND (ISNULL(OnlineType,'') <> '' OR o_CustName LIKE N'%/موقع/%')" $p
    foreach($r in $raw.Rows){ $tg = TagOf $r; if ($tg) { $tags[[int64](N $r.OrderNo)] = $tg } }
  } catch { L "tag scan: $($_.Exception.Message)" }
  # The items of each online order (to compare with what the platform received). Service lines are left out.
  $lines = @{}
  try {
    foreach($x in (Q "SELECT d.OrderNo, d.ItemNo, d.Qty, d.Price, i.ItemName FROM Orders_D_daily d WITH (NOLOCK) JOIN Orders_M_Daily m WITH (NOLOCK) ON m.OrderNo = d.OrderNo LEFT JOIN Items i ON i.ItemNo = d.ItemNo WHERE m.OrderDate = @d AND (ISNULL(m.OnlineType,'') <> '' OR m.o_CustName LIKE N'%/موقع/%')" $p).Rows){
      $nm = S $x.ItemName; if ($nm -match '^(خدمة|خدمه|توصيل|delivery|service)$') { continue }
      $k = [int64](N $x.OrderNo); if (-not $lines.ContainsKey($k)) { $lines[$k] = New-Object System.Collections.ArrayList }
      [void]$lines[$k].Add([ordered]@{ no = (S $x.ItemNo); name = $nm; qty = R2 $x.Qty; price = R2 $x.Price })
    }
  } catch { L "item lines: $($_.Exception.Message)" }
  # Online orders (anything but Hotline), so the server can tie each website order to the Apex order and who entered it.
  $onlineList = @($list | Where-Object { $_.Kind -ne 'Hotline' -and $_.Entry } | Sort-Object Entry | ForEach-Object {
    [ordered]@{ no = $_.No; sn = $_.Sn; branch = BName $_.Branch; kind = $_.Kind; at = IsoT $_.Entry; out = $(if ($_.Out) { IsoT $_.Out } else { $null }); user = UName $_.User; pilot = $(if ($_.Out) { UName $_.Waiter } else { $null }); amount = R2 $_.Amt; customer = $_.Customer; tag = $tags[$_.No]; items = @($lines[$_.No]) } })
  # Sales: per branch, platform, payment and service type (officer orders not included).
  $salesList = @($list | Group-Object { "$($_.Branch)|$($_.Kind)|$($_.Pay)|$($_.Trans)" } | ForEach-Object {
    $f = $_.Group[0]; [ordered]@{ branch = BName $f.Branch; kind = $f.Kind; pay = $f.Pay; trans = $f.Trans; orders = $_.Count; sales = SumOf $_.Group 'Amt'; discounts = SumOf $_.Group 'Disc' } })
  # Per-order evidence for reports only, with no customer fields.
  $salesReview = @($list | Where-Object { $salesRefs.ContainsKey($_.No) } | ForEach-Object {
    [ordered]@{ no = $_.No; branch = BName $_.Branch; pay = $_.Pay; trans = $_.Trans; sales = R2 $_.Amt; discounts = R2 $_.Disc
      ref = $salesRefs[$_.No]; at = [int64]([DateTimeOffset]$_.Entry).ToUnixTimeMilliseconds() }
  })
  $officerOut = [ordered]@{ orders = $officer.Count; sales = SumOf $officer 'Amt'
    byBranch = @($officer | Group-Object Branch | ForEach-Object { [ordered]@{ branch = BName $_.Name; orders = $_.Count; sales = SumOf $_.Group 'Amt' } }) }
  $dlines = @{}; $dtags = @{}
  if (@($cancels | Where-Object { $_.Kind -ne 'Hotline' }).Count) {
    try {
      foreach($x in (Q "SELECT d.OrderNo, d.ItemNo, d.Qty, d.Price, i.ItemName FROM DOrders_D d WITH (NOLOCK) JOIN DOrders_M m WITH (NOLOCK) ON m.OrderNo = d.OrderNo LEFT JOIN Items i ON i.ItemNo = d.ItemNo WHERE m.OrderDate = @d AND (ISNULL(m.OnlineType,'') <> '' OR m.o_CustName LIKE N'%/موقع/%')" $p).Rows){
        $nm = S $x.ItemName; if ($nm -match '^(خدمة|خدمه|توصيل|delivery|service)$') { continue }
        $k = [int64](N $x.OrderNo); if (-not $dlines.ContainsKey($k)) { $dlines[$k] = New-Object System.Collections.ArrayList }
        [void]$dlines[$k].Add([ordered]@{ no = (S $x.ItemNo); name = $nm; qty = R2 $x.Qty; price = R2 $x.Price })
      }
      $raw = Q "SELECT * FROM DOrders_M WITH (NOLOCK) WHERE OrderDate = @d AND (ISNULL(OnlineType,'') <> '' OR o_CustName LIKE N'%/موقع/%')" $p
      foreach($r in $raw.Rows){ $tg = TagOf $r; if ($tg) { $dtags[[int64](N $r.OrderNo)] = $tg } }
    } catch { L "cancel lines: $($_.Exception.Message)" }
  }
  $cancelList = @($cancels | Sort-Object DelT -Descending | ForEach-Object {
    [ordered]@{ no = $_.No; sn = $_.Sn; branch = BName $_.Branch; kind = $_.Kind; amount = R2 $_.Amt; user = UName $_.User; by = UName $_.Del; pilot = UName $_.Pilot
      at = IsoT $_.DelT; afterOut = $(if ($_.Out -and $_.DelT) { Mins $_.Out $_.DelT } else { $null }); reason = $_.Why
      reasonNo = $(if ($_.ReasonNo -gt 0) { $_.ReasonNo } else { $null }); reasonName = $(if ($_.ReasonNo -gt 0) { $script:Reasons[$_.ReasonNo] } else { $null }); entry = IsoT $_.Entry; out = IsoT $_.Out; customer = $_.Customer; tag = $dtags[$_.No]; items = @($dlines[$_.No]) } })
  # Branch-by-branch day-end Telegram reports. Existing 'ordersLate' kind is used deliberately:
  # current Sites server already routes it to the correct branch group, so only the cashier
  # monitor needs updating. Unique per-day/per-branch alert keys prevent duplicate messages.
  foreach($summary in $branchesOut){
    $bn = [int]$summary.no
    $key = "dayend2:$bn"   # new format (08-11): a new key so tonight's report is sent again in it
    if ($alerted.Contains($key) -or @($pending | Where-Object { $_.day -eq $dayKey -and $_.key -eq $key }).Count) { continue }
    $bo = @($list | Where-Object { $_.Branch -eq $bn })
    $lastAction = $null; $lastOut = $null; $lastCancel = $null
    foreach($o in $bo){
      foreach($t in @($o.Entry, $o.Out)){
        if ($t -and ($null -eq $lastAction -or $t -gt $lastAction)) { $lastAction = $t }
      }
      if ($o.Out -and ($null -eq $lastOut -or $o.Out -gt $lastOut.Out)) { $lastOut = $o }
    }
    $allCancelled = 0; $lastCancelledAt = $null; $lastCancelledNo = $null
    $cancelByReason = @{}
    $totalCancelledAmount = 0.0
    $branchCancels = New-Object System.Collections.ArrayList
    foreach($del in $dels.Rows){
      if ([int](N $del.BranchNo) -ne $bn) { continue }
      # Karim 12-29: cancelled before a pilot took it counts nowhere; its time still tells whether the branch has finished.
      if ([int](N $del.WaiterNo) -le 0) { $dt0 = ParseT $del.DeleteTime $day; if ($dt0 -and ($null -eq $lastAction -or $dt0 -gt $lastAction)) { $lastAction = $dt0 }; continue }
      $allCancelled++
      # Each cancellation goes to the server too: there Talabat's own owner and reason, the time it waited in the
      # branch and the supervisors' answers decide whom it is on (Apex's reason is nearly always «بناء على طلب العميل»).
      [void]$branchCancels.Add([ordered]@{ no = [int64](N $del.OrderNo); sn = $(if ($delSn -and (S $del.SnX)) { SnOf $del.SnX } else { $null })
        reasonNo = [int](N $del.ReasonNo); kind = KindOf (S $del.OnlineType); amount = R2 (AmtOf $del)
        entry = IsoT (ParseT $del.TimeIn $day); out = $(if ((N $del.WaiterNo) -gt 0) { IsoT (ParseT $del.OrderTime $day) } else { $null }); at = IsoT (ParseT $del.DeleteTime $day) })
      # Each deleted order contributes exactly once: group by Apex ReasonNo when available.
      # No usable reason code: fall back to the stored reason note, never invent a reason.
      $reasonNo = [int](N $del.ReasonNo)
      $reasonName = $(if ($reasonNo -gt 0) { S $script:Reasons[$reasonNo] } else { '' })
      if (-not $reasonName -and $reasonNo -gt 0) { $reasonName = "سبب رقم $reasonNo (الاسم غير متاح)" }
      if (-not $reasonName) {
        $reasonName = (S $del.Remarks) -replace '[\r\n]+',' '
        if (-not $reasonName) { $reasonName = 'سبب غير مسجل' }
        if ($reasonName.Length -gt 70) { $reasonName = $reasonName.Substring(0,70) + '…' }
      }
      $reasonKey = $(if ($reasonNo -gt 0) { "code:$reasonNo" } else { "text:$reasonName" })
      $responsibility = CancelResponsibility $reasonName (S $del.Remarks) $reasonNo
      # Split mixed classifications sharing the same Apex reason code, so a clear
      # customer-request order never silently changes the rate for other orders.
      $reasonKey = $reasonKey + ':' + $responsibility
      if (-not $cancelByReason.ContainsKey($reasonKey)) {
        $cancelByReason[$reasonKey] = @{ name = $reasonName; count = 0; amount = 0.0; responsibility = $responsibility }
      }
      $cancelAmount = [double](AmtOf $del)
      $cancelByReason[$reasonKey]['count']++
      $cancelByReason[$reasonKey]['amount'] += $cancelAmount
      $totalCancelledAmount += $cancelAmount
      $dt = ParseT $del.DeleteTime $day
      if ($dt -and ($null -eq $lastAction -or $dt -gt $lastAction)) { $lastAction = $dt }
      if ($dt -and ($null -eq $lastCancelledAt -or $dt -gt $lastCancelledAt)){
        $lastCancelledAt = $dt
        $lastCancelledNo = $(if ($delSn -and (S $del.SnX)) { SnOf $del.SnX } else { [int64](N $del.OrderNo) })
      }
    }
    if (-not (EndOfDayReady $day $now ([int]$summary.open) $lastAction)) { continue }
    $allOrders = [int]$summary.orders + $allCancelled
    $count = [int]$summary.delayRateCount
    $late = [int]$summary.delayRateLate
    $pct = $(if ($count -gt 0) { [math]::Round(100.0 * $late / $count, 1) } else { $null })
    $groups = @{ restaurant = @(); external = @(); review = @() }
    $sum = @{ restaurant = @(0, 0.0); external = @(0, 0.0); review = @(0, 0.0) }
    foreach($g in @($cancelByReason.Values | Sort-Object @{Expression={$_['count']};Descending=$true}, @{Expression={$_['name']};Descending=$false})){
      $r = $g['responsibility']; if (-not $groups.ContainsKey($r)) { $r = 'review' }
      $groups[$r] += "• $($g['name']): $([int]$g['count'])" + $(if ([double]$g['amount'] -gt 0) { " | $([math]::Round([double]$g['amount'],0)) ج" } else { '' })
      $sum[$r] = @(($sum[$r][0] + [int]$g['count']), ($sum[$r][1] + [double]$g['amount']))
    }
    $restaurantCount = $sum.restaurant[0]; $externalCount = $sum.external[0]; $reviewCount = $sum.review[0]
    $lines = @("📊 التقرير الختامي — $($summary.name) | $dayKey")
    $lines += "📦 الأوردرات: $allOrders" + $(if ($allCancelled) { " (منها $allCancelled ملغي بعد التحميل)" } else { '' })
    if ([int]$summary.outCount) { $lines += "🛵 خرج مع الطيار: $($summary.outCount)" }
    if ($count -gt 0) { $lines += "📉 التأخير: $pct% ($late من $count)" }
    $part = { param($icon, $title, $key)
      $n = $sum[$key][0]; if (-not $n) { return @() }
      $pc = $(if ($allOrders -gt 0) { " — $([math]::Round(100.0 * $n / $allOrders,1))%" } else { '' })
      $amt = $(if ($sum[$key][1] -gt 0) { " | $([math]::Round($sum[$key][1],0)) ج" } else { '' })
      return @('', "$icon $($title): $n$pc$amt") + $groups[$key] }
    $lines += & $part '❌' 'إلغاء على المطعم' 'restaurant'
    $lines += & $part 'ℹ️' 'إلغاء من العميل أو خارج المطعم' 'external'
    $lines += & $part '⚠️' 'محتاج مراجعة' 'review'
    $tail = @()
    if ($lastOut) { $tail += "🔚 آخر خروج: $($lastOut.Disp) الساعة $(Tm $lastOut.Out)" }
    if ($lastCancelledAt) { $tail += "🗑️ آخر إلغاء: $lastCancelledNo الساعة $(Tm $lastCancelledAt)" }
    if ($tail.Count) { $lines += ''; $lines += $tail }
    $report = $lines -join "`n"
    Raise $key 'ordersLate' $report $false $summary.name $null
    foreach($pa in @($pending | Where-Object { $_.key -eq $key })){ $pa['cancels'] = @($branchCancels); $pa['orders'] = $allOrders }
    SaveOutbox
    L "end-of-day report queued: day=$dayKey branch=$bn orders=$allOrders cancellations=$allCancelled restaurant=$restaurantCount external=$externalCount review=$reviewCount late=$late/$count"
  }
  return [ordered]@{
    v = 1; day = $dayKey; generatedAt = IsoT $now; source = 'Apex'
    settings = [ordered]@{ late = $LateMinutes; veryLate = $VeryLateMinutes }
    totals = [ordered]@{
      orders = $list.Count; sales = SumOf $list 'Amt'; kinds = $totKinds
      open = $openAll.Count; late = @($openAll | Where-Object { $_.Over -ge $LateMinutes }).Count; scheduled = @($list | Where-Object { $_.Sched }).Count
      avgOut = AvgOf $outN 'WaitMin'; outCount = $outd.Count; outLate = $allOutLate
      delayRateCount = $outd.Count + $cancelRate.Count; delayRateLate = $allOutLate + $cancelLate; cancelLoadedCount = $cancelRate.Count; cancelLoadedLate = $cancelLate
      cancels = $cancels.Count; cancelSales = SumOf $cancels 'Amt'
      discounts = SumOf $list 'Disc'; issues = $issues.Count
    }
    # The call center's hotline delivery orders, for linking calls to orders (Karim 11-11): [no, entry (unix seconds), amount, phone key].
    # Kept small on purpose: the push must stay fast (11-11: a full list of every order made it time out).
    book = @($list | Where-Object { $_.Kind -eq 'Hotline' -and $_.Trans -eq 'Delivery' -and $_.Entry -and $_.Phone.Length -ge 7 } | ForEach-Object { ,@($_.No, [int64]([DateTimeOffset]$_.Entry).ToUnixTimeSeconds(), [int][math]::Round($_.Amt), (PhKey $_.Phone)) })
    branches = @($branchesOut); open = @($openList); staff = @($staff); hours = $hours
    cancels = @($cancelList); cancelNotes = @($script:cxNotes); issues = @($issues); lateOut = @($lateOut); online = @($onlineList); sales = @($salesList); salesReview = @($salesReview); officer = $officerOut; tagColumns = $script:tagCols; details = $details; fixes = @(Get-Fixes $day $now); branchStatus = $script:branchStatus; users = @($script:Users.Values | Where-Object { $_ } | Sort-Object -Unique); alerts = @(@($pending) + $(if ($script:ServerFollow) { @($script:follow) } else { @() }))
  }
}

# ===== the Talabat codes of the past 7 days (from Apex's archive), sent once per start so old days link right too =====
$script:tagsBackfilled = $false
function BackfillTags {
  if (-not $OrdersKey) { return }
  try {
    $today = [datetime](Q 'SELECT MAX(OrderDate) AS d FROM Orders_M_Daily').Rows[0].d
    for($i = 1; $i -le 7; $i++){
      $dd = $today.AddDays(-$i); $tags = @{}
      $rows = Q "SELECT * FROM Orders_M WITH (NOLOCK) WHERE OrderDate = @d AND ISNULL(OnlineType,'') <> ''" @{ '@d' = $dd }
      foreach($r in $rows.Rows){ $tg = TagOf $r; if ($tg) { $tags["$([int64](N $r.OrderNo))"] = $tg } }
      $json = [ordered]@{ day = $dd.ToString('yyyy-MM-dd'); tags = $tags } | ConvertTo-Json -Depth 4 -Compress
      $resp = Invoke-RestMethod -Method Post -Uri "$ServerUrl/api/orders/tags" -Headers @{ 'x-orders-token' = $OrdersKey } -Body ([Text.Encoding]::UTF8.GetBytes($json)) -ContentType 'application/json; charset=utf-8' -TimeoutSec 30
      L "tags $($dd.ToString('yyyy-MM-dd')): $($tags.Count) sent, $($resp.updated) placed"
    }
    $script:tagsBackfilled = $true
  } catch { L "tags backfill (retry in 30 min): $($_.Exception.Message)"; $script:tagsRetryAt = (Get-Date).AddMinutes(30) }
}

# 01-01 (Karim: WhatsApp's money on its own): the same split for the past 7 days from Apex's archive, sent once per start.
$script:sourcesBackfilled = $false; $script:sourcesRetryAt = $null
function BackfillSources {
  if (-not $OrdersKey) { return }
  try {
    $today = [datetime](Q 'SELECT MAX(OrderDate) AS d FROM Orders_M_Daily').Rows[0].d
    for($i = 1; $i -le 7; $i++){
      $dd = $today.AddDays(-$i); $list = @()
      $rows = Q "SELECT * FROM Orders_M WITH (NOLOCK) WHERE OrderDate = @d AND ISNULL(OnlineType,'') = ''" @{ '@d' = $dd }
      if (-not $rows.Rows.Count) { continue }
      foreach($r in $rows.Rows){
        $pay = S $r.PayWay; $tr = S $r.TransType
        if ((" $pay $tr ") -match '(?i)officer|اوفيسر|أوفيسر|افيسر|ضباط' -or $script:OfficerValues -contains $pay -or $script:OfficerValues -contains $tr) { continue }
        $list += [pscustomobject]@{ Branch = [int](N $r.BranchNo); Kind = KindOf '' (S $r.o_CustName); Src = SourceOf $r; Amt = AmtOf $r; Note = S $r.Remarks }
      }
      $by = @($list | Group-Object Branch | ForEach-Object { [ordered]@{ branch = BName $_.Name; sources = SourcesOf $_.Group } })
      $json = [ordered]@{ day = $dd.ToString('yyyy-MM-dd'); sources = @($by) } | ConvertTo-Json -Depth 5 -Compress
      $resp = Invoke-RestMethod -Method Post -Uri "$ServerUrl/api/orders/tags" -Headers @{ 'x-orders-token' = $OrdersKey } -Body ([Text.Encoding]::UTF8.GetBytes($json)) -ContentType 'application/json; charset=utf-8' -TimeoutSec 30
      L "sources $($dd.ToString('yyyy-MM-dd')): $($resp.updated) branches"
    }
    $script:sourcesBackfilled = $true
  } catch { L "sources backfill (retry in 30 min): $($_.Exception.Message)"; $script:sourcesRetryAt = (Get-Date).AddMinutes(30) }
}

# ===== main loop =====
L 'monitor started (read-only)'
Test-Schedule
$cycleNo = 0
while ($true) {
  try { Follow-Switch } catch {}
  if ('MarsadGuard' -as [type]) { try { [MarsadGuard]::Beat($logFile, 600000) } catch {} }
  # A newer copy of this script was put in the folder: start it and stop this one (updates need nobody at the PC).
  try { if ((Get-Item $self).LastWriteTimeUtc -ne $selfStamp) { L 'script updated - restarting'; $mutex.ReleaseMutex(); $mutex.Dispose(); Start-Process wscript.exe -ArgumentList '//B', ('"' + (Join-Path $here 'run_hidden.vbs') + '"'); exit 0 } } catch {}
  try {
    $cycleNo++
    if ($cycleNo % 240 -eq 0) { LoadRefs }
    $script:cycleSqlMs = 0
    $cycleTimer = [Diagnostics.Stopwatch]::StartNew()
    $payload = Cycle
    $cycleTimer.Stop()
    if ($cycleTimer.ElapsedMilliseconds -ge 10000) { L "cycle timing: total=$($cycleTimer.ElapsedMilliseconds) ms; SQL sum=$($script:cycleSqlMs) ms" }
    # Karim 11-16: Apex closed its day and no order yet (its daily table is empty): nothing to send, but say it is reading.
    if (-not $payload) {
      try { Invoke-RestMethod -Method Post -Uri "$ServerUrl/api/orders/alive" -Headers @{ 'x-orders-token' = $OrdersKey } -ContentType 'application/json' -Body '{}' -TimeoutSec 15 | Out-Null }
      catch { if (-not $script:aliveErrAt -or ((Get-Date) - $script:aliveErrAt).TotalMinutes -ge 30) { $script:aliveErrAt = Get-Date; L "alive: $($_.Exception.Message)" } }
    }
    if ($payload) {
      $currentAlerts = @($pending | Where-Object { $_.day -eq $payload.day } | Select-Object -First 400)
      $payload.alerts = @($currentAlerts + $(if ($script:ServerFollow -and $currentAlerts.Count -lt 400) { @($script:follow | Select-Object -First (400 - $currentAlerts.Count)) } else { @() }))
      # Apex delivery areas (number, name, branch) with the service charge Apex used most for each today, every 30 minutes,
      # for the transfer page's area choice and the Apex writer.
      try {
        if (-not $script:locsAt -or ((Get-Date) - $script:locsAt).TotalMinutes -ge 30) {
          $svc = @{}; foreach($r in (Q "SELECT BranchNo AS b, o_LocationNo AS l, Service AS s, COUNT(*) AS n FROM Orders_M_Daily WITH (NOLOCK) WHERE o_LocationNo IS NOT NULL AND ISNULL(Service,0) > 0 GROUP BY BranchNo, o_LocationNo, Service").Rows){ $k = "$(S $r.b)|$(S $r.l)"; if (-not $svc[$k] -or $svc[$k].n -lt $r.n) { $svc[$k] = @{ s = [double]$r.s; n = [int]$r.n } } }
          # The areas in use (LocationServices, with the branches that serve each in LocationBranches), then the old
          # Location table for numbers not there (Karim 01-11: Madinaty had no area to choose on the transfer page).
          $lq = "SELECT s.LocationNo, s.LocationName, COALESCE(lb.BranchNo, s.BranchNo) AS BranchNo, s.Service AS DefService FROM LocationServices s WITH (NOLOCK) LEFT JOIN LocationBranches lb WITH (NOLOCK) ON lb.LocationNo = s.LocationNo " +
                "UNION ALL SELECT l.LocationNo, l.LocationName, l.BranchNo, l.Service FROM Location l WITH (NOLOCK) WHERE NOT EXISTS (SELECT 1 FROM LocationServices s WITH (NOLOCK) WHERE s.LocationNo = l.LocationNo)"
          $seen = @{}
          $script:locs = @((Q $lq).Rows | ForEach-Object { $k = "$(S $_.BranchNo)|$(S $_.LocationNo)"; if ($seen[$k]) { return }; $seen[$k] = 1
            $def = $(if ($_.DefService -is [DBNull]) { $null } else { [double]$_.DefService })
            [ordered]@{ no = [int]$_.LocationNo; name = (S $_.LocationName).TrimEnd('.'); branch = $(if ($_.BranchNo -is [DBNull]) { $null } else { [int]$_.BranchNo }); service = $(if ($svc[$k]) { $svc[$k].s } else { $def }) } })
          $script:locsAt = Get-Date
        }
        if ($script:locs) { $payload.locations = $script:locs }
      } catch { L "locations: $($_.Exception.Message)" }
      Push $payload
      foreach ($oldDay in @($pending | Where-Object { $_.day -ne $payload.day } | ForEach-Object { $_.day } | Sort-Object -Unique)) {
        Push ([ordered]@{ day = $oldDay; replayAlerts = $true; alerts = @($pending | Where-Object { $_.day -eq $oldDay } | Select-Object -First 400) })
      }
    }
    # Keep the Apex writer (apex-writer\marsad_apex_writer.ps1) running next to the monitor; it holds its own mutex.
    try {
      $wr = Join-Path $here 'apex-writer\marsad_apex_writer.ps1'
      if (Test-Path $wr) {
        $wfree = $false
        try { $wm = [System.Threading.Mutex]::OpenExisting('Global\MarsadApexWriter'); $wm.Dispose() } catch { try { $wm = [System.Threading.Mutex]::OpenExisting('Local\MarsadApexWriter'); $wm.Dispose() } catch { $wfree = $true } }
        if ($wfree) { Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $wr + '"'); L 'apex writer started' }
      }
    } catch { L "apex writer start: $($_.Exception.Message)" }
    # Karim 11-16 «وقف الأصناف»: the dishes stopped in each branch on Apex (its StoppedItems table, read-only) and the last
    # stops and resumes made there (StoppedItems_Trans), every 5 minutes, for the Marsad's «الأصناف الواقفة» comparison.
    try {
      if ($OrdersKey -and (-not $script:stockAt -or ((Get-Date) - $script:stockAt).TotalMinutes -ge 5)) {
        $script:stockAt = Get-Date
        $st = @((Q "SELECT s.BranchNo AS b, RTRIM(s.ItemNo) AS i, s.StopStatus AS st, s.ReasonNo AS r, RTRIM(it.ItemName) AS n FROM StoppedItems s WITH (NOLOCK) LEFT JOIN Items it WITH (NOLOCK) ON it.ItemNo = s.ItemNo").Rows | ForEach-Object {
          [ordered]@{ branch = [int](N $_.b); item = (S $_.i); status = $(if ($_.st -is [DBNull]) { $null } else { [double]$_.st }); reason = $(if ($_.r -is [DBNull]) { $null } else { [double]$_.r }); name = (S $_.n) } })
        $tr = @()
        try { $tr = @((Q "SELECT TOP 60 t.BranchNo AS b, RTRIM(t.ItemNo) AS i, t.ReasonNo AS r, t.StopDate AS d, t.StopTime AS tm, t.UserNo AS u FROM StoppedItems_Trans t WITH (NOLOCK) ORDER BY t.StopDate DESC, t.StopTime DESC").Rows | ForEach-Object {
          $when = $null; try { if (-not ($_.d -is [DBNull])) { $dd = [datetime]$_.d; if (-not ($_.tm -is [DBNull])) { $tt = [datetime]$_.tm; $dd = $dd.Date.Add($tt.TimeOfDay) }; $when = IsoT $dd } } catch {}
          [ordered]@{ branch = [int](N $_.b); item = (S $_.i); reason = $(if ($_.r -is [DBNull]) { $null } else { [double]$_.r }); at = $when; user = (UName $_.u) } }) } catch {}
        $sj = [ordered]@{ stopped = $st; recent = $tr; at = (IsoT (Get-Date)) } | ConvertTo-Json -Depth 5 -Compress
        Invoke-RestMethod -Method Post -Uri "$ServerUrl/api/apex-stock" -Headers @{ 'x-orders-token' = $OrdersKey } -Body ([Text.Encoding]::UTF8.GetBytes($sj)) -ContentType 'application/json; charset=utf-8' -TimeoutSec 20 | Out-Null
        Mirror-Send '/api/apex-stock' ([Text.Encoding]::UTF8.GetBytes($sj))
      }
    } catch { if (-not $script:stockErrAt -or ((Get-Date) - $script:stockErrAt).TotalMinutes -ge 30) { $script:stockErrAt = Get-Date; L "stopped items: $($_.Exception.Message)" } }
    # Print trace (read-only, numbers only): how a new order's print flags change after it is saved, so the
    # Marsad → Apex bridge can create orders exactly the way the branch printers expect. One line per change.
    try {
      if (-not $script:ptSeen -or $script:ptSeen.Count -gt 3000) { $script:ptSeen = @{} }
      $pt = Q "SELECT TOP 25 m.OrderNo, m.PosNo, m.BranchNo, m.CheckNo, RTRIM(m.TimeIn) AS t, ISNULL(m.OrderPrinted,-1) AS op, CASE WHEN p.OrderNo IS NULL THEN -9 ELSE ISNULL(p.Printed,-1) END AS pr, ISNULL(p.Modified,-1) AS md, (SELECT MIN(ISNULL(d.Printed,-1)) FROM Orders_D_Daily d WITH (NOLOCK) WHERE d.OrderNo = m.OrderNo) AS dmin, (SELECT MAX(ISNULL(d.Printed,-1)) FROM Orders_D_Daily d WITH (NOLOCK) WHERE d.OrderNo = m.OrderNo) AS dmax, (SELECT MIN(ISNULL(d.PrintedSlip,-1)) FROM Orders_D_Daily d WITH (NOLOCK) WHERE d.OrderNo = m.OrderNo) AS smin, (SELECT COUNT(*) FROM Orders_D_Daily d WITH (NOLOCK) WHERE d.OrderNo = m.OrderNo) AS dn FROM Orders_M_Daily m WITH (NOLOCK) LEFT JOIN PrintedOrders p WITH (NOLOCK) ON p.OrderNo = m.OrderNo ORDER BY m.CheckNo DESC"
      $ptLines = @()
      foreach ($r in $pt.Rows) {
        $k = "$(S $r.op)/$(S $r.pr)/$(S $r.md)/$(S $r.dmin)/$(S $r.dmax)/$(S $r.smin)/$(S $r.dn)"
        $id = S $r.OrderNo
        if ($script:ptSeen[$id] -ne $k) {
          $ptLines += "$(Get-Date -Format 'HH:mm:ss') order=$id pos=$(S $r.PosNo) branch=$(S $r.BranchNo) check=$(S $r.CheckNo) timeIn=$(S $r.t) orderPrinted/printed/modified/dPrintedMin/dPrintedMax/slipMin/lines=$k" + $(if ($script:ptSeen.ContainsKey($id)) { ' (was ' + $script:ptSeen[$id] + ')' } else { '' })
          $script:ptSeen[$id] = $k
        }
      }
      if ($ptLines.Count -and $script:ptStarted) { Add-Content (Join-Path $here 'print_trace.txt') ($ptLines -join "`r`n") -Encoding UTF8 }
      $script:ptStarted = $true
    } catch { L "print trace: $($_.Exception.Message)" }
    if (-not $script:tagsBackfilled -and $script:pushFails -eq 0 -and $script:ServerFollow -and (-not $script:tagsRetryAt -or (Get-Date) -gt $script:tagsRetryAt)) { BackfillTags }
    elseif (-not $script:sourcesBackfilled -and $script:pushFails -eq 0 -and $script:ServerFollow -and (-not $script:sourcesRetryAt -or (Get-Date) -gt $script:sourcesRetryAt)) { BackfillSources }
  } catch {
    L "cycle error: $($_.Exception.Message)"
    try { if ($script:conn) { $script:conn.Close() } } catch {}
    $script:conn = $null
  }
  # When Apex answers slowly (the server is struggling), read less often so the monitor adds nothing to its load.
  # Daily backup of the Marsad server's data on this PC (Karim 01-11), once a day between 4 and 8 in the morning (closed).
  # Karim 07-11: the full copy re-downloaded ~500 MB of call-center events every day and from 04-11 it never finished
  # (it then started again every cycle). Now: the big tables that only grow are copied INCREMENTALLY (only the rows
  # added since the last copy, into backups\inc\<table>\<date>.json — kept for good); the small ones are copied whole
  # into backups\<date> (the last 14 days kept). A failed attempt waits 30 minutes. No keys or hashes are in any of it.
  try {
    $bdir = Join-Path $here ('backups\' + (Get-Date).ToString('yyyy-MM-dd'))
    if ((Get-Date).Hour -ge 4 -and (Get-Date).Hour -lt 8 -and -not (Test-Path (Join-Path $bdir 'done.txt')) -and ((-not $script:backupTried) -or ((Get-Date) - $script:backupTried).TotalMinutes -ge 30)) {
      $script:backupTried = Get-Date
      $free = FreeGb
      if ($free -ne $null -and $free -lt $MinFreeGb) { throw "المساحة الفاضية على الجهاز $free جيجا بس (أقل من $MinFreeGb) — النسخة اتأجلت" }
      [void](New-Item -ItemType Directory -Force -Path $bdir)
      $hdr = @{ 'x-orders-token' = $OrdersKey }
      $grow = @('events', 'history_calls', 'audit', 'telegram_log', 'live_snapshots', 'learning_evidence')   # 12-26: employee_sessions and order_ingest change after they are copied: whole, every night
      $curFile = Join-Path $here 'backups\cursor.json'
      $cursor = @{}; if (Test-Path $curFile) { (Get-Content $curFile -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $cursor[$_.Name] = [int64]$_.Value } }
      $tabs = (Invoke-RestMethod -Method Post -Uri "$ServerUrl/api/backup" -Headers $hdr -Body '{}' -ContentType 'application/json' -TimeoutSec 30).tables
      foreach($tb in $tabs){
        $isGrow = $grow -contains $tb
        $after = $(if ($isGrow -and $cursor.ContainsKey($tb)) { $cursor[$tb] } else { 0 })
        $all = New-Object System.Collections.ArrayList
        do {
          $r = Invoke-RestMethod -Method Post -Uri "$ServerUrl/api/backup" -Headers $hdr -Body ((@{ table = $tb; after = $after }) | ConvertTo-Json -Compress) -ContentType 'application/json' -TimeoutSec 60
          foreach($row in $r.rows){ [void]$all.Add($row) }
          if (@($r.rows).Count) { $last = [int64]@($r.rows)[-1]._rowid } else { $last = $after }
          $after = $r.next
          # Big tables: written every 10,000 rows so memory stays small (12-26: this PC ran out of memory); the cursor moves only after a write.
          if ($isGrow -and ($all.Count -ge 10000 -or -not $after) -and $all.Count) {
            $idir = Join-Path $here ('backups\inc\' + $tb); [void](New-Item -ItemType Directory -Force -Path $idir)
            Write-Gz (Join-Path $idir ((Get-Date).ToString('yyyy-MM-dd') + '-' + $last + '.json.gz')) ($all | ConvertTo-Json -Depth 6 -Compress)
            $cursor[$tb] = $last; ($cursor | ConvertTo-Json -Compress) | Set-Content -Path $curFile -Encoding UTF8
            $all = New-Object System.Collections.ArrayList
          }
        } while ($after)
        # 12-26: a message is copied before it is sent; the last two days are read again with what became of them.
        if ($tb -eq 'telegram_log') {
          $rec = New-Object System.Collections.ArrayList; $ra = 0; $old = ([DateTimeOffset]::UtcNow.AddDays(-3)).ToUnixTimeMilliseconds()
          do {
            $rr = Invoke-RestMethod -Method Post -Uri "$ServerUrl/api/backup" -Headers $hdr -Body ((@{ table = $tb; after = $ra; sinceDays = 2 }) | ConvertTo-Json -Compress) -ContentType 'application/json' -TimeoutSec 60
            if (@($rr.rows).Count -and [int64]@($rr.rows)[0].created_at -lt $old) { $rec.Clear(); break }   # a server that does not know «sinceDays» yet would send the whole table
            foreach($row in $rr.rows){ [void]$rec.Add($row) }
            $ra = $rr.next
          } while ($ra)
          if ($rec.Count) { Write-Gz (Join-Path $bdir 'telegram_log_recent.json.gz') (@($rec) | ConvertTo-Json -Depth 6 -Compress) }
        }
        if (-not $isGrow) { Write-Gz (Join-Path $bdir ($tb + '.json.gz')) (@($all) | ConvertTo-Json -Depth 6 -Compress) }
      }
      Set-Content -Path (Join-Path $bdir 'done.txt') -Value (Get-Date).ToString('s')
      Get-ChildItem (Join-Path $here 'backups') -Directory | Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}$' -and $_.CreationTime -lt (Get-Date).AddDays(-14) } | Remove-Item -Recurse -Force
      L "backup saved: $bdir ($($tabs.Count) tables)"
      Send-CopyStatus @{ backup = @{ ok = $true; tables = @($tabs).Count } }
    }
  } catch { L "backup: $($_.Exception.Message)"; Send-CopyStatus @{ backup = @{ ok = $false; error = [string]$_.Exception.Message } } }
  # Archive (Karim 07-11): rows the server is about to make small or remove (event bodies older than 60 days, Telegram
  # messages older than 45 days, the change log older than 90 days) are written here first, by month, into
  # backups\archive\<kind>\<yyyy-MM>\<first id>.jsonl.gz — and only then does the server remove them. At most 20 pages a cycle.
  try {
    if ((Get-Date).Hour -ge 4 -and (Get-Date).Hour -lt 9 -and (Test-Path (Join-Path $bdir 'done.txt')) -and -not $script:archiveDone) {
      $free = FreeGb
      if ($free -ne $null -and $free -lt $MinFreeGb) { throw "المساحة الفاضية على الجهاز $free جيجا بس — الأرشيف اتأجل والسيرفر ماتمسحش منه حاجة" }
      $hdr = @{ 'x-orders-token' = $OrdersKey }; $pages = 0
      foreach($kind in @('events', 'telegram_log', 'audit')){
        $after = 0
        while ($pages -lt 20) {
          $r = Invoke-RestMethod -Method Post -Uri "$ServerUrl/api/archive/next" -Headers $hdr -Body ((@{ kind = $kind; after = $after }) | ConvertTo-Json -Compress) -ContentType 'application/json' -TimeoutSec 60
          $rows = @($r.rows); if (-not $rows.Count) { break }
          $adir = Join-Path $here ('backups\archive\' + $kind); [void](New-Item -ItemType Directory -Force -Path $adir)
          foreach($g in ($rows | Group-Object { $t = $(if ($_.occurred_at) { $_.occurred_at } else { $_.created_at }); ([DateTimeOffset]::FromUnixTimeMilliseconds([int64]$t)).ToString('yyyy-MM') })){
            $mdir = Join-Path $adir $g.Name; [void](New-Item -ItemType Directory -Force -Path $mdir)
            $lines = @($g.Group | ForEach-Object { $_ | ConvertTo-Json -Depth 6 -Compress })
            Write-Gz (Join-Path $mdir ('' + [int64]@($g.Group)[0].id + '.jsonl.gz')) ($lines -join "`n")
          }
          $ids = @($rows | ForEach-Object { [int64]$_.id })
          $d = Invoke-RestMethod -Method Post -Uri "$ServerUrl/api/archive/done" -Headers $hdr -Body ((@{ kind = $kind; ids = $ids }) | ConvertTo-Json -Compress) -ContentType 'application/json' -TimeoutSec 60
          $pages++; $after = $r.next
          if (-not $after) { break }
        }
      }
      if ($pages -lt 20) { $script:archiveDone = $true; L "archive: up to date" } else { L "archive: 20 pages this cycle, more next cycle" }
      Send-CopyStatus @{ archive = @{ pages = $pages; upToDate = [bool]$script:archiveDone } }
    }
    if ((Get-Date).Hour -lt 4) { $script:archiveDone = $false }
  } catch { L "archive: $($_.Exception.Message)"; Send-CopyStatus @{ archive = @{ pages = 0; upToDate = $false; error = [string]$_.Exception.Message } } }
  # Closed hours (2-9 AM): compress the old uncompressed copies, a file at a time; the disk report every hour.
  try { if ((Get-Date).Hour -ge 2 -and (Get-Date).Hour -lt 9 -and -not $script:compressDone) { if (-not (Compress-OldCopy)) { $script:compressDone = $true } } } catch { L "compress: $($_.Exception.Message)" }
  if ((Get-Date).Hour -ge 9) { $script:compressDone = $false }
  if (-not $script:diskAt -or ((Get-Date) - $script:diskAt).TotalMinutes -ge 60) { $script:diskAt = Get-Date; Write-DiskStatus }
  try { $pt = Join-Path $here 'print_trace.txt'; if ((Test-Path $pt) -and (Get-Item $pt).Length -gt 5MB) { Move-Item $pt ($pt + '.old') -Force } } catch {}
  # 12-26: one slow read (3-4 s) made it rest 3 minutes and Telegram said it stopped. It rests only when two reads in a row are slow;
  # and a first failed push is tried again after 10 seconds, not a minute (a second failure waits the usual minute).
  if ($script:cycleSqlMs -ge 3000) { $script:slowReads = [int]$script:slowReads + 1 } else { $script:slowReads = 0 }
  if ($script:slowReads -ge 2) { L "Apex slow twice (SQL sum=$($script:cycleSqlMs) ms) - next read in 3 minutes"; Start-Sleep -Seconds 180 }
  elseif ($script:pushFails -eq 1) { Start-Sleep -Seconds 10 }
  else { Start-Sleep -Seconds $PollSeconds }
}
