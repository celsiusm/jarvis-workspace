#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
cat plotspace/core/_aw_part0.txt \
    plotspace/core/_aw_part1.txt \
    plotspace/core/_aw_part2.txt \
    plotspace/core/_aw_part3.txt \
  > plotspace/core/agent_watch.py
grep -q accion_sugerida plotspace/core/agent_watch.py
test "$(wc -c < plotspace/core/agent_watch.py)" -gt 20000
rm -f plotspace/core/_aw_part{0,1,2,3}.txt
echo "assembled $(wc -c < plotspace/core/agent_watch.py) bytes"
