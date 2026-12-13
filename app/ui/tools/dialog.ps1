# Drives a native open or save file dialog of the app (the real, system one) through
# UI Automation: no keys and no focus, so it cannot type into another window of the user.
#
# Only for the smoke test (`smoke.mjs`); it is not part of the app.
#
#   dialog.ps1 -ProcessId <pid> -Title <title> -Path <file>      types the path and presses Open/Save
#   dialog.ps1 -ProcessId <pid> -Title <title> -Cancel         presses Cancel
#   dialog.ps1 -ProcessId <pid> -Title <title> -Describe        lists what it sees (for debugging)
#
# Exits with 0 if it did it, 2 if the dialog did not appear within `-Wait` seconds and 3 if it found no control.
# Writes to standard output a JSON line with what it saw: title, type filter and proposed name.
param(
  [Parameter(Mandatory)][int]$ProcessId,
  [Parameter(Mandatory)][string]$Title,
  [string]$Path = '',
  [switch]$Cancel,
  [switch]$Describe,
  [int]$Wait = 15
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]
$Scope = [System.Windows.Automation.TreeScope]

function Condition($property, $value) {
  New-Object System.Windows.Automation.PropertyCondition($property, $value)
}

$condition = New-Object System.Windows.Automation.AndCondition((Condition $A::ProcessIdProperty $ProcessId), (Condition $A::NameProperty $Title))

# The dialog is an "owned" window of the main one: UI Automation hangs it under that window, not under the root.
function FindDialog {
  $d = $A::RootElement.FindFirst($Scope::Children, $condition)
  if (-not $d) {
    foreach ($w in $A::RootElement.FindAll($Scope::Children, (Condition $A::ProcessIdProperty $ProcessId))) {
      $d = $w.FindFirst($Scope::Descendants, $condition)
      if ($d) { break }
    }
  }
  $d
}

$dialog = $null
$deadline = (Get-Date).AddSeconds($Wait)
while (-not $dialog -and (Get-Date) -lt $deadline) {
  $dialog = FindDialog
  if (-not $dialog) { Start-Sleep -Milliseconds 150 }
}
if (-not $dialog) {
  [Console]::Error.WriteLine("the dialog '$Title' of process $ProcessId did not appear; windows of that process:")
  $all = $A::RootElement.FindAll($Scope::Children, (Condition $A::ProcessIdProperty $ProcessId))
  foreach ($w in $all) { [Console]::Error.WriteLine(('  class={0} name={1}' -f $w.Current.ClassName, $w.Current.Name)) }
  $withTitle = $A::RootElement.FindAll($Scope::Descendants, (Condition $A::NameProperty $Title))
  foreach ($w in $withTitle) { [Console]::Error.WriteLine(('  with that name (anywhere): pid={0} class={1}' -f $w.Current.ProcessId, $w.Current.ClassName)) }
  exit 2
}

function Descendants($el) { $el.FindAll($Scope::Descendants, [System.Windows.Automation.Condition]::TrueCondition) }
function ById($id) { $dialog.FindFirst($Scope::Descendants, (Condition $A::AutomationIdProperty $id)) }

if ($Describe) {
  foreach ($e in Descendants $dialog) {
    $c = $e.Current
    '{0,-14} id={1,-6} name={2}' -f $c.ControlType.ProgrammaticName.Replace('ControlType.', ''), $c.AutomationId, $c.Name
  }
  exit 0
}

# The common Windows dialog (IFileDialog): 1 = Open/Save and 2 = Cancel (panes with a default
# action), `FileNameControlHost` = the "Name" box (a `1001` inside it), `FileTypeControlHost`
# = the file type drop-down.
# NOTE: the file list also has elements with id 0, 1, 2... (ListItem); the dialog's buttons
# are the ones of type Pane.
function ButtonById($id) {
  $y = New-Object System.Windows.Automation.AndCondition((Condition $A::AutomationIdProperty $id), (Condition $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Pane)))
  $dialog.FindFirst($Scope::Descendants, $y)
}
$button = if ($Cancel) { ButtonById '2' } else { ButtonById '1' }
# The name box is a Win32 Edit (inside a ComboBoxEx32): in "Save" it hangs from
# `FileNameControlHost` with id 1001 and in "Open" it has id 1148; in both it is the only pane of
# class Edit. The selected file type is the ComboBox 1136 ("Open") or the `FileTypeControlHost`.
$andEdit = New-Object System.Windows.Automation.AndCondition((Condition $A::ClassNameProperty 'Edit'), (Condition $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Pane)))
$editBox = $dialog.FindFirst($Scope::Descendants, $andEdit)
$proposed = if ($editBox) { $editBox.Current.Name } else { $null }
$filter = @()
$combo = $dialog.FindFirst($Scope::Descendants, (New-Object System.Windows.Automation.AndCondition((Condition $A::AutomationIdProperty '1136'), (Condition $A::ClassNameProperty 'ComboBox'))))
if ($combo -and $combo.Current.Name) { $filter += $combo.Current.Name }
$typeHost = ById 'FileTypeControlHost'
if ($typeHost) {
  foreach ($e in $typeHost.FindAll($Scope::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
    if ($e.Current.Name) { $filter += $e.Current.Name }
  }
}
[pscustomobject]@{ title = $dialog.Current.Name; proposed = $proposed; filter = @($filter | Select-Object -Unique) } | ConvertTo-Json -Compress

if (-not $button) { [Console]::Error.WriteLine('dialog button not found'); exit 3 }

# Type the name with no keys and no focus. The box is a ComboBoxEx32 with an Edit inside: UI
# Automation does not let you type into it (no ValuePattern), so WM_SETTEXT is sent to the Edit.
Add-Type -Namespace Smoke -Name W -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l);
[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
'@

function ClassOf([IntPtr]$h) {
  $sb = New-Object System.Text.StringBuilder 256
  [void][Smoke.W]::GetClassName($h, $sb, 256)
  $sb.ToString()
}

function TypeInto($el, [string]$text) {
  $v = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$v)) { $v.SetValue($text); return $true }
  $h = [IntPtr]$el.Current.NativeWindowHandle
  for ($i = 0; $i -lt 5 -and $h -ne [IntPtr]::Zero; $i++) {
    if ((ClassOf $h) -eq 'Edit') {
      [void][Smoke.W]::SendMessage($h, 0x000C, [IntPtr]::Zero, $text)   # WM_SETTEXT
      return $true
    }
    $h = [Smoke.W]::FindWindowEx($h, [IntPtr]::Zero, $null, $null)
  }
  return $false
}

if (-not $Cancel) {
  if (-not $editBox) { [Console]::Error.WriteLine('name box not found'); exit 3 }
  if (-not (TypeInto $editBox $Path)) { [Console]::Error.WriteLine('could not type into the name box'); exit 3 }
}
# Press the button: BM_CLICK to its window (they are Win32 buttons); if it has none, the Invoke pattern.
$h = [IntPtr]$button.Current.NativeWindowHandle
if ($h -ne [IntPtr]::Zero) {
  [void][Smoke.W]::SendMessage($h, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)   # BM_CLICK
} else {
  $inv = $null
  if (-not $button.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$inv)) {
    [Console]::Error.WriteLine('the dialog button cannot be pressed'); exit 3
  }
  $inv.Invoke()
}

# The dialog has to close: if it is still open, the action did not do what was expected.
$limit = (Get-Date).AddSeconds(5)
while ((Get-Date) -lt $limit -and (FindDialog)) { Start-Sleep -Milliseconds 100 }
if (FindDialog) { [Console]::Error.WriteLine('the dialog is still open after pressing the button'); exit 4 }
exit 0
