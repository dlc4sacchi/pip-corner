#!/usr/bin/env bash
# Run every test, two at a time to spare memory. Set PIP_TEST_JOBS to change that.
# Each one has its own GNOME Shell, home and D-Bus session.
set -uo pipefail
cd "$(dirname "$0")/.."

logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
declare -A jobs
start() {
    local name=$1
    shift
    while (( $(jobs -rp | wc -l) >= ${PIP_TEST_JOBS:-2} )); do
        wait -n || true
    done
    env "$@" > "$logs/$name" 2>&1 &
    jobs[$name]=$!
}
start install tests/install.sh
start placement gjs -m tests/placement.js
start pip PIP_TEST_PART=pip tests/headless.sh
start player PIP_TEST_PART=player tests/headless.sh
start browser PIP_TEST_PART=browser tests/headless.sh
start no-hook PIP_TEST_PART=pip PIP_TEST_NO_HOOK=1 tests/headless.sh
if [[ -d "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/tiling-assistant@leleat-on-github" ]]; then
    start tiling PIP_TEST_PART=tiling tests/headless.sh
fi
if command -v google-chrome > /dev/null; then
    start chrome PIP_TEST_CHROME=1 tests/headless.sh
fi

failed=0
for name in "${!jobs[@]}"; do
    if wait "${jobs[$name]}"; then
        echo "PASS $name"
    else
        failed=1
        echo "FAIL $name"
        cat "$logs/$name"
    fi
done
exit "$failed"
