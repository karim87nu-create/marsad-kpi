#requires -Version 5.1
[CmdletBinding()]
param([ValidateSet('Install','Pulse')][string]$Mode='Install')
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$root=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'MarsadBranchConnector'
# Production origin fixed; no remote SQL, command retrieval, self-update, or arbitrary upload.
$origin='https://marsad-v2.karim87nu.chatgpt.site'
$cfgPath=Join-Path $root 'state.json'
$taskName='Marsad-Branch-ReadOnly'
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
function ReadConfig($p){Get-Content -LiteralPath $p -Raw -Encoding UTF8|ConvertFrom-Json}
function SaveConfig($c){
 $tmp=Join-Path $root ('state-'+[Guid]::NewGuid().ToString('N')+'.tmp')
 [IO.File]::WriteAllText($tmp,($c|ConvertTo-Json -Depth 8),(New-Object Text.UTF8Encoding($false)))
 if(Test-Path -LiteralPath $cfgPath){[IO.File]::Replace($tmp,$cfgPath,$null)}else{[IO.File]::Move($tmp,$cfgPath)}
}
function SafeDir($p){
 $di=Get-Item -LiteralPath $p
 while($null -ne $di){if(($di.Attributes -band [IO.FileAttributes]::ReparsePoint)-ne 0){throw 'unsafe_local_state_path'};$di=$di.Parent}
}
function VerifyPublisher([string]$directory,[string]$thumb){
 if($thumb -notmatch '^[A-Fa-f0-9]{40}$'){throw 'approved_publisher_required'}
 foreach($name in @('Marsad-BranchConnector.ps1','Read-LocalApex.ps1')){
   $signature=Get-AuthenticodeSignature -FilePath (Join-Path $directory $name)
   if($signature.Status -ne 'Valid' -or $null -eq $signature.SignerCertificate -or $signature.SignerCertificate.Thumbprint -ine $thumb){throw 'trusted_signed_distribution_required'}
 }
}
function NowMs {[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()}
function B64Url([byte[]]$v){[Convert]::ToBase64String($v).TrimEnd('=').Replace('+','-').Replace('/','_')}
function GetKey($id,[bool]$create){
 $cp=New-Object Security.Cryptography.CspParameters(24)
 $cp.KeyContainerName='MarsadBranch-'+$id
 $cp.Flags=[Security.Cryptography.CspProviderFlags]::UseNonExportableKey
 if(-not $create){$cp.Flags=$cp.Flags -bor [Security.Cryptography.CspProviderFlags]::UseExistingKey}
 $rsa=New-Object Security.Cryptography.RSACryptoServiceProvider(2048,$cp)
 $rsa.PersistKeyInCsp=$true
 if($rsa.KeySize -ne 2048){$rsa.Dispose();throw 'unexpected_device_key_size'}
 $rsa
}
function Envelope($obj,$rsa){
 $payload=$obj|ConvertTo-Json -Depth 10 -Compress
 $sig=$rsa.SignData([Text.Encoding]::UTF8.GetBytes($payload),[Security.Cryptography.CryptoConfig]::MapNameToOID('SHA256'))
 @{payload=$payload;signature=(B64Url $sig)}
}
function Send($route,$envelope){
 if($route -notin @('enroll','heartbeat')){throw 'unexpected_route'}
 Invoke-RestMethod -Uri ($origin+'/api/branch-connector/'+$route) -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes(($envelope|ConvertTo-Json -Depth 3 -Compress))) -MaximumRedirection 0 -TimeoutSec 20
}
function CheckHost($c){
 if($env:OS -ne 'Windows_NT' -or [Environment]::MachineName -ine $c.host -or $env:COMPUTERNAME -ine $c.host){throw 'wrong_branch_host'}
 if($c.branchNo -notin @(1,2,3) -or $c.instance -notmatch '^[A-Za-z0-9_]{1,32}$' -or $c.database -notmatch '^[A-Za-z0-9_-]{1,64}$' -or $c.deviceId -notmatch '^[a-f0-9]{32}$'){throw 'invalid_local_binding'}
}
function Probe($c){
 CheckHost $c
 & (Join-Path $root 'Read-LocalApex.ps1') -ExpectedServerHost $c.host -ExpectedInstance $c.instance -ExpectedDatabase $c.database -BranchNo ([int]$c.branchNo) -DeviceId $c.deviceId -MonitorVersion 'unknown' -WriterVersion 'unknown'
}
function Pulse($c,$rsa,$report){
 if($c.seq -ge 9007199254740000){throw 'sequence_exhausted'}
 $c.seq=[long]$c.seq+1
 # Persist monotonically before sending; lost response never causes a repeated sequence.
 SaveConfig $c
 $out=Send 'heartbeat' (Envelope ([ordered]@{type='heartbeat';deviceId=$c.deviceId;branchNo=[int]$c.branchNo;at=(NowMs);seq=[long]$c.seq;probe=$report}) $rsa)
 if($out.writesEnabled -ne $false -or $out.state -notin @('pending','approved','revoked')){throw 'unexpected_registry_response'}
 if($out.state -eq 'revoked'){
   $c.activated=$false;$c|Add-Member -NotePropertyName revoked -NotePropertyValue $true -Force;SaveConfig $c
   # Disable only this connector's own scheduled task, not POS or other software.
   Disable-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue|Out-Null
 }
 $out
}
function Schedule(){
 # Runs under the same existing Windows user, never as SYSTEM and never elevated. No credential saved.
 # A logged-in account is required: this does not modify Windows auto-logon or service credentials.
 $who=[Security.Principal.WindowsIdentity]::GetCurrent().Name
 $exe=Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
 $script=Join-Path $root 'Marsad-BranchConnector.ps1'
 $arguments='-NoProfile -NonInteractive -ExecutionPolicy AllSigned -WindowStyle Hidden -File "'+$script+'" -Mode Pulse'
 $existingTasks=@(Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue)
 if($existingTasks.Count -gt 1){throw 'task_name_conflict'}
 if($existingTasks.Count -eq 1){
   $existingTask=$existingTasks[0]
   if(@($existingTask.Actions).Count -ne 1 -or $existingTask.Actions[0].Execute -ine $exe -or $existingTask.Actions[0].Arguments -ne $arguments -or $existingTask.Principal.RunLevel -ne 'Limited'){throw 'task_name_conflict'}
 }
 $act=New-ScheduledTaskAction -Execute $exe -Argument $arguments -WorkingDirectory $root
 $trigger=New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(5)) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650)
 $principal=New-ScheduledTaskPrincipal -UserId $who -LogonType Interactive -RunLevel Limited
 $settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries
 Register-ScheduledTask -TaskName $taskName -TaskPath '\' -Action $act -Trigger $trigger -Principal $principal -Settings $settings -Description 'Marsad read-only branch identity heartbeat; no POS writes' -Force|Out-Null
}
if($env:OS -ne 'Windows_NT'){throw 'Windows_required'}
if(Test-Path -LiteralPath $cfgPath){
 SafeDir $root
 if((Get-Item -LiteralPath $cfgPath).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'unsafe_local_state_file'}
 $prior=ReadConfig $cfgPath;VerifyPublisher $root $prior.publisherThumbprint
 if($Mode -eq 'Install'){VerifyPublisher $PSScriptRoot $prior.publisherThumbprint}
}elseif($Mode -eq 'Install'){
 $provisionPath=Join-Path $PSScriptRoot 'branch-provision.json'
 $provision=ReadConfig $provisionPath
 if($provision.host -ine [Environment]::MachineName){throw 'wrong_branch_host'}
 VerifyPublisher $PSScriptRoot $provision.publisherThumbprint
}
if($Mode -eq 'Install'){
 if(-not (Test-Path -LiteralPath $root)){New-Item -Path $root -ItemType Directory|Out-Null}
 SafeDir $root
}elseif(-not (Test-Path -LiteralPath $cfgPath)){throw 'not_configured'}
SafeDir $root
$lock=$null;$rsa=$null;$code=$null
try{
 $lock=[IO.File]::Open((Join-Path $root 'run.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
 $existing=Test-Path -LiteralPath $cfgPath
 if($existing -and ((Get-Item -LiteralPath $cfgPath).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'unsafe_local_state_file'}
 if($Mode -eq 'Install'){
   # Install only reviewed files; an existing configured device is not silently updated.
   foreach($name in @('Marsad-BranchConnector.ps1','Read-LocalApex.ps1')){
     $src=Join-Path $PSScriptRoot $name;$dst=Join-Path $root $name
     if([IO.Path]::GetFullPath($src) -ine [IO.Path]::GetFullPath($dst)){
       if($existing){if(-not (Test-Path -LiteralPath $dst) -or (Get-FileHash -LiteralPath $src).Hash -ne (Get-FileHash -LiteralPath $dst).Hash){throw 'existing_connector_requires_reviewed_update'}}
       else{Copy-Item -LiteralPath $src -Destination $dst -Force}
     }
   }
 }
 if($existing){$c=ReadConfig $cfgPath;if($c.PSObject.Properties['revoked'] -and $c.revoked){throw 'revoked_identity_requires_new_review'};CheckHost $c;$rsa=GetKey $c.deviceId $false}
 else{
   if($Mode -ne 'Install'){throw 'not_configured'}
   $prov=ReadConfig (Join-Path $PSScriptRoot 'branch-provision.json')
   if($prov.spec -ne 'marsad.apex.branch.provision-v1' -or $prov.branchNo -notin @(1,2,3) -or $prov.host -ine [Environment]::MachineName -or $prov.dbIdentityHash -notmatch '^[a-f0-9]{64}$' -or $prov.schemaFingerprint -notmatch '^[a-f0-9]{64}$'){throw 'invalid_reviewed_provision'}
   $c=[pscustomobject]@{host=$prov.host;branchNo=[int]$prov.branchNo;instance=$prov.instance;database=$prov.database;deviceId=[Guid]::NewGuid().ToString('N');seq=[long]0;activated=$false;dbIdentityHash=$prov.dbIdentityHash;schemaFingerprint=$prov.schemaFingerprint;publisherThumbprint=$prov.publisherThumbprint}
   CheckHost $c;$rsa=GetKey $c.deviceId $true;SaveConfig $c
 }
 $report=Probe $c
 if($Mode -eq 'Pulse'){
   if(-not $c.activated){throw 'activation_not_confirmed'}
   $r=Pulse $c $rsa $report
   Write-Host ('Marsad read-only heartbeat: '+$r.state)
 }else{
   if(-not $c.activated){
     if($report.readStatus -ne 'ok' -or $report.dbIdentityHash -ne $c.dbIdentityHash -or $report.schemaFingerprint -ne $c.schemaFingerprint){throw 'local_reader_or_survey_identity_not_verified'}
     # Recover a lost response without a new key or code, if the server already accepted this identity.
     if($existing){try{$r=Pulse $c $rsa $report;if($r.state -in @('pending','approved')){$c.activated=$true;SaveConfig $c}}catch{}}
     if(-not $c.activated){
       if($c.PSObject.Properties['revoked'] -and $c.revoked){throw 'revoked_identity_requires_new_review'}
       $secure=Read-Host 'One-time branch enrollment code from Marsad' -AsSecureString
       $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
       try{$code=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr);$secure.Dispose()}
       if($code -notmatch '^[a-f0-9]{64}$'){throw 'invalid_enrollment_code'}
       $obj=[ordered]@{type='enroll';deviceId=$c.deviceId;branchNo=[int]$c.branchNo;host=$c.host;code=$code;publicN=(B64Url ($rsa.ExportParameters($false).Modulus));at=(NowMs);probe=$report}
       $envl=Envelope $obj $rsa
       for($attempt=0;$attempt -lt 2;$attempt++){
         try{$r=Send 'enroll' $envl;break}catch{if($attempt -eq 1){throw 'registration_not_confirmed_retry_same_install'};Start-Sleep -Seconds 2}
       }
       if($r.registered -ne $true -or $r.deviceId -ne $c.deviceId -or $r.writesEnabled -ne $false -or $r.state -notin @('pending','approved')){throw 'registration_not_confirmed'}
       $c.activated=$true;SaveConfig $c
       $code=$null;$obj=$null;$envl=$null
     }
   }
   Schedule
   Write-Host 'Marsad branch read-only connector installed. Central review may approve without another visit.'
   Write-Host 'Runs every five minutes while this existing Windows account is logged in. No POS writes.'
 }
}catch{
 # Fixed output only, no exception body, enrollment code, database credentials, or signed payload.
 Write-Host ('Marsad connector blocked: '+$(if($_.Exception.Message -match '^[a-z_]{3,100}$'){$_.Exception.Message}else{'local_or_network_check_required'}))
 exit 1
}finally{if($null -ne $rsa){$rsa.Dispose()};if($null -ne $lock){$lock.Dispose()};$code=$null}
