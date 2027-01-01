$ErrorActionPreference = 'Stop'
# Loads only the pure functions of the monitor: no Apex connection, no network.
$file = Join-Path $PSScriptRoot 'marsad_monitor.ps1'; $tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($file, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw "PowerShell parse failed: $($errors[0].Message)" }
foreach($name in @('S','N','R2','AmtOf','SumOf','KindOf','FirstText','SourceOf','SourcesOf','BackfillSources')){
  $fn = $ast.Find({ param($a) $a -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $a.Name -eq $name }, $true)
  if (-not $fn) { throw "Missing $name" }; Invoke-Expression $fn.Extent.Text
}
foreach($v in @('script:WaWords','script:PageWords','script:SiteLabel','SiteLabel')){
  $as = $ast.Find({ param($a) $a -is [System.Management.Automation.Language.AssignmentStatementAst] -and $a.Left.Extent.Text -eq ('$' + $v) }, $true); if ($as) { Invoke-Expression $as.Extent.Text }
}
$dt = New-Object System.Data.DataTable
foreach($c in @('o_CustName','o_PersonName','PersonName','o_Sign','Remarks','PayWay','TransType')){ [void]$dt.Columns.Add($c,[string]) }
foreach($c in @('BranchNo','SubTotal','Discount','Tax','Service','Addition')){ [void]$dt.Columns.Add($c,[double]) }
function Row($cust,$person,$note,$sub,$pay='Cash'){ $r=$dt.NewRow(); $r.o_CustName=$cust; $r.o_PersonName=$person; $r.Remarks=$note; $r.PayWay=$pay; $r.TransType='Delivery'; $r.BranchNo=1; $r.SubTotal=$sub; $r.Discount=10; $r.Tax=14; $r.Service=30; $r.Addition=0; $dt.Rows.Add($r); return $r }
$cases = @(@('احمد واتساب','','whatsapp'),@('احمد','واتس','whatsapp'),@('احمد whatsapp','','whatsapp'),@('سارة وتساب','','whatsapp'),@('منى بيدج','','page'),@('نفيسة','',''),@('محمد واسع','',''),@('القواسمي','',''),@('ثروت سعيد','',''),@('احمد','',''))
foreach($c in $cases){ $got = SourceOf (Row $c[0] $c[1] '' 100); if ($got -ne $c[2]) { throw "SourceOf '$($c[0])' / '$($c[1])' gave '$got'" } }
$dt.Rows.Clear()
[void](Row 'احمد واتساب' '' '' 100); [void](Row 'احمد' 'واتس' '' 200); [void](Row 'منى' '' 'ابعت اللوكيشن واتساب' 300); [void](Row 'ضيف واتساب' '' '' 900 'Officer')
$OrdersKey='k'; $ServerUrl='http://mock.invalid'; $script:OfficerValues=@(); $script:sent=@(); $script:logs=@()
function L($t){ $script:logs += $t }; function BName($n){ "B$n" }
function Q($sql,$p){ if ($sql -match 'MAX') { $m=New-Object System.Data.DataTable; [void]$m.Columns.Add('d',[datetime]); [void]$m.Rows.Add([datetime]'2027-01-01'); return ,$m }; if ($p['@d'] -eq [datetime]'2026-12-31') { return ,$dt }; return ,(New-Object System.Data.DataTable) }
function Invoke-RestMethod { param($Method,$Uri,$Headers,$Body,$ContentType,$TimeoutSec) $script:sent += [Text.Encoding]::UTF8.GetString($Body); return @{ updated = 1 } }
BackfillSources
if ($script:sent.Count -ne 1) { throw "sent $($script:sent.Count): $($script:logs -join ' / ')" }
$j = $script:sent[0] | ConvertFrom-Json; $s = @($j.sources)[0].sources
if ($j.day -ne '2026-12-31' -or $s.whatsapp -ne 2 -or $s.whatsappSales -ne 368 -or $s.page -ne 0 -or $s.waNotes -ne 1) { throw "Wrong split: $($script:sent[0])" }
if (-not $script:sourcesBackfilled) { throw 'Not marked as sent' }
Write-Output 'PASS: WhatsApp / page tags in any name field, money split, comments apart, officer out, past day sent once.'
