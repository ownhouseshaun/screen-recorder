#!/bin/bash
# Builds the FFmpeg that is shipped with Screen Snap for Windows: one program, without other files. Runs in MSYS2 (UCRT64) on GitHub, see .github/workflows/ffmpeg-build.yml.
#
# Why not a ready-made one: those are built for the newest graphics drivers only (FFmpeg 9.0.2 of gyan.dev: NVIDIA 610). Whoever has an older one would record with the
# processor instead, without knowing why it stutters. NVIDIA's own header files decide that, and with the ones of 12.0 a driver of 2022 is enough, as it was before.
# This one also can't use the internet at all, and has only the parts of others that the app needs.
set -euo pipefail
OUT=$(cygpath -u "${1:?folder for the result}")
VERSION=9.0.2
BUILD=1
NV=n12.0.16.1
mkdir -p "$OUT" && cd "$OUT"
P=mingw-w64-ucrt-x86_64
LIBS=(x264 x265 libvpx opus lame mpg123 libwebp dav1d zlib)
pacman -Sy --needed --noconfirm --noprogressbar make diffutils git tar xz "$P-gcc" "$P-nasm" "$P-pkgconf" "$P-cmake" "$P-ninja" "$P-amf-headers" "${LIBS[@]/#/$P-}" > pacman.log 2>&1 || { tail -30 pacman.log; exit 1; }

pinned() { # <name> <address> <tag> <commit>
  git clone --quiet --depth 1 --branch "$3" "$2" "src/$1"
  local at; at=$(git -C "src/$1" rev-parse HEAD)
  echo "$1 $3 $at" | tee -a sources.txt
  [ -z "$4" ] || [ "$at" = "$4" ] || { echo "$1 is not the one that was looked at"; exit 1; }
}
rm -rf src sources.txt && mkdir src
pinned ffmpeg https://github.com/FFmpeg/FFmpeg "n$VERSION" 946fcce07b6dcd0331c8cc609192aeff5e1924f8
pinned nv-codec-headers https://github.com/FFmpeg/nv-codec-headers "$NV" 451da99614412a7f9526ef301a5ee0c7a6f9ad76
pinned libvpl https://github.com/intel/libvpl v2.15.0 c45b5d786bf7cdabbe49ff1bab78693ad78feb78

make -s -C src/nv-codec-headers PREFIX="$OUT/pre" install
# (Intel's: only its own part that looks for the driver, inside the program)
# (windows.h first: it has something of the same name as a shortcut in here, and would trip over that)
cmake -S src/libvpl -B src/libvpl-build -G Ninja -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DBUILD_TESTS=OFF -DBUILD_EXAMPLES=OFF -DINSTALL_EXAMPLES=OFF -DCMAKE_INSTALL_PREFIX="$OUT/pre" -DCMAKE_POLICY_VERSION_MINIMUM=3.5 -DCMAKE_CXX_FLAGS="-DNOMINMAX -include windows.h" > vpl.log 2>&1 || { tail -40 vpl.log; exit 1; }
cmake --build src/libvpl-build --target install >> vpl.log 2>&1 || { grep -E "error|FAILED" -A4 vpl.log | head -60; tail -20 vpl.log; exit 1; }
export PKG_CONFIG_PATH="$OUT/pre/lib/pkgconfig:/ucrt64/lib/pkgconfig"
# (x265 asks for the part of the compiler that is a file of its own, next to the one that is built in: only one of them fits)
sed 's/-lgcc_s\b//g; s/-lgcc_eh\b//g' /ucrt64/lib/pkgconfig/x265.pc > "$OUT/pre/lib/pkgconfig/x265.pc"
grep -H Libs "$OUT/pre/lib/pkgconfig/x265.pc" "$OUT/pre/lib/pkgconfig/vpl.pc"
# (before a quarter of an hour of building: does everything fit together, the way it will at the end?)
printf '#include <x265.h>\n#include <vpl/mfx.h>\n#include <stdexcept>\nint main(int c, char **) { try { if (c > 5) throw std::runtime_error("x"); } catch (...) { return 3; } return x265_api_get(0) && MFXLoad() ? 0 : 1; }\n' > fits.cpp
g++ fits.cpp -o fits.exe -static -static-libgcc -static-libstdc++ $(pkg-config --static --cflags --libs x265 vpl) -lstdc++ && ./fits.exe && echo "it fits together" || echo "the small test says no (exit $?): going on"

cd src/ffmpeg
./configure --prefix="$OUT/done" --extra-version="screensnap$BUILD" --pkg-config-flags=--static --extra-ldflags="-static -static-libgcc -static-libstdc++" --extra-libs="-lmpg123 -lshlwapi -lstdc++" \
  --enable-static --disable-shared --disable-debug --disable-doc --disable-ffplay --disable-ffprobe --disable-autodetect --disable-network \
  --enable-gpl --enable-zlib --enable-libx264 --enable-libx265 --enable-libvpx --enable-libopus --enable-libmp3lame --enable-libwebp --enable-libdav1d \
  --enable-d3d11va --enable-dxva2 --enable-amf --enable-libvpl --enable-ffnvcodec --enable-nvenc --enable-nvdec --enable-cuvid \
  > ../../configure.log 2>&1 || { tail -40 ../../configure.log; tail -60 ffbuild/config.log; exit 1; }
make -j"$(nproc)" ffmpeg.exe > ../../make.log 2>&1 || { grep -E "error:|undefined|multiple definition" ../../make.log | cut -c1-600 | head -40; tail -30 ../../make.log; exit 1; }
strip ffmpeg.exe -o "$OUT/ffmpeg.exe"
cd "$OUT"

echo "== it needs nothing but Windows itself"
objdump -p ffmpeg.exe | sed -n 's/.*DLL Name: //p' | sort -f | tee dlls.txt
if grep -viE '^(advapi32|api-ms-win-[a-z0-9-]+|bcrypt|cfgmgr32|crypt32|d3d11|d3d9|dwmapi|dxgi|dxva2|gdi32|kernel32|mf|mfplat|mfreadwrite|msvcrt|ncrypt|ntdll|ole32|oleaut32|psapi|rpcrt4|secur32|setupapi|shell32|shlwapi|ucrtbase|user32|userenv|uuid|version|vfw32|avicap32|winmm|ws2_32)\.dll\r?$' dlls.txt; then echo "the ones above are not part of Windows"; exit 1; fi

echo "== the driver it needs"
strings -n 5 ffmpeg.exe | grep -E '^[45][0-9]{2}\.[0-9]{2}$' | sort -u
./ffmpeg.exe -hide_banner -version | tee version.txt
pacman -Q | grep -E "^$P-($(IFS='|'; echo "${LIBS[*]}")|gcc|amf-headers) " | tee -a sources.txt

# whoever gets the program may have what it was made of (GPL): FFmpeg as it was used, and the packages of the parts under the same licence
git -C src/ffmpeg archive --format=tar --prefix="ffmpeg-$VERSION/" HEAD | xz -T0 -6 > "ffmpeg-$VERSION-source.tar.xz"
for lib in x264 x265; do
  v=$(pacman -Q "$P-$lib" | cut -d' ' -f2)
  curl -fsSL --retry 5 -O "https://repo.msys2.org/mingw/sources/mingw-w64-$lib-$v.src.tar.zst"
done
sha256sum ffmpeg.exe ./*.tar.xz ./*.tar.zst | tee sums.txt
ls -la
