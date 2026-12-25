# كاتب Apex للمرصد — Marsad → Apex order writer, runs on the restaurant PC next to the monitor.
# It asks the Marsad server for orders an employee confirmed for automatic transfer, and writes each one into Apex
# the way the Apex call-center client does (numbers, customer, header, lines, log, print snapshot), in one short
# transaction (cash, or prepaid as Ledge with its customer-ledger row). Three modes, chosen on the server by an admin:
#   shadow : read-only, production database, with the monitor's read-only login. Computes everything and reports
#            the order it WOULD write. Nothing is written. The employee still enters the order by hand.
#   test   : writes into Resturant_Test with the writer login (writer_cred.dat). Never production.
#   live   : writes into Resturant. Needs BOTH the server mode «live» AND $AllowLive = $true below.
# Every order carries a marker in OrderLog (MT:<talabat id> / MS:<site id>), checked before writing, so an order is never
# written twice even if the answer to the server is lost. No delete, no reseed, no settings change, ever.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$self = $MyInvocation.MyCommand.Path
$selfStamp = (Get-Item $self).LastWriteTimeUtc
Set-Location $here

# ---- settings (checked against the real database on 2026-10-31) ----
$ServerUrl   = 'https://marsad-v2.karim87nu.chatgpt.site'
$Servers     = @('196.218.94.154', '192.168.1.15')
$PollSeconds = 10
$WriterPos   = 70        # a POS number no Apex machine uses (Counter row 70: no orders since 2023). Orders get 70<serial>.
$RefPos      = 35        # the call-center POS: its Counter row says which business day and shift are open
$RefPosTest  = 29        # in Resturant_Test the open test day is on POS 29 (orders 291..299)
$AllowLive   = $false    # second lock for production writes. Karim turns it on himself by creating allow_live.txt next to
                         # this file (kept across updates of this script); deleting that file locks production again.
$PrintedFlag = 0         # Orders_D_Daily.Printed on insert (0 = the branch still has to print it); confirmed by print_trace.txt
$AddPrintedOrders = $false # whether to add a PrintedOrders row at save time; confirmed by print_trace.txt
$PriceSource = 'ItemsOnlinePrice'  # proven 2026-10-31: every online line on Apex (1,900+ lines) = Items.OnlinePrice
$WriterUserNo = 755     # Apex user «MARSAD» (Users.UserNo 755, read 2026-10-31): orders are counted on it, not on an employee
$TalabatServiceItem = '0114006'  # «خدمة» line (7.02) that Apex's own Talabat orders start with

$monitorDir = Split-Path -Parent $here
if (Test-Path (Join-Path $here 'allow_live.txt')) { $AllowLive = $true }
$logFile = Join-Path $here 'writer_log.txt'
function L($m){ try { if ((Test-Path $logFile) -and (Get-Item $logFile).Length -gt 5MB) { Move-Item $logFile ($logFile + '.old') -Force }; Add-Content $logFile ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $m) -Encoding UTF8 } catch {} }

# The receipt prints about 40 letters of the address on one line and cuts the rest (Karim 11-19, Apex 705575:
# «شارع الفريق اول علي عامر، الشقة: شقه على اليمين، عماره رقم 8» printed as «لفريق اول علي عامر، الشقة: شقه على اليمين»):
# the flat and floor go to their own fields and the common words get short.
# ===== a customer asking for something we don't have: a person sees it first (Karim 11-19) =====
# «لو تبديل عادي، بس لو فيه صنف مش موجود دي المشكله»: a swap or request goes to the branch as before, unless it names
# a food word that is in none of Apex's item names (705701 «الحمام يكون محشي فريك مش رز» — no freekeh here).
$HeldFile = Join-Path $here 'held_notes.json'
# An order written on Apex whose answer the server didn't take (Karim 11-19 17:50, #5873: Apex 705824 written, then the server
# answered 500 and the page said «سجله بإيدك» — a second copy waiting to happen). The answer is kept here and sent again
# until the server takes it; a written order is never reported as failed.
$PendingFile = Join-Path $here 'pending_results.json'
function Pending-Load { try { if (Test-Path $PendingFile) { return @(Get-Content $PendingFile -Raw -Encoding UTF8 | ConvertFrom-Json) } } catch {}; return @() }
function Pending-Save($list) { try { if (@($list).Count) { Set-Content -Path $PendingFile -Value (ConvertTo-Json @($list) -Depth 6 -Compress) -Encoding UTF8 } elseif (Test-Path $PendingFile) { Remove-Item $PendingFile -Force } } catch {} }
# 409 = the server already has an answer for this order (it took the first one and then failed): nothing to send again.
function Taken($e) { try { return ([int]$e.Exception.Response.StatusCode -eq 409) } catch { return $false } }
function Send-Result($res) {
  for ($i = 0; $i -lt 3; $i++) { try { [void](Api '/api/apex-writer/result' $res); return $true } catch { if (Taken $_) { return $true }; L "result not taken ($($i + 1)): $($_.Exception.Message)"; Start-Sleep -Seconds 3 } }
  Pending-Save (@(Pending-Load) + @($res)); L ("result kept to send again: " + $res.source + ':' + $res.ref + ' order ' + $res.orderNo); return $false
}
function Flush-Pending {
  $left = @(); foreach ($res in @(Pending-Load)) { try { [void](Api '/api/apex-writer/result' $res); L ("kept result sent: " + $res.source + ':' + $res.ref) } catch { if (Taken $_) { L ("kept result already there: " + $res.source + ':' + $res.ref) } else { $left += $res } } }
  Pending-Save $left
}
$AskPattern = '(?:^|[\s،,.])(?:بدل|بدال|بدلا|بدلاً|مكان)\s|instead|replace|substitut|\bswap\b|\bchange\b|(?:^|[\s،,.])غير(?:ي|وا|ها|و|ولي|لي)?\s|(?:يكون|تكون|يبقى|تبقى|خليه|خليها|خلي|عايزه|عايزها|عاوزه|عاوزها|عايز|عاوز|ممكن|ياريت)\s'
$NoteStop = @('يكون','تكون','يبقي','تبقي','خليه','خليها','خلي','عايز','عايزه','عايزها','عاوز','عاوزه','عاوزها','ممكن','لو','سمحت','شكرا','بدل','بدال','بدلا','مكان','مش','غير','غيري','غيروا','كده','كدا','بس','فقط','واحد','اتنين','تلاته','اوردر','الاوردر','طلب','الطلب','زياده','بدون','من','في','علي','مع','عن','او','ولا','لان','علشان','عشان','كمان','برضه','برضو','ياريت','حاجه','نوع','صنف','الصنف','مصري','مصريه','سبايسي','حار','عادي','كبير','صغير','وسط','نص','ربع','كيلو','كويس','قوي','اوي','جدا','تاني','تانيه','الي','اللي','ده','دي','دا','هو','هي','انا','احنا','حضرتك','لحضرتك','الف','المكان','يا','جنب','لوحده','لوحدها','كتير','قليل','شويه','خالص','ابدا','تقيل','خفيف','مستوي','مستويه','مشوي','مقلي','نار','سخن','ساقع','بارد','معاه','معاها','بيه','بيها','عليه','عليها','الباب','الدور','الشقه','العماره','تليفون','رن','اتصل','قبل','بعد','الوصول','توصيل','مفيش','فيه','موجود','تيجي','يجي','بسرعه','سريع','ابيض','احمر','ملح','سكر','توابل','بهارات','حلو','طازه','فريش','مظبوط','زي','نفس','الصوره','اكتر','اقل','اكبر','اصغر','كوكاكولا','كوكا','كولا','سبرايت','فانتا','ميرندا','شويبس','سوري','ملفوف','ارجو','رجاء','برجاء','الرجاء','يرجي','فضلك','لوسمحت','سمحتو','سمحتوا','معلش','ابعت','ابعتو','ابعتوا','حط','حطو','حطوا','ضيف','ضيفو','ضيفوا','زود','زودو','زودوا','اعمل','اعملو','اعملوا','خلو','خلوا','الاكل','اكل','كله','كلها','محتاج','محتاجه','عايزين','عاوزين','يكونو','يكونوا')   # Karim 11-19: a drink swap is fine; «عيش سوري» = the wrapped bread we have
# Karim 11-19 «اعدادات الاداره تشمل كل حاجه … والي انت ظابطه يبقي ظاهر»: the two word lists are «الإدارة ← إعدادات
# التشغيل» (أكلات مش عندنا / كلام عادي), asked every 10 minutes. The copies below are only used until the Marsad first answers.
$FoodWords = New-Object 'System.Collections.Generic.HashSet[string]'
foreach ($f in ('فريك ارز بسمتي شعريه مكرونه معكرونه اسباجتي بشاميل برغل عدس فول طعميه فلافل بطاطس بطاطا شيبسي بيتزا برجر بيرجر شاورما كبده سجق حواوشي كفته كباب ريش فراخ دجاج فرخه حمام بط وز ديك رومي سمك جمبري كاليماري لحمه لحم ضاني بتلو عجالي مخ ممبار كوارع كرشه لسان سلطه طحينه غنوج متبل حمص تبوله فتوش زبادي خيار طماطم بصل توم ليمون فلفل جزر كوسه بادنجان بتنجان ملوخيه بامي بسله فاصوليا سبانخ خضار سوتيه عيش خبز شامي فرنساوي بلدي صاج توست كايزر جبنه شيدر موتزاريلا قشطه زبده سمن عسل مربي كاتشب مايونيز مسترده صوص باربكيو رانش توميه شطه مخلل طرشي زيتون دره كريمه شوربه كشري محشي عنب كرنب فطير فطيره كريب كنافه بسبوسه بلبن كيك تورته فراوله موز تفاح جوافه مانجو برتقال كبيبه سمبوسك رقاق بانيه استربس اسكالوب شيش طاووق كوردون مشروم مشويات اوزي فته كوسا' -split ' ')) { [void]$FoodWords.Add($f) }
$script:menuWords = $null; $script:menuAt = [datetime]::MinValue
function Norm-Ar([string]$t) { return ((($t -replace '[أإآ]', 'ا') -replace 'ة', 'ه' -replace 'ى', 'ي' -replace 'ث', 'ت' -replace 'ذ', 'د' -replace 'ظ', 'ض') -replace '[ً-ٟـ]', '').ToLower() }
function Menu-Words($c) {
  if ($script:menuWords -and ((Get-Date) - $script:menuAt).TotalHours -lt 1) { return $script:menuWords }
  $set = New-Object 'System.Collections.Generic.HashSet[string]'
  $cmd = $c.CreateCommand(); $cmd.CommandText = 'SELECT RTRIM(ItemName) FROM Items WITH (NOLOCK)'; $rd = $cmd.ExecuteReader()
  try { while ($rd.Read()) { foreach ($w in ((Norm-Ar ([string]$rd.GetValue(0))) -split '[^ء-يa-z]+')) { if ($w.Length -ge 2) { [void]$set.Add($w); [void]$set.Add(($w -replace '^ال', '')) } } } } finally { $rd.Close() }
  $script:menuWords = $set; $script:menuAt = Get-Date
  return $set
}
function Known-Food($w, $set) {
  foreach ($x in @($w, ($w -replace '^(?:وال|بال|فال|كال|لل)', ''), ($w -replace '^ال', ''), ($w -replace '^[وبفل]', ''), (($w -replace '^[وبفل]', '') -replace '^ال', ''))) { if ($x.Length -ge 2 -and $set.Contains($x)) { return $true } }
  return $false
}
# Words added from «الإدارة ← إعدادات التشغيل» (Karim 11-19: no publish, no new copy here): asked every 10 minutes.
$script:xFood = New-Object 'System.Collections.Generic.HashSet[string]'; $script:xOk = New-Object 'System.Collections.Generic.HashSet[string]'; $script:rulesAt = [datetime]::MinValue; $script:rulesLoaded = $false
function Note-Rules {
  if (((Get-Date) - $script:rulesAt).TotalMinutes -lt 10) { return }
  $script:rulesAt = Get-Date
  $r = Api '/api/apex-writer/note-rules' @{}
  $f = New-Object 'System.Collections.Generic.HashSet[string]'; foreach ($w in @($r.foodWords)) { if ($w) { [void]$f.Add((Norm-Ar ([string]$w))) } }
  $o = New-Object 'System.Collections.Generic.HashSet[string]'; foreach ($w in @($r.okWords)) { if ($w) { [void]$o.Add((Norm-Ar ([string]$w))) } }
  $script:xFood = $f; $script:xOk = $o; $script:rulesLoaded = $true
}
# The first word of a request that is in no item name, or $null.
function Needs-Person($job, $c) {
  $texts = @([string]$job.note) + @($job.items | ForEach-Object { [string]$_.note })
  $set = $null
  foreach ($t in $texts) {
    if (-not $t) { continue }
    foreach ($part in ($t -split '\s*\|\s*')) {
      if ($part -match 'هدية بدل خصم') { continue }   # the system's own gift line is not a request
      # Only what the customer wants in place of something (Karim 11-19, 17:16 «ارجو …» held by mistake): the words just
      # before «بدل / مكان / مش» («محشي فريك مش رز»), or after «غير … ب…» («غير الأرز بخضار سوتيه»).
      $n = Norm-Ar $part; $cands = @()
      foreach ($m in [regex]::Matches($n, '((?:[ء-ي]+\s+){0,2}[ء-ي]+)\s+(?:بدل|بدال|بدلا|مكان|مش)(?=\s)')) { $cands += ($m.Groups[1].Value -split '\s+') }
      foreach ($m in [regex]::Matches($n, '(?:^|\s)غير[ء-ي]*\s.*?(?:^|\s)ب([ء-ي]{3,}(?:\s+[ء-ي]+){0,1})')) { $cands += ($m.Groups[1].Value -split '\s+') }
      if (-not $cands.Count) { continue }
      if (-not $set) { $set = Menu-Words $c }
      $want = ($cands -join ' ') -replace '(^|\s)(?:ال)?رز(?=\s|$)', '$1ارز'
      foreach ($w in ($want -split '[^ء-ي]+')) {
        if ($script:rulesLoaded) {   # the admin page's lists
          if ($w.Length -lt 3 -or (Known-Food $w $script:xOk)) { continue }
          if (-not (Known-Food $w $script:xFood)) { continue }
        } else {                      # until the Marsad answers: the same lists as shipped
          if ($w.Length -lt 3 -or $NoteStop -contains $w -or $NoteStop -contains ($w -replace '^ال', '')) { continue }
          if (-not (Known-Food $w $FoodWords)) { continue }
        }
        if (-not (Known-Food $w $set)) { return $w }
      }
    }
  }
  return $null
}
function Held-Before($job) { try { if (Test-Path $HeldFile) { return @(Get-Content $HeldFile -Raw | ConvertFrom-Json) -contains ($job.source + ':' + $job.ref) } } catch {}; return $false }
function Hold-Mark($job) {
  try { $l = @(); if (Test-Path $HeldFile) { $l = @(Get-Content $HeldFile -Raw | ConvertFrom-Json) }
    $l = @($l + ($job.source + ':' + $job.ref)) | Select-Object -Last 300
    Set-Content -Path $HeldFile -Value (ConvertTo-Json @($l) -Compress) -Encoding UTF8 } catch {}
}

function Compact-Address($c) {
  $a = [string]$c.address; $floor = [string]$c.floor; $flat = [string]$c.flat
  if (-not $floor.Trim() -and $a -match '(?:الدور|الطابق)\s*[:：]\s*([^،,—]+)') { $floor = $Matches[1].Trim() }
  if (-not $flat.Trim() -and $a -match 'الشق[ةه]\s*[:：]\s*([^،,—]+)') { $flat = $Matches[1].Trim() }
  $a = $a -replace '\s*[—،,]?\s*(?:الدور|الطابق|الشق[ةه])\s*[:：]\s*[^—،,]*', ''
  $a = $a -replace '\s*[،,]\s*(?:القاهرة|Cairo|Egypt|مصر)\s*(?=[—،,]|$)', ''
  $a = $a -replace '(^|[\s،,])شارع\s+', '$1ش ' -replace 'عمار[ةه]\s*(?:رقم\s*)?(?=\d)', 'ع ' -replace '(?:مبنى|بناية)\s*(?:رقم\s*)?(?=\d)', 'ع ' -replace 'رقم\s+(?=\d)', ''
  $a = (($a -replace '\s*[،,]\s*', '، ') -replace '\s{2,}', ' ').Trim().Trim('،', ',', '—', '-').Trim()
  return @{ addr = $a; floor = $floor.Trim(); flat = $flat.Trim() }
}

# ===== the server's address (Karim 11-17: the move to Cloudflare without stopping work) =====
# Follows server.json on the GitHub page every 5 minutes and keeps it in server_url.txt; only Marsad addresses.
$SwitchUrl = 'https://karim87nu-create.github.io/marsad-kpi/server.json'
$UrlFile = Join-Path (Split-Path $here -Parent) 'server_url.txt'
function Test-MarsadUrl([string]$u) { return $u -cmatch '^https://(marsad-v2\.karim87nu\.chatgpt\.site|marsad\.[a-z0-9-]+\.workers\.dev)$' }
try { if (Test-Path $UrlFile) { $u0 = (Get-Content $UrlFile -Raw).Trim(); if (Test-MarsadUrl $u0) { $ServerUrl = $u0 } } } catch {}
$script:switchAt = [datetime]::MinValue
function Follow-Switch {
  if (((Get-Date) - $script:switchAt).TotalMinutes -lt 5) { return }
  $script:switchAt = Get-Date
  try {
    $j = Invoke-RestMethod -Uri ($SwitchUrl + '?t=' + [DateTime]::UtcNow.Ticks) -TimeoutSec 15
    $u = ([string]$j.api).TrimEnd('/')
    if ((Test-MarsadUrl $u) -and $u -ne $script:ServerUrl) { L "server switched: $($script:ServerUrl) -> $u"; $script:ServerUrl = $u; Set-Content -Path $UrlFile -Value $u -Encoding ASCII }
  } catch {}
}

$created = $false
# Global (Karim 11-17): one copy across the logged-on session and the start-up run that needs no logon.
try { $mutex = New-Object System.Threading.Mutex($true, 'Global\MarsadApexWriter', [ref]$created) } catch { $mutex = New-Object System.Threading.Mutex($true, 'Local\MarsadApexWriter', [ref]$created) }
if (-not $created) { exit 0 }

# Hang guard (Karim 11-16: the writer went silent at 09:03 when the line dropped): if the loop makes no progress for 15
# minutes the writer stops, and the monitor starts it again. A .NET timer, because a stuck call never returns to PowerShell.
if (-not ('MarsadWriterGuard' -as [type])) { try {
  Add-Type -TypeDefinition @'
using System; using System.IO; using System.Threading;
public static class MarsadWriterGuard {
  static Timer beat; static string log;
  public static void Beat(string logFile, int ms) {
    log = logFile;
    if (beat == null) beat = new Timer(delegate(object o) {
      try { File.AppendAllText(log, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  hang guard: no progress - stopping (the monitor starts it again)\r\n"); } catch {}
      Environment.Exit(3);
    }, null, ms, Timeout.Infinite);
    else beat.Change(ms, Timeout.Infinite);
  }
}
'@
} catch { L "hang guard not available: $($_.Exception.Message)" } }

function ReadSecret($file){ if (-not (Test-Path $file)) { return $null }; return ((Get-Content $file -Raw).Trim() | ConvertTo-SecureString) }
function Plain($sec){ return [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)) }
# Its own key if one was set up, otherwise the monitor's orders key (same PC, same Windows user).
$tokenSec = ReadSecret (Join-Path $here 'writer_token.dat')
if (-not $tokenSec) { $tokenSec = ReadSecret (Join-Path (Split-Path -Parent $here) 'orders_key.dat') }
if (-not $tokenSec) { L 'FATAL: no key (writer_token.dat / orders_key.dat)'; exit 1 }
$Token = Plain $tokenSec
# Read-only login of the monitor (shadow mode only).
$readerSec = ReadSecret (Join-Path $monitorDir 'cred.dat')
if ($readerSec) { $readerSec.MakeReadOnly() }
# Writer login (test/live only), created by the admin; its name is in writer_user.txt.
$writerSec = ReadSecret (Join-Path $here 'writer_cred.dat')
if ($writerSec) { $writerSec.MakeReadOnly() }
$writerUser = if (Test-Path (Join-Path $here 'writer_user.txt')) { (Get-Content (Join-Path $here 'writer_user.txt') -Raw).Trim() } else { $null }
# Production writer login (separate from the test one), saved by Setup-ApexWriter with «الإنتاج».
$liveSec = ReadSecret (Join-Path $here 'writer_live_cred.dat')
if ($liveSec) { $liveSec.MakeReadOnly() }
$liveUser = if (Test-Path (Join-Path $here 'writer_live_user.txt')) { (Get-Content (Join-Path $here 'writer_live_user.txt') -Raw).Trim() } else { $null }

function Open-Db([string]$mode){
  $db = if ($mode -eq 'test') { 'Resturant_Test' } else { 'Resturant' }
  if ($mode -eq 'shadow') { if (-not $readerSec) { throw 'cred.dat (read-only) missing' }; $cred = New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec) }
  elseif ($mode -eq 'live') { if (-not $liveSec -or -not $liveUser) { throw 'production writer login not set up (Setup-ApexWriter.cmd)' }; $cred = New-Object System.Data.SqlClient.SqlCredential($liveUser, $liveSec) }
  else { if (-not $writerSec -or -not $writerUser) { throw 'writer login not set up (Setup-ApexWriter.cmd)' }; $cred = New-Object System.Data.SqlClient.SqlCredential($writerUser, $writerSec) }
  foreach($s in $Servers){
    try { $c = New-Object System.Data.SqlClient.SqlConnection("Server=$s;Database=$db;Application Name=MarsadApexWriter-$mode;Connect Timeout=10", $cred); $c.Open(); return $c } catch { L "connect $s/$db failed: $($_.Exception.Message)" }
  }
  throw "cannot connect to $db"
}

function Api([string]$path, $body){
  $json = ($body | ConvertTo-Json -Depth 8 -Compress)
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  return Invoke-RestMethod -Method Post -Uri ($ServerUrl + $path) -Headers @{ 'x-apex-writer' = $Token; 'x-apex-writer-id' = [string]$env:COMPUTERNAME } -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 30
}

# One T-SQL batch per order. @Exec = 0: only the reads (preview). @Exec = 1: the reads, then the writes, in one transaction.
$Batch = @'
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
DECLARE @Date datetime, @Shift numeric(18,0), @Now datetime = GETDATE(), @Time varchar(12), @Tpl numeric(18,0), @Cust numeric(18,0),
        @PosSerial numeric(18,0), @OrderNo numeric(18,0), @BranchOrderNo numeric(18,0), @TypeSerial numeric(18,0), @BranchShift numeric(18,0),
        @ShiftSerial numeric(18,0), @CheckNo numeric(18,0), @Sub money, @Tax money, @TaxRatio numeric(18,2), @Total money, @Existing numeric(18,0), @Err nvarchar(300);
SET @Time = @TimeText;  -- Apex's own time text (hh:mm:ss ص/م)
-- The open business day: the call-center POS's own row, or (Karim 10-11: POS 35 had not started its day while the
-- others had, so every transfer stopped) the newest day any POS is on that already has orders in Orders_M_Daily.
SELECT @Date = OrderDate, @Shift = ShiftNo FROM dbo.Counter WITH (NOLOCK) WHERE num = @RefPos;
IF @IsTest = 0 AND NOT EXISTS (SELECT 1 FROM dbo.Orders_M_Daily WITH (NOLOCK) WHERE OrderDate = @Date)
  SELECT TOP 1 @Date = c.OrderDate, @Shift = c.ShiftNo FROM dbo.Counter c WITH (NOLOCK)
  WHERE EXISTS (SELECT 1 FROM dbo.Orders_M_Daily o WITH (NOLOCK) WHERE o.OrderDate = c.OrderDate) ORDER BY c.OrderDate DESC, c.num;
IF @Date IS NULL THROW 51001, 'reference POS has no open day', 1;
IF @IsTest = 0 AND NOT EXISTS (SELECT 1 FROM dbo.Orders_M_Daily WITH (NOLOCK) WHERE OrderDate = @Date) THROW 51002, 'the business day is not open on Apex yet', 1;
IF EXISTS (SELECT 1 FROM dbo.Orders_M_Daily WITH (NOLOCK) WHERE OrderDate > @Date) THROW 51003, 'a later day is open; reference POS is stale', 1;
SELECT TOP 1 @Existing = OrderNo FROM dbo.OrderLog WITH (NOLOCK) WHERE OrderDate = @Date AND Description = @Marker;
IF @Existing IS NOT NULL BEGIN SELECT 'exists' AS r, @Existing AS OrderNo; RETURN; END;
-- Karim 12-23 (#3644 went in twice: by hand as #1, then by the Marsad as #2, after it had waited 34 minutes for the day): an
-- order somebody entered by hand on the same branch today with this order's #code in its name is never written again.
IF @Exec = 1 AND @IsTest = 0 AND @DupTag <> '' BEGIN
  DECLARE @Hand varchar(20), @HandErr nvarchar(300);
  SELECT TOP 1 @Hand = CONVERT(varchar(20), CONVERT(bigint, ShiftSerial)) FROM dbo.Orders_M_Daily WITH (NOLOCK)
    WHERE OrderDate = @Date AND BranchNo = @Branch AND PosNo <> @Pos
      AND (RTRIM(ISNULL(o_CustName, '')) + ' ' + RTRIM(ISNULL(o_PersonName, '')) + ' ' + RTRIM(ISNULL(PersonName, '')) + ' ') LIKE '%' + @DupTag + '[^0-9]%'
      AND ((@Kind = 'talabat' AND (OnlineType LIKE '%TALABAT%' OR OnlineType LIKE N'%طلبات%')) OR (@Phone <> '' AND RTRIM(ISNULL(o_Phone, '')) = @Phone))
    ORDER BY ShiftSerial;
  IF @Hand IS NOT NULL BEGIN
    SET @HandErr = N'الأوردر متسجل بإيد على Apex برقم ' + @Hand + N' — ماتسجلش تاني';
    THROW 51041, @HandErr, 1;
  END;
END;
IF (SELECT COUNT(*) FROM dbo.Counter WITH (NOLOCK) WHERE num = @Pos) <> 1 THROW 51004, 'writer POS needs exactly one Counter row', 1;
-- Template: the newest order of the same kind entered by Apex itself today (same OnlineType text, cash), same branch first.
SELECT TOP 1 @Tpl = OrderNo FROM dbo.Orders_M_Daily WITH (NOLOCK) WHERE OrderDate = @Date AND RTRIM(PayWay) = @PayWay AND PosNo <> @Pos
  AND ((@Kind = 'talabat' AND (OnlineType LIKE '%TALABAT%' OR OnlineType LIKE N'%طلبات%')) OR (@Kind = 'site' AND ISNULL(RTRIM(OnlineType), '') = '' AND RTRIM(TransType) = 'Delivery' AND ISNULL(Otlob, 0) = 0))
  -- The kind that matches the payment first (one «TALABAT VISA» order was saved as cash today; never copy that one for cash).
  ORDER BY CASE WHEN (@PayWay = 'Ledge' AND (OnlineType LIKE '%VISA%' OR OnlineType LIKE N'%مدفوع%')) OR (@PayWay = 'Cash' AND (OnlineType LIKE '%CASH%' OR OnlineType LIKE N'%كاش%')) THEN 0 ELSE 1 END, CASE WHEN BranchNo = @Branch THEN 0 ELSE 1 END, CheckNo DESC;
-- The test copy may have its day closed (orders moved to Orders_M): take the template from there.
IF @NoTpl = 1 AND @IsTest = 1 SET @Tpl = NULL;   -- test copy only: try the «first order of the day» path
DECLARE @TplArchive bit = 0;
IF @Tpl IS NULL AND @IsTest = 1 AND @NoTpl = 0 BEGIN
  SELECT TOP 1 @Tpl = OrderNo FROM dbo.Orders_M WITH (NOLOCK) WHERE RTRIM(PayWay) = @PayWay AND PosNo <> @Pos
    AND ((@Kind = 'talabat' AND (OnlineType LIKE '%TALABAT%' OR OnlineType LIKE N'%طلبات%')) OR (@Kind = 'site' AND ISNULL(RTRIM(OnlineType), '') = '' AND RTRIM(TransType) = 'Delivery' AND ISNULL(Otlob, 0) = 0))
    ORDER BY CASE WHEN (@PayWay = 'Ledge' AND (OnlineType LIKE '%VISA%' OR OnlineType LIKE N'%مدفوع%')) OR (@PayWay = 'Cash' AND (OnlineType LIKE '%CASH%' OR OnlineType LIKE N'%كاش%')) THEN 0 ELSE 1 END, CASE WHEN BranchNo = @Branch THEN 0 ELSE 1 END, OrderDate DESC, CheckNo DESC;
  SET @TplArchive = 1;
END;
-- No such order yet today (the first of the day): the settings every online order on Apex has (read 01-11 from all 353
-- online orders of the day: Delivery, guest 1, hall 0, Otlob 1, track 0, «voucher» discount, tax 14%) — Karim: «احنا عارفين».
-- The kind's name always follows the payment: TALABAT VISA / TALABAT CASH / موقعنا مدفوع / موقعنا كاش.
-- Karim 11-14: a website order goes in on the ordinary menu, like a call-center delivery order — no online kind at all
-- (the label «/موقع/كاش|مدفوع/#n» in the customer's name says it is the website's).
DECLARE @OnlineType nvarchar(50) = CASE WHEN @Kind = 'talabat' THEN CASE WHEN @PayWay = 'Ledge' THEN 'TALABAT VISA' ELSE 'TALABAT CASH' END
                                       ELSE '' END;   -- '' as on every call-center order (none is NULL, read 11-14)
DECLARE @Service money;
SELECT @TaxRatio = TaxRatio FROM dbo.Orders_M_Daily WITH (NOLOCK) WHERE OrderNo = @Tpl;
IF @TaxRatio IS NULL SELECT @TaxRatio = TaxRatio FROM dbo.Orders_M WITH (NOLOCK) WHERE OrderNo = @Tpl;
IF @TaxRatio IS NULL SET @TaxRatio = 14;
-- Delivery service: what Apex charged most for this branch and area today (the archive is only searched on the test copy: it is big).
SELECT TOP 1 @Service = Service FROM dbo.Orders_M_Daily WITH (NOLOCK) WHERE BranchNo = @Branch AND o_LocationNo = @LocationNo AND ISNULL(Service, 0) > 0 GROUP BY Service ORDER BY COUNT(*) DESC;
IF @Service IS NULL AND @IsTest = 1 SELECT TOP 1 @Service = Service FROM (SELECT TOP 300 Service FROM dbo.Orders_M WITH (NOLOCK) WHERE BranchNo = @Branch AND o_LocationNo = @LocationNo AND ISNULL(Service, 0) > 0 ORDER BY OrderDate DESC) x GROUP BY Service ORDER BY COUNT(*) DESC;
-- No order to this area from this branch today: Apex's own charge for the area, as the read-only monitor read it from
-- LocationServices and the transfer page sent it (0 is a real charge, e.g. pickup). Karim 01-11: Madinaty orders failed.
IF @Service IS NULL AND @AreaService >= 0 SET @Service = @AreaService;
IF @Service IS NULL AND @Exec = 1 THROW 51008, 'no delivery charge known for this area on Apex', 1;
SET @Service = ISNULL(@Service, 0);
-- Lines and prices (prices given by the caller from the proven price source; checked against Items here).
IF EXISTS (SELECT 1 FROM @Lines l LEFT JOIN dbo.Items i WITH (NOLOCK) ON i.ItemNo = l.ItemNo WHERE i.ItemNo IS NULL) THROW 51006, 'an item number is not in Apex Items', 1;
IF EXISTS (SELECT 1 FROM @Lines l JOIN dbo.Items i WITH (NOLOCK) ON i.ItemNo = l.ItemNo WHERE ISNULL(i.StopItem, 0) <> 0) THROW 51007, 'an item is stopped on Apex', 1;
SELECT @Sub = SUM(Qty * Price) FROM @Lines;
SET @Tax = ROUND((@Sub + @Service) * ISNULL(@TaxRatio, 0) / 100.0, 2);   -- Apex taxes SubTotal + Service, before the discount (checked on real orders)
DECLARE @BenefitBase money = ISNULL((SELECT SUM(Qty * Price) FROM @Lines WHERE ItemNo <> @ServiceItem), 0);
DECLARE @CardDiscount money = ROUND(@BenefitBase * @NotePercent / 100.0, 2) + @NoteAmount;
IF @NotePercent < 0 OR @NotePercent > 100 OR @NoteAmount < 0 OR @CardDiscount > @Sub + @Service + @Tax OR (@Target >= 0 AND @CardDiscount > 0 AND @CardDiscount >= @Target)
  THROW 51031, 'APEX customer-card discount invalid; review manually', 1;
SET @RestDiscount = @RestDiscount + @CardDiscount;
IF @Target >= 0 SET @Target = @Target - @CardDiscount;
SET @Total = @Sub - @RestDiscount + @Tax + @Service;   -- Apex: CashPayment = SubTotal - Discount + Tax + Service
-- Karim 31-10: the order's total on Apex must equal ours on Talabat/the site (@Target). When Apex comes out higher, the
-- difference is added to the restaurant discount. Karim 01-11: a price difference never stops the order — it is saved and
-- the difference is shown in admin («فروق الأسعار») to fix the price or the item: @Gap (taken off) or @Short (Apex lower).
DECLARE @Gap money = 0, @Short money = 0, @Before money = @Total;
IF @Target >= 0 BEGIN
  IF @Total > @Target + 0.009 BEGIN
    SET @Gap = @Total - @Target;
    SET @RestDiscount = @RestDiscount + @Gap; SET @Total = @Target;
  END
  ELSE IF @Total < @Target - 0.009 BEGIN
    -- Karim 01-11: what is recorded must equal what the customer paid (the Ledge amount). Apex lower: the discount taken
    -- off is given back first, up to all of it; only what is left is a real price difference (shown in admin).
    DECLARE @Back money = CASE WHEN @RestDiscount < @Target - @Total THEN @RestDiscount ELSE @Target - @Total END;
    SET @RestDiscount = @RestDiscount - @Back; SET @Total = @Total + @Back;
    IF @Total < @Target - 0.009 SET @Short = @Target - @Total;
  END
END
IF @Exec = 0 BEGIN
  SELECT 'preview' AS r, @Short AS Short, @Before AS Before, @Gap AS Gap, @RestDiscount AS RestDiscountAll, @LocationNo AS LocationNo, @Date AS OrderDate, @Shift AS ShiftNo, @Tpl AS Template, @Sub AS SubTotal, @Tax AS Tax, @TaxRatio AS TaxRatio, @Service AS Service, @Total AS Total,
    (SELECT ISNULL(MAX(PosSerial), 0) + 1 FROM dbo.Counter WITH (NOLOCK) WHERE num = @Pos) AS PosSerial,
    (SELECT ISNULL(MAX(BranchOrderNo), 0) + 2 FROM dbo.Orders_M_Daily WITH (NOLOCK) WHERE BranchNo = @Branch) AS BranchOrderNo,
    (SELECT ISNULL(MAX(TypeSerial), 0) + 1 FROM dbo.Orders_M_Daily WITH (NOLOCK) WHERE RTRIM(PayWay) IN ('Cash', 'Ledge', 'Visa')) AS TypeSerial,
    (SELECT TOP 1 CustNo FROM dbo.Customers WITH (NOLOCK) WHERE @Phone <> '' AND (Mobile = @Phone OR Phone = @Phone) ORDER BY CASE WHEN Phone = @Phone THEN 0 ELSE 1 END, CustNo DESC) AS CustNo;
  RETURN;
END;
-- Karim 11-14 (#31128 «اتعمل علي رقم تاني»): one number on two customers (88795 as its phone, 406889 as a second
-- mobile with another main phone): the customer whose main phone it is comes first, then the newest.
-- The customer by phone, looked up before any lock (424,000 customers: a slow search must never hold the tables).
-- Trailing spaces do not count in SQL Server's = on char columns, so no RTRIM (which would stop it using an index).
DECLARE @CustFound numeric(18,0);
IF @Phone <> '' SELECT TOP 1 @CustFound = CustNo FROM dbo.Customers WITH (NOLOCK) WHERE Mobile = @Phone OR Phone = @Phone ORDER BY CASE WHEN Phone = @Phone THEN 0 ELSE 1 END, CustNo DESC;
BEGIN TRY
  BEGIN TRANSACTION;
  -- Exact one-time customer note must still be on this same APEX customer.
  IF @CheckCardNote = 1 BEGIN
    IF @CardCustNo <= 0 OR @CustFound IS NULL OR @CustFound <> @CardCustNo
      THROW 51032, 'APEX customer changed before one-time note redemption', 1;
    IF NOT EXISTS (SELECT 1 FROM dbo.Customers WITH (UPDLOCK, HOLDLOCK)
      WHERE CustNo = @CardCustNo AND CONVERT(nvarchar(1000), Note) COLLATE Latin1_General_BIN2 = @ExpectedCardNote COLLATE Latin1_General_BIN2)
      THROW 51033, 'APEX customer note changed; refresh and review', 1;
  END;
  DECLARE @Lock int; EXEC @Lock = sys.sp_getapplock @Resource = N'Marsad-Apex-Writer', @LockMode = N'Exclusive', @LockOwner = N'Transaction', @LockTimeout = 5000;
  IF @Lock < 0 THROW 51010, 'another writer is busy', 1;
  -- Short exclusive locks: Apex's own saves wait a few milliseconds; its NOLOCK reads see this order as soon as it exists.
  DECLARE @Guard numeric(18,0);   -- assignments, so no empty result set comes back before the answer
  SELECT TOP 1 @Guard = OrderNo FROM dbo.Orders_M_Daily WITH (TABLOCKX, HOLDLOCK);
  SELECT TOP 1 @Guard = CustNo FROM dbo.Customers WITH (TABLOCKX, HOLDLOCK);
  SELECT @PosSerial = ISNULL(PosSerial, 0) + 1 FROM dbo.Counter WITH (UPDLOCK, HOLDLOCK) WHERE num = @Pos;
  SET @OrderNo = CONVERT(numeric(18,0), CONVERT(varchar(10), CONVERT(int, @Pos)) + CONVERT(varchar(12), CONVERT(bigint, @PosSerial)));
  IF EXISTS (SELECT 1 FROM dbo.Orders_M_Daily WHERE OrderNo = @OrderNo) OR EXISTS (SELECT 1 FROM dbo.Orders_M WITH (NOLOCK) WHERE OrderNo = @OrderNo)
     OR EXISTS (SELECT 1 FROM dbo.Orders_Serials WITH (NOLOCK) WHERE OrderNo = @OrderNo) OR EXISTS (SELECT 1 FROM dbo.Orders_Checks WITH (NOLOCK) WHERE OrderNo = @OrderNo)
     OR EXISTS (SELECT 1 FROM dbo.PrintedOrders WITH (NOLOCK) WHERE OrderNo = @OrderNo)
    THROW 51011, 'the next order number is already used', 1;
  SELECT @BranchOrderNo = ISNULL(MAX(BranchOrderNo), 0) + 2 FROM dbo.Orders_M_Daily WHERE BranchNo = @Branch;
  SELECT @TypeSerial = ISNULL(MAX(TypeSerial), 0) + 1 FROM dbo.Orders_M_Daily WHERE RTRIM(PayWay) IN ('Cash', 'Ledge', 'Visa');
  SELECT @BranchShift = ISNULL(MAX(ShiftSerial), 0) + 1 FROM dbo.Orders_Serials WITH (NOLOCK) WHERE OrderDate = @Date AND ShiftNo = @Shift;
  -- Customer: the newest one with this phone, else a new one (CustNo = MAX + 1, under the table lock).
  IF @CustFound IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.Customers WHERE CustNo = @CustFound) SET @Cust = @CustFound;
  -- The special mark (Karim 10-11: «خصم١٢٥ج.» from an old order stayed on the card of an order without a discount). A discount
  -- written there belongs to one order: it is replaced, or cleared when this order has none. What staff wrote for the
  -- customer (a landmark, «كلم العميل», «الاتصال عند الوصول») stays, after this order's Talabat discount when there is one.
  DECLARE @SignRest nvarchar(100) = LTRIM(RTRIM(ISNULL((SELECT CONVERT(nvarchar(100), Sign) FROM dbo.Customers WHERE CustNo = @Cust), '')));
  IF @SignRest LIKE N'خصم طلبات%' AND CHARINDEX(N' | ', @SignRest) > 0 SET @SignRest = LTRIM(SUBSTRING(@SignRest, CHARINDEX(N' | ', @SignRest) + 3, 100));
  -- Staff's own discount marks («خصم43ج.», «خصم 43ج \.», «، الرحاب 1\\خصم41ج.»): each «خصم…ج» is cut out, the rest kept.
  DECLARE @SignAt int = PATINDEX(N'%خصم%', @SignRest), @SignEnd int, @SignTurn int = 0;
  WHILE @SignAt > 0 AND @SignTurn < 3 BEGIN
    SET @SignEnd = CHARINDEX(N'ج', @SignRest, @SignAt);
    IF @SignEnd = 0 BEGIN SET @SignRest = N''; BREAK; END;
    SET @SignRest = LTRIM(RTRIM(STUFF(@SignRest, @SignAt, @SignEnd - @SignAt + 1, N'')));
    SET @SignAt = PATINDEX(N'%خصم%', @SignRest); SET @SignTurn = @SignTurn + 1;
  END;
  IF PATINDEX(N'%[0-9ء-ي]%', @SignRest) = 0 OR @SignRest IN (N'0', N'0.') SET @SignRest = N'';   -- only dots, slashes or «0» left
  -- Karim 11-15 «اكيد مش عايز تفاصيل قديمه في اي اوردر»: the mark is this order's only — what an earlier order left on the
  -- card is not printed again (Apex prints the card).
  DECLARE @NewSign nvarchar(100) = CASE WHEN @Sign <> '' THEN LEFT(@Sign, 100) ELSE N'.' END;
  -- Karim 11-15: this order's delivery instructions («اتصل عند الوصول», «البوابة 4») on the order's mark only, never kept on the card.
  DECLARE @OrderSign nvarchar(100) = LEFT(CASE WHEN @SignNote = N'' THEN @NewSign WHEN @NewSign IN (N'.', N'') THEN @SignNote ELSE @NewSign + N' | ' + @SignNote END, 100);
  IF @Cust IS NULL BEGIN
    SELECT @Cust = ISNULL(MAX(CustNo), 0) + 1 FROM dbo.Customers;
    -- The same fields Apex's own customer screen fills (Karim 01-11: our customers opened empty in Apex — it reads Phone,
    -- the area (LocationNo), CType and UBranchNo, not Mobile/BranchNo); and one Customers_Log row like every save there.
    INSERT INTO dbo.Customers (CustNo, Name, CType, Phone, Address, FlatNo, FloorNo, Sign, CLedge, LocationNo, Note, UBranchNo, StreetNo, ZoneNo, FirstOrder, LastOrder, LastOrderNo, ShiftOrderNo, LastOrderCash)
    VALUES (@Cust, LEFT(@Label, 50), N'أفراد', @Phone, LEFT(@Address, 100), LEFT(@Flat, 20), LEFT(@Floor, 20), @NewSign, '0', @LocationNo, '.', @Branch, 0, 0, @Date, @Date, 0, 0, 0);
    IF HAS_PERMS_BY_NAME('dbo.Customers_Log', 'OBJECT', 'INSERT') = 1
      INSERT INTO dbo.Customers_Log (CustNo, SNo, Name, CType, Phone, Address, FlatNo, FloorNo, Sign, CLedge, LocationNo, Note, UBranchNo, StreetNo, TransDate, ModifyUser)
      VALUES (@Cust, 1, LEFT(@Label, 50), N'أفراد', @Phone, LEFT(@Address, 100), LEFT(@Flat, 20), LEFT(@Floor, 20), @NewSign, '0', @LocationNo, '.', @Branch, 0, @Now, 'MARSAD');
  END
  ELSE BEGIN
    -- A customer found by phone: this order's name, address, area, floor and flat replace the saved ones, as staff do on
    -- Apex's customer screen before saving (Karim 01-11: the branch receipt printed last time's address and floor/flat;
    -- Apex prints the customer card, not the order). One Customers_Log row, like every change there.
    UPDATE dbo.Customers SET Phone = CASE WHEN ISNULL(RTRIM(Phone), '') = '' THEN @Phone ELSE Phone END, CType = ISNULL(CType, N'أفراد'), Note = ISNULL(Note, '.'),
      Name = CASE WHEN @Label <> '' THEN LEFT(@Label, 50) ELSE Name END,
      Address = CASE WHEN @Address <> '' THEN LEFT(@Address, 100) ELSE Address END,
      LocationNo = ISNULL(@LocationNo, LocationNo), UBranchNo = @Branch,   -- Karim 11-20 (receipt #31675 printed the card's old area 150): Apex prints the card, so a pickup («استلام فرع») writes the branch's pickup area on it too (the next delivery writes its own area back, like its address)
      FloorNo = CASE WHEN @Floor <> '' THEN LEFT(@Floor, 20) ELSE FloorNo END, FlatNo = CASE WHEN @Flat <> '' THEN LEFT(@Flat, 20) ELSE FlatNo END,   -- none in the order: the saved ones stay
      Sign = @NewSign
    WHERE CustNo = @Cust;
    IF HAS_PERMS_BY_NAME('dbo.Customers_Log', 'OBJECT', 'INSERT') = 1
      INSERT INTO dbo.Customers_Log (CustNo, SNo, Name, CType, Phone, Address, FlatNo, FloorNo, Sign, CLedge, LocationNo, Note, UBranchNo, StreetNo, TransDate, ModifyUser)
      SELECT CustNo, (SELECT ISNULL(MAX(SNo), 0) + 1 FROM dbo.Customers_Log WHERE CustNo = @Cust), Name, CType, Phone, Address, FlatNo, FloorNo, Sign, CLedge, LocationNo, Note, UBranchNo, StreetNo, @Now, 'MARSAD'
      FROM dbo.Customers WHERE CustNo = @Cust;
  END;
  -- The restaurant discount sits on one dish line (the top-priced one, as on Apex's own orders); the header carries the same total.
  DECLARE @DiscLine int; SELECT TOP 1 @DiscLine = SerialNo FROM @Lines WHERE ItemNo <> @ServiceItem ORDER BY Qty * Price DESC, SerialNo;
  DECLARE @S TABLE (n numeric(18,0)); DECLARE @C TABLE (n numeric(18,0));
  INSERT INTO dbo.Orders_Serials (OrderNo, OrderDate, ShiftNo) OUTPUT inserted.ShiftSerial INTO @S VALUES (@OrderNo, @Date, @Shift);
  SELECT @ShiftSerial = n FROM @S;
  INSERT INTO dbo.Orders_Checks (OrderNo) OUTPUT inserted.CheckNo INTO @C VALUES (@OrderNo);
  SELECT @CheckNo = n FROM @C;
  INSERT INTO dbo.Orders_M_Daily (OrderNo, ShiftSerial, BranchShiftSerial, TypeSerial, TakeAwayLoc, CustNo, TableNo, GuestNo, BankNo, EmpNo, OrderDate, OrderTime, UserNo,
    ComboDifference, WaiterNo, ShiftNo, TransType, SubTotal, Service, Addition, Tax, Tips, TimeIn, Discount, MinCharge, MinChargeDifference, PayWay, CashPayment, VisaPayment,
    Remarks, PosNo, DiscountType, HallNo, PrintsNo, HourNo, Closed, SerialNo, CustPayment, Changed, SNO, RecieveNo, PersonName, DepositNo, DepositValue, BranchNo, BranchOrderNo,
    ServiceRatio, TaxRatio, Hosp_Flag, PosSerial, CheckNo, ReceiveTime, Otlob, Otlob_OrderNo, OnlineType, RedeemCode, Gift, AddPoints, DeliveryTrack, o_Phone, o_CustName,
    o_Address, o_Sign, o_PersonName, MobileNo, MyFatoorah, Modified, o_LocationNo, o_FloorNo, o_FlatNo, o_StreetNo, operation_id)
  SELECT @OrderNo, @ShiftSerial, @BranchShift, @TypeSerial, t.TakeAwayLoc, @Cust, t.TableNo, t.GuestNo, 0, 0, @Date, @Time, @UserNo,
    0, 0, @Shift, t.TransType, @Sub, @Service, 0, @Tax, 0, @Time, @RestDiscount, 0, 0, @PayWay, CASE WHEN @PayWay = 'Ledge' THEN 0 ELSE @Total END, 0,
    LEFT(@Remarks, 200), @Pos, CASE WHEN @RestDiscount > 0 THEN t.DiscountType ELSE NULL END, t.HallNo, 1, DATEPART(hour, @Now), '0', NULL, CASE WHEN @PayWay = 'Ledge' THEN 0 ELSE @Total END, '0', 0, 0, '', 0, 0, @Branch, @BranchOrderNo,
    0, @TaxRatio, 0, @PosSerial, @CheckNo, @Time, t.Otlob, '', @OnlineType, '', '', 0, t.DeliveryTrack, @Phone, LEFT(@Label, 50),
    LEFT(@Address, 100), @OrderSign, '', @Phone, 0, 1, @LocationNo, LEFT(@Floor, 20), LEFT(@Flat, 20), 0, NEWID()
  FROM (SELECT TOP 1 * FROM (
          SELECT 0 AS o, TakeAwayLoc, TableNo, GuestNo, TransType, DiscountType, HallNo, Otlob, DeliveryTrack FROM dbo.Orders_M_Daily WITH (NOLOCK) WHERE OrderNo = @Tpl
          UNION ALL SELECT 0, TakeAwayLoc, TableNo, GuestNo, TransType, DiscountType, HallNo, Otlob, DeliveryTrack FROM dbo.Orders_M WITH (NOLOCK) WHERE OrderNo = @Tpl AND @TplArchive = 1
          UNION ALL SELECT 1, '', '', 1, 'Delivery', CASE WHEN @Kind = 'site' THEN '' ELSE 'voucher' END, 0, CASE WHEN @Kind = 'site' THEN 0 ELSE 1 END, 0) x ORDER BY o) t;
  IF @@ROWCOUNT <> 1 THROW 51012, 'template order disappeared', 1;
  INSERT INTO dbo.Orders_D_Daily (OrderNo, ItemNo, SerialNo, Qty, Price, Description, Combo, ItemDetailNo, Rank, ItemsCombo, ItemDiscount, ItemTime, OpenDesc, TimeVal, ItemTax, ItemService, Printed, PrintedSlip, Weight, ItemsNo, SentBy, Finished)
  SELECT @OrderNo, l.ItemNo, l.SerialNo, l.Qty, l.Price, l.Note, '0', l.ItemNo, NULL, NULL, CASE WHEN l.SerialNo = @DiscLine THEN @RestDiscount ELSE 0 END, @Time, '', 0, NULL, NULL, @PrintedFlag, @PrintedFlag, 1, 1, 0, 0 FROM @Lines l;   -- Weight 1, ItemsNo 1 on every Apex online line
  UPDATE dbo.Counter SET OrderNo = @PosSerial, PosSerial = @PosSerial, ShiftOrderNo = @ShiftSerial, OrderDate = @Date, ShiftNo = @Shift WHERE num = @Pos;
  IF @@ROWCOUNT <> 1 THROW 51013, 'counter update failed', 1;
  UPDATE dbo.Customers SET LastOrderNo = @OrderNo, ShiftOrderNo = @ShiftSerial, LastOrderCash = @Total, FirstOrder = ISNULL(FirstOrder, @Date), LastOrder = @Date,
    Total = ISNULL(Total, 0) + @Total, OrdersNo = ISNULL(OrdersNo, 0) + 1 WHERE CustNo = @Cust;
  INSERT INTO dbo.OrderLog (TOrderNo, OrderNo, OrderDate, ItemTime, TableNo, ItemNo, ItemName, Qty, Description, Status, BranchNo, WaiterName, UserName, ShiftNo, PosNo)
  VALUES (0, @OrderNo, @Date, @Time, '', '', '', 0, @Marker, 'New Order', @Branch, 'MARSAD', 'MARSAD', @Shift, @Pos);
  INSERT INTO dbo.OrderLog (TOrderNo, OrderNo, OrderDate, ItemTime, TableNo, ItemNo, ItemName, Qty, Description, Status, BranchNo, WaiterName, UserName, ShiftNo, PosNo)
  VALUES (0, @OrderNo, @Date, @Time, '', '', '', 0, '', 'Check Out', @Branch, 'MARSAD', 'MARSAD', @Shift, @Pos);
  IF @PayWay = 'Ledge'
    INSERT INTO dbo.CLedges (CustNo, OrderNo, ShiftNo, PayDate, PayTime, TotalCash, Payments, Reminder, PayType, PosNo, UserNo, BranchNo, HourNo)
    VALUES (@Cust, @OrderNo, @Shift, @Date, @Time, @Total, 0, @Total, 'Ledge', @Pos, @UserNo, @Branch, DATEPART(hour, @Now));
  -- The marker is what stops a second write of the same order: it must be stored exactly, or nothing is saved.
  IF NOT EXISTS (SELECT 1 FROM dbo.OrderLog WHERE OrderNo = @OrderNo AND Description = @Marker) THROW 51015, 'marker not stored exactly', 1;
  IF @AddPrinted = 1 INSERT INTO dbo.PrintedOrders (OrderNo, OrderDate, Printed, Modified) VALUES (@OrderNo, @Date, 0, 0);
  DECLARE @Prints bit = 0;
  IF HAS_PERMS_BY_NAME('dbo.Orders_M_Prints', 'OBJECT', 'INSERT') = 1 AND HAS_PERMS_BY_NAME('dbo.Orders_D_Prints', 'OBJECT', 'INSERT') = 1 BEGIN
    INSERT INTO dbo.Orders_M_Prints (OrderNo, PrintsNo, ShiftSerial, TypeSerial, TableNo, HallNo, GuestNo, CustNo, BankNo, EmpNo, TakeAwayLoc, Remarks, OrderDate, TimeIn, OrderTime, ReturnTime,
      UserNo, PosNo, WaiterNo, ShiftNo, TransType, PayWay, DiscountType, MinCharge, SubTotal, Tips, Service, Tax, Discount, ComboDifference, Addition, MinChargeDifference, CashPayment,
      VisaPayment, HourNo, Closed, State, Payed, SerialNo, CustPayment, Changed, SNo, RecieveNo, DelegationNo, PersonName, DepositNo, BranchNo, PosSerial, BranchOrderNo, BranchShiftSerial,
      OrderPrinted, CallCenterNo, ReceiveTime, Exclusive, TaxInvoiceNo, ManagerNo, CheckDiscount, TaxDiscount, Trans_Serial, PremiumPayment, DepositValue, CheckNo, OrderNo_Int)
    SELECT OrderNo, 1, ShiftSerial, TypeSerial, TableNo, HallNo, GuestNo, CustNo, BankNo, EmpNo, TakeAwayLoc, Remarks, OrderDate, TimeIn, OrderTime, ReturnTime,
      UserNo, PosNo, WaiterNo, ShiftNo, TransType, PayWay, DiscountType, MinCharge, SubTotal, Tips, Service, Tax, Discount, ComboDifference, Addition, MinChargeDifference, CashPayment,
      VisaPayment, HourNo, Closed, State, Payed, SerialNo, CustPayment, Changed, SNo, RecieveNo, DelegationNo, PersonName, DepositNo, BranchNo, PosSerial, BranchOrderNo, BranchShiftSerial,
      OrderPrinted, CallCenterNo, ReceiveTime, Exclusive, TaxInvoiceNo, ManagerNo, CheckDiscount, TaxDiscount, Trans_Serial, PremiumPayment, DepositValue, CheckNo, OrderNo_Int
    FROM dbo.Orders_M_Daily WHERE OrderNo = @OrderNo;
    INSERT INTO dbo.Orders_D_Prints (OrderNo, PrintsNo, ItemNo, SerialNo, Qty, Price, Description, Combo, ItemDetailNo, Rank, ItemsCombo, ItemDiscount, ItemTime, OpenDesc, TimeVal, ItemTax, ItemService, Printed, SentBy, Weight, ItemsNo)
    SELECT OrderNo, 1, ItemNo, SerialNo, Qty, Price, Description, Combo, ItemDetailNo, Rank, ItemsCombo, ItemDiscount, ItemTime, OpenDesc, TimeVal, ItemTax, ItemService, Printed, SentBy, Weight, ItemsNo
    FROM dbo.Orders_D_Daily WHERE OrderNo = @OrderNo;
    SET @Prints = 1;
  END;
  IF NOT EXISTS (SELECT 1 FROM dbo.Orders_M_Daily m JOIN dbo.Orders_Serials s ON s.OrderNo = m.OrderNo AND s.ShiftSerial = m.ShiftSerial
                 JOIN dbo.Orders_Checks c ON c.OrderNo = m.OrderNo AND c.CheckNo = m.CheckNo WHERE m.OrderNo = @OrderNo)
    THROW 51014, 'saved order failed its consistency check', 1;
  -- Atomic: clear ONLY the explicitly one-time note after saved lines and print copy. A discount split over several
  -- orders (Karim 09-11) is not cleared: the note is replaced by the one for the next order, until the last.
  IF @ConsumeCardNote = 1 BEGIN
    UPDATE dbo.Customers SET Note = CASE WHEN LEN(@NextCardNote) > 0 THEN @NextCardNote ELSE '.' END WHERE CustNo = @CardCustNo
      AND CONVERT(nvarchar(1000), Note) COLLATE Latin1_General_BIN2 = @ExpectedCardNote COLLATE Latin1_General_BIN2;
    IF @@ROWCOUNT <> 1 THROW 51034, 'customer note not cleared; order rolled back', 1;
    IF HAS_PERMS_BY_NAME('dbo.Customers_Log', 'OBJECT', 'INSERT') = 1
      INSERT INTO dbo.Customers_Log (CustNo, SNo, Name, CType, Phone, Address, FlatNo, FloorNo, Sign, CLedge, LocationNo, Note, UBranchNo, StreetNo, TransDate, ModifyUser)
      SELECT CustNo, (SELECT ISNULL(MAX(SNo), 0) + 1 FROM dbo.Customers_Log WHERE CustNo = @CardCustNo), Name, CType, Phone, Address, FlatNo, FloorNo, Sign, CLedge, LocationNo, Note, UBranchNo, StreetNo, @Now, 'MARSAD'
      FROM dbo.Customers WHERE CustNo = @CardCustNo;
  END;
  COMMIT TRANSACTION;
  SELECT 'written' AS r, @CardDiscount AS CardDiscount, @ConsumeCardNote AS CardCleared, @Prints AS Prints, @Gap AS Gap, @Short AS Short, @Before AS Before, @Service AS Service, @OrderNo AS OrderNo, @ShiftSerial AS ShiftSerial, @BranchOrderNo AS BranchOrderNo, @CheckNo AS CheckNo, @Total AS Total, @Cust AS CustNo,
    (SELECT COUNT(*) FROM dbo.Orders_M_Daily WITH (NOLOCK) WHERE BranchNo = @Branch AND BranchOrderNo = @BranchOrderNo) AS SameBranchNo;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;   -- identity gaps after a rollback are normal; never reseed
END CATCH;
'@

function Write-Order($c, $job, [string]$mode){
  $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 30
  # The lines as a table variable filled from parameters (never string-built).
  $decl = "DECLARE @Lines TABLE (SerialNo int, ItemNo varchar(20), Qty numeric(18,3), Price money, Note varchar(60));`r`n"
  $i = 0
  foreach($l in $job.items){
    $i++
    $decl += "INSERT INTO @Lines VALUES ($i, @it$i, @q$i, @p$i, @n$i);`r`n"
    [void]$cmd.Parameters.AddWithValue("@it$i", [string]$l.itemNo)
    [void]$cmd.Parameters.AddWithValue("@q$i", [decimal]$l.qty)
    $priced = $(if ($l.free -eq $true) { [decimal]0 } else { [decimal]$l.price })
    [void]$cmd.Parameters.AddWithValue("@p$i", $priced); $cmd.Parameters["@p$i"].SqlDbType = [System.Data.SqlDbType]::Money
    [void]$cmd.Parameters.AddWithValue("@n$i", [string]$l.note)
  }
  $cmd.CommandText = $decl + $Batch
  # The address loses the floor/flat parts and «، القاهرة»: Apex keeps 100 characters of it (Karim 01-11: «String or binary data would be truncated»).
  $ca = Compact-Address $job.customer
  $p = @{ '@Exec' = $(if ($mode -eq 'shadow') { 0 } else { 1 }); '@IsTest' = $(if ($mode -eq 'test') { 1 } else { 0 }); '@PayWay' = $(if ($job.payment -eq 'paid') { 'Ledge' } else { 'Cash' }); '@Floor' = $ca.floor; '@Flat' = $ca.flat; '@Pos' = $WriterPos; '@LocationNo' = [int]$job.locationNo; '@ServiceItem' = [string]$TalabatServiceItem; '@RefPos' = $(if ($mode -eq 'test') { $RefPosTest } else { $RefPos }); '@Branch' = [int]$job.branchNo
          '@Marker' = ('M' + $(if ($job.source -eq 'site') { 'S' } else { 'T' }) + ':' + $job.ref); '@DupTag' = $(if ([string]$job.label -match '#(\d{2,8})(?!\d)') { '#' + $Matches[1] } else { '' }); '@Kind' = [string]$job.source; '@Phone' = [string]$job.customer.phone
          '@Label' = [string]$job.label; '@Address' = $ca.addr; '@Sign' = [string]$job.sign; '@SignNote' = [string]$job.signNote; '@Remarks' = [string]$job.note
          '@NoTpl' = $(if ($mode -eq 'test' -and $job.noTemplate) { 1 } else { 0 }); '@AreaService' = $(if ($job.areaService -ne $null -and "$($job.areaService)" -ne '') { [decimal]$job.areaService } else { [decimal]-1 }); '@RestDiscount' = [decimal]$job.restaurantDiscount; '@Target' = $(if ($null -ne $job.targetTotal -and "$($job.targetTotal)" -ne '') { [decimal]$job.targetTotal } else { [decimal]-1 }); '@AddPrinted' = $(if ($AddPrintedOrders) { 1 } else { 0 }); '@PrintedFlag' = $PrintedFlag; '@UserNo' = $WriterUserNo; '@Pickup' = $(if ($job.pickup) { 1 } else { 0 })
          '@NotePercent' = $(if ($job.apexCustomerBenefit) { [decimal]$job.apexCustomerBenefit.percent } else { [decimal]0 })
          '@NoteAmount' = $(if ($job.apexCustomerBenefit) { [decimal]$job.apexCustomerBenefit.amount } else { [decimal]0 })
          '@CheckCardNote' = $(if ($mode -eq 'live' -and [string]$job.apexCustomerBenefit.original) { 1 } else { 0 })
          '@ConsumeCardNote' = $(if ($mode -eq 'live' -and $job.apexCustomerBenefit.oneTime) { 1 } else { 0 })
          '@CardCustNo' = $(if ([string]$job.apexCustomerBenefit.custNo -match '^\d{1,18}$') { [decimal]$job.apexCustomerBenefit.custNo } else { [decimal]0 })
          '@ExpectedCardNote' = [string]$job.apexCustomerBenefit.original
          '@NextCardNote' = [string]$job.apexCustomerBenefit.next
          '@TimeText' = (Get-Date).ToString('hh:mm:ss tt', [Globalization.CultureInfo]::GetCultureInfo('ar-EG')) }
  foreach($k in $p.Keys){ [void]$cmd.Parameters.AddWithValue($k, $p[$k]) }
  # Amounts as money (Karim 01-11, «Arithmetic overflow»): a parameter takes its size from its value, so a restaurant
  # discount of 0 became numeric(1,0) and adding the price difference to it overflowed. Money holds any amount.
  foreach($k in @('@RestDiscount', '@Target', '@AreaService', '@NoteAmount')){ $cmd.Parameters[$k].SqlDbType = [System.Data.SqlDbType]::Money }
  $cmd.Parameters['@NotePercent'].SqlDbType = [System.Data.SqlDbType]::Decimal
  $cmd.Parameters['@NotePercent'].Precision = 6; $cmd.Parameters['@NotePercent'].Scale = 2
  $cmd.Parameters['@CardCustNo'].SqlDbType = [System.Data.SqlDbType]::Decimal
  $cmd.Parameters['@CardCustNo'].Precision = 18; $cmd.Parameters['@CardCustNo'].Scale = 0
  $cmd.Parameters['@ExpectedCardNote'].SqlDbType = [System.Data.SqlDbType]::NVarChar
  $cmd.Parameters['@ExpectedCardNote'].Size = 1000
  $cmd.Parameters['@NextCardNote'].SqlDbType = [System.Data.SqlDbType]::NVarChar
  $cmd.Parameters['@NextCardNote'].Size = 1000
  $cmd.Parameters['@Phone'].SqlDbType = [System.Data.SqlDbType]::VarChar   # digits only; varchar so the customer search can use Apex's index
  $t = New-Object System.Data.DataTable; $t.Load($cmd.ExecuteReader()); return $t.Rows[0]
}

# Line prices: in shadow mode the employee's chosen items are priced from each candidate list so the shadow report
# shows which list matches Apex's own entries. test/live use only the proven source.
# Apex's items, every hour (Karim 11-19 review): a new item added on Apex is known to the Marsad without a code change.
$script:itemsAt = [datetime]::MinValue
function Push-Items {
  if (((Get-Date) - $script:itemsAt).TotalMinutes -lt 60) { return }
  $script:itemsAt = Get-Date
  $c = Open-Db 'live'
  try {
    $cmd = $c.CreateCommand(); $cmd.CommandText = 'SELECT RTRIM(ItemNo) AS no, RTRIM(ItemName) AS name, OnlinePrice AS price FROM Items WITH (NOLOCK) WHERE ItemNo IS NOT NULL'
    $t = New-Object System.Data.DataTable; $t.Load($cmd.ExecuteReader())
    $list = @(foreach ($r in $t.Rows) { @{ no = [string]$r.no; name = [string]$r.name; price = $(if ($r.price -is [DBNull]) { $null } else { [math]::Round([double]$r.price, 2) }) } })
  } finally { $c.Close() }
  if ($list.Count) { $a = Api '/api/apex-writer/items' @{ items = $list }; if ($a.added) { L "apex items: $($a.added) new" } }
}
function Price-Lines($c, $job){
  foreach($l in $job.items){
    $cmd = $c.CreateCommand(); $cmd.CommandText = 'SELECT TOP 1 i.DeliveryPrice AS dp, i.OnlinePrice AS op, ib.Price AS bp, ib.OnPrice AS bo, (SELECT MIN(Price) FROM ItemsOnlineTypes WITH (NOLOCK) WHERE ItemNo = @i AND BranchNo = @b) AS ot FROM Items i WITH (NOLOCK) LEFT JOIN ItemsBranches ib WITH (NOLOCK) ON ib.ItemNo = i.ItemNo AND ib.BranchNo = @b WHERE i.ItemNo = @i'
    [void]$cmd.Parameters.AddWithValue('@i', [string]$l.itemNo); [void]$cmd.Parameters.AddWithValue('@b', [int]$job.branchNo)
    $t = New-Object System.Data.DataTable; $t.Load($cmd.ExecuteReader())
    if (-not $t.Rows.Count) { throw ('item ' + $l.itemNo + ' not in Apex') }
    $r = $t.Rows[0]
    $cand = [ordered]@{ ItemsOnlinePrice = $r.op; ItemsOnlineTypes = $r.ot; ItemsBranchesOnPrice = $r.bo; ItemsBranchesPrice = $r.bp; ItemsDeliveryPrice = $r.dp }
    $l | Add-Member -NotePropertyName candidates -NotePropertyValue ($cand.Keys | Where-Object { $cand[$_] -isnot [DBNull] -and $cand[$_] -ne $null } | ForEach-Object { "$_=$([math]::Round([double]$cand[$_],2))" }) -Force
    # Karim 11-14: the website's orders on the ordinary delivery menu (read 11-14: call-center delivery lines = Items.DeliveryPrice).
    $v = $cand[$(if ($job.source -eq 'site') { 'ItemsDeliveryPrice' } else { $PriceSource })]   # only the proven source; no fallback to another list
    if ($v -is [DBNull] -or $v -eq $null -or [decimal]$v -le 0) { throw ('no price on Apex for item ' + $l.itemNo) }
    $l | Add-Member -NotePropertyName price -NotePropertyValue $(if ($l.free -eq $true) { [decimal]0 } else { [decimal]$v }) -Force
  }
}

# Self-test (test database or preview only, never production): a job placed in selftest.json by the Marsad team is
# run once without the server; the answer and the saved rows (read back) go to selftest_result.json.
function Self-Test {
  $f = Join-Path $here 'selftest.json'
  if (-not (Test-Path $f)) { return }
  $out = [ordered]@{ at = (Get-Date).ToString('s') }
  $c = $null
  try {
    $job = Get-Content $f -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($job.mode -eq 'fix-customer-live') {
      # Karim 01-11 (approved): put back a customer's floor/flat that the repair emptied (only these two fields, one customer).
      if (-not $AllowLive) { throw 'live mode is locked on this PC ($AllowLive)' }
      $out.mode = 'fix-customer-live'; $c = Open-Db 'live'
      $cmd = $c.CreateCommand(); $cmd.CommandText = "UPDATE dbo.Customers SET FloorNo = @f, FlatNo = @t WHERE CustNo = @n AND ISNULL(RTRIM(FloorNo), '') = '' AND ISNULL(RTRIM(FlatNo), '') = ''; SELECT 'F' k, @@ROWCOUNT n, (SELECT RTRIM(FloorNo) + '/' + RTRIM(FlatNo) FROM dbo.Customers WHERE CustNo = @n) now"
      [void]$cmd.Parameters.AddWithValue('@n', [decimal]$job.custNo); [void]$cmd.Parameters.AddWithValue('@f', [string]$job.floor); [void]$cmd.Parameters.AddWithValue('@t', [string]$job.flat)
      $rd = $cmd.ExecuteReader(); $rows = @(); while ($rd.Read()) { $h = [ordered]@{}; for ($i = 0; $i -lt $rd.FieldCount; $i++) { $h[$rd.GetName($i)] = "$($rd.GetValue($i))".Trim() }; $rows += $h }; $rd.Close()
      $out.saved = $rows; $out.ok = $true
      throw 'INSPECT_DONE'
    }
    if ($job.mode -eq 'repair-live') {
      # Karim 01-11 (approved): the writer's own orders of today saved before the fix get Apex's printed copy, and their
      # customers the fields Apex's screens read (the order's own address, area, floor, flat). Nothing else is touched.
      if (-not $AllowLive) { throw 'live mode is locked on this PC ($AllowLive)' }
      $out.mode = 'repair-live'; $c = Open-Db 'live'
      $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 60
      $cmd.CommandText = @'
SET XACT_ABORT ON;
DECLARE @Pos int = @PosIn, @U int = @UIn;
DECLARE @Todo TABLE (OrderNo numeric(18,0) PRIMARY KEY, CustNo numeric(18,0));
INSERT INTO @Todo SELECT m.OrderNo, m.CustNo FROM dbo.Orders_M_Daily m WITH (NOLOCK)
  WHERE m.PosNo = @Pos AND m.UserNo = @U AND NOT EXISTS (SELECT 1 FROM dbo.Orders_M_Prints p WITH (NOLOCK) WHERE p.OrderNo = m.OrderNo);
BEGIN TRANSACTION;
INSERT INTO dbo.Orders_M_Prints (OrderNo, PrintsNo, ShiftSerial, TypeSerial, TableNo, HallNo, GuestNo, CustNo, BankNo, EmpNo, TakeAwayLoc, Remarks, OrderDate, TimeIn, OrderTime, ReturnTime,
  UserNo, PosNo, WaiterNo, ShiftNo, TransType, PayWay, DiscountType, MinCharge, SubTotal, Tips, Service, Tax, Discount, ComboDifference, Addition, MinChargeDifference, CashPayment,
  VisaPayment, HourNo, Closed, State, Payed, SerialNo, CustPayment, Changed, SNo, RecieveNo, DelegationNo, PersonName, DepositNo, BranchNo, PosSerial, BranchOrderNo, BranchShiftSerial,
  OrderPrinted, CallCenterNo, ReceiveTime, Exclusive, TaxInvoiceNo, ManagerNo, CheckDiscount, TaxDiscount, Trans_Serial, PremiumPayment, DepositValue, CheckNo, OrderNo_Int)
SELECT m.OrderNo, 1, ShiftSerial, TypeSerial, TableNo, HallNo, GuestNo, m.CustNo, BankNo, EmpNo, TakeAwayLoc, Remarks, OrderDate, TimeIn, OrderTime, NULL,
  UserNo, PosNo, 0, ShiftNo, TransType, PayWay, DiscountType, MinCharge, SubTotal, Tips, Service, Tax, Discount, ComboDifference, Addition, MinChargeDifference, CashPayment,
  VisaPayment, HourNo, Closed, State, Payed, SerialNo, CustPayment, Changed, SNo, RecieveNo, DelegationNo, '', DepositNo, BranchNo, PosSerial, BranchOrderNo, BranchShiftSerial,
  OrderPrinted, CallCenterNo, ReceiveTime, Exclusive, TaxInvoiceNo, ManagerNo, CheckDiscount, TaxDiscount, Trans_Serial, PremiumPayment, DepositValue, CheckNo, OrderNo_Int
FROM dbo.Orders_M_Daily m JOIN @Todo t ON t.OrderNo = m.OrderNo;
INSERT INTO dbo.Orders_D_Prints (OrderNo, PrintsNo, ItemNo, SerialNo, Qty, Price, Description, Combo, ItemDetailNo, Rank, ItemsCombo, ItemDiscount, ItemTime, OpenDesc, TimeVal, ItemTax, ItemService, Printed, SentBy, Weight, ItemsNo)
SELECT d.OrderNo, 1, ItemNo, SerialNo, Qty, Price, Description, Combo, ItemDetailNo, Rank, ItemsCombo, ItemDiscount, ItemTime, OpenDesc, TimeVal, ItemTax, ItemService, Printed, SentBy, Weight, ItemsNo
FROM dbo.Orders_D_Daily d JOIN @Todo t ON t.OrderNo = d.OrderNo;
-- Each customer once, from the newest of these orders: the order's address (without the floor/flat parts), area, floor, flat, branch.
DECLARE @Cu TABLE (CustNo numeric(18,0) PRIMARY KEY, OrderNo numeric(18,0));
INSERT INTO @Cu SELECT CustNo, MAX(OrderNo) FROM @Todo WHERE CustNo IS NOT NULL GROUP BY CustNo;
UPDATE c SET Phone = CASE WHEN ISNULL(RTRIM(c.Phone), '') = '' THEN RTRIM(ISNULL(NULLIF(RTRIM(c.Mobile), ''), m.o_Phone)) ELSE c.Phone END,
  CType = ISNULL(c.CType, N'أفراد'), Note = ISNULL(c.Note, '.'), CLedge = ISNULL(c.CLedge, '0'), StreetNo = ISNULL(c.StreetNo, 0), ZoneNo = ISNULL(c.ZoneNo, 0),
  Name = LEFT(RTRIM(m.o_CustName), 50),
  Address = LEFT(RTRIM(CASE WHEN CHARINDEX(N' — الدور', m.o_Address) > 0 THEN LEFT(m.o_Address, CHARINDEX(N' — الدور', m.o_Address) - 1)
                            WHEN CHARINDEX(N' — الشقة', m.o_Address) > 0 THEN LEFT(m.o_Address, CHARINDEX(N' — الشقة', m.o_Address) - 1) ELSE m.o_Address END), 200),
  LocationNo = ISNULL(m.o_LocationNo, c.LocationNo), UBranchNo = m.BranchNo, FloorNo = LEFT(RTRIM(m.o_FloorNo), 20), FlatNo = LEFT(RTRIM(m.o_FlatNo), 20)
FROM dbo.Customers c JOIN @Cu u ON u.CustNo = c.CustNo JOIN dbo.Orders_M_Daily m ON m.OrderNo = u.OrderNo;
INSERT INTO dbo.Customers_Log (CustNo, SNo, Name, CType, Phone, Address, FlatNo, FloorNo, Sign, CLedge, LocationNo, Note, UBranchNo, StreetNo, TransDate, ModifyUser)
SELECT c.CustNo, (SELECT ISNULL(MAX(SNo), 0) + 1 FROM dbo.Customers_Log l WHERE l.CustNo = c.CustNo), c.Name, c.CType, c.Phone, c.Address, c.FlatNo, c.FloorNo, c.Sign, c.CLedge, c.LocationNo, c.Note, c.UBranchNo, c.StreetNo, GETDATE(), 'MARSAD'
FROM dbo.Customers c JOIN @Cu u ON u.CustNo = c.CustNo;
COMMIT;
SELECT 'R' k, t.OrderNo, t.CustNo, (SELECT COUNT(*) FROM dbo.Orders_M_Prints p WHERE p.OrderNo = t.OrderNo) mp, (SELECT COUNT(*) FROM dbo.Orders_D_Prints p WHERE p.OrderNo = t.OrderNo) dp,
  RTRIM(c.Phone) ph, RTRIM(c.CType) ct, c.LocationNo, c.UBranchNo, RTRIM(c.FloorNo) fl, RTRIM(c.FlatNo) ft, RTRIM(c.Address) adr FROM @Todo t LEFT JOIN dbo.Customers c ON c.CustNo = t.CustNo;
'@
      [void]$cmd.Parameters.AddWithValue('@PosIn', [int]$WriterPos); [void]$cmd.Parameters.AddWithValue('@UIn', [int]$WriterUserNo)
      $rd = $cmd.ExecuteReader(); $rows = @(); while ($rd.Read()) { $h = [ordered]@{}; for ($i = 0; $i -lt $rd.FieldCount; $i++) { $h[$rd.GetName($i)] = "$($rd.GetValue($i))".Trim() }; $rows += $h }; $rd.Close()
      $out.saved = $rows; $out.ok = $true
      throw 'INSPECT_DONE'
    }
    if ($job.mode -eq 'inspect-menu') {
      # Read-only, production: the Apex items sold online (number, name, online price, group), for the menu mapping.
      $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[0]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec)))
      try { $c.Open() } catch { $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[1]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec))); $c.Open() }
      $out.mode = 'inspect-menu'; $rows = @()
      $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 30
      $cmd.CommandText = "SELECT RTRIM(i.ItemNo) AS no, RTRIM(i.ItemName) AS nm, i.OnlinePrice AS op, i.GroupNo AS g, ISNULL(i.StopItem,0) AS st, ISNULL(i.StopOnline,0) AS so, (SELECT COUNT(*) FROM Orders_D_Daily d WITH (NOLOCK) JOIN Orders_M_Daily m WITH (NOLOCK) ON m.OrderNo = d.OrderNo WHERE d.ItemNo = i.ItemNo AND ISNULL(m.OnlineType,'') <> '') AS sold FROM Items i WITH (NOLOCK) WHERE ISNULL(i.OnlinePrice,0) > 0 ORDER BY i.ItemNo"
      $rd = $cmd.ExecuteReader(); while ($rd.Read()) { $rows += ,@("$($rd['no'])", "$($rd['nm'])", [double]$rd['op'], "$($rd['g'])", [int]$rd['st'], [int]$rd['so'], [int]$rd['sold']) }; $rd.Close()
      $out.saved = $rows; $out.ok = $true
      throw 'INSPECT_DONE'
    }
    if ($job.mode -eq 'inspect-user') {
      # Read-only, production: the Apex user named MARSAD (the user the writer saves orders under).
      $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[0]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec)))
      try { $c.Open() } catch { $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[1]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec))); $c.Open() }
      $out.mode = 'inspect-user'; $rows = @()
      $cmd = $c.CreateCommand(); $cmd.CommandText = "SELECT t.name AS tb, (SELECT TOP 1 c2.name FROM sys.columns c2 WHERE c2.object_id = t.object_id AND c2.name IN ('UserName','Name','UName','LoginName','User_Name') ORDER BY CASE c2.name WHEN 'UserName' THEN 0 ELSE 1 END) AS nc FROM sys.tables t WHERE EXISTS (SELECT 1 FROM sys.columns c WHERE c.object_id = t.object_id AND c.name = 'UserNo') AND EXISTS (SELECT 1 FROM sys.columns c WHERE c.object_id = t.object_id AND c.name IN ('UserName','Name','UName','LoginName','User_Name')) AND t.name NOT LIKE '%Log%' AND t.name NOT LIKE 'Orders%'"
      $tabs = New-Object System.Data.DataTable; $tabs.Load($cmd.ExecuteReader())
      foreach($t in $tabs.Rows){
        try { $q = $c.CreateCommand(); $q.CommandText = "SELECT TOP 5 UserNo, [$($t.nc)] AS nm FROM [$($t.tb)] WITH (NOLOCK) WHERE [$($t.nc)] LIKE '%MARSAD%'"; $rd = $q.ExecuteReader(); while ($rd.Read()) { $rows += [ordered]@{ table = $t.tb; UserNo = "$($rd.GetValue(0))"; name = "$($rd.GetValue(1))".Trim() } }; $rd.Close() } catch { $rows += @{ table = $t.tb; error = $_.Exception.Message } }
      }
      $out.saved = $rows; $out.ok = $true
      throw 'INSPECT_DONE'
    }
    if ($job.mode -eq 'inspect-serial') {
      # Read-only, production: today's order numbering columns (numbers and times only, no customer columns) — to see
      # where a serial jumped and which order did it.
      $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[0]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec)))
      try { $c.Open() } catch { $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[1]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec))); $c.Open() }
      $out.mode = 'inspect-serial'; $rows = @()
      foreach($q in @("SELECT 'M' k, OrderNo, BranchNo, PosNo, UserNo, ShiftNo, OrderDate, TimeIn, OrderTime, ShiftSerial, BranchShiftSerial, TypeSerial, SNo, SerialNo, BranchOrderNo, RecieveNo, PosSerial, CheckNo, RTRIM(PayWay) PayWay, OnlineType, TransType FROM Orders_M_Daily WITH (NOLOCK) ORDER BY TimeIn",
                      "SELECT 'S' k, * FROM Orders_Serials WITH (NOLOCK) WHERE OrderNo IN (SELECT OrderNo FROM Orders_M_Daily WITH (NOLOCK))",
                      "SELECT 'T' k, create_date AS sql_started FROM sys.databases WHERE name = 'tempdb'",
                      "SELECT 'I' k, IDENT_CURRENT('Orders_Serials') AS ident_now, IDENT_INCR('Orders_Serials') AS incr")){
        try { $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 30; $cmd.CommandText = $q; $rd = $cmd.ExecuteReader(); while ($rd.Read()) { $h = [ordered]@{}; for ($i = 0; $i -lt $rd.FieldCount; $i++) { $h[$rd.GetName($i)] = "$($rd.GetValue($i))".Trim() }; $rows += $h }; $rd.Close() } catch { $rows += @{ error = $_.Exception.Message } }
      }
      $out.saved = $rows; $out.ok = $true
      throw 'INSPECT_DONE'
    }
    if ($job.mode -eq 'inspect-server') {
      # Read-only: why SQL Server restarted (its own error log around the restart) and its version. Fails quietly without the right.
      $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[0]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec)))
      try { $c.Open() } catch { $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[1]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec))); $c.Open() }
      $out.mode = 'inspect-server'; $rows = @()
      foreach($q in @("SELECT 'V' k, CAST(SERVERPROPERTY('ProductVersion') AS varchar(30)) ver, CAST(SERVERPROPERTY('Edition') AS varchar(60)) ed, (SELECT create_date FROM sys.databases WHERE name = 'tempdb') started",
                      "EXEC sys.sp_readerrorlog 0, 1",
                      "EXEC sys.sp_readerrorlog 1, 1",
                      "SELECT 'J' k, j.name, h.run_date, h.run_time, h.run_status, h.message FROM msdb.dbo.sysjobhistory h JOIN msdb.dbo.sysjobs j ON j.job_id = h.job_id WHERE h.run_date >= 20261031")){
        try { $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 30; $cmd.CommandText = $q; $rd = $cmd.ExecuteReader(); while ($rd.Read()) { $h = [ordered]@{ q = $q.Substring(0, [math]::Min(30, $q.Length)) }; for ($i = 0; $i -lt $rd.FieldCount; $i++) { $h[$rd.GetName($i)] = "$($rd.GetValue($i))".Trim() }; $rows += $h }; $rd.Close() } catch { $rows += @{ q = $q.Substring(0, [math]::Min(30, $q.Length)); error = $_.Exception.Message } }
      }
      $out.saved = $rows; $out.ok = $true
      throw 'INSPECT_DONE'
    }
    if ($job.mode -eq 'inspect-stop') {
      # Read-only, production: how Apex stops an item (globally and per branch) — columns and counts only.
      $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[0]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec)))
      try { $c.Open() } catch { $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[1]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec))); $c.Open() }
      $out.mode = 'inspect-stop'; $rows = @()
      foreach($q in @("SELECT 'C' k, t.name tb, c.name col, ty.name tp FROM sys.columns c JOIN sys.tables t ON t.object_id = c.object_id JOIN sys.types ty ON ty.user_type_id = c.user_type_id WHERE t.name IN ('ItemsBranches','ItemsOnlineTypes') OR (t.name = 'Items' AND (c.name LIKE '%Stop%' OR c.name LIKE '%Active%' OR c.name LIKE '%Avail%' OR c.name LIKE '%Hide%'))",
                      "SELECT 'S' k, SUM(CASE WHEN ISNULL(StopItem,0)<>0 THEN 1 ELSE 0 END) stopItem, SUM(CASE WHEN ISNULL(StopOnline,0)<>0 THEN 1 ELSE 0 END) stopOnline, COUNT(*) n FROM Items WITH (NOLOCK)",
                      "SELECT TOP 20 'B' k, * FROM ItemsBranches WITH (NOLOCK) WHERE ItemNo IN ('0108040','0107013','0201003','0101006')",
                      "SELECT 'T' k, t.name tb FROM sys.tables t WHERE t.name LIKE '%Stop%' OR t.name LIKE '%Avail%' OR t.name LIKE 'ItemsBranch%'",
                      "SELECT 'SC' k, t.name tb, c.name col, ty.name tp, c.is_identity idn FROM sys.columns c JOIN sys.tables t ON t.object_id = c.object_id JOIN sys.types ty ON ty.user_type_id = c.user_type_id WHERE t.name IN ('StoppedItems','StoppedItems_Trans','StoppedItemsDetails','StopReasons','StoppedBranches') ORDER BY t.name, c.column_id",
                      "SELECT 'R1' k, COUNT(*) n FROM StoppedItems WITH (NOLOCK)",
                      "SELECT TOP 8 'R2' k, * FROM StoppedItems WITH (NOLOCK)",
                      "SELECT TOP 8 'R3' k, * FROM StoppedItems_Trans WITH (NOLOCK) ORDER BY 2 DESC",
                      "SELECT TOP 8 'R4' k, * FROM StoppedItemsDetails WITH (NOLOCK)",
                      "SELECT TOP 10 'R5' k, * FROM StopReasons WITH (NOLOCK)",
                      "SELECT 'TR' k, OBJECT_NAME(parent_id) t, name FROM sys.triggers WHERE OBJECT_NAME(parent_id) LIKE 'Stopped%'")){
        try { $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 30; $cmd.CommandText = $q; $rd = $cmd.ExecuteReader(); while ($rd.Read()) { $h = [ordered]@{}; for ($i = 0; $i -lt $rd.FieldCount; $i++) { $h[$rd.GetName($i)] = "$($rd.GetValue($i))".Trim() }; $rows += $h }; $rd.Close() } catch { $rows += @{ q = $q.Substring(0, 40); error = $_.Exception.Message } }
      }
      $out.saved = $rows; $out.ok = $true
      throw 'INSPECT_DONE'
    }
    if ($job.mode -eq 'inspect-loc') {
      # Read-only, production: where the delivery area of an order is (Karim 01-11: area and comment missing in alerts of Talabat orders).
      $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[0]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec)))
      try { $c.Open() } catch { $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[1]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec))); $c.Open() }
      $out.mode = 'inspect-loc'; $rows = @()
      foreach($q in @("SELECT 'LT' k, t.name tb, (SELECT SUM(p.rows) FROM sys.partitions p WHERE p.object_id = t.object_id AND p.index_id IN (0,1)) n FROM sys.tables t WHERE EXISTS (SELECT 1 FROM sys.columns c WHERE c.object_id = t.object_id AND c.name = 'LocationNo')",
                      "SELECT 'LC' k, t.name tb, c.name col, ty.name tp FROM sys.columns c JOIN sys.tables t ON t.object_id = c.object_id JOIN sys.types ty ON ty.user_type_id = c.user_type_id WHERE t.name IN ('LocationBranches','LocationServices','Location')",
                      "SELECT TOP 12 'L2' k, * FROM LocationBranches WITH (NOLOCK) WHERE LocationNo IN (218, 331, 354, 370, 371, 372)",
                      "SELECT TOP 12 'L3' k, * FROM LocationServices WITH (NOLOCK) WHERE LocationNo IN (218, 331, 354, 370, 371, 372)",
                      "SELECT TOP 6 'L4' k, * FROM Location WITH (NOLOCK) ORDER BY LocationNo DESC",
                      "SELECT 'LB' k, BranchNo, COUNT(*) n, MIN(LocationNo) mn, MAX(LocationNo) mx FROM Location WITH (NOLOCK) GROUP BY BranchNo",
                      "SELECT 'OC' k, c.name col FROM sys.columns c WHERE c.object_id = OBJECT_ID('Orders_M_Daily') AND (c.name LIKE '%Loc%' OR c.name LIKE '%Area%' OR c.name LIKE '%Zone%' OR c.name LIKE '%Region%' OR c.name LIKE '%Addr%' OR c.name LIKE '%Rem%' OR c.name LIKE '%Note%' OR c.name LIKE '%Comment%')",
                      "SELECT TOP 40 'O' k, m.OrderNo, m.ShiftSerial, m.BranchNo, m.OnlineType, m.TimeIn, m.o_LocationNo, (SELECT TOP 1 RTRIM(l.LocationName) FROM Location l WITH (NOLOCK) WHERE l.LocationNo = m.o_LocationNo) AS anyBranchLoc, (SELECT TOP 1 RTRIM(l.LocationName) FROM Location l WITH (NOLOCK) WHERE l.LocationNo = m.o_LocationNo AND l.BranchNo = m.BranchNo) AS sameBranchLoc, LEN(RTRIM(ISNULL(m.Remarks,''))) AS remLen, LEFT(RTRIM(ISNULL(m.Remarks,'')), 60) AS rem FROM Orders_M_Daily m WITH (NOLOCK) ORDER BY m.OrderNo DESC")){
        try { $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 30; $cmd.CommandText = $q; $rd = $cmd.ExecuteReader(); while ($rd.Read()) { $h = [ordered]@{}; for ($i = 0; $i -lt $rd.FieldCount; $i++) { $h[$rd.GetName($i)] = "$($rd.GetValue($i))".Trim() }; $rows += $h }; $rd.Close() } catch { $rows += @{ q = $q.Substring(0, 40); error = $_.Exception.Message } }
      }
      $out.saved = $rows; $out.ok = $true
      throw 'INSPECT_DONE'
    }
    if ($job.mode -eq 'inspect-cols') {
      # Read-only, production: the numeric column sizes the writer fills (an «Arithmetic overflow» on 01-11), and the writer's own orders today.
      $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[0]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec)))
      try { $c.Open() } catch { $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[1]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec))); $c.Open() }
      $out.mode = 'inspect-cols'; $rows = @()
      foreach($q in @("SELECT 'NC' k, t.name tb, c.name col, ty.name tp, c.precision pr, c.scale sc FROM sys.columns c JOIN sys.tables t ON t.object_id = c.object_id JOIN sys.types ty ON ty.user_type_id = c.user_type_id WHERE t.name IN ('Orders_M_Daily','Orders_D_Daily','Customers','Orders_Serials','Orders_Checks','CLedges','OrderLog','Counter','PrintedOrders') AND ty.name IN ('numeric','decimal','int','smallint','tinyint','money','smallmoney') AND (ty.name NOT IN ('numeric','decimal') OR c.precision < 18 OR c.scale > 0)",
                      "SELECT 'MX' k, MAX(ShiftSerial) ss, MAX(BranchShiftSerial) bss, MAX(TypeSerial) ts, MAX(BranchOrderNo) bon, MAX(PosSerial) ps, MAX(CheckNo) cn, MAX(OrderNo) mo, MAX(CustNo) cu FROM Orders_M_Daily WITH (NOLOCK)",
                      "SELECT 'CX' k, MAX(CustNo) cu FROM Customers WITH (NOLOCK)",
                      "SELECT 'W' k, m.OrderNo, m.ShiftSerial, m.BranchShiftSerial, m.TypeSerial, m.BranchNo, m.BranchOrderNo, m.PosNo, m.PosSerial, m.CheckNo, m.CustNo, m.SubTotal, m.Service, m.Tax, m.Discount, RTRIM(m.PayWay) pw, m.TimeIn FROM Orders_M_Daily m WITH (NOLOCK) WHERE m.OrderNo IN (SELECT OrderNo FROM OrderLog WITH (NOLOCK) WHERE Status = 'MARSAD')")){
        try { $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 30; $cmd.CommandText = $q; $rd = $cmd.ExecuteReader(); while ($rd.Read()) { $h = [ordered]@{}; for ($i = 0; $i -lt $rd.FieldCount; $i++) { $h[$rd.GetName($i)] = "$($rd.GetValue($i))".Trim() }; $rows += $h }; $rd.Close() } catch { $rows += @{ q = $q.Substring(0, 40); error = $_.Exception.Message } }
      }
      $out.saved = $rows; $out.ok = $true
      throw 'INSPECT_DONE'
    }
    if ($job.mode -eq 'inspect-tal') {
      # Read-only, production: how staff enter Talabat orders today (sub, service, tax, discount, total, lines) — to match the writer to it.
      $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[0]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec)))
      try { $c.Open() } catch { $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[1]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec))); $c.Open() }
      $out.mode = 'inspect-tal'; $rows = @()
      foreach($q in @("SELECT TOP 60 'T' k, m.OrderNo, m.ShiftSerial, m.BranchNo, RTRIM(m.OnlineType) ot, RTRIM(m.PayWay) pw, m.SubTotal, m.Service, m.Tax, m.Discount, (m.SubTotal + m.Service + m.Tax - m.Discount) AS tot, m.o_LocationNo, LEFT(RTRIM(ISNULL(m.o_Sign,'')),60) sign, m.UserNo, m.TimeIn, (SELECT COUNT(*) FROM Orders_D_Daily d WITH (NOLOCK) WHERE d.OrderNo = m.OrderNo) lines, (SELECT SUM(d.ItemDiscount) FROM Orders_D_Daily d WITH (NOLOCK) WHERE d.OrderNo = m.OrderNo) idisc FROM Orders_M_Daily m WITH (NOLOCK) WHERE m.OnlineType LIKE 'TALABAT%' ORDER BY m.OrderNo DESC")){
        try { $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 30; $cmd.CommandText = $q; $rd = $cmd.ExecuteReader(); while ($rd.Read()) { $h = [ordered]@{}; for ($i = 0; $i -lt $rd.FieldCount; $i++) { $h[$rd.GetName($i)] = "$($rd.GetValue($i))".Trim() }; $rows += $h }; $rd.Close() } catch { $rows += @{ q = $q.Substring(0, 40); error = $_.Exception.Message } }
      }
      $out.saved = $rows; $out.ok = $true
      throw 'INSPECT_DONE'
    }
    if ($job.mode -eq 'inspect-find') {
      # Read-only: today's online orders whose name fields hold given Talabat codes (how they were written, for matching).
      $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[0]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec)))
      try { $c.Open() } catch { $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[1]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec))); $c.Open() }
      $out.mode = 'inspect-find'; $rows = @()
      foreach($q in @("SELECT TOP 40 'O' k, m.OrderNo, m.ShiftSerial, m.BranchNo, RTRIM(m.OnlineType) ot, m.TimeIn, m.PosNo, m.UserNo, RTRIM(ISNULL(m.o_CustName,'')) cn, RTRIM(ISNULL(m.o_PersonName,'')) pn, RTRIM(ISNULL(m.PersonName,'')) pn2, (m.SubTotal + m.Service + m.Tax - m.Discount) tot FROM Orders_M_Daily m WITH (NOLOCK) WHERE m.OnlineType LIKE 'TALABAT%' AND (m.o_CustName LIKE '%9314%' OR m.o_CustName LIKE '%9315%' OR m.o_CustName LIKE '%9316%' OR m.o_CustName LIKE '%3495%' OR m.PersonName LIKE '%9314%' OR m.PersonName LIKE '%3495%' OR m.o_PersonName LIKE '%9314%' OR m.o_PersonName LIKE '%3495%' OR m.o_PersonName LIKE '%9315%' OR m.o_PersonName LIKE '%9316%')",
                      "SELECT TOP 30 'R' k, m.OrderNo, m.ShiftSerial, m.BranchNo, RTRIM(m.OnlineType) ot, m.TimeIn, RTRIM(ISNULL(m.o_CustName,'')) cn, RTRIM(ISNULL(m.o_PersonName,'')) pn, (m.SubTotal + m.Service + m.Tax - m.Discount) tot FROM Orders_M_Daily m WITH (NOLOCK) WHERE m.OnlineType LIKE 'TALABAT%' ORDER BY m.OrderNo DESC")){
        try { $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 30; $cmd.CommandText = $q; $rd = $cmd.ExecuteReader(); while ($rd.Read()) { $h = [ordered]@{}; for ($i = 0; $i -lt $rd.FieldCount; $i++) { $h[$rd.GetName($i)] = "$($rd.GetValue($i))".Trim() }; $rows += $h }; $rd.Close() } catch { $rows += @{ q = $q.Substring(0, 40); error = $_.Exception.Message } }
      }
      $out.saved = $rows; $out.ok = $true
      throw 'INSPECT_DONE'
    }
    if ($job.mode -eq 'inspect-idx') {
      # Read-only: the indexes of the archive (Orders_M), to know if «yesterday's» order can be found cheaply.
      $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[0]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec)))
      try { $c.Open() } catch { $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[1]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec))); $c.Open() }
      $out.mode = 'inspect-idx'; $rows = @()
      foreach($q in @("SELECT 'F' k, RTRIM(OnlineType) ot, RTRIM(PayWay) pw, RTRIM(ISNULL(TakeAwayLoc,'')) tal, RTRIM(ISNULL(TableNo,'')) tn, GuestNo, RTRIM(ISNULL(TransType,'')) tt, ISNULL(CONVERT(varchar(20), DiscountType),'NULL') dt, ISNULL(CONVERT(varchar(20), HallNo),'NULL') hn, ISNULL(CONVERT(varchar(20), Otlob),'NULL') ob, ISNULL(CONVERT(varchar(20), DeliveryTrack),'NULL') dtr, TaxRatio, COUNT(*) n FROM Orders_M_Daily WITH (NOLOCK) WHERE OnlineType IS NOT NULL AND RTRIM(OnlineType) <> '' AND PosNo <> 70 GROUP BY RTRIM(OnlineType), RTRIM(PayWay), RTRIM(ISNULL(TakeAwayLoc,'')), RTRIM(ISNULL(TableNo,'')), GuestNo, RTRIM(ISNULL(TransType,'')), ISNULL(CONVERT(varchar(20), DiscountType),'NULL'), ISNULL(CONVERT(varchar(20), HallNo),'NULL'), ISNULL(CONVERT(varchar(20), Otlob),'NULL'), ISNULL(CONVERT(varchar(20), DeliveryTrack),'NULL'), TaxRatio")){
        try { $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 30; $cmd.CommandText = $q; $rd = $cmd.ExecuteReader(); while ($rd.Read()) { $h = [ordered]@{}; for ($i = 0; $i -lt $rd.FieldCount; $i++) { $h[$rd.GetName($i)] = "$($rd.GetValue($i))".Trim() }; $rows += $h }; $rd.Close() } catch { $rows += @{ q = $q.Substring(0, 40); error = $_.Exception.Message } }
      }
      $out.saved = $rows; $out.ok = $true
      throw 'INSPECT_DONE'
    }
    if ($job.mode -eq 'inspect-lines') {
      # Read-only, production: every online order line today with the price staff's Apex used and the item's price lists — to check the writer prices the same.
      $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[0]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec)))
      try { $c.Open() } catch { $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[1]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec))); $c.Open() }
      $out.mode = 'inspect-lines'; $rows = @()
      foreach($q in @("SELECT 'L' k, m.OrderNo, m.BranchNo, RTRIM(m.OnlineType) ot, m.UserNo, d.ItemNo, d.Qty, d.Price, d.ItemDiscount, i.OnlinePrice op, i.DeliveryPrice dp, ib.Price bp, ib.OnPrice bo, (SELECT MIN(Price) FROM ItemsOnlineTypes x WITH (NOLOCK) WHERE x.ItemNo = d.ItemNo AND x.BranchNo = m.BranchNo) ot2, ISNULL(i.StopItem,0) st FROM Orders_M_Daily m WITH (NOLOCK) JOIN Orders_D_Daily d WITH (NOLOCK) ON d.OrderNo = m.OrderNo LEFT JOIN Items i WITH (NOLOCK) ON i.ItemNo = d.ItemNo LEFT JOIN ItemsBranches ib WITH (NOLOCK) ON ib.ItemNo = d.ItemNo AND ib.BranchNo = m.BranchNo WHERE m.OnlineType IS NOT NULL AND RTRIM(m.OnlineType) <> ''",
                      "SELECT 'M' k, m.OrderNo, m.BranchNo, RTRIM(m.OnlineType) ot, RTRIM(m.PayWay) pw, m.SubTotal, m.Service, m.Tax, m.Discount, m.TaxRatio, m.o_LocationNo, m.UserNo FROM Orders_M_Daily m WITH (NOLOCK) WHERE m.OnlineType IS NOT NULL AND RTRIM(m.OnlineType) <> ''")){
        try { $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 30; $cmd.CommandText = $q; $rd = $cmd.ExecuteReader(); while ($rd.Read()) { $h = [ordered]@{}; for ($i = 0; $i -lt $rd.FieldCount; $i++) { $h[$rd.GetName($i)] = "$($rd.GetValue($i))".Trim() }; $rows += $h }; $rd.Close() } catch { $rows += @{ q = $q.Substring(0, 40); error = $_.Exception.Message } }
      }
      $out.saved = $rows; $out.ok = $true
      throw 'INSPECT_DONE'
    }
    if ($job.mode -eq 'inspect-diff') {
      # Read-only, production (Karim 01-11: our orders open empty in Apex — customer, tracking, receipt): our orders next to
      # staff's own Talabat orders of today, every column, and which tables hold rows for each order / customer.
      $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[0]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec)))
      try { $c.Open() } catch { $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[1]);Database=Resturant;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec))); $c.Open() }
      $out.mode = 'inspect-diff'; $rows = @()
      $rd2 = { param($q, $t) try { $cmd = $c.CreateCommand(); $cmd.CommandTimeout = $t; $cmd.CommandText = $q; $rd = $cmd.ExecuteReader(); $res = @(); while ($rd.Read()) { $h = [ordered]@{}; for ($i = 0; $i -lt $rd.FieldCount; $i++) { $h[$rd.GetName($i)] = "$($rd.GetValue($i))".Trim() }; $res += $h }; $rd.Close(); return ,$res } catch { return ,@(@{ error = $_.Exception.Message; q = $q.Substring(0, [Math]::Min(120, $q.Length)) }) } }
      # Extra read-only questions (the reader login can only read): SELECT statements only.
      if ($job.queries) { foreach ($q in @($job.queries)) { if ("$q" -match '^\s*SELECT\s' -and "$q" -notmatch '(?i)\b(insert|update|delete|merge|drop|alter|exec|execute|truncate|create|grant|into)\b') { foreach ($r in (& $rd2 "$q" 15)) { $rows += $r } } else { $rows += @{ error = 'not a plain SELECT'; q = "$q" } } }; $out.saved = $rows; $out.ok = $true; throw 'INSPECT_DONE' }
      $ours = @($job.ours | ForEach-Object { [int]$_ })
      $wu = [int]$WriterUserNo
      $manual = @((& $rd2 "SELECT TOP 3 OrderNo FROM Orders_M_Daily WITH (NOLOCK) WHERE RTRIM(ISNULL(OnlineType,'')) <> '' AND UserNo <> $wu AND OrderNo NOT IN ($($ours -join ',')) AND o_CustName LIKE '%#%' ORDER BY OrderNo DESC" 15) | ForEach-Object { [int]$_.OrderNo })
      $all = @($ours + $manual) | Where-Object { $_ -gt 0 }
      $list = $all -join ','
      $out.ours = $ours; $out.manual = $manual
      foreach ($r in (& $rd2 "SELECT 'M' k, * FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderNo IN ($list)" 15)) { $rows += $r }
      foreach ($r in (& $rd2 "SELECT 'D' k, * FROM Orders_D_Daily WITH (NOLOCK) WHERE OrderNo IN ($list)" 15)) { $rows += $r }
      foreach ($r in (& $rd2 "SELECT 'C' k, c.* FROM Customers c WITH (NOLOCK) WHERE c.CustNo IN (SELECT CustNo FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderNo IN ($list))" 15)) { $rows += $r }
      # Every table with an order / customer column: rows for each of these orders (small or indexed tables only).
      $cols = & $rd2 @"
SELECT t.name tb, c.name col, SUM(p.rows) n,
  MAX(CASE WHEN ic.key_ordinal = 1 THEN 1 ELSE 0 END) ix
FROM sys.tables t JOIN sys.columns c ON c.object_id = t.object_id
JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0,1)
LEFT JOIN sys.index_columns ic ON ic.object_id = t.object_id AND ic.column_id = c.column_id
WHERE c.name IN ('OrderNo','TOrderNo','Order_No','OrderID','CustNo','CustomerNo')
GROUP BY t.name, c.name
"@ 20
      $cust = @((& $rd2 "SELECT OrderNo, CustNo FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderNo IN ($list)" 15))
      $custList = (@($cust | ForEach-Object { [int]$_.CustNo }) | Where-Object { $_ -gt 0 }) -join ','
      foreach ($t in $cols) {
        if ($t.error) { $rows += $t; continue }
        $isCust = $t.col -in @('CustNo','CustomerNo')
        $vals = if ($isCust) { $custList } else { $list }
        if (-not $vals) { continue }
        if ([long]$t.n -gt 300000 -and $t.ix -ne '1') { $rows += [ordered]@{ k = 'T'; tb = $t.tb; col = $t.col; n = $t.n; skipped = 'big' }; continue }
        foreach ($r in (& $rd2 "SELECT 'T' k, '$($t.tb)' tb, '$($t.col)' col, CONVERT(varchar(20), [$($t.col)]) v, COUNT(*) cnt FROM [$($t.tb)] WITH (NOLOCK) WHERE [$($t.col)] IN ($vals) GROUP BY [$($t.col)]" 8)) { $rows += $r }
      }
      $out.saved = $rows; $out.ok = $true
      throw 'INSPECT_DONE'
    }
    if ($job.mode -eq 'inspect-print') {
      # Read-only, test copy: the print flags Apex's own client left on the orders it created there (no branch printer runs on the test copy).
      $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[0]);Database=Resturant_Test;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec)))
      try { $c.Open() } catch { $c = New-Object System.Data.SqlClient.SqlConnection("Server=$($Servers[1]);Database=Resturant_Test;Application Name=MarsadApexWriter-inspect;Connect Timeout=10", (New-Object System.Data.SqlClient.SqlCredential('marsad_reader', $readerSec))); $c.Open() }
      $out.mode = 'inspect-print'; $rows = @()
      foreach($q in @("SELECT 'PO' k, OrderNo, OrderDate, Printed, Modified FROM PrintedOrders WITH (NOLOCK) WHERE OrderNo BETWEEN 290 AND 710",
                      "SELECT 'DD' k, OrderNo, ItemNo, Printed, PrintedSlip, SentBy FROM Orders_D_Daily WITH (NOLOCK) WHERE OrderNo BETWEEN 290 AND 710",
                      "SELECT 'DA' k, OrderNo, ItemNo, Printed, PrintedSlip, SentBy FROM Orders_D WITH (NOLOCK) WHERE OrderNo BETWEEN 290 AND 300",
                      "SELECT 'MA' k, OrderNo, PosNo, OrderPrinted, PrintsNo FROM Orders_M WITH (NOLOCK) WHERE OrderNo BETWEEN 290 AND 300",
                      "SELECT 'MD' k, OrderNo, PosNo, OrderPrinted, PrintsNo FROM Orders_M_Daily WITH (NOLOCK) WHERE OrderNo BETWEEN 290 AND 710")){
        try { $cmd = $c.CreateCommand(); $cmd.CommandText = $q; $rd = $cmd.ExecuteReader(); while ($rd.Read()) { $h = [ordered]@{}; for ($i = 0; $i -lt $rd.FieldCount; $i++) { $h[$rd.GetName($i)] = "$($rd.GetValue($i))".Trim() }; $rows += $h }; $rd.Close() } catch { $rows += @{ error = $_.Exception.Message } }
      }
      $out.saved = $rows; $out.ok = $true
      throw 'INSPECT_DONE'
    }
    # One production order may be written from a self-test only when the file says liveOnce (an approved branch trial).
    $mode = if ($job.mode -eq 'test') { 'test' } elseif ($job.mode -eq 'live' -and $job.liveOnce -eq $true) { 'live' } else { 'shadow' }
    if ($mode -eq 'live' -and $WriterUserNo -eq 0 -and -not $job.userNo) { throw 'no Apex user for the writer yet' }
    if ($mode -eq 'live' -and $job.userNo) { $script:WriterUserNo = [int]$job.userNo }
    $out.mode = $mode
    $c = Open-Db $mode
    if ($job.source -eq 'talabat' -and $TalabatServiceItem -and -not ($job.items | Where-Object { $_.itemNo -eq $TalabatServiceItem })) { $job.items = @([pscustomobject]@{ itemNo = $TalabatServiceItem; qty = 1; note = '' }) + @($job.items) }
    Price-Lines $c $job
    $out.lines = @($job.items | ForEach-Object { "$($_.itemNo) x$($_.qty) @ $($_.price) [$($_.candidates -join ',')]" })
    $r = Write-Order $c $job $mode
    $out.answer = @{}; foreach($col in $r.Table.Columns){ $out.answer[$col.ColumnName] = "$($r[$col.ColumnName])" }
    if ($r.OrderNo -and ($mode -eq 'test' -or $mode -eq 'live')) {
      $cmd = $c.CreateCommand(); $cmd.CommandText = "SELECT 'M' k, OrderNo, ShiftSerial, BranchShiftSerial, TypeSerial, BranchNo, BranchOrderNo, PosNo, PosSerial, CheckNo, CustNo, OrderDate, TimeIn, RTRIM(PayWay) PayWay, OnlineType, Otlob, SubTotal, Service, Tax, Discount, CashPayment, UserNo FROM Orders_M_Daily WHERE OrderNo = @o; SELECT 'D' k, ItemNo, SerialNo, Qty, Price, Printed, PrintedSlip, Weight, ItemsNo, ItemDetailNo FROM Orders_D_Daily WHERE OrderNo = @o ORDER BY SerialNo; SELECT 'C' k, num, OrderNo, PosSerial, ShiftOrderNo, OrderDate, ShiftNo FROM Counter WHERE num = @p; SELECT 'L' k, COUNT(*) n FROM OrderLog WHERE OrderNo = @o; SELECT 'P' k, COUNT(*) n FROM PrintedOrders WHERE OrderNo = @o"
      $cmd.CommandText += "; SELECT 'C' k, CustNo, RTRIM(Name) Name, RTRIM(CType) CType, RTRIM(Phone) Phone, RTRIM(Mobile) Mobile, LocationNo, UBranchNo, RTRIM(Note) Note, RTRIM(FlatNo) FlatNo, RTRIM(FloorNo) FloorNo FROM dbo.Customers WITH (NOLOCK) WHERE CustNo = (SELECT CustNo FROM dbo.Orders_M_Daily WITH (NOLOCK) WHERE OrderNo = @o); SELECT 'L' k, Status, WaiterName, Description FROM dbo.OrderLog WITH (NOLOCK) WHERE OrderNo = @o; SELECT 'H' k, Modified, CONVERT(varchar(40), operation_id) op, RTRIM(ISNULL(PersonName,'')) pn, RTRIM(ISNULL(o_PersonName,'')) opn FROM dbo.Orders_M_Daily WITH (NOLOCK) WHERE OrderNo = @o"
      [void]$cmd.Parameters.AddWithValue('@o', $r.OrderNo); [void]$cmd.Parameters.AddWithValue('@p', $WriterPos)
      $rd = $cmd.ExecuteReader(); $rows = @()
      do { while ($rd.Read()) { $h = [ordered]@{}; for ($i = 0; $i -lt $rd.FieldCount; $i++) { $h[$rd.GetName($i)] = "$($rd.GetValue($i))" }; $rows += $h } } while ($rd.NextResult())
      $rd.Close(); $out.saved = $rows
    }
    $out.ok = $true
  } catch { if ($_.Exception.Message -ne 'INSPECT_DONE') { $out.ok = $false; $out.error = $_.Exception.Message } }
  finally { if ($c) { try { $c.Close() } catch {} } }
  ($out | ConvertTo-Json -Depth 6) | Set-Content (Join-Path $here 'selftest_result.json') -Encoding UTF8
  Move-Item $f (Join-Path $here ('selftest.done-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.json')) -Force
  L ('self-test ' + $out.mode + ': ' + $(if ($out.ok) { 'ok' } else { $out.error }))
}

# Stopping/resuming items per branch (Karim 01-11), the way Apex's own screen does: a row in StoppedItems while stopped,
# the stop logged in StoppedItems_Trans. Only the changes admin queued; checked once a minute; production only when allowed here.
$script:stockNext = Get-Date
function Apply-Stock {
  if ((Get-Date) -lt $script:stockNext) { return }
  $script:stockNext = (Get-Date).AddSeconds(60)
  $s = Api '/api/apex-writer/stock-next' @{}
  if (-not $s.apply -or -not $s.queue) { return }
  $todo = @()
  foreach($br in $s.queue.PSObject.Properties){ foreach($it in $br.Value.PSObject.Properties){ $todo += [pscustomobject]@{ branch = [int]$br.Name; itemNo = [string]$it.Name; act = [string]$it.Value } } }
  if (-not $todo.Count) { return }
  if (-not $AllowLive) { throw 'production writes are locked on this PC ($AllowLive)' }
  $c = Open-Db 'live'; $done = @()
  try {
    foreach($t in $todo){
      try {
        $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 15
        if ($t.act -eq 'stop') { $cmd.CommandText = "SET XACT_ABORT ON; BEGIN TRAN; IF NOT EXISTS (SELECT 1 FROM dbo.StoppedItems WHERE BranchNo = @b AND RTRIM(ItemNo) = @i) BEGIN INSERT INTO dbo.StoppedItems (BranchNo, ItemNo, StopStatus, ReasonNo) VALUES (@b, @i, 1, 0); INSERT INTO dbo.StoppedItems_Trans (BranchNo, ItemNo, ReasonNo, StopDate, StopTime, UserNo) VALUES (@b, @i, 0, CAST(CAST(GETDATE() AS date) AS datetime), GETDATE(), @u); END; COMMIT;" }
        elseif ($t.act -eq 'resume') { $cmd.CommandText = "DELETE FROM dbo.StoppedItems WHERE BranchNo = @b AND RTRIM(ItemNo) = @i;" }
        else { continue }
        [void]$cmd.Parameters.AddWithValue('@b', $t.branch); [void]$cmd.Parameters.AddWithValue('@i', $t.itemNo); [void]$cmd.Parameters.AddWithValue('@u', $WriterUserNo)
        [void]$cmd.ExecuteNonQuery()
        $done += @{ branch = $t.branch; itemNo = $t.itemNo; act = $t.act; ok = $true }
      } catch { $done += @{ branch = $t.branch; itemNo = $t.itemNo; act = $t.act; ok = $false; note = $_.Exception.Message } }
    }
  } finally { try { $c.Close() } catch {} }
  [void](Api '/api/apex-writer/stock' @{ done = $done })
  L ("stock: " + ($done | ConvertTo-Json -Compress))
}

# Karim 11-11 «اي كومنت يتبعت فيه لاغي لازم الاوردر يتمسح بعد ٥د بالظبط من السيستم تلقائي»: the order is cancelled the
# way Apex's own screen cancels (read from Apex 11-11, order 701607): its row and dishes move to DOrders_M / DOrders_D with
# who, when and the reason (the reason replaces the remarks, as Apex does), and leave Orders_M_Daily, Orders_D_Daily and
# Invoice. Never an order already with a pilot, one with combo parts or changes (Apex keeps those elsewhere), or one
# already cancelled: those come back to the server for a person.
$script:cancelNext = Get-Date
function Apply-Cancels {
  if ((Get-Date) -lt $script:cancelNext) { return }
  $script:cancelNext = (Get-Date).AddSeconds(30)
  $s = Api '/api/apex-writer/cancel-next' @{}
  $todo = @($s.orders | Where-Object { $_ -and [int64]$_.orderNo -gt 0 })
  if (-not $todo.Count) { return }
  if (-not $AllowLive) { throw 'production writes are locked on this PC ($AllowLive)' }
  $c = Open-Db 'live'; $done = @()
  try {
    foreach($t in $todo){
      try {
        $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 20
        $cmd.CommandText = @"
SET XACT_ABORT ON;
BEGIN TRAN;
DECLARE @st int = 0;
IF NOT EXISTS (SELECT 1 FROM dbo.Orders_M_Daily WITH (UPDLOCK, HOLDLOCK) WHERE OrderNo = @o) SET @st = 1;
ELSE IF EXISTS (SELECT 1 FROM dbo.Orders_M_Daily WHERE OrderNo = @o AND ISNULL(WaiterNo, 0) > 0) SET @st = 2;
ELSE IF EXISTS (SELECT 1 FROM dbo.DOrders_M WHERE OrderNo = @o) SET @st = 3;
ELSE IF EXISTS (SELECT 1 FROM dbo.Orders_Components_daily WHERE OrderNo = @o) OR EXISTS (SELECT 1 FROM dbo.Orders_Modify_daily WHERE OrderNo = @o) SET @st = 4;
IF @st = 0
BEGIN
  INSERT INTO dbo.DOrders_M ([OrderNo], [ShiftSerial], [TypeSerial], [TableNo], [HallNo], [GuestNo], [CustNo], [BankNo], [EmpNo], [TakeAwayLoc], [Remarks], [OrderDate], [TimeIn], [OrderTime], [UserNo], [PosNo], [WaiterNo], [ShiftNo], [TransType], [PayWay], [DiscountType], [MinCharge], [SubTotal], [Tips], [Service], [Tax], [Discount], [Addition], [MinChargeDifference], [CashPayment], [VisaPayment], [Closed], [SNo], [RecieveNo], [CheckNo], [BranchNo], [Trans_Serial], [HourNo], [DepositValue], [ReturnTime], [Otlob], [Otlob_OrderNo], [OnlineType], [operation_id], [o_Phone], [o_CustName], [o_Address], [o_FlatNo], [o_FloorNo], [o_Sign], [o_LocationNo], [o_BuildingNo], [o_StreetNo], [o_PersonName], [DelUserNo], [DeleteTime], [DeleteDate], [deletepoints], [ReasonNo])
  SELECT [OrderNo], [ShiftSerial], [TypeSerial], [TableNo], [HallNo], [GuestNo], [CustNo], [BankNo], [EmpNo], [TakeAwayLoc], LEFT(@Reason, 100), [OrderDate], [TimeIn], [OrderTime], [UserNo], [PosNo], [WaiterNo], [ShiftNo], [TransType], [PayWay], [DiscountType], [MinCharge], [SubTotal], [Tips], [Service], [Tax], [Discount], [Addition], [MinChargeDifference], [CashPayment], [VisaPayment], [Closed], [SNo], [RecieveNo], [CheckNo], [BranchNo], [Trans_Serial], [HourNo], [DepositValue], [ReturnTime], [Otlob], [Otlob_OrderNo], [OnlineType], [operation_id], [o_Phone], [o_CustName], [o_Address], [o_FlatNo], [o_FloorNo], [o_Sign], [o_LocationNo], [o_BuildingNo], [o_StreetNo], [o_PersonName], @U, @TimeText, CAST(CAST(GETDATE() AS date) AS datetime), 0, @R FROM dbo.Orders_M_Daily WHERE OrderNo = @o;
  INSERT INTO dbo.DOrders_D ([OrderNo], [ItemNo], [SerialNo], [Qty], [Price], [Description], [ItemTax], [ItemService], [ItemDiscount]) SELECT [OrderNo], [ItemNo], [SerialNo], [Qty], [Price], [Description], [ItemTax], [ItemService], [ItemDiscount] FROM dbo.Orders_D_Daily WHERE OrderNo = @o;
  DELETE FROM dbo.Invoice WHERE OrderNo = @o;
  DELETE FROM dbo.Orders_D_Daily WHERE OrderNo = @o;
  DELETE FROM dbo.Orders_M_Daily WHERE OrderNo = @o;
END
COMMIT;
SELECT @st AS st;
"@
        [void]$cmd.Parameters.AddWithValue('@o', [int64]$t.orderNo)
        [void]$cmd.Parameters.AddWithValue('@U', [int]$WriterUserNo)
        [void]$cmd.Parameters.AddWithValue('@R', [int]$t.reasonNo)
        [void]$cmd.Parameters.AddWithValue('@Reason', [string]$t.reason)
        [void]$cmd.Parameters.AddWithValue('@TimeText', (Get-Date).ToString('hh:mm:ss tt', [Globalization.CultureInfo]::GetCultureInfo('ar-EG')))
        $st = [int]$cmd.ExecuteScalar()
        $done += @{ orderNo = [int64]$t.orderNo; st = $st; ok = ($st -eq 0) }
      } catch { $done += @{ orderNo = [int64]$t.orderNo; st = -1; ok = $false; note = $_.Exception.Message } }
    }
  } finally { try { $c.Close() } catch {} }
  [void](Api '/api/apex-writer/cancel' @{ done = $done })
  L ("cancel: " + ($done | ConvertTo-Json -Compress))
}

# Karim 11-14 «بنبعت تعديل للفرع بكومنت لاغي وبعد ٥ دقائق بيتشال»: a Talabat order cancelled on Talabat after it was
# entered gets the edit the call center sends by hand, read from Apex 11-14 (orders 3530408/3530409): the remarks become
# «لاغي …», the order gets the next print number with its copy in Orders_M_Prints / Orders_D_Prints, and the branch's
# print log (PrintedOrders.Modified + 1) makes the branch print it again. The monitor then sees «لاغي» and the
# 5-minute cancel above removes it. Never an order with a pilot, gone, or already marked «لاغي».
$script:noteNext = Get-Date
function Apply-CancelNotes {
  if ((Get-Date) -lt $script:noteNext) { return }
  $script:noteNext = (Get-Date).AddSeconds(30)
  $s = Api '/api/apex-writer/cancel-note-next' @{}
  $todo = @($s.orders | Where-Object { $_ -and [int64]$_.orderNo -gt 0 })
  if (-not $todo.Count) { return }
  if (-not $AllowLive) { throw 'production writes are locked on this PC ($AllowLive)' }
  $c = Open-Db 'live'; $done = @()
  try {
    foreach($t in $todo){
      try {
        $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 20
        $cmd.CommandText = @"
SET XACT_ABORT ON;
BEGIN TRAN;
DECLARE @st int = 0, @p int, @b int, @sh int, @d datetime;
IF NOT EXISTS (SELECT 1 FROM dbo.Orders_M_Daily WITH (UPDLOCK, HOLDLOCK) WHERE OrderNo = @o) SET @st = 1;
ELSE IF EXISTS (SELECT 1 FROM dbo.Orders_M_Daily WHERE OrderNo = @o AND ISNULL(WaiterNo, 0) > 0) SET @st = 2;
ELSE IF EXISTS (SELECT 1 FROM dbo.Orders_M_Daily WHERE OrderNo = @o AND (Remarks LIKE N'%لاغ%' OR Remarks LIKE N'%ملغ%')) SET @st = 3;
IF @st = 0
BEGIN
  SELECT @p = ISNULL(MAX(x.PrintsNo), 0) + 1 FROM (SELECT PrintsNo FROM dbo.Orders_M_Daily WHERE OrderNo = @o UNION ALL SELECT PrintsNo FROM dbo.Orders_M_Prints WHERE OrderNo = @o) x;
  SELECT @b = BranchNo, @sh = ShiftNo, @d = OrderDate FROM dbo.Orders_M_Daily WHERE OrderNo = @o;
  UPDATE dbo.Orders_M_Daily SET Remarks = LEFT(@Text + CASE WHEN LEN(RTRIM(ISNULL(Remarks, ''))) > 0 THEN ' | ' + RTRIM(Remarks) ELSE '' END, 200), PrintsNo = @p, OrderTime = @TimeText WHERE OrderNo = @o;
  INSERT INTO dbo.Orders_M_Prints (OrderNo, PrintsNo, ShiftSerial, TypeSerial, TableNo, HallNo, GuestNo, CustNo, BankNo, EmpNo, TakeAwayLoc, Remarks, OrderDate, TimeIn, OrderTime, ReturnTime,
    UserNo, PosNo, WaiterNo, ShiftNo, TransType, PayWay, DiscountType, MinCharge, SubTotal, Tips, Service, Tax, Discount, ComboDifference, Addition, MinChargeDifference, CashPayment,
    VisaPayment, HourNo, Closed, State, Payed, SerialNo, CustPayment, Changed, SNo, RecieveNo, DelegationNo, PersonName, DepositNo, BranchNo, PosSerial, BranchOrderNo, BranchShiftSerial,
    OrderPrinted, CallCenterNo, ReceiveTime, Exclusive, TaxInvoiceNo, ManagerNo, CheckDiscount, TaxDiscount, Trans_Serial, PremiumPayment, DepositValue, CheckNo, OrderNo_Int)
  SELECT OrderNo, @p, ShiftSerial, TypeSerial, TableNo, HallNo, GuestNo, CustNo, BankNo, EmpNo, TakeAwayLoc, Remarks, OrderDate, @TimeText, @TimeText, ReturnTime,
    UserNo, PosNo, WaiterNo, ShiftNo, TransType, PayWay, DiscountType, MinCharge, SubTotal, Tips, Service, Tax, Discount, ComboDifference, Addition, MinChargeDifference, CashPayment,
    VisaPayment, HourNo, Closed, State, Payed, SerialNo, CustPayment, Changed, SNo, RecieveNo, DelegationNo, PersonName, DepositNo, BranchNo, PosSerial, BranchOrderNo, BranchShiftSerial,
    OrderPrinted, CallCenterNo, ReceiveTime, Exclusive, TaxInvoiceNo, ManagerNo, CheckDiscount, TaxDiscount, Trans_Serial, PremiumPayment, DepositValue, CheckNo, OrderNo_Int
  FROM dbo.Orders_M_Daily WHERE OrderNo = @o;
  INSERT INTO dbo.Orders_D_Prints (OrderNo, PrintsNo, ItemNo, SerialNo, Qty, Price, Description, Combo, ItemDetailNo, Rank, ItemsCombo, ItemDiscount, ItemTime, OpenDesc, TimeVal, ItemTax, ItemService, Printed, SentBy, Weight, ItemsNo)
  SELECT OrderNo, @p, ItemNo, SerialNo, Qty, Price, Description, Combo, ItemDetailNo, Rank, ItemsCombo, ItemDiscount, ItemTime, OpenDesc, TimeVal, ItemTax, ItemService, Printed, SentBy, Weight, ItemsNo
  FROM dbo.Orders_D_Daily WHERE OrderNo = @o;
  UPDATE dbo.PrintedOrders SET Modified = ISNULL(Modified, 0) + 1 WHERE OrderNo = @o;
  INSERT INTO dbo.OrderLog (TOrderNo, OrderNo, OrderDate, ItemTime, TableNo, ItemNo, ItemName, Qty, Description, Status, BranchNo, WaiterName, UserName, ShiftNo, PosNo)
  VALUES (0, @o, @d, @TimeText, '', '', '', 0, '', 'Check Out', @b, 'MARSAD', 'MARSAD', @sh, @Pos);
END
COMMIT;
SELECT @st AS st;
"@
        [void]$cmd.Parameters.AddWithValue('@o', [int64]$t.orderNo)
        [void]$cmd.Parameters.AddWithValue('@Text', [string]$t.text)
        [void]$cmd.Parameters.AddWithValue('@Pos', [int]$WriterPos)
        [void]$cmd.Parameters.AddWithValue('@TimeText', (Get-Date).ToString('hh:mm:ss tt', [Globalization.CultureInfo]::GetCultureInfo('ar-EG')))
        $st = [int]$cmd.ExecuteScalar()
        $done += @{ orderNo = [int64]$t.orderNo; st = $st; ok = ($st -eq 0) }
      } catch { $done += @{ orderNo = [int64]$t.orderNo; st = -1; ok = $false; note = $_.Exception.Message } }
    }
  } finally { try { $c.Close() } catch {} }
  [void](Api '/api/apex-writer/cancel-note' @{ done = $done })
  L ("cancel note: " + ($done | ConvertTo-Json -Compress))
}

# Read customer-card notes only; never modify customer records during lookup.
# Scoped by the server to existing Talabat/website orders and confirmed phone numbers.
# Customers has no index on Phone/Mobile (checked 07-11: only PK_Customers on CustNo), so a lookup reads the whole
# table. Karim 12-02 (Talabat #7755 waited 5 minutes for its card): one lookup per customer, 3 per 30 seconds and none at
# all while orders were being written, left new orders waiting at the busy hours. Now ONE read of the table answers every
# pending customer (up to 25, phones in a list), every 20 seconds, also between orders being written: the same load on Apex
# as one old lookup, 25 cards instead of 3.
$script:notesNext = Get-Date
function Sync-CustomerNotes {
  if ((Get-Date) -lt $script:notesNext) { return }
  $script:notesNext = (Get-Date).AddSeconds(20)
  $batch = Api '/api/apex-writer/customer-notes/pending' @{}
  if (-not $batch.pending -or @($batch.pending).Count -eq 0) { return }
  $pend = @($batch.pending | Select-Object -First 25)
  $c = $null; $results = @(); $rows = $null
  try {
    $c = Open-Db 'shadow'
    $phones = @($pend | ForEach-Object { [string]$_.phone } | Where-Object { $_ } | Select-Object -Unique)
    $q = $c.CreateCommand(); $q.CommandTimeout = 15
    $names = @(); $i = 0
    foreach ($ph in $phones) { $n = '@p' + $i; $names += $n; [void]$q.Parameters.AddWithValue($n, $ph); $i++ }
    $list = $names -join ','
    $q.CommandText = "SELECT CustNo, RTRIM(Phone) AS Phone, RTRIM(Mobile) AS Mobile, Note FROM dbo.Customers WITH (NOLOCK) WHERE Phone IN ($list) OR Mobile IN ($list)"
    $found = @()
    try {
      $rd = $q.ExecuteReader()
      try { while ($rd.Read()) { $found += [pscustomobject]@{ CustNo = [string]$rd['CustNo']; CustNoNum = [decimal]$rd['CustNo']; Phone = $(if ($rd['Phone'] -is [DBNull]) { '' } else { [string]$rd['Phone'] }); Mobile = $(if ($rd['Mobile'] -is [DBNull]) { '' } else { [string]$rd['Mobile'] }); Note = $(if ($rd['Note'] -is [DBNull]) { '' } else { [string]$rd['Note'] }) } } } finally { $rd.Close() }
      $rows = $found
    } catch { L ("customer notes lookup failed (" + $pend.Count + " customers) - " + $_.Exception.Message) }
  } finally { if($c) { $c.Close() } }
  foreach ($p in $pend) {
    $result = @{ source = [string]$p.source; ref = [string]$p.ref; day = [string]$p.day; phone = [string]$p.phone; status = 'error' }
    if ($null -ne $rows) {
      $ph = [string]$p.phone
      # Same choice as before: a card whose Phone is this number first, then Mobile; the newest customer number first.
      $hit = @($rows | Where-Object { $_.Phone -eq $ph } | Sort-Object CustNoNum -Descending | Select-Object -First 1)
      if (-not $hit.Count) { $hit = @($rows | Where-Object { $_.Mobile -eq $ph } | Sort-Object CustNoNum -Descending | Select-Object -First 1) }
      if ($hit.Count) { $result.status = 'found'; $result.custNo = $hit[0].CustNo; $result.note = $hit[0].Note } else { $result.status = 'none' }
    }
    $results += $result
  }
  if ($results.Count) {
    $ack = Api '/api/apex-writer/customer-notes/result' @{ results = $results }
    L "customer notes checked=$($results.Count) saved=$($ack.updated)"
  }
}

# Karim 11-17 (#1573: Apex printed «.» where the Talabat discount was): Apex prints the special mark from the customer's
# card when the pilot is assigned, and a person who opens the card and saves it (Abdo Belal, 3 minutes after the Marsad
# wrote the order) leaves it empty. Every minute, for the Marsad's delivery orders not yet given to a pilot whose
# customer has no newer order: if someone else saved the card after the Marsad and the mark the Marsad wrote is gone, it
# is put back (what they wrote stays after it), with one Customers_Log row like every change there, and the server is told.
$script:marksNext = Get-Date
function Guard-Marks {
  if ((Get-Date) -lt $script:marksNext) { return }
  $script:marksNext = (Get-Date).AddSeconds(60)
  if ($script:lastMode -ne 'live' -or -not $AllowLive -or $WriterUserNo -eq 0) { return }
  $c = $null
  try {
    $c = Open-Db 'live'
    $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 20
    $cmd.CommandText = @'
SET XACT_ABORT ON;
DECLARE @Fix TABLE (CustNo numeric(18,0) PRIMARY KEY, OrderNo numeric(18,0), Want nvarchar(100), Was nvarchar(100), Who nvarchar(60), Tag nvarchar(60));
INSERT INTO @Fix (CustNo, OrderNo, Want, Was, Who, Tag)
SELECT m.CustNo, m.OrderNo, w.Sign, LTRIM(RTRIM(ISNULL(CONVERT(nvarchar(100), c.Sign), ''))), x.ModifyUser, LEFT(RTRIM(ISNULL(m.o_CustName, '')), 60)
FROM dbo.Orders_M_Daily m WITH (NOLOCK)
JOIN dbo.Customers c WITH (NOLOCK) ON c.CustNo = m.CustNo AND c.LastOrderNo = m.OrderNo
CROSS APPLY (SELECT TOP 1 LTRIM(RTRIM(CONVERT(nvarchar(100), l.Sign))) AS Sign, l.SNo FROM dbo.Customers_Log l WITH (NOLOCK) WHERE l.CustNo = m.CustNo AND l.ModifyUser = 'MARSAD' ORDER BY l.SNo DESC) w
CROSS APPLY (SELECT TOP 1 LTRIM(RTRIM(l.ModifyUser)) AS ModifyUser, l.SNo FROM dbo.Customers_Log l WITH (NOLOCK) WHERE l.CustNo = m.CustNo ORDER BY l.SNo DESC) x
WHERE m.OrderDate >= DATEADD(day, -1, CAST(GETDATE() AS date)) AND m.UserNo = @U AND ISNULL(m.WaiterNo, 0) = 0 AND RTRIM(ISNULL(m.TransType, '')) = 'Delivery'
  AND x.SNo > w.SNo AND x.ModifyUser <> 'MARSAD' AND ISNULL(w.Sign, '') NOT IN (N'', N'.', N'0')
  AND CHARINDEX(w.Sign, LTRIM(RTRIM(ISNULL(CONVERT(nvarchar(100), c.Sign), '')))) = 0;
IF EXISTS (SELECT 1 FROM @Fix) BEGIN
  BEGIN TRANSACTION;
  UPDATE c SET Sign = LEFT(CASE WHEN f.Was IN (N'', N'.') THEN f.Want ELSE f.Want + N' | ' + f.Was END, 100)
  FROM dbo.Customers c JOIN @Fix f ON f.CustNo = c.CustNo;
  IF HAS_PERMS_BY_NAME('dbo.Customers_Log', 'OBJECT', 'INSERT') = 1
    INSERT INTO dbo.Customers_Log (CustNo, SNo, Name, CType, Phone, Address, FlatNo, FloorNo, Sign, CLedge, LocationNo, Note, UBranchNo, StreetNo, TransDate, ModifyUser)
    SELECT c.CustNo, (SELECT ISNULL(MAX(SNo), 0) + 1 FROM dbo.Customers_Log WHERE CustNo = c.CustNo), c.Name, c.CType, c.Phone, c.Address, c.FlatNo, c.FloorNo, c.Sign, c.CLedge, c.LocationNo, c.Note, c.UBranchNo, c.StreetNo, GETDATE(), 'MARSAD'
    FROM dbo.Customers c JOIN @Fix f ON f.CustNo = c.CustNo;
  COMMIT;
END;
SELECT OrderNo, CustNo, Want, Was, Who, Tag FROM @Fix;
'@
    [void]$cmd.Parameters.AddWithValue('@U', [decimal]$WriterUserNo)
    $rd = $cmd.ExecuteReader(); $fixed = @()
    try { while ($rd.Read()) { $fixed += @{ orderNo = [string]$rd['OrderNo']; mark = [string]$rd['Want']; was = [string]$rd['Was']; who = [string]$rd['Who']; name = [string]$rd['Tag'] } } } finally { $rd.Close() }
    foreach ($f in $fixed) { L ("mark restored on the card: order $($f.orderNo) by $($f.who) (was '" + $f.was + "')") }
    if ($fixed.Count) { try { [void](Api '/api/apex-writer/mark-restored' @{ fixed = $fixed }) } catch {} }
  } finally { if ($c) { try { $c.Close() } catch {} } }
}

L "writer started (pos $WriterPos)"
$failures = 0
$script:dayToldJob = ''; $script:dayToldAt = [datetime]::MinValue; $script:dayLooked = ''
# Karim 12-23 «المفروض يتسجل أول أوردر حتى لو مفيش حاجة متسجلة»: what Apex holds before the day's first order, one log line a
# day (read-only login, numbers and dates only) — is any POS already on today's date, and are the day's serials already
# back to 0? Until that is known the writer does not open a day by itself: a wrong day or serial would be on the receipts.
function Look-ClosedDay {
  $today = (Get-Date).ToString('yyyy-MM-dd')
  if ($script:dayLooked -eq $today) { return }
  $script:dayLooked = $today
  $c = Open-Db 'shadow'
  try {
    $q = $c.CreateCommand(); $q.CommandTimeout = 10
    $q.CommandText = "SELECT CONVERT(varchar(19), GETDATE(), 120) AS n, (SELECT COUNT(*) FROM dbo.Orders_M_Daily WITH (NOLOCK)) AS daily, IDENT_CURRENT('dbo.Orders_Serials') AS ser, IDENT_CURRENT('dbo.Orders_Checks') AS chk"
    $rd = $q.ExecuteReader(); $line = ''
    if ($rd.Read()) { $line = "now=$($rd['n']) daily=$($rd['daily']) serialIdent=$($rd['ser']) checkIdent=$($rd['chk'])" }; $rd.Close()
    $q.CommandText = "SELECT num, CONVERT(varchar(10), OrderDate, 120) AS d, ShiftNo, ShiftOrderNo FROM dbo.Counter WITH (NOLOCK) WHERE OrderDate >= DATEADD(day, -2, GETDATE()) ORDER BY num"
    $rd = $q.ExecuteReader(); $pos = @(); while ($rd.Read()) { $pos += "$($rd['num']):$($rd['d'])/$($rd['ShiftNo'])/$($rd['ShiftOrderNo'])" }; $rd.Close()
    L ("closed day: $line | POS:date/shift/serial " + ($pos -join ' '))
  } finally { $c.Close() }
}
for (;;) {
  try { Follow-Switch } catch {}
  if ('MarsadWriterGuard' -as [type]) { try { [MarsadWriterGuard]::Beat($logFile, 900000) } catch {} }
  try { if ((Get-Item $self).LastWriteTimeUtc -ne $selfStamp) { L 'script updated - restarting'; $mutex.ReleaseMutex(); $mutex.Dispose(); Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $self + '"'); exit 0 } } catch {}
  try { Self-Test } catch { L "self-test: $($_.Exception.Message)" }
  try { Apply-Stock } catch { L "stock: $($_.Exception.Message)" }
  if ($AllowLive) { try { Push-Items } catch { L "items: $($_.Exception.Message)" } }
  try { Note-Rules } catch { L "note rules: $($_.Exception.Message)" }
  try { Apply-Cancels } catch { L "cancel: $($_.Exception.Message)" }
  try { Apply-CancelNotes } catch { L "cancel note: $($_.Exception.Message)" }
  try { Guard-Marks } catch { L "marks: $($_.Exception.Message)" }
  $c = $null; $written = $false
  try { Flush-Pending } catch { L "kept results: $($_.Exception.Message)" }
  try {
    $n = Api '/api/apex-writer/next' @{}
    $failures = 0
    if ($n.mode) { $script:lastMode = [string]$n.mode }
    if ($n.job) {
      $job = $n.job; $mode = [string]$n.mode
      if ($mode -eq 'live' -and -not $AllowLive) { throw 'live mode is locked on this PC ($AllowLive)' }
      # A customer asking for something not on our menu (Karim 11-19, Apex 705701 «فريك») goes back to the transfer page the
      # first time, for someone to call the customer; sent again, it goes through.
      $ask = $(if ($mode -eq 'live') { $cn = Open-Db $mode; try { Needs-Person $job $cn } catch { L "note check: $($_.Exception.Message)"; $null } finally { $cn.Close() } } else { $null })
      if ($mode -eq 'live' -and $ask -and -not (Held-Before $job)) {
        # Marked held only once the server took it (11-19 review): a lost answer would let the next round write it unchecked.
        try {
          [void](Api '/api/apex-writer/result' @{ source = $job.source; ref = $job.ref; db = $mode; ok = $false; error = ('العميل طالب «' + $ask + '» ومش موجود في أصناف Apex — كلّم العميل وبعدين ابعته تاني') })
          Hold-Mark $job
          L ("held for a person: " + $job.source + ':' + $job.ref + ' «' + $ask + '»')
        } catch { L ("hold not taken, asked again next round: " + $job.source + ':' + $job.ref + ' — ' + $_.Exception.Message) }
        $job = $null
        continue
      }
      if ($mode -eq 'live' -and $WriterUserNo -eq 0) { throw 'no Apex user for the writer yet ($WriterUserNo)' }
      $c = Open-Db $mode
      # Apex's own Talabat orders start with the «خدمة» service line; the employee's lines follow.
      if ($job.source -eq 'talabat' -and $TalabatServiceItem -and -not ($job.items | Where-Object { $_.itemNo -eq $TalabatServiceItem })) {
        $job.items = @([pscustomobject]@{ itemNo = $TalabatServiceItem; qty = 1; note = '' }) + @($job.items)
      }
      Price-Lines $c $job
      $r = Write-Order $c $job $mode
      $written = ($r.r -ne 'preview')
      $res = @{ source = $job.source; ref = $job.ref; db = $mode; ok = $true }
      if ($r.r -eq 'preview') {
        $res.preview = $true; $res.total = [double]$r.Total; $res.branchOrderNo = $r.BranchOrderNo
        $res.detail = "gap=$($r.Gap) discount=$($r.RestDiscountAll) sub=$($r.SubTotal) tax=$($r.Tax) ratio=$($r.TaxRatio) service=$($r.Service) template=$($r.Template) posSerial=$($r.PosSerial) typeSerial=$($r.TypeSerial) cust=$($r.CustNo) | " + (($job.items | ForEach-Object { "$($_.itemNo)x$($_.qty): $($_.candidates -join ',')" }) -join ' ; ')
        $want = $(if ($job.targetTotal) { $job.targetTotal } else { $job.expectedTotal })
        $res.gap = [math]::Round([double]$r.Gap, 2); $res.short = [math]::Round([double]$r.Short, 2); $res.before = [math]::Round([double]$r.Before, 2); $res.service = [double]$r.Service
      } else {
        $res.orderNo = $r.OrderNo; $res.shiftSerial = $r.ShiftSerial; $res.branchOrderNo = $r.BranchOrderNo; $res.total = [double]$r.Total
        $res.cardDiscount = [double]$r.CardDiscount; $res.cardNoteCleared = ("$($r.CardCleared)" -eq '1')
        $res.prints = ($r.Prints -eq $true -or "$($r.Prints)" -eq '1' -or "$($r.Prints)" -eq 'True')   # Apex's printed copy saved (needs the Prints grant)
        # The price difference, for admin's «فروق الأسعار» (the order is saved either way).
        $res.gap = [math]::Round([double]$r.Gap, 2); $res.short = [math]::Round([double]$r.Short, 2); $res.before = [math]::Round([double]$r.Before, 2); $res.service = [double]$r.Service; $res.target = $job.targetTotal
        if ($r.r -eq 'written' -and [int]$r.SameBranchNo -gt 1) { $res.error = 'رقم الفرع اتكرر مع أوردر تاني؛ راجعه' }
      }
      [void](Send-Result $res)
      L ("job " + $job.source + ':' + $job.ref + ' -> ' + ($res | ConvertTo-Json -Compress))
      # Cards are read between orders too (at most every 20 s, one read of the table), so a new order is not left waiting for its card.
      try { Sync-CustomerNotes } catch { L "customer notes: $($_.Exception.Message)" }
      continue
    }
    # Never delay actual Apex order writes for extra customer-card note lookups.
    try { Sync-CustomerNotes } catch { L "customer notes: $($_.Exception.Message)" }
  } catch {
    $failures++
    $why = [string]$_.Exception.Message
    L "error: $($_.Exception.Message)"
    # What the failed job carried (numbers only, no customer details), so the cause can be found from this log.
    if ($job) { try { L ("  job " + $job.source + ':' + $job.ref + ' branch=' + $job.branchNo + ' loc=' + $job.locationNo + ' areaService=' + $job.areaService + ' pay=' + $job.payment + ' disc=' + $job.restaurantDiscount + ' target=' + $job.targetTotal + ' phoneLen=' + ([string]$job.customer.phone).Length + ' items=' + (($job.items | ForEach-Object { "$($_.itemNo)x$($_.qty)@$($_.price)" }) -join ',')) } catch {} }
    # A closed business day is waited out like a lost connection: the job stays with the writer and goes in as soon as
    # the day opens (Karim 10-11), instead of coming back to the employee as failed.
    if ($job -and -not $written -and $_.Exception.Message -notmatch 'Unable to connect|timed out|remote name|business day is not open|has no open day') { try { [void](Api '/api/apex-writer/result' @{ source = $job.source; ref = $job.ref; ok = $false; error = $_.Exception.Message }) } catch {} }
    # Karim 12-23 (#3644, #3645): the page said «بيتكتب على Apex» for half an hour while Apex had no open day. The server is
    # told the reason (once per order, then every 10 minutes), and the customer cards are still read: a new order must not
    # wait for its card because another order cannot be written yet. Never after a lost connection (the read would fail too).
    if ($why -match 'business day is not open|has no open day') {
      try { Look-ClosedDay } catch { L "closed day look: $($_.Exception.Message)" }
      if ($job) {
        $dk = $job.source + ':' + $job.ref
        if ($script:dayToldJob -ne $dk -or ((Get-Date) - $script:dayToldAt).TotalMinutes -ge 10) {
          try { [void](Api '/api/apex-writer/waiting' @{ source = $job.source; ref = $job.ref; why = 'day' }); $script:dayToldJob = $dk; $script:dayToldAt = Get-Date } catch {}
        }
      }
    }
    if ($why -notmatch 'connect|timed out|remote name|remote server|transport|connection') { try { Sync-CustomerNotes } catch { L "customer notes: $($_.Exception.Message)" } }
  } finally { if ($c) { try { $c.Close() } catch {} }; $job = $null }
  Start-Sleep -Seconds ([math]::Min(120, $PollSeconds * [math]::Max(1, $failures)))
}
