#requires -Version 5.1
#requires -RunAsAdministrator
# Run once by the branch server's administrator. Makes a Windows account that can only read APEX's operating tables (no customer
# names, phones, addresses or passwords), a task under it every five minutes, and an hourly task that puts in place new releases
# signed with the publisher's certificate. The account's password is random, used here only, never shown or saved by us.
[CmdletBinding()]
param([switch]$Remove)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$reader='MarsadReader'; $task='Marsad-Branch-ReadOnly'; $enroll='Marsad-Branch-Enroll'; $update='Marsad-Branch-Update'
$dir=Join-Path $env:ProgramData 'MarsadBranch'; $me=[Environment]::MachineName; $account=$me+'\'+$reader
$tables=@('Counter','Orders_M_Daily','Orders_D_Daily','Orders_M','Orders_D','DOrders_M','DOrders_D','Items','ItemsBranches','Users','Invoice','StoppedItems','CLedges','OrderLog')
function Step($t){Write-Host ('- '+$t)}
function Get-Provision {
 $p=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'branch-provision.json') -Raw -Encoding UTF8|ConvertFrom-Json
 if($p.spec -ne 'marsad.apex.branch.provision-v1' -or $p.branchNo -notin @(1,2,3) -or $p.instance -notmatch '^[A-Za-z0-9_]{1,32}$' -or $p.database -notmatch '^[A-Za-z0-9_-]{1,64}$' -or $p.publisherThumbprint -notmatch '^[A-Fa-f0-9]{40}$'){throw 'branch-provision.json is not valid'}
 if($p.host -ine $me){throw ('This package is for '+$p.host+', and this computer is '+$me+'. Stopped.')}
 $p
}
# What a closing, a table, a till or an order needs, column by column. Anything that says who or where the customer is, and every
# password, key or token, is left out by its name; of the users only the number and the name.
$grantColumns=@'
DECLARE @s nvarchar(max); SET @s = N'';
SELECT @s = @s + N'GRANT SELECT ON dbo.' + QUOTENAME(t.name) + N' (' + QUOTENAME(c.name) + N') TO [MarsadReader];'
FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id JOIN sys.columns c ON c.object_id = t.object_id
WHERE s.name = 'dbo' AND (
  (t.name = 'Users' AND c.name IN ('UserNo','UserName','BranchNo'))
  OR (t.name IN ('Orders_M_Daily','Orders_D_Daily','Orders_M','Orders_D','DOrders_M','DOrders_D','Invoice','CLedges','OrderLog','VoidItems',
    'Counter','Shifts','OpenShift','OpenCashLog','DailyBalance','DailyOperations','Expenses','ClosedDates','Items','ItemsBranches','Groups','SubGroups',
    'Combos','ComboLevels','Offers','OfferLevels','StoppedItems','StoppedItems_Trans','StoppedBranches','Tables','Halls','Reasons','PrintedOrders',
    'PrintedInvoices','Orders_M_Prints','PilotBalance','WaiterBalance','OnlineTypes')
    AND LOWER(c.name) NOT LIKE '%name%' AND LOWER(c.name) NOT LIKE '%phone%' AND LOWER(c.name) NOT LIKE '%mobile%' AND LOWER(c.name) NOT LIKE '%address%'
    AND LOWER(c.name) NOT LIKE '%building%' AND LOWER(c.name) NOT LIKE '%flat%' AND LOWER(c.name) NOT LIKE '%floor%' AND LOWER(c.name) NOT LIKE '%sign%'
    AND LOWER(c.name) NOT LIKE '%mail%' AND LOWER(c.name) NOT LIKE '%pass%' AND LOWER(c.name) NOT LIKE '%token%' AND LOWER(c.name) NOT LIKE '%pwd%'
    AND LOWER(c.name) NOT LIKE '%secret%' AND LOWER(c.name) NOT LIKE '%card%' AND LOWER(c.name) NOT LIKE '%national%')
  OR (t.name IN ('Items','Groups','SubGroups','Combos','Offers','Tables','Halls','Reasons','Shifts') AND LOWER(c.name) LIKE '%name%' AND LOWER(c.name) NOT LIKE '%user%')
);
EXEC (@s);
'@
function Get-GrantSql($database){
 # Starts by dropping our own name: one left from an earlier try belongs to a Windows account that no longer exists.
 $sql=(Get-DropSql $database)+"CREATE LOGIN [$account] FROM WINDOWS WITH DEFAULT_DATABASE=[$database];`r`nCREATE USER [$reader] FOR LOGIN [$account];`r`n"
 foreach($t in $tables){$sql+="IF OBJECT_ID(N'dbo.$t') IS NOT NULL GRANT VIEW DEFINITION ON dbo.[$t] TO [$reader];`r`n"}
 $sql+$grantColumns
}
function Get-DropSql($database){
 "USE [$database];`r`nIF EXISTS (SELECT 1 FROM sys.database_principals WHERE name=N'$reader') DROP USER [$reader];`r`nIF EXISTS (SELECT 1 FROM sys.server_principals WHERE name=N'$account') DROP LOGIN [$account];`r`n"
}
function Invoke-LocalSql($p,[string]$sql){
 $b=New-Object Data.SqlClient.SqlConnectionStringBuilder
 $b['Data Source']=$(if($p.instance -ieq 'MSSQLSERVER'){'lpc:.'}else{'lpc:.\'+$p.instance})
 $b['Initial Catalog']='master';$b['Integrated Security']=$true;$b['Connect Timeout']=10;$b['Pooling']=$false
 $c=New-Object Data.SqlClient.SqlConnection($b.ConnectionString)
 try{$c.Open();$q=$c.CreateCommand();$q.CommandTimeout=30;$q.CommandText='SET LOCK_TIMEOUT 5000; '+$sql;[void]$q.ExecuteNonQuery()}finally{$c.Dispose()}
}
function Set-LocalSql($p,[string]$sql){
 try{Invoke-LocalSql $p $sql;return}catch{}
 # This Windows account has no rights on SQL (Madinaty): the same lines are run in Management Studio with its saved login.
 $f=Join-Path ([Environment]::GetFolderPath('Desktop')) 'Marsad-SQL.sql'
 [IO.File]::WriteAllText($f,$sql)
 Write-Host '';Write-Host ('This Windows account cannot change SQL. Open '+$f+' in SQL Management Studio and press Execute.')
 if((Read-Host 'Type DONE after it succeeds, anything else stops') -ne 'DONE'){throw 'Stopped before SQL was ready.'}
}
function Remove-Task($name){if(Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue){Unregister-ScheduledTask -TaskName $name -TaskPath '\' -Confirm:$false}}
function Undo {
 # Only what this setup makes. The account's key goes with its profile, so a new try starts clean.
 Remove-Task $update;Remove-Task $task;Remove-Task $enroll
 $u=Get-LocalUser -Name $reader -ErrorAction SilentlyContinue
 if($u -and $u.Description -eq 'Marsad read only'){
  $sid=$u.SID.Value
  Remove-LocalUser -Name $reader
  Get-CimInstance Win32_UserProfile -Filter "SID='$sid'" -ErrorAction SilentlyContinue|Remove-CimInstance -ErrorAction SilentlyContinue
 }
 if(Test-Path -LiteralPath $dir){Remove-Item -LiteralPath $dir -Recurse -Force}
}
function New-Secret {
 $set='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';$r=New-Object Security.Cryptography.RNGCryptoServiceProvider
 try{$b=New-Object byte[] 40;$r.GetBytes($b)}finally{$r.Dispose()}
 'Aa9-'+(-join($b|ForEach-Object{$set[$_ % $set.Length]}))
}
$p=Get-Provision
if($Remove){
 if((Read-Host 'Type REMOVE to take the Marsad connector off this server') -ne 'REMOVE'){return}
 Set-LocalSql $p (Get-DropSql $p.database)
 Undo
 foreach($s in @('Root','TrustedPublisher')){Get-ChildItem ('Cert:\LocalMachine\'+$s)|Where-Object{$_.Thumbprint -eq $p.publisherThumbprint}|Remove-Item}
 Write-Host 'Removed. Revoke the branch on the Marsad page too.';return
}
$code=(Read-Host 'Enrollment code from the Marsad page').Trim()
if($code -notmatch '^[a-f0-9]{64}$'){throw 'The code is not complete. Nothing was changed.'}
if(Get-LocalUser -Name $reader -ErrorAction SilentlyContinue){throw 'Marsad is already set up on this server. Nothing was changed.'}
try{
Step 'Windows account'
$secret=New-Secret;$secure=ConvertTo-SecureString $secret -AsPlainText -Force
New-LocalUser -Name $reader -Password $secure -Description 'Marsad read only' -PasswordNeverExpires -UserMayNotChangePassword|Out-Null
# This built-in group may run tasks without logging on; it has no rights on files or on SQL.
Add-LocalGroupMember -SID 'S-1-5-32-559' -Member $reader
Step 'SQL: read only, the operating tables without customer data'
Set-LocalSql $p (Get-GrantSql $p.database)
Step 'Files'
if(-not (Test-Path -LiteralPath $dir)){New-Item -Path $dir -ItemType Directory|Out-Null}
& icacls.exe $dir /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' ($account+':(OI)(CI)RX')|Out-Null
if($LASTEXITCODE -ne 0){throw 'Could not protect the folder.'}
foreach($f in @('Marsad-BranchConnector.ps1','Read-LocalApex.ps1','Update-MarsadBranch.ps1','branch-provision.json')){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $f) -Destination (Join-Path $dir $f) -Force}
$status=Join-Path $dir 'status';if(-not (Test-Path -LiteralPath $status)){New-Item -Path $status -ItemType Directory|Out-Null}
& icacls.exe $status /grant ($account+':(OI)(CI)M')|Out-Null
if($LASTEXITCODE -ne 0){throw 'Could not prepare the status folder.'}
$last=Join-Path $status 'last.txt';if(Test-Path -LiteralPath $last){Remove-Item -LiteralPath $last -Force}
$exe=Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
function New-Act($mode){New-ScheduledTaskAction -Execute $exe -Argument ('-NoProfile -NonInteractive -ExecutionPolicy AllSigned -WindowStyle Hidden -File "'+(Join-Path $dir 'Marsad-BranchConnector.ps1')+'" -Mode '+$mode) -WorkingDirectory $dir}
$settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries
$codeFile=Join-Path $dir 'enroll-code.txt'
Step 'Connecting this branch to Marsad (up to two minutes)'
try{
 [IO.File]::WriteAllText($codeFile,$code)
 Remove-Task $enroll
 Register-ScheduledTask -TaskName $enroll -TaskPath '\' -Action (New-Act 'Install') -Settings $settings -User $account -Password $secret -RunLevel Limited|Out-Null
 Start-ScheduledTask -TaskName $enroll -TaskPath '\'
 $result=''
 for($i=0;$i -lt 60 -and -not $result;$i++){Start-Sleep -Seconds 2;if(Test-Path -LiteralPath $last){$result=[string](Get-Content -LiteralPath $last -Raw)}}
}finally{
 if(Test-Path -LiteralPath $codeFile){Remove-Item -LiteralPath $codeFile -Force}
 Remove-Task $enroll
}
if($result -notmatch 'connector installed'){throw ('Not connected: '+$(if($result){$result}else{'the task did not start (Windows may not allow this account to run tasks)'}))}
Step 'Task every five minutes'
Remove-Task $task
$trigger=New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(1)) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650)
Register-ScheduledTask -TaskName $task -TaskPath '\' -Action (New-Act 'Pulse') -Trigger $trigger -Settings $settings -User $account -Password $secret -RunLevel Limited -Description 'Marsad: reads that the branch database is up. Writes nothing to APEX.'|Out-Null
Step 'Hourly check for a signed release'
Remove-Task $update
$hour=New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(20+(Get-Random -Maximum 30))) -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Days 3650)
$change=New-ScheduledTaskAction -Execute $exe -Argument ('-NoProfile -NonInteractive -ExecutionPolicy AllSigned -WindowStyle Hidden -File "'+(Join-Path $dir 'Update-MarsadBranch.ps1')+'"') -WorkingDirectory $dir
$long=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries
Register-ScheduledTask -TaskName $update -TaskPath '\' -Action $change -Trigger $hour -Settings $long -User 'S-1-5-18' -Description 'Marsad: puts in place only releases signed with the certificate this server was set up with.'|Out-Null
}catch{
 $why=$_.Exception.Message
 try{Invoke-LocalSql $p (Get-DropSql $p.database)}catch{}
 try{Undo}catch{$why+=' | Undo did not finish: '+$_.Exception.Message}
 Write-Host '';Write-Host ('STOPPED: '+$why)
 Write-Host 'What this setup had made was removed. If Marsad shows this branch as waiting, revoke it there and make a new code.'
 exit 1
}finally{$secret=$null;$secure=$null;$code=$null}
Write-Host '';Write-Host 'DONE. Now approve the branch on the Marsad page.'
