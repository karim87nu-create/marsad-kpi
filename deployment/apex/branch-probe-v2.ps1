#requires -Version 5.1
<#
.SYNOPSIS
  One-shot read-only Marsad/APEX device and SQL identity probe (SQL Server 2012 syntax).
.DESCRIPTION
  Run locally only, during a quiet period. No network upload, no install or service.
  Uses a dedicated read-only SQL login typed into Get-Credential. Never supplies SQL
  writes, changes config, reads PII/credentials, or assumes branch authority.
  TLS requires a trusted server certificate. If it fails, stop; do not bypass.
  Output is a local JSON file for review, NOT a device enrollment token.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidateSet('branch','central')][string]$DeviceRole,
  [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$')][string]$DeviceId,
  [Parameter(Mandatory=$true)][ValidateRange(0,3)][int]$BranchNo,
  [Parameter(Mandatory=$true)][ValidateRange(1,1000000)][int]$PosId,
  [Parameter(Mandatory=$true)][ValidateNotNullOrEmpty()][string]$SqlServer,
  [Parameter(Mandatory=$true)][ValidateNotNullOrEmpty()][string]$Database,
  [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.+-]{0,39}$')][string]$MonitorVersion,
  [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.+-]{0,39}$')][string]$WriterVersion,
  [Parameter(Mandatory=$true)][ValidateNotNullOrEmpty()][string]$Output
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if (($DeviceRole -eq 'central' -and $BranchNo -ne 0) -or ($DeviceRole -eq 'branch' -and $BranchNo -eq 0)) { throw 'branch_role_mismatch' }
if (Test-Path -LiteralPath $Output) { throw 'output_exists_choose_fresh_path' }
function Hash([string]$s) {
  $sha=[System.Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($s))).Replace('-','').ToLowerInvariant()) } finally { $sha.Dispose() }
}
# Every query is a constant in its named slot, no SQL accepted from arguments/portal.
$queries = @{
 identity = @'
SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) AS serverName,
        CONVERT(nvarchar(128),SERVERPROPERTY('MachineName')) AS machineName,
        CONVERT(nvarchar(128),SERVERPROPERTY('ProductVersion')) AS productVersion,
        DB_NAME() AS databaseName, CONVERT(varchar(36),database_guid) AS dbGuid
FROM sys.database_recovery_status WHERE database_id=DB_ID()
'@
 rights = @'
SELECT IS_SRVROLEMEMBER('sysadmin') AS sysadmin,
       IS_ROLEMEMBER('db_owner') AS dbowner,
       IS_ROLEMEMBER('db_datawriter') AS dbwriter,
       IS_ROLEMEMBER('db_ddladmin') AS dbddl,
       HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CONTROL') AS dbcontrol,
       HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','ALTER') AS dbalter
'@
 schema = @'
SELECT s.name AS sch, t.name AS tb, c.column_id AS ordinal,c.name AS col,
       ty.name AS typ,c.max_length AS maxlen,c.precision AS prec,c.scale AS scale,c.is_nullable AS nullable,
       HAS_PERMS_BY_NAME(QUOTENAME(s.name)+'.'+QUOTENAME(t.name),'OBJECT','INSERT') AS canInsert,
       HAS_PERMS_BY_NAME(QUOTENAME(s.name)+'.'+QUOTENAME(t.name),'OBJECT','UPDATE') AS canUpdate,
       HAS_PERMS_BY_NAME(QUOTENAME(s.name)+'.'+QUOTENAME(t.name),'OBJECT','DELETE') AS canDelete,
       HAS_PERMS_BY_NAME(QUOTENAME(s.name)+'.'+QUOTENAME(t.name),'OBJECT','ALTER') AS canAlter
FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id
JOIN sys.columns c ON c.object_id=t.object_id JOIN sys.types ty ON c.user_type_id=ty.user_type_id
WHERE s.name='dbo' AND t.name IN ('Counter','Orders_M_Daily','Orders_D_Daily','Orders_M','Orders_D','DOrders_M','DOrders_D','Items','ItemsBranches','Users','Invoice','StoppedItems','CLedges','OrderLog')
ORDER BY s.name,t.name,c.column_id
'@
 counter = @'
SELECT TOP (2) num,BranchNo,CONVERT(varchar(10),OrderDate,120) AS businessDate, ShiftNo
FROM dbo.Counter WHERE num=@pos
'@
 orders = @'
SELECT TOP (1) BranchNo FROM dbo.Orders_M_Daily
WHERE BranchNo=@branch AND OrderDate>=@day AND OrderDate<DATEADD(day,1,@day)
'@
}
function Query([System.Data.SqlClient.SqlConnection]$c,[string]$kind,[int]$branch=0,[datetime]$day=[datetime]::MinValue) {
  if (-not $queries.ContainsKey($kind)) { throw 'unknown_query' }
  $cmd=$c.CreateCommand()
  try {
    $cmd.CommandTimeout=5
    $cmd.CommandText="SET LOCK_TIMEOUT 1500; SET DEADLOCK_PRIORITY LOW; " + $queries[$kind]
    if ($kind -eq 'counter') { $p=$cmd.Parameters.Add('@pos',[Data.SqlDbType]::Int); $p.Value=$PosId }
    if ($kind -eq 'orders') {
      $p=$cmd.Parameters.Add('@branch',[Data.SqlDbType]::Int); $p.Value=$branch
      $p=$cmd.Parameters.Add('@day',[Data.SqlDbType]::DateTime); $p.Value=$day
    }
    $reader=$cmd.ExecuteReader(); try { $dt=New-Object Data.DataTable; $dt.Load($reader); return ,$dt } finally { $reader.Dispose() }
  } finally { $cmd.Dispose() }
}
# Do not offer credentials in CLI or store them anywhere.
$cred=Get-Credential -Message 'Dedicated read-only APEX SQL login (not administrator)'
if ($null -eq $cred) { throw 'credential_cancelled' }
$pwd=$cred.Password.Copy(); $pwd.MakeReadOnly()
$sqlCred=[Data.SqlClient.SqlCredential]::new($cred.UserName,$pwd)
$builder=New-Object Data.SqlClient.SqlConnectionStringBuilder
$builder['Data Source']=$SqlServer
$builder['Initial Catalog']=$Database
$builder['Application Name']='MarsadBranchProbe-RO'
$builder['Connect Timeout']=5
$builder['Encrypt']=$true
$builder['TrustServerCertificate']=$false
$builder['Pooling']=$false
$c=[Data.SqlClient.SqlConnection]::new($builder.ConnectionString,$sqlCred)
$identity=$null; $schema=$null; $counter=$null; $productVersion=$null
$cap=@(); $branches=@(); $evidence=@(); $status='blocked'; $failure=$null; $elapsed=[ordered]@{}
$sw=[Diagnostics.Stopwatch]::StartNew(); $phase='connection'
try {
  $c.Open(); $elapsed.connectMs=$sw.ElapsedMilliseconds
  $phase='read_only_rights'; $sw.Restart(); $r=Query $c 'rights'
  if ($r.Rows.Count -ne 1) { throw 'readonly_rights_unverified' }
  foreach ($k in @('sysadmin','dbowner','dbwriter','dbddl','dbcontrol','dbalter')) {
    if ($r.Rows[0][$k] -eq [DBNull]::Value -or [int]$r.Rows[0][$k] -ne 0) { throw 'readonly_rights_unverified' }
  }
  $elapsed.rightsMs=$sw.ElapsedMilliseconds
  $phase='identity'; $sw.Restart(); $r=Query $c 'identity'
  if ($r.Rows.Count -ne 1) { throw 'database_guid_unverified' }
  $i=$r.Rows[0]
  foreach($k in @('serverName','machineName','databaseName','dbGuid','productVersion')) {
    if ($i[$k] -eq [DBNull]::Value -or [string]::IsNullOrWhiteSpace([string]$i[$k])) { throw 'database_identity_incomplete' }
  }
  # The server/host/catalog/GUID are hashed locally; names are not exported.
  $guid=[Guid]::Empty
  if (-not [Guid]::TryParse([string]$i.dbGuid,[ref]$guid) -or $guid -eq [Guid]::Empty) { throw 'database_guid_unverified' }
  $identity=Hash ((@([string]$i.serverName,[string]$i.machineName,[string]$i.databaseName,$guid.ToString('D')) | ForEach-Object {$_.Trim().ToLowerInvariant()}) -join '|')
  $productVersion=[string]$i.productVersion; $elapsed.identityMs=$sw.ElapsedMilliseconds
  $phase='schema'; $sw.Restart(); $r=Query $c 'schema'
  if ($r.Rows.Count -eq 0 -or $r.Rows.Count -gt 4000) { throw 'schema_unverified' }
  $rows=@(); $columns=@{}
  foreach($x in $r.Rows) {
    foreach($k in @('canInsert','canUpdate','canDelete','canAlter')){
      if ($x[$k] -eq [DBNull]::Value -or [int]$x[$k] -ne 0) { throw 'readonly_object_rights_unverified' }
    }
    $t=[string]$x.tb; $col=[string]$x.col; if(-not $columns.ContainsKey($t)) { $columns[$t]=@() }; $columns[$t]+=$col
    $rows += ((@($x.sch,$t,$x.ordinal,$col,$x.typ,$x.maxlen,$x.prec,$x.scale,$x.nullable)|ForEach-Object{[string]$_}) -join '|')
  }
  foreach($t in @('Counter','Orders_M_Daily')) { if(-not $columns.ContainsKey($t)) { throw 'required_table_missing' } }
  foreach($k in @('num','BranchNo','OrderDate','ShiftNo')) { if($columns.Counter -notcontains $k) { throw 'counter_schema_mismatch' } }
  foreach($k in @('BranchNo','OrderDate')) { if($columns.Orders_M_Daily -notcontains $k) { throw 'orders_schema_mismatch' } }
  $schema=Hash ($rows -join "`n"); $elapsed.schemaMs=$sw.ElapsedMilliseconds
  $phase='counter'; $sw.Restart(); $r=Query $c 'counter'
  if($r.Rows.Count -ne 1) { throw 'pos_counter_not_unique' }
  $counter=$r.Rows[0]
  if($counter.BranchNo -eq [DBNull]::Value -or $counter.businessDate -eq [DBNull]::Value){throw 'pos_counter_incomplete'}
  if($DeviceRole -eq 'branch' -and [int]$counter.BranchNo -ne $BranchNo){throw 'branch_counter_mismatch'}
  $businessDate=[datetime]::ParseExact([string]$counter.businessDate,'yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture)
  $elapsed.counterMs=$sw.ElapsedMilliseconds
  # Counter date/ShiftNo do NOT establish that a business day is open.
  $phase='orders_read'; $sw.Restart()
  $targetBranches=@($BranchNo); if($DeviceRole -eq 'central'){$targetBranches=@(1,2,3)}
  foreach($b in $targetBranches) {
    $r=Query $c 'orders' $b $businessDate
    $branches += [int]$b
    $evidence += @{branchNo=[int]$b;day=$businessDate.ToString('yyyy-MM-dd');matchingRowObserved=($r.Rows.Count -eq 1)}
  }
  $cap+= 'orders.read'; $elapsed.ordersReadMs=$sw.ElapsedMilliseconds
  $status='ok'
} catch {
  # A sanitized phase name only, not exception strings, DB/host names, login or credentials.
  $failure=$phase
} finally {
  $c.Dispose(); $pwd.Dispose()
}
$result=[ordered]@{
 spec='marsad.apex.phase0.probe-v2'; agentVersion='0.2.0'; deviceId=$DeviceId;deviceRole=$DeviceRole;branchNo=$BranchNo;posId=$PosId;
 dbIdentityHash=$identity;schemaFingerprint=$schema;sqlProductVersion=$productVersion;monitorVersion=$MonitorVersion;writerVersion=$WriterVersion;
 businessDate=$(if($status -eq 'ok'){$businessDate.ToString('yyyy-MM-dd')}else{$null});shiftState='unknown';readStatus=$status;observedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();
 observedCounterBranchNo=$(if($counter -and $counter.BranchNo -ne [DBNull]::Value){[int]$counter.BranchNo}else{$null});
 readBranches=@($branches);branchReadEvidence=@($evidence);capabilities=@($cap);elapsedMs=$elapsed;failurePhase=$failure;
 writesEnabled=$false;authorityStatus='unverified'
}
# Write one fresh local JSON file only. No automatic network delivery.
$json=$result|ConvertTo-Json -Depth 6
$target=[IO.Path]::GetFullPath($Output)
$fs=[IO.File]::Open($target,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write)
try{$bytes=(New-Object Text.UTF8Encoding($false)).GetBytes($json);$fs.Write($bytes,0,$bytes.Length)}finally{$fs.Dispose()}
Write-Host "Local report saved: $target ($status). No enrollment or write enabled."
if($status -ne 'ok'){exit 2}
