#requires -Version 5.1
# Brings a new release of the two files the branch runs, from Marsad's own page, once an hour. It is the only part that can write
# in the program's folder, so it is kept small and fixed: it never runs what it downloads, never replaces itself or the setup, and
# never changes accounts, tasks or SQL. What it puts in place runs under the read-only account.
# A file is accepted only if its Windows signature is valid and is the certificate this server was set up with, its release number
# (inside the signed text) is higher than the installed one, and both files carry the same number. A release that does not report
# back is taken out again and not tried a second time.
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$origin='https://marsad-v2.karim87nu.chatgpt.site'
$names=@('Marsad-BranchConnector.ps1','Read-LocalApex.ps1')
$task='Marsad-Branch-ReadOnly'
$dir=Join-Path $env:ProgramData 'MarsadBranch'
$own=Join-Path $dir 'update';$in=Join-Path $own 'in';$old=Join-Path $own 'previous';$badFile=Join-Path $own 'refused.txt'
$last=Join-Path $dir 'status\last.txt'
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
function Say($t){[IO.File]::WriteAllText((Join-Path $own 'last.txt'),((Get-Date -Format s)+' '+$t));Write-Output $t}
function Release($path){
 $m=[regex]::Matches([IO.File]::ReadAllText($path),'(?m)^# MarsadRelease: ([0-9]{1,6})\r?$')
 if($m.Count -ne 1){throw 'release_number_missing'}
 [int]$m[0].Groups[1].Value
}
function Fetch($path,$max){
 $r=[Net.HttpWebRequest]::Create($origin+'/central/connector/'+$path);$r.AllowAutoRedirect=$false;$r.Timeout=20000;$r.ReadWriteTimeout=20000
 $a=$r.GetResponse()
 try{
  if([int]$a.StatusCode -ne 200){throw 'not_published'}
  $s=$a.GetResponseStream();$m=New-Object IO.MemoryStream;$b=New-Object byte[] 8192
  while(($n=$s.Read($b,0,$b.Length)) -gt 0){$m.Write($b,0,$n);if($m.Length -gt $max){throw 'too_large'}}
  ,$m.ToArray()
 }finally{$a.Close()}
}
function Put($from){foreach($n in $names){Copy-Item -LiteralPath (Join-Path $from $n) -Destination (Join-Path $dir $n) -Force}}
function Answers{
 # The site takes one heartbeat in half a minute: wait out the one before, or a good release would look silent.
 if(Test-Path -LiteralPath $last){$age=([DateTime]::UtcNow-(Get-Item -LiteralPath $last).LastWriteTimeUtc).TotalSeconds;if($age -ge 0 -and $age -lt 40){Start-Sleep -Seconds ([int](40-$age))}}
 $since=[DateTime]::UtcNow
 Start-ScheduledTask -TaskName $task -TaskPath '\'
 for($i=0;$i -lt 45;$i++){
  Start-Sleep -Seconds 2
  if((Test-Path -LiteralPath $last) -and (Get-Item -LiteralPath $last).LastWriteTimeUtc -gt $since){
   return ([IO.File]::ReadAllText($last) -match 'read-only heartbeat: (pending|approved)')
  }
 }
 $false
}
$lock=$null
try{
 foreach($d in @($own,$in,$old)){if(-not (Test-Path -LiteralPath $d)){New-Item -Path $d -ItemType Directory|Out-Null}}
 $lock=[IO.File]::Open((Join-Path $own 'run.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
 $thumb=([IO.File]::ReadAllText((Join-Path $dir 'branch-provision.json'))|ConvertFrom-Json).publisherThumbprint
 if($thumb -notmatch '^[A-Fa-f0-9]{40}$'){throw 'publisher_unknown'}
 $have=Release (Join-Path $dir $names[0])
 try{$text=[Text.Encoding]::UTF8.GetString((Fetch 'release.txt' 64)).Trim()}catch{Say ('release '+$have+'; no newer one');return}
 if($text -notmatch '^[0-9]{1,6}$'){throw 'release_list_invalid'}
 $want=[int]$text
 if($want -le $have){Say ('release '+$have+'; up to date');return}
 if((Test-Path -LiteralPath $badFile) -and @(Get-Content -LiteralPath $badFile) -contains [string]$want){Say ('release '+$have+'; '+$want+' was refused before');return}
 foreach($n in $names){
   $f=Join-Path $in $n
   [IO.File]::WriteAllBytes($f,(Fetch ([string]$want+'/'+$n) 200000))
   $s=Get-AuthenticodeSignature -LiteralPath $f
   if($s.Status -ne 'Valid' -or $null -eq $s.SignerCertificate -or $s.SignerCertificate.Thumbprint -ine $thumb){throw 'not_signed_by_publisher'}
   if((Release $f) -ne $want){throw 'release_number_mismatch'}
 }
 foreach($n in $names){Copy-Item -LiteralPath (Join-Path $dir $n) -Destination (Join-Path $old $n) -Force}
 Stop-ScheduledTask -TaskName $task -TaskPath '\' -ErrorAction SilentlyContinue
 try{Put $in;$good=Answers}catch{$good=$false}
 if($good){Say ('release '+$want+' in place')}
 else{
  Put $old
  # Refused for good only if the old release answers where this one did not; otherwise the line or the site is down and it is tried again.
  if(Answers){[IO.File]::AppendAllText($badFile,[string]$want+"`r`n");Say ('release '+$want+' did not answer; back to '+$have)}
  else{Say ('no answer from the site; back to '+$have+', will try '+$want+' again')}
 }
}catch{
 try{Say ('update stopped: '+$(if($_.Exception.Message -match '^[a-z_]{3,60}$'){$_.Exception.Message}else{'local_or_network_check_required'}))}catch{}
 exit 1
}finally{
 if(Test-Path -LiteralPath $in){Get-ChildItem -LiteralPath $in -File|Remove-Item -Force -ErrorAction SilentlyContinue}
 if($null -ne $lock){$lock.Dispose()}
}
