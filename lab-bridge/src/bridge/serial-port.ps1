param(
  [Parameter(Mandatory = $true)][string]$Port,
  [Parameter(Mandatory = $true)][int]$Baud,
  [Parameter(Mandatory = $true)][int]$DataBits,
  [Parameter(Mandatory = $true)][ValidateSet("None", "Even", "Odd")][string]$Parity,
  [Parameter(Mandatory = $true)][ValidateSet("One", "Two")][string]$StopBits,
  [switch]$ListenOnly,
  [switch]$Dtr,
  [switch]$Rts
)

$ErrorActionPreference = "Stop"
$line = $null
try {
  $line = New-Object System.IO.Ports.SerialPort $Port, $Baud, $Parity, $DataBits, $StopBits
  $line.Handshake = "None"
  $line.DtrEnable = $Dtr -and -not $ListenOnly
  $line.RtsEnable = $Rts -and -not $ListenOnly
  $line.Open()
  $fromNode = [Console]::OpenStandardInput()
  $toNode = [Console]::OpenStandardOutput()
  $reading = $line.BaseStream.CopyToAsync($toNode, 4096)
  if ($ListenOnly) {
    $parent = $fromNode.CopyToAsync([System.IO.Stream]::Null, 4096)
  } else {
    $parent = $fromNode.CopyToAsync($line.BaseStream, 4096)
  }
  [Console]::Error.WriteLine("READY")
  $ended = [System.Threading.Tasks.Task]::WaitAny(@($reading, $parent))
  if ($ended -eq 0) {
    [Console]::Error.WriteLine("The serial port stopped responding")
    exit 3
  }
  exit 0
} catch {
  [Console]::Error.WriteLine($_.Exception.GetBaseException().Message)
  exit 2
} finally {
  if ($line -ne $null -and $line.IsOpen) { $line.Close() }
}
