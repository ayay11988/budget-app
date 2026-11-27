# ===================================================
# 드롭박스에 있는 이 프로젝트를 처음 쓰는 컴퓨터에서 한 번 실행
#   powershell -ExecutionPolicy Bypass -File scripts\setup-dropbox.ps1
#
# - node_modules: 드롭박스 안에 두되 동기화 제외 (파일 수만 개라서)
# - .next: 드롭박스 밖 로컬 폴더로 연결
#   (드롭박스 안에 두면 드롭박스가 빌드 파일을 붙잡아 빌드가 깨짐)
# ===================================================

$ErrorActionPreference = 'Stop'
$root  = Split-Path -Parent $PSScriptRoot
$build = Join-Path $env:LOCALAPPDATA 'budget-app-build'
$nm    = Join-Path $root 'node_modules'
$next  = Join-Path $root '.next'

# node_modules: 동기화 제외 표시
if (-not (Test-Path $nm)) { New-Item -ItemType Directory $nm | Out-Null }
Set-Content -Path $nm -Stream com.dropbox.ignored -Value 1

# .next → 로컬 폴더 연결 (이미 연결돼 있으면 그대로)
New-Item -ItemType Directory -Force (Join-Path $build 'next') | Out-Null
if ((Test-Path $next) -and -not (Get-Item $next -Force).LinkType) {
  Remove-Item -LiteralPath $next -Recurse -Force
}
if (-not (Test-Path $next)) {
  New-Item -ItemType Junction -Path $next -Target (Join-Path $build 'next') | Out-Null
}
Set-Content -Path $next -Stream com.dropbox.ignored -Value 1

# 로컬 빌드 폴더에서도 node_modules를 찾을 수 있게 연결
$buildNm = Join-Path $build 'node_modules'
if (-not (Test-Path $buildNm)) {
  New-Item -ItemType Junction -Path $buildNm -Target $nm | Out-Null
}

Push-Location $root
npm install
Pop-Location
Write-Host '준비 완료'
