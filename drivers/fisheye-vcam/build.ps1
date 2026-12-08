$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$gxx = "D:\mingw64\bin\g++.exe"
if (-not (Test-Path $gxx)) {
    $cmd = Get-Command g++.exe -ErrorAction SilentlyContinue
    if ($cmd) {
        $gxx = $cmd.Source
    } else {
        throw "MinGW-w64 g++.exe not found. Please install MinGW-w64 x86_64."
    }
}

$outDll = Join-Path $scriptDir "FisheyeLensCam64.dll"
$embedDst = Join-Path $scriptDir "..\..\internal\virtualcam\FisheyeLensCam64.dll"

$src = Join-Path $scriptDir "fisheye_vcam.cpp"
$def = Join-Path $scriptDir "fisheye_vcam.def"

Write-Host "Building $outDll with $gxx ..."
& $gxx -O3 -std=c++17 -fno-exceptions -fno-rtti -s -Wall -Wextra -Wno-unused-parameter `
    -DUNICODE -D_UNICODE -DWIN32_LEAN_AND_MEAN -DNOMINMAX `
    -shared -static-libgcc -static-libstdc++ "-Wl,--kill-at" "-Wl,--enable-stdcall-fixup" `
    $src $def `
    -o $outDll `
    -lstrmiids -lole32 -loleaut32 -luuid -lwinmm -ladvapi32

if ($LASTEXITCODE -ne 0) {
    throw "Compilation failed with exit code $LASTEXITCODE"
}

Copy-Item -Force $outDll $embedDst
Write-Host "Built and copied to $embedDst ($((Get-Item $outDll).Length) bytes)"
