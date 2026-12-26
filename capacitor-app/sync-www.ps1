# 将优化后的 WebGL 3D 前端资源一键同步至 capacitor-app/www
$src = Join-Path (Split-Path $PSScriptRoot -Parent) "preview"
$dst = Join-Path $PSScriptRoot "www"

if (Test-Path $dst) {
  Remove-Item -Path $dst -Recurse -Force
}
New-Item -ItemType Directory -Path $dst -Force | Out-Null
Copy-Item -Path (Join-Path $src "*") -Destination $dst -Recurse -Force

Write-Host "✅ 已同步 preview/ → capacitor-app/www/" -ForegroundColor Green
Get-ChildItem $dst | Select-Object Name, Length
