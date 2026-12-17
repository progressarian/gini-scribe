param(
  [string[]]$ExtraFolders = @(),
  [switch]$IncludeLogs
)

$ErrorActionPreference = "Continue"
$Match = 'healthray|health\s?ray|\blis\b|interfac|analy[sz]er|cobas|roche|sysmex|bio-?rad|\bd-?10\b|astm|\bhl7\b|lab\s?conn|lab\s?link|machine'
$ConfigExt = @(".ini", ".config", ".xml", ".json", ".cfg", ".conf", ".properties", ".settings", ".setting", ".yml", ".yaml", ".txt", ".dat", ".reg")
$LogPattern = '\.log$|\\logs?\\|log\d*\.txt$'
$Stamp = Get-Date -Format "yyyyMMdd-HHmm"
$Out = Join-Path ([Environment]::GetFolderPath("Desktop")) "GiniLabPC-$Stamp"
$Report = Join-Path $Out "report.txt"
New-Item -ItemType Directory -Force $Out, "$Out\config", "$Out\registry", "$Out\listings", "$Out\logs" | Out-Null

function Section([string]$Title) { Add-Content $Report "`r`n==================== $Title ====================" }
function Write-Out($Value) { $Value | Out-String -Width 400 | Add-Content $Report }
function Run([string]$Title, [scriptblock]$Block) {
  Section $Title
  try { Write-Out (& $Block) } catch { Add-Content $Report "FAILED: $($_.Exception.Message)" }
}
function Exe-Path([string]$Command) {
  if (-not $Command) { return $null }
  $Text = [Environment]::ExpandEnvironmentVariables($Command.Trim())
  if ($Text.StartsWith('"')) { return $Text.Split('"')[1] }
  $Index = $Text.ToLower().IndexOf(".exe")
  if ($Index -gt 0) { return $Text.Substring(0, $Index + 4) }
  return $Text.Split(" ")[0]
}

$Candidates = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)
function Add-Candidate([string]$Path) {
  if (-not $Path) { return }
  $Folder = $Path
  if (Test-Path $Path -PathType Leaf) { $Folder = Split-Path $Path -Parent }
  if (-not (Test-Path $Folder -PathType Container)) { return }
  if ($Folder -match '^[A-Za-z]:\\(Windows|Program Files( \(x86\))?|ProgramData|Users)?\\?$') { return }
  if ($Folder -match '\\Windows\\|\\Microsoft|\\WindowsApps|\\GiniLabBridge') { return }
  [void]$Candidates.Add($Folder.TrimEnd("\"))
}

Add-Content $Report "Gini lab PC report  $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  computer $env:COMPUTERNAME"
Add-Content $Report "Read only: this script changes nothing and opens no COM port."

Run "Windows" { Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version, BuildNumber, OSArchitecture, LastBootUpTime }
Run "Hardware" { Get-CimInstance Win32_ComputerSystem | Select-Object Manufacturer, Model, @{n = "RAM_GB"; e = { [math]::Round($_.TotalPhysicalMemory / 1GB, 1) } } }
Run "Disks" { Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID, @{n = "Size_GB"; e = { [math]::Round($_.Size / 1GB) } }, @{n = "Free_GB"; e = { [math]::Round($_.FreeSpace / 1GB) } } }
Run ".NET Framework release" { (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full' -ErrorAction Stop).Release }
Run "Java" { Get-Command java -ErrorAction SilentlyContinue | Select-Object Source, Version }
Run "Time sync" { w32tm /query /status }
Run "Time zone" { Get-TimeZone }
Run "Power plan" { powercfg /getactivescheme }

$Installed = Get-ItemProperty HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*, HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*, HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\* -ErrorAction SilentlyContinue | Where-Object DisplayName
$Installed | Where-Object { "$($_.DisplayName) $($_.Publisher)" -match $Match } | ForEach-Object { Add-Candidate $_.InstallLocation; Add-Candidate (Exe-Path $_.DisplayIcon) }
Run "Installed programs that look lab related" { $Installed | Where-Object { "$($_.DisplayName) $($_.Publisher)" -match $Match } | Select-Object DisplayName, DisplayVersion, Publisher, InstallDate, InstallLocation | Format-List }
Run "All installed programs" { $Installed | Select-Object DisplayName, DisplayVersion, Publisher, InstallDate | Sort-Object DisplayName | Format-Table -AutoSize }

$Processes = Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath -notmatch '\\Windows\\' }
foreach ($P in $Processes) {
  $Info = (Get-Item $P.ExecutablePath -ErrorAction SilentlyContinue).VersionInfo
  if ("$($P.ExecutablePath) $($Info.CompanyName) $($Info.ProductName) $($Info.FileDescription)" -match $Match) { Add-Candidate $P.ExecutablePath }
}
Run "Running programs outside Windows" {
  $Processes | ForEach-Object {
    $Info = (Get-Item $_.ExecutablePath -ErrorAction SilentlyContinue).VersionInfo
    [pscustomobject]@{ PID = $_.ProcessId; Name = $_.Name; Path = $_.ExecutablePath; Company = $Info.CompanyName; Product = $Info.ProductName; Version = $Info.FileVersion; CommandLine = $_.CommandLine }
  } | Sort-Object Path | Format-List
}

$Services = Get-CimInstance Win32_Service | Where-Object { $_.PathName -and $_.PathName -notmatch '\\Windows\\|svchost' }
$Services | Where-Object { "$($_.Name) $($_.DisplayName) $($_.PathName)" -match $Match } | ForEach-Object { Add-Candidate (Exe-Path $_.PathName) }
Run "Services outside Windows" { $Services | Select-Object Name, DisplayName, State, StartMode, StartName, PathName | Format-List }

$Tasks = Get-ScheduledTask | Where-Object { $_.TaskPath -notlike '\Microsoft\*' }
$Tasks | ForEach-Object { foreach ($A in $_.Actions) { if ("$($_.TaskName) $($A.Execute) $($A.Arguments)" -match $Match) { Add-Candidate (Exe-Path $A.Execute); Add-Candidate $A.WorkingDirectory } } }
Run "Scheduled tasks outside Microsoft" {
  $Tasks | ForEach-Object { [pscustomobject]@{ Task = "$($_.TaskPath)$($_.TaskName)"; State = $_.State; User = $_.Principal.UserId; Run = ($_.Actions | ForEach-Object { "$($_.Execute) $($_.Arguments)" }) -join " ; "; Triggers = ($_.Triggers | ForEach-Object { $_.CimClass.CimClassName }) -join ", " } } | Format-List
}

$Startup = Get-CimInstance Win32_StartupCommand
$Startup | Where-Object { "$($_.Name) $($_.Command)" -match $Match } | ForEach-Object { Add-Candidate (Exe-Path $_.Command) }
Run "Startup items" { $Startup | Select-Object Name, Command, Location, User | Format-List }
Run "Startup folders" {
  Get-ChildItem "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Startup", "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup" -ErrorAction SilentlyContinue | ForEach-Object {
    $Target = $null
    if ($_.Extension -eq ".lnk") { $Target = (New-Object -ComObject WScript.Shell).CreateShortcut($_.FullName).TargetPath; if ("$($_.Name) $Target" -match $Match) { Add-Candidate $Target } }
    [pscustomobject]@{ Item = $_.FullName; Target = $Target }
  }
}
Run "Desktop shortcuts" {
  Get-ChildItem "$env:PUBLIC\Desktop", ([Environment]::GetFolderPath("Desktop")) -Filter *.lnk -ErrorAction SilentlyContinue | ForEach-Object {
    $Link = (New-Object -ComObject WScript.Shell).CreateShortcut($_.FullName)
    if ("$($_.Name) $($Link.TargetPath)" -match $Match) { Add-Candidate $Link.TargetPath }
    [pscustomobject]@{ Shortcut = $_.Name; Target = $Link.TargetPath; Arguments = $Link.Arguments; StartIn = $Link.WorkingDirectory }
  } | Format-List
}

Run "COM ports in use by Windows (SERIALCOMM)" { Get-ItemProperty HKLM:\HARDWARE\DEVICEMAP\SERIALCOMM -ErrorAction Stop }
Run "Serial devices" { Get-CimInstance Win32_PnPEntity | Where-Object { $_.Name -match '\(COM\d+\)' } | Select-Object Name, Manufacturer, Status, DeviceID, @{n = "HardwareID"; e = { $_.HardwareID -join "; " } } | Format-List }
Run "Serial drivers" { Get-CimInstance Win32_PnPSignedDriver | Where-Object { $_.DeviceClass -eq "PORTS" -or $_.DeviceName -match 'serial|COM\d' } | Select-Object DeviceName, Manufacturer, DriverProviderName, DriverVersion, DriverDate, InfName | Format-List }
Run "Serial port parameters (from the registry, no port opened)" {
  Get-ChildItem HKLM:\SYSTEM\CurrentControlSet\Enum -Recurse -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -eq "Device Parameters" } | ForEach-Object {
    $Values = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
    if ($Values.PortName -match '^COM\d+$') {
      [pscustomobject]@{ Port = $Values.PortName; Device = $_.PSParentPath -replace '^.*\\Enum\\', ''; LatencyTimer = $Values.LatencyTimer; MinReadTimeout = $Values.MinReadTimeout; MinWriteTimeout = $Values.MinWriteTimeout; ConfigData = if ($Values.ConfigData) { ($Values.ConfigData | ForEach-Object { $_.ToString("X2") }) -join " " } }
    }
  } | Sort-Object Port | Format-List
}
Run "Default COM settings (Ports key)" { Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Ports' -ErrorAction Stop }
Run "USB power saving" { powercfg /query SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 }

Run "Network adapters" { ipconfig /all }
Run "Proxy" { netsh winhttp show proxy; Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' | Select-Object ProxyEnable, ProxyServer, AutoConfigURL }
Run "Listening TCP ports with program" {
  Get-NetTCPConnection -State Listen | ForEach-Object { [pscustomobject]@{ Local = "$($_.LocalAddress):$($_.LocalPort)"; PID = $_.OwningProcess; Program = (Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).Path } } | Sort-Object Program | Format-Table -AutoSize
}
Run "Open TCP connections with program (where each program sends data)" {
  Get-NetTCPConnection -State Established | Where-Object { $_.RemoteAddress -notmatch '^(127\.|::1)' } | ForEach-Object {
    $Name = $null
    try { $Name = [System.Net.Dns]::GetHostEntry($_.RemoteAddress).HostName } catch {}
    [pscustomobject]@{ Program = (Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).Path; Remote = "$($_.RemoteAddress):$($_.RemotePort)"; RemoteName = $Name; Local = "$($_.LocalAddress):$($_.LocalPort)" }
  } | Sort-Object Program | Format-Table -AutoSize
}
Run "Hosts file" { Get-Content "$env:WINDIR\System32\drivers\etc\hosts" | Where-Object { $_ -and $_ -notmatch '^\s*#' } }
Run "Mapped drives and shares" { Get-PSDrive -PSProvider FileSystem | Select-Object Name, Root, DisplayRoot; Get-SmbShare -ErrorAction SilentlyContinue | Select-Object Name, Path }

foreach ($Root in @($env:SystemDrive + "\", ${env:ProgramFiles}, ${env:ProgramFiles(x86)}, $env:ProgramData)) {
  Get-ChildItem $Root -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match $Match } | ForEach-Object { Add-Candidate $_.FullName }
}
foreach ($Drive in (Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3").DeviceID) {
  if ($Drive -ne $env:SystemDrive) { Get-ChildItem "$Drive\" -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match $Match } | ForEach-Object { Add-Candidate $_.FullName } }
}
foreach ($F in $ExtraFolders) { if (Test-Path $F) { [void]$Candidates.Add((Resolve-Path $F).Path.TrimEnd("\")) } }

Run "Firewall rules for found programs" {
  Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue | Where-Object { $P = $_.Program; $P -and ($Candidates | Where-Object { $P -like "$_*" }) } | ForEach-Object {
    $Rule = $_ | Get-NetFirewallRule
    [pscustomobject]@{ Rule = $Rule.DisplayName; Enabled = $Rule.Enabled; Direction = $Rule.Direction; Action = $Rule.Action; Program = $_.Program }
  } | Format-Table -AutoSize
}

Section "Program folders found (check that HealthRay's is here; if not, run again with -ExtraFolders 'C:\path')"
Write-Out ($Candidates | Sort-Object)

$Index = 0
foreach ($Folder in ($Candidates | Sort-Object)) {
  $Index++
  $Name = "{0:D2}_{1}" -f $Index, (($Folder -replace '[:\\ ]+', '_').Trim('_'))
  $Files = Get-ChildItem $Folder -Recurse -File -Force -ErrorAction SilentlyContinue | Select-Object -First 5000
  $Files | Select-Object @{n = "Path"; e = { $_.FullName.Substring($Folder.Length) } }, Length, LastWriteTime, @{n = "Version"; e = { if ($_.Extension -in ".exe", ".dll") { $_.VersionInfo.FileVersion } } } | Format-Table -AutoSize | Out-String -Width 400 | Set-Content "$Out\listings\$Name.txt"
  foreach ($File in $Files) {
    $Relative = $File.FullName.Substring($Folder.Length).TrimStart("\")
    $IsLog = $File.FullName -match $LogPattern
    if ($IsLog) {
      if ($IncludeLogs -and $File.LastWriteTime -gt (Get-Date).AddDays(-7)) {
        $Target = Join-Path "$Out\logs\$Name" $Relative
        New-Item -ItemType Directory -Force (Split-Path $Target -Parent) | Out-Null
        try { Get-Content $File.FullName -Tail 400 -ErrorAction Stop | Set-Content $Target } catch { Add-Content $Report "log not read: $($File.FullName)" }
      }
      continue
    }
    if ($ConfigExt -contains $File.Extension.ToLower() -and $File.Length -lt 2MB) {
      $Target = Join-Path "$Out\config\$Name" $Relative
      New-Item -ItemType Directory -Force (Split-Path $Target -Parent) | Out-Null
      try { [IO.File]::Copy($File.FullName, $Target, $true) } catch {
        try { Get-Content $File.FullName -Raw -ErrorAction Stop | Set-Content $Target } catch { Add-Content $Report "config not read: $($File.FullName)" }
      }
    }
  }
  $Databases = $Files | Where-Object { $_.Extension -match '^\.(mdb|accdb|sdf|db|sqlite|db3|mdf|ldf|fdb|gdb)$' }
  if ($Databases) {
    Section "Database files in $Folder (not copied: may hold patient data)"
    Write-Out ($Databases | Select-Object FullName, Length, LastWriteTime)
  }
}

Section "Registry keys that look lab related (exported to registry\)"
$RegIndex = 0
foreach ($Hive in @("HKLM:\SOFTWARE", "HKLM:\SOFTWARE\WOW6432Node", "HKCU:\Software")) {
  Get-ChildItem $Hive -ErrorAction SilentlyContinue | ForEach-Object {
    $Vendor = $_
    $Hits = @()
    if ($Vendor.PSChildName -match $Match) { $Hits += $Vendor } else { $Hits += Get-ChildItem $Vendor.PSPath -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match $Match } }
    foreach ($Key in $Hits) {
      if ($Key.Name -match 'Microsoft|Classes|Policies|Clients|RegisteredApplications') { continue }
      $RegIndex++
      Add-Content $Report $Key.Name
      & reg.exe export $Key.Name ("$Out\registry\{0:D2}.reg" -f $RegIndex) /y | Out-Null
    }
  }
}

Run "Event log: serial or app errors in the last 7 days (titles only)" {
  Get-WinEvent -FilterHashtable @{ LogName = "Application", "System"; Level = 1, 2; StartTime = (Get-Date).AddDays(-7) } -MaxEvents 300 -ErrorAction SilentlyContinue | Where-Object { "$($_.ProviderName) $($_.Message)" -match "$Match|serial|COM\d|usbser|ftdi|prolific" } | Select-Object TimeCreated, ProviderName, Id, @{n = "Message"; e = { ($_.Message -split "`n")[0] } } | Format-Table -AutoSize
}

$Zip = "$Out.zip"
Compress-Archive -Path "$Out\*" -DestinationPath $Zip -Force
Write-Host ""
Write-Host "Done. Report folder: $Out"
Write-Host "Zip to hand over:   $Zip"
Write-Host "It may contain HealthRay passwords or keys from its settings files. Move it by encrypted USB only, not chat or email."
