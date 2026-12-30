#!/usr/bin/env bash
set -euo pipefail
project_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
node_bin="$(command -v node)"
npm_bin="$(command -v npm)"
user_config="${XDG_CONFIG_HOME:-$HOME/.config}/niftydesk"
service_dir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
env_file="$user_config/niftydesk.env"
mkdir -p "$user_config" "$service_dir"
if [[ ! -f "$env_file" ]]; then install -m 600 "$project_dir/deploy/systemd/niftydesk.env.example" "$env_file"; fi
chmod 600 "$env_file"
python3 - "$project_dir" "$npm_bin" "$env_file" "$service_dir/niftydesk.service" <<'PY'
import pathlib, sys
project, npm, env, target = sys.argv[1:]
template = pathlib.Path(project, 'deploy/systemd/niftydesk.service.in').read_text()
for key, value in {'@PROJECT_DIR@': project, '@NPM_BIN@': npm, '@ENV_FILE@': env, '@NODE_DIR@': str(pathlib.Path(npm).parent)}.items(): template = template.replace(key, value)
pathlib.Path(target).write_text(template)
PY
printf 'Node: %s\nNPM: %s\nProject: %s\nUnit: %s\n' "$node_bin" "$npm_bin" "$project_dir" "$service_dir/niftydesk.service"
if command -v systemd-analyze >/dev/null 2>&1; then systemd-analyze verify "$service_dir/niftydesk.service"; else echo 'systemd-analyze unavailable; service written but not validated by systemd.'; fi
echo 'Unit installed but not enabled or started. Review env file and unit, then follow docs/NIFTYDESK_SYSTEMD_SETUP.md.'
