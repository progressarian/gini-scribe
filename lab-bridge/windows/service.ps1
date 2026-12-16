param([Parameter(Mandatory = $true)][ValidateSet("install", "start", "stop", "remove")][string]$Action)

$ErrorActionPreference = "Stop"
$TaskName = "GiniLabBridge"
$Root = $PSScriptRoot
$Data = Join-Path $Root "data"

function Get-BridgeTask { Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue }

function Stop-Bridge {
  if (-not (Get-BridgeTask)) { return }
  Stop-ScheduledTask -TaskName $TaskName
  for ($i = 0; $i -lt 40 -and (Get-BridgeTask).State -eq "Running"; $i++) { Start-Sleep -Milliseconds 250 }
  Start-Sleep -Seconds 2
  Remove-Item (Join-Path $Data "status.json") -Force -ErrorAction SilentlyContinue
}

function Set-Access {
  New-Item -ItemType Directory -Force $Data | Out-Null
  & icacls.exe $Root /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-19:(OI)(CI)RX" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "The folder permissions could not be set." }
  foreach ($Item in @($Root, "$Root\GiniLabBridge.exe", "$Root\app.ico", "$Root\uninstall.exe")) {
    & icacls.exe $Item /grant "*S-1-5-32-545:RX" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "The app could not be made available to Windows users." }
  }
  & icacls.exe $Data /grant:r "*S-1-5-19:(OI)(CI)M" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "The data folder permissions could not be set." }
}

function Register-Bridge {
  $Existing = Get-BridgeTask
  $WasOn = $Existing -and $Existing.Settings.Enabled
  $Run = New-ScheduledTaskAction -Execute "$Root\node\node.exe" `
    -Argument "`"$Root\src\bridge\cli.js`" run" -WorkingDirectory $Root
  $Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -MultipleInstances IgnoreNew -Disable:(-not $WasOn)
  $Account = New-ScheduledTaskPrincipal -UserId "NT AUTHORITY\LOCAL SERVICE" -LogonType ServiceAccount
  Register-ScheduledTask -TaskName $TaskName -Action $Run -Settings $Settings -Principal $Account `
    -Trigger (New-ScheduledTaskTrigger -AtStartup) -Force | Out-Null
  if ($WasOn) { Start-ScheduledTask -TaskName $TaskName }
}

try {
  switch ($Action) {
    "install" { Set-Access; Register-Bridge }
    "start" {
      Stop-Bridge
      Enable-ScheduledTask -TaskName $TaskName | Out-Null
      Start-ScheduledTask -TaskName $TaskName
    }
    "stop" {
      if (Get-BridgeTask) { Disable-ScheduledTask -TaskName $TaskName | Out-Null }
      Stop-Bridge
    }
    "remove" {
      Stop-Bridge
      if (Get-BridgeTask) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }
    }
  }
  exit 0
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
