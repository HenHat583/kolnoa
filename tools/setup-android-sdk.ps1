# Installs the Android SDK pieces needed to build the Kolnoa APKs (no Android Studio needed).
$ErrorActionPreference = 'Stop'
$sdk = "$env:LOCALAPPDATA\Android\Sdk"
$env:JAVA_HOME = 'C:\tools\jdk-21.0.12.1+1'
New-Item -ItemType Directory -Force "$sdk\cmdline-tools" | Out-Null
if (-not (Test-Path "$sdk\cmdline-tools\latest\bin\sdkmanager.bat")) {
  $zip = "$env:TEMP\cmdline-tools.zip"
  Invoke-WebRequest 'https://dl.google.com/android/repository/commandlinetools-win-16111833_latest.zip' -OutFile $zip
  Expand-Archive $zip "$sdk\cmdline-tools\tmp" -Force
  Move-Item "$sdk\cmdline-tools\tmp\cmdline-tools" "$sdk\cmdline-tools\latest"
  Remove-Item "$sdk\cmdline-tools\tmp", $zip -Recurse -Force
}
$sm = "$sdk\cmdline-tools\latest\bin\sdkmanager.bat"
# Accept licenses non-interactively, then install build essentials + an Android TV / phone emulator image for smoke tests.
1..20 | % { 'y' } | & $sm --sdk_root=$sdk --licenses | Out-Null
& $sm --sdk_root=$sdk 'platform-tools' 'platforms;android-36' 'build-tools;36.0.0' 'emulator' 'system-images;android-34;android-tv;x86' 'system-images;android-35;google_apis;x86_64'
[Environment]::SetEnvironmentVariable('ANDROID_HOME', $sdk, 'User')
"done: $sdk"
