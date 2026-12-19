#!/bin/bash
set -euo pipefail
build_dir="${1:?请提供构建目录}"
output="${2:?请提供新的 dmg 文件名}"
name='星际思维 3D 工作台'
app="$build_dir/release/mac-arm64/$name.app"
test -d "$app"
if test -e "$output"; then echo '目标文件已存在，请另选文件名。' >&2; exit 1; fi
codesign --verify --deep --strict "$app"
stage=$(mktemp -d "$build_dir/dmg.XXXXXXXX")
ditto "$app" "$stage/$name.app"
ln -s /Applications "$stage/Applications"
hdiutil create -volname "$name" -fs HFS+ -srcfolder "$stage" -format UDZO "$output"
codesign --sign - --timestamp=none "$output"
hdiutil verify "$output"
