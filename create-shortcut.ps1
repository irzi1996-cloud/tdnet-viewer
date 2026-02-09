$ws = New-Object -ComObject WScript.Shell
$desktop = [Environment]::GetFolderPath('Desktop')
$shortcutPath = Join-Path $desktop "TDNET Viewer.lnk"
$s = $ws.CreateShortcut($shortcutPath)
$s.TargetPath = "wscript.exe"
$s.Arguments = "`"$(Join-Path $PSScriptRoot 'launch.vbs')`""
$s.WorkingDirectory = $PSScriptRoot
$s.Description = "TDNET Viewer"
$s.Save()
Write-Host "Shortcut created: $shortcutPath"
