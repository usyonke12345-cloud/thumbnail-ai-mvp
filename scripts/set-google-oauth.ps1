param([string]$JsonPath)
$ErrorActionPreference='Stop'
if (!$JsonPath) {
 Add-Type -AssemblyName System.Windows.Forms
 $dialog=New-Object System.Windows.Forms.OpenFileDialog
 $dialog.Title='Choose the Google OAuth Web client JSON'
 $dialog.Filter='JSON files (*.json)|*.json'
 $dialog.InitialDirectory=Join-Path $env:USERPROFILE 'Downloads'
 if ($dialog.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) {
  Write-Output 'Cancelled. No settings were changed.'
  $dialog.Dispose()
  exit 0
 }
 $JsonPath=$dialog.FileName
 $dialog.Dispose()
}
$nodeCommand=Get-Command node.exe -ErrorAction Stop
$importScript=Join-Path $PSScriptRoot 'import-google-oauth.mjs'
& $nodeCommand.Source $importScript '--file' $JsonPath '--origin' 'http://127.0.0.1:3004'
exit $LASTEXITCODE
