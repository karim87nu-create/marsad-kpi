#requires -Version 5.1
# MarsadRelease: 2
# Fixed local-only Windows-integrated read-only SQL probe. Never accepts arbitrary SQL.
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9-]{0,62}$')][string]$ExpectedServerHost,
  [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9_]{1,32}$')][string]$ExpectedInstance,
  [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9_-]{1,64}$')][string]$ExpectedDatabase,
  [Parameter(Mandatory=$true)][ValidateRange(1,3)][int]$BranchNo,
  [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$')][string]$DeviceId,
  [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.+-]{0,39}$')][string]$MonitorVersion,
  [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.+-]{0,39}$')][string]$WriterVersion
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$DeviceRole='branch'
# The host check runs before credential entry and before the connection object is created.
if ($env:OS -ne 'Windows_NT' -or $env:COMPUTERNAME -ine $ExpectedServerHost -or [Environment]::MachineName -ine $ExpectedServerHost) { throw 'wrong_host_requires_verified_branch_server' }
function Hash([string]$s) {
  $sha=[System.Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($s))).Replace('-','').ToLowerInvariant()) } finally { $sha.Dispose() }
}
# Every query is a constant in its named slot, no SQL accepted from arguments/portal.
$queries = @{
 transport = @'
SELECT CONVERT(nvarchar(40),CONNECTIONPROPERTY('net_transport')) AS netTransport,
       CONVERT(nvarchar(40),CONNECTIONPROPERTY('auth_scheme')) AS authScheme,
       CONVERT(nvarchar(128),SERVERPROPERTY('MachineName')) AS machineName,
       CONVERT(nvarchar(128),SERVERPROPERTY('InstanceName')) AS instanceName,
       DB_NAME() AS databaseName
'@
 # SQL Server 2005 has no CONNECTIONPROPERTY, and its connection view needs a server-wide right this reader must not have.
 # There the transport is proved by the client alone: 'lpc:' below cannot fall back to the network.
 transport2005 = @'
SELECT CONVERT(nvarchar(40),'Shared memory') AS netTransport,
       CONVERT(nvarchar(40),CASE WHEN CHARINDEX(CHAR(92),SYSTEM_USER)>0 THEN 'NTLM' ELSE 'SQL' END) AS authScheme,
       CONVERT(nvarchar(128),SERVERPROPERTY('MachineName')) AS machineName,
       CONVERT(nvarchar(128),SERVERPROPERTY('InstanceName')) AS instanceName,
       DB_NAME() AS databaseName
'@
 identity = @'
SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) AS serverName,
        CONVERT(nvarchar(128),SERVERPROPERTY('MachineName')) AS machineName,
        CONVERT(nvarchar(128),SERVERPROPERTY('ProductVersion')) AS productVersion,
        DB_NAME() AS databaseName, CONVERT(varchar(36),database_guid) AS dbGuid
FROM sys.database_recovery_status WHERE database_id=DB_ID()
'@
 rights = @'
SELECT IS_SRVROLEMEMBER('sysadmin') AS sysadmin,
       IS_SRVROLEMEMBER('securityadmin') AS securityadmin,
       IS_SRVROLEMEMBER('serveradmin') AS serveradmin,
       IS_SRVROLEMEMBER('setupadmin') AS setupadmin,
       IS_SRVROLEMEMBER('processadmin') AS processadmin,
       IS_SRVROLEMEMBER('diskadmin') AS diskadmin,
       IS_SRVROLEMEMBER('dbcreator') AS dbcreator,
       IS_SRVROLEMEMBER('bulkadmin') AS bulkadmin,
       HAS_PERMS_BY_NAME(NULL,NULL,'CONTROL SERVER') AS servercontrol,
       IS_MEMBER('db_securityadmin') AS dbsecurity,
       IS_MEMBER('db_accessadmin') AS dbaccess,
       IS_MEMBER('db_owner') AS dbowner,
       IS_MEMBER('db_datawriter') AS dbwriter,
       IS_MEMBER('db_ddladmin') AS dbddl,
       HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CONTROL') AS dbcontrol,
       HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','ALTER') AS dbalter,
       HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','INSERT') AS dbinsert,
       HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','UPDATE') AS dbupdate,
       HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','DELETE') AS dbdelete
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
 orders = @'
SELECT TOP (1) BranchNo,CONVERT(varchar(10),OrderDate,120) AS observedDataDay
FROM dbo.Orders_M_Daily
WHERE BranchNo=@branch AND OrderDate>=DATEADD(day,DATEDIFF(day,0,GETDATE()),0) AND OrderDate<DATEADD(day,DATEDIFF(day,0,GETDATE())+1,0)
'@
}
function Query([System.Data.SqlClient.SqlConnection]$c,[string]$kind,[int]$branch=0) {
  if (-not $queries.ContainsKey($kind)) { throw 'unknown_query' }
  $cmd=$c.CreateCommand()
  try {
    $cmd.CommandTimeout=5
    $cmd.CommandText="SET LOCK_TIMEOUT 1500; SET DEADLOCK_PRIORITY LOW; " + $queries[$kind]
    if ($kind -eq 'orders') {
      $p=$cmd.Parameters.Add('@branch',[Data.SqlDbType]::Int); $p.Value=$branch
    }
    $reader=$cmd.ExecuteReader(); try { $dt=New-Object Data.DataTable; $dt.Load($reader); return ,$dt } finally { $reader.Dispose() }
  } finally { $cmd.Dispose() }
}
$builder=New-Object Data.SqlClient.SqlConnectionStringBuilder
# lpc: explicitly forces shared memory, no DNS, TCP or remote transport.
# Encrypt=False applies ONLY to same-process-host LPC (no network SQL traffic).
# No server configuration change, no remote TLS workaround, no trust bypass.
$builder['Data Source']=$(if($ExpectedInstance -ieq 'MSSQLSERVER'){'lpc:.'}else{'lpc:.\'+$ExpectedInstance})
$builder['Initial Catalog']=$ExpectedDatabase
$builder['Integrated Security']=$true
$builder['Application Name']='MarsadBranchLocalProbe-RO'
$builder['Connect Timeout']=5
$builder['Encrypt']=$false
$builder['TrustServerCertificate']=$false
$builder['Pooling']=$false
$c=[Data.SqlClient.SqlConnection]::new($builder.ConnectionString)
$identity=$null; $schema=$null; $productVersion=$null
$cap=@(); $branches=@(); $evidence=@(); $status='blocked'; $failure=$null; $elapsed=[ordered]@{}
$sw=[Diagnostics.Stopwatch]::StartNew(); $phase='connection'
try {
  $c.Open(); $elapsed.connectMs=$sw.ElapsedMilliseconds
  # No application data or metadata is read until the actual transport, auth and host are proved.
  $major=[int]($c.ServerVersion.Split('.')[0]); if($major -lt 9){throw 'unsupported_sql_version'}
  $transport=Query $c $(if($major -lt 10){'transport2005'}else{'transport'})
  if ($transport.Rows.Count -ne 1) { throw 'local_transport_unverified' }
  $tr=$transport.Rows[0]
  $instanceMatches=$(if($ExpectedInstance -ieq 'MSSQLSERVER'){$tr.instanceName -eq [DBNull]::Value}else{[string]$tr.instanceName -ieq $ExpectedInstance})
  if ([string]$tr.netTransport -ine 'Shared memory' -or [string]$tr.authScheme -notin @('NTLM','KERBEROS') -or [string]$tr.machineName -ine $ExpectedServerHost -or -not $instanceMatches -or [string]$tr.databaseName -ine $ExpectedDatabase) { throw 'local_transport_or_host_unverified' }
  $phase='read_only_rights'; $sw.Restart(); $r=Query $c 'rights'
  if ($r.Rows.Count -ne 1) { throw 'readonly_rights_unverified' }
  foreach ($k in @('sysadmin','securityadmin','serveradmin','setupadmin','processadmin','diskadmin','dbcreator','bulkadmin','servercontrol','dbsecurity','dbaccess','dbowner','dbwriter','dbddl','dbcontrol','dbalter','dbinsert','dbupdate','dbdelete')) {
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
  if ([string]$i.machineName -ine $ExpectedServerHost -or [string]$i.databaseName -ine $ExpectedDatabase) { throw 'database_identity_mismatch' }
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
  if(-not $columns.ContainsKey('Orders_M_Daily')) { throw 'required_table_missing' }
  foreach($k in @('BranchNo','OrderDate')) { if($columns.Orders_M_Daily -notcontains $k) { throw 'orders_schema_mismatch' } }
  $schema=Hash ($rows -join "`n"); $elapsed.schemaMs=$sw.ElapsedMilliseconds
  # A branch-server sample only. No Counter/POS or business-day claims.
  $phase='orders_read'; $sw.Restart(); $r=Query $c 'orders' $BranchNo
  $day=$null
  if($r.Rows.Count -eq 1){if([int]$r.Rows[0].BranchNo -ne $BranchNo -or $r.Rows[0].observedDataDay -eq [DBNull]::Value){throw 'branch_sample_mismatch'};$day=[string]$r.Rows[0].observedDataDay}
  $branches=@($BranchNo);$evidence=@(@{branchNo=$BranchNo;observedDataDay=$day;matchingRowObserved=($r.Rows.Count -eq 1)})
  $cap=@('branch.order-readiness');$elapsed.ordersReadMs=$sw.ElapsedMilliseconds
  $status='ok'
} catch {
  # A sanitized phase name only, not exception strings, DB/host names, login or credentials.
  $failure=$phase
} finally {
  $c.Dispose()
}
$result=[ordered]@{
 spec='marsad.apex.branch-read-v1'; agentVersion='2.0.0-r2'; deviceId=$DeviceId;deviceRole=$DeviceRole;branchNo=$BranchNo;posId=$null;
 dbIdentityHash=$identity;schemaFingerprint=$schema;sqlProductVersion=$productVersion;monitorVersion=$MonitorVersion;writerVersion=$WriterVersion;
 businessDate=$null;shiftState='unknown';readStatus=$status;observedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();
 observedCounterBranchNo=$null;
 readBranches=@($branches);branchReadEvidence=@($evidence);capabilities=@($cap);elapsedMs=$elapsed;failurePhase=$failure;
 writesEnabled=$false;authorityStatus='unverified'
}
# Return only the validated report object to the local signing process.
Write-Output -NoEnumerate $result
