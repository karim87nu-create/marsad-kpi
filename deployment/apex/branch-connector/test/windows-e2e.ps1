# Test runner only (a throw-away Windows computer): the real setup, server, SQL Server, tasks and updater, with a test certificate.
$ErrorActionPreference='Stop'
$repo=(Resolve-Path "$PSScriptRoot\..\..\..\..").Path;$src="$repo\deployment\apex\branch-connector"
$w='C:\marsad-test';$kit="$w\kit";$pub="$w\published";New-Item $kit,$pub -ItemType Directory -Force|Out-Null
$port=8899;$site="http://127.0.0.1:$port"
function Check($ok,$what){if(-not $ok){throw "FAILED: $what"};Write-Host "ok - $what"}
function Cert($name){New-SelfSignedCertificate -Type CodeSigningCert -Subject "CN=$name" -CertStoreLocation Cert:\CurrentUser\My -KeyLength 3072 -HashAlgorithm SHA256}
function Sign($f,$c){Set-AuthenticodeSignature -LiteralPath $f -Certificate $c -HashAlgorithm SHA256|Out-Null}
$good=Cert 'Marsad Test';$other=Cert 'Somebody Else'
function Sql($q,$db='Resturant'){
 $c=New-Object Data.SqlClient.SqlConnection "Data Source=lpc:.\SQLEXPRESS;Initial Catalog=$db;Integrated Security=True;Pooling=False;Connect Timeout=30"
 try{$c.Open();$out=@();foreach($part in ($q -split '(?m)^\s*GO\s*$')){if(-not $part.Trim()){continue};$m=$c.CreateCommand();$m.CommandTimeout=60;$m.CommandText=$part;$r=$m.ExecuteReader();do{while($r.Read()){$out+=[string]$r[0]}}while($r.NextResult());$r.Close()};$out}finally{$c.Dispose()}}
for($i=0;;$i++){try{Sql "SELECT 1" master|Out-Null;break}catch{if($i -ge 12){throw};Write-Host "waiting for SQL: $_";Start-Sleep 10}}
Sql "CREATE DATABASE Resturant" master|Out-Null
Sql @"
CREATE TABLE Counter(num int, BranchNo int, OrderDate datetime, ShiftNo int);
CREATE TABLE Orders_M_Daily(OrderNo int, BranchNo int, OrderDate datetime, SubTotal money, PayWay varchar(20), o_CustName nvarchar(50), o_Phone varchar(20), o_Address nvarchar(99));
CREATE TABLE Users(UserNo int, UserName nvarchar(50), Password varchar(50), BranchNo int);
CREATE TABLE Items(ItemNo varchar(10), ItemName nvarchar(50));
CREATE TABLE Customers(CustNo int, Name nvarchar(50));
INSERT Orders_M_Daily VALUES(1,2,DATEADD(day,DATEDIFF(day,0,GETDATE()),0),100,'Cash',N'x','010',N'y');
"@|Out-Null
# the kit, as it is made for a branch: origin changed to this computer, then signed
foreach($f in 'Marsad-BranchConnector.ps1','Read-LocalApex.ps1','Update-MarsadBranch.ps1','Setup-MarsadBranch.ps1'){
 $t=[IO.File]::ReadAllText("$src\$f").Replace('https://marsad-v2.karim87nu.chatgpt.site',$site).Replace("'local_or_network_check_required'",'($_.Exception.Message+$_.InvocationInfo.PositionMessage)').Replace(' $failure=$phase',' $failure=$phase;[IO.File]::WriteAllText((Join-Path $PSScriptRoot "status\probe.txt"),[string]$_.Exception)');[IO.File]::WriteAllText("$kit\$f",$t,(New-Object Text.UTF8Encoding($true)));if($f -like 'Setup-*'){$t=[IO.File]::ReadAllText("$kit\$f").Replace(" try{Undo}catch"," foreach(`$q in 'probe.txt','last.txt'){`$z=Join-Path `$dir ('status\'+`$q);if(Test-Path `$z){Write-Host ('   ['+`$q+'] '+(Get-Content `$z -Raw))}}`n try{Undo}catch");[IO.File]::WriteAllText("$kit\$f",$t,(New-Object Text.UTF8Encoding($true)))};Sign "$kit\$f" $good}
Copy-Item "$src\Setup-MarsadBranch.cmd" $kit
[IO.File]::WriteAllBytes("$kit\Marsad-Publisher.cer",$good.Export('Cert'))
$s=Sql ([IO.File]::ReadAllText("$src\Marsad-Branch-Survey-2005.sql")) master
[IO.File]::WriteAllLines("$w\survey.txt",$s)
& python "$src\make-provision.py" "$w\survey.txt" --branch 2 --identity-only --signer-thumbprint $good.Thumbprint --output "$kit\branch-provision.json";Check ($LASTEXITCODE -eq 0) 'the survey makes the branch file'
$srv=Start-Process node -ArgumentList "`"$src\test\serve.cjs`" $port `"$pub`"" -PassThru -RedirectStandardOutput "$w\srv.txt" -RedirectStandardError "$w\srv.err"
for($i=0;$i -lt 60 -and -not ((Test-Path "$w\srv.txt") -and (Get-Content "$w\srv.txt" -Raw) -match 'ready');$i++){Start-Sleep 1}
function Api($m,$p,$b,$t){$h=@{};if($t){$h['x-admin-password']=$t};Invoke-RestMethod -Method $m -Uri "$site$p" -Headers $h -ContentType 'application/json' -Body $(if($b){$b|ConvertTo-Json -Compress})}
$tok=(Api POST '/api/admin-access' @{action='login';password='master-pass'}).token
$code=(Api POST '/api/system/branch-devices' @{action='issue';branchNo=2;host=$env:COMPUTERNAME;replaceUnconsumed=$false} $tok).code
$dir="$env:ProgramData\MarsadBranch"
try{
$out=cmd /c "(echo $code& echo.& echo.) | `"$kit\Setup-MarsadBranch.cmd`"" 2>&1;$out|Out-Host
Check (($out -join ' ') -match 'DONE\.') 'the setup finishes in one run'
function Dev{(Api GET '/api/system/branch-devices' $null $tok).devices[0]}
$d=Dev;Check ($d.state -eq 'pending') 'the branch shows as waiting for approval'
$null=Api POST '/api/system/branch-devices' @{action='approve';branchNo=2;deviceId=$d.deviceId;dbIdentityHash=$d.dbIdentityHash;schemaFingerprint=$d.schemaFingerprint;reviewConfirmed=$true} $tok
# rights of the account
$as="EXECUTE AS LOGIN='$env:COMPUTERNAME\MarsadReader';"
Check ((Sql "$as SELECT SUM(SubTotal) FROM Orders_M_Daily") -match '100') 'reads the order values'
foreach($q in 'SELECT o_Phone FROM Orders_M_Daily','SELECT o_CustName FROM Orders_M_Daily','SELECT Password FROM Users','SELECT Name FROM Customers','UPDATE Orders_M_Daily SET SubTotal=1','DELETE Orders_M_Daily','CREATE TABLE z(a int)'){$no=$false;try{Sql "$as $q"|Out-Null}catch{$no=$true};Check $no "cannot: $q"}
function Pulse{Start-Sleep 36;Start-ScheduledTask 'Marsad-Branch-ReadOnly';Start-Sleep 20;Get-Content "$dir\status\last.txt" -Raw}
Check ((Pulse) -match 'heartbeat: approved') 'the five-minute task reads and is recognised'
Check ((Dev).connectedReadOnly -eq $true) 'the page says connected'
function Publish($n,$edit,$cert,$inside=$n){
 New-Item "$pub\$n" -ItemType Directory -Force|Out-Null
 foreach($f in 'Marsad-BranchConnector.ps1','Read-LocalApex.ps1'){$t=[IO.File]::ReadAllText("$kit\$f");$t=$t.Substring(0,$t.IndexOf('# SIG # Begin')).Replace('# MarsadRelease: 2',"# MarsadRelease: $inside").Replace('2.0.0-r2',"2.0.0-r$n");if($edit){$t=& $edit $f $t};[IO.File]::WriteAllText("$pub\$n\$f",$t,(New-Object Text.UTF8Encoding($true)));if($cert){Sign "$pub\$n\$f" $cert}}
 [IO.File]::WriteAllText("$pub\release.txt","$n")}
function Update{Start-ScheduledTask 'Marsad-Branch-Update';Start-Sleep 3;for($i=0;$i -lt 200 -and (Get-ScheduledTask 'Marsad-Branch-Update').State -eq 'Running';$i++){Start-Sleep 2};$r=Get-Content "$dir\update\last.txt" -Raw;Write-Host "   updater: $r";$r}
function Has($n){([IO.File]::ReadAllText("$dir\Read-LocalApex.ps1")).Contains("# MarsadRelease: $n`n") -or ([IO.File]::ReadAllText("$dir\Read-LocalApex.ps1")).Contains("# MarsadRelease: $n`r")}
Check ((Update) -match 'no newer one') 'nothing published: nothing changes'
Publish 3 $null $null;Check ((Update) -match 'not_signed') 'an unsigned release is refused';Check (Has 2) '  still the old one'
Publish 3 $null $other;Check ((Update) -match 'not_signed') 'a release signed by someone else is refused';Check (Has 2) '  still the old one'
# signed by someone else this computer trusts
[IO.File]::WriteAllBytes("$w\o.cer",$other.Export('Cert'));certutil -addstore Root "$w\o.cer"|Out-Null;certutil -addstore TrustedPublisher "$w\o.cer"|Out-Null
Check ((Update) -match 'not_signed_by_publisher') 'also when this computer trusts that someone';Check (Has 2) '  still the old one'
Publish 3 $null $good;Add-Content "$pub\3\Read-LocalApex.ps1" '# changed after signing';Check ((Update) -match 'not_signed') 'a file changed after signing is refused'
Publish 3 $null $good 2;Check ((Update) -match 'mismatch') 'an old signed file under a new number is refused';Check (Has 2) '  still the old one'
Publish 3 $null $good;Check ((Update) -match 'release 3 in place') 'a properly signed release goes in';Check (Has 3) '  the files are the new ones'
Check ((Dev).report.agentVersion -eq '2.0.0-r3') 'the page sees the new release'
Publish 4 {param($f,$t) if($f -like 'Read-*'){$t.Replace("`$DeviceRole='branch'","throw 'broken'")}else{$t}} $good
Check ((Update) -match 'back to 3') 'a release that does not work is taken out again';Check (Has 3) '  the one before is back'
Check ((Update) -match 'refused before') 'and is not tried again'
Check ((Pulse) -match 'heartbeat: approved') 'the branch still reads'
Publish 2 $null $good;Check ((Update) -match 'up to date') 'an older release is not taken'
$acl=(icacls "$dir\Update-MarsadBranch.ps1") -join ' ';Check ($acl -match 'MarsadReader:\(I\)\(RX\)' -and $acl -notmatch 'MarsadReader:\(I\)\(M\)|\(F\).*MarsadReader') 'the reading account cannot change the programs'
# taken off
$out=cmd /c "echo REMOVE| powershell -NoProfile -ExecutionPolicy AllSigned -File `"$kit\Setup-MarsadBranch.ps1`" -Remove" 2>&1;$out|Out-Host
Check (-not (Test-Path $dir) -and -not (Get-LocalUser MarsadReader -EA SilentlyContinue) -and -not (Get-ScheduledTask 'Marsad-Branch-*' -EA SilentlyContinue)) 'removal leaves nothing behind'
Check (-not (Sql "SELECT name FROM sys.server_principals WHERE name LIKE '%MarsadReader'" master)) '  nor in SQL'
Write-Host 'ALL PASSED'
}catch{Write-Host $_;foreach($f in "$dir\status\probe.txt","$dir\status\last.txt","$dir\update\last.txt","$w\srv.err","$w\survey.txt"){if(Test-Path $f){Write-Host "--- $f";Get-Content $f|Select-Object -First 40|Out-Host}};exit 1}finally{Stop-Process $srv -Force -EA SilentlyContinue}
