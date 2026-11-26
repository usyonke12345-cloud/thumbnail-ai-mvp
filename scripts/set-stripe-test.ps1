$ErrorActionPreference = 'Stop'
$secureKey = Read-Host 'Paste the Stripe TEST SECRET key (sk_test_...) and press Enter' -AsSecureString
$secureWebhook = Read-Host 'Optional TEST webhook secret (whsec_...), or just press Enter' -AsSecureString
$keyPointer = [IntPtr]::Zero
$webhookPointer = [IntPtr]::Zero
try {
  $keyPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
  $webhookPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureWebhook)
  $stripeTestValue = @{ secretKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($keyPointer).Trim() }
  $webhookValue = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($webhookPointer).Trim()
  if ($webhookValue) { $stripeTestValue.webhookSecret = $webhookValue }
  $stripeTestValue | ConvertTo-Json -Compress | & node (Join-Path $PSScriptRoot 'import-stripe-test.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'Stripe TEST key was not saved. Return to the chat with the error message only.' }
} finally {
  if ($keyPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($keyPointer) }
  if ($webhookPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($webhookPointer) }
  $stripeTestValue = $null
  $webhookValue = $null
  $secureKey.Dispose()
  $secureWebhook.Dispose()
}
