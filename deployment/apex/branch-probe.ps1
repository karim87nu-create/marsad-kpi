# Karim 12-12 (توحيد الفروع): a READ-ONLY look at a branch's Apex server, run once on the branch PC. It answers: which SQL server and database the branch
# uses, whether it holds its own orders, and how many of yesterday's orders it has by type. It writes branch-probe.txt next to the script.
# No customer names, phones or addresses are read, nothing is written to Apex, and the file is yours to send back.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$out = New-Object System.Collections.ArrayList
function Add-Line([string]$s) { [void]$out.Add($s); Write-Host $s }
Add-Line ("probe " + (Get-Date -Format 'yyyy-MM-dd HH:mm') + " on " + $env:COMPUTERNAME)
$server = Read-Host 'SQL server of this branch (e.g. localhost or .\SQLEXPRESS)'
$cred = Get-Credential -Message 'Apex read-only SQL login (typed here, never saved)'
$sqlCred = New-Object System.Data.SqlClient.SqlCredential($cred.UserName, $cred.Password); $cred.Password.MakeReadOnly()
function Q([string]$db, [string]$q) {
  if ($q -notmatch '^\s*select\b') { throw 'select only' }
  $c = New-Object System.Data.SqlClient.SqlConnection("Server=$server;Database=$db;Application Name=MarsadProbe-RO;Connect Timeout=10", $sqlCred)
  $c.Open(); try { $cmd = $c.CreateCommand(); $cmd.CommandTimeout = 30; $cmd.CommandText = 'SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; ' + $q
    $dt = New-Object System.Data.DataTable; [void](New-Object System.Data.SqlClient.SqlDataAdapter($cmd)).Fill($dt); return ,$dt } finally { $c.Close() }
}
try {
  Add-Line '--- databases'
  foreach ($r in (Q 'master' "SELECT name FROM sys.databases WHERE database_id > 4 ORDER BY name").Rows) { Add-Line ('  ' + $r.name) }
  $db = Read-Host 'Apex database name (Resturant at the centre)'
  Add-Line '--- order tables and row counts'
  foreach ($t in 'Orders_M_Daily', 'Orders_M', 'DOrders_M', 'Orders_D_Daily', 'Items', 'ItemsBranches', 'OrderLog') {
    try { Add-Line ("  $t : " + (Q $db "SELECT COUNT(*) AS n FROM $t WITH (NOLOCK)").Rows[0].n) } catch { Add-Line "  $t : missing ($($_.Exception.Message.Split([char]10)[0]))" }
  }
  $d = (Get-Date).AddDays(-1).ToString('yyyy-MM-dd')
  Add-Line "--- orders of $d by branch number / type (counts only)"
  foreach ($t in 'Orders_M_Daily', 'Orders_M') {
    try { foreach ($r in (Q $db "SELECT BranchNo, TransType, ISNULL(OnlineType,'') AS OnlineType, COUNT(*) AS n FROM $t WITH (NOLOCK) WHERE OrderDate = '$d' GROUP BY BranchNo, TransType, ISNULL(OnlineType,'') ORDER BY 1,2,3").Rows) { Add-Line ("  $t | branch $($r.BranchNo) | $($r.TransType) | $($r.OnlineType) | $($r.n)") } } catch { Add-Line "  $t : $($_.Exception.Message.Split([char]10)[0])" }
  }
  Add-Line '--- tables that look like user rights (names and columns only, no data)'
  try { foreach ($r in (Q $db "SELECT t.name AS tb, STUFF((SELECT ',' + c.name FROM sys.columns c WHERE c.object_id = t.object_id ORDER BY c.column_id FOR XML PATH('')), 1, 1, '') AS cols FROM sys.tables t WHERE t.name LIKE '%right%' OR t.name LIKE '%permis%' OR t.name LIKE '%priv%' OR t.name LIKE '%role%' OR t.name LIKE '%UserGroup%' OR t.name = 'Users' ORDER BY t.name").Rows) { Add-Line ("  $($r.tb): $($r.cols)") } } catch { Add-Line "  rights : $($_.Exception.Message.Split([char]10)[0])" }
  Add-Line '--- which branches have their own price rows'
  try { foreach ($r in (Q $db "SELECT BranchNo, COUNT(*) AS n FROM ItemsBranches WITH (NOLOCK) GROUP BY BranchNo ORDER BY 1").Rows) { Add-Line ("  ItemsBranches | branch $($r.BranchNo) | $($r.n)") } } catch { Add-Line "  ItemsBranches : $($_.Exception.Message.Split([char]10)[0])" }
} catch { Add-Line ('FAILED: ' + $_.Exception.Message.Split([char]10)[0]) }
Set-Content (Join-Path $here 'branch-probe.txt') $out -Encoding UTF8
Write-Host "`nSaved: $(Join-Path $here 'branch-probe.txt')"
