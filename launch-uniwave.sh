#!/usr/bin/env bash
export PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
cd /home/m/.gemini/antigravity/scratch/uniwave || exit 1
exec ./node_modules/.bin/electron . --no-sandbox "$@"
