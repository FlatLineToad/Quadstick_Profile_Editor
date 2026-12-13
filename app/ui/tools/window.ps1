# The app's main window (the real, system one) through UI Automation: its title, and closing it
# as a click on the X would (WM_CLOSE through `WindowPattern.Close`), with no keys and no focus.
#
# Only for the smoke test (`smoke.mjs`); it is not part of the app.
#
#   window.ps1 -ProcessId <pid>            writes the window title (waits until it has one)
#   window.ps1 -ProcessId <pid> -Close    closes it
#
# Exits with 0 if it did it and 2 if the window did not appear within `-Wait` seconds.
param(
  [Parameter(Mandatory)][int]$ProcessId,
  [switch]$Close,
  [int]$Wait = 15
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]
$cond = New-Object System.Windows.Automation.AndCondition(
  (New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, $ProcessId)),
  (New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, 'Tauri Window')))

$window = $null
$deadline = (Get-Date).AddSeconds($Wait)
while (-not $window -and (Get-Date) -lt $deadline) {
  $window = $A::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
  if (-not $window) { Start-Sleep -Milliseconds 150 }
}
if (-not $window) { [Console]::Error.WriteLine("no app window (process $ProcessId)"); exit 2 }

if ($Close) {
  $window.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close()
} else {
  $window.Current.Name
}
exit 0
