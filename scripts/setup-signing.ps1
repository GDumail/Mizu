# Creates a permanent release keystore for Mizu and prepares the 4 GitHub secrets
# used by .github/workflows/release.yml. Run once from the repository root:
#   powershell -ExecutionPolicy Bypass -File scripts/setup-signing.ps1
# Nothing here is committed: *.jks and signing-secrets.txt are git-ignored.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$jks = Join-Path $root 'mizu-release.jks'
$out = Join-Path $root 'signing-secrets.txt'
$alias = 'mizu'

if (Test-Path $jks) { throw "mizu-release.jks already exists. Keep using it: a new key would break updates again." }

# locate keytool (JAVA_HOME, Android Studio's bundled JDK, or PATH)
$candidates = @()
if ($env:JAVA_HOME) { $candidates += Join-Path $env:JAVA_HOME 'bin\keytool.exe' }
$candidates += 'C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe'
$keytool = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $keytool) { $keytool = (Get-Command keytool -ErrorAction SilentlyContinue).Source }
if (-not $keytool) { throw 'keytool not found: install a JDK or Android Studio.' }

# strong random password (PKCS12 keystores use the same password for store and key)
$bytes = New-Object byte[] 24
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$pass = [Convert]::ToBase64String($bytes) -replace '[+/=]', 'x'

& $keytool -genkeypair -v -keystore $jks -alias $alias -keyalg RSA -keysize 2048 -validity 36500 `
  -storepass $pass -keypass $pass -dname 'CN=Mizu, OU=Games, O=Mizu, C=FR' | Out-Null

$b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($jks))
@"
Add these 4 repository secrets on GitHub:
  Settings > Secrets and variables > Actions > New repository secret

MIZU_KEYSTORE_BASE64
$b64

MIZU_KEYSTORE_PASSWORD
$pass

MIZU_KEY_ALIAS
$alias

MIZU_KEY_PASSWORD
$pass

Back up mizu-release.jks and this file somewhere safe (password manager / private drive).
If the key is lost, future APKs can't update the installed app.
"@ | Set-Content -Encoding utf8 $out

# if the GitHub CLI is installed and logged in, set the secrets directly
if (Get-Command gh -ErrorAction SilentlyContinue) {
  $b64 | gh secret set MIZU_KEYSTORE_BASE64
  $pass | gh secret set MIZU_KEYSTORE_PASSWORD
  $alias | gh secret set MIZU_KEY_ALIAS
  $pass | gh secret set MIZU_KEY_PASSWORD
  Write-Host 'GitHub secrets set with gh.'
} else {
  Write-Host "Keystore created: $jks"
  Write-Host "Open $out and paste the 4 values as GitHub repository secrets."
}
