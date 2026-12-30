# NiftyDesk local systemd user service

A template and safe installer are provided. The installer writes a user unit and a mode-600 environment file but does not enable or start the service. It was not run during acceptance. The observed runtime paths in this checkout were:

- Project: `/home/venkat/my-sniper`
- Node: `/home/venkat/.nvm/versions/node/v22.23.2/bin/node`
- npm: `/home/venkat/.nvm/versions/node/v22.23.2/bin/npm`

The unit starts `npm run start` with the NVM `bin` directory on PATH, uses the normal user service manager, restarts after failure with a bounded systemd start limit, sends SIGINT for graceful shutdown, applies `UMask=0077`, and allows writes only under the project `data/` directory. SQLite reports and archives are stored below `data/`.

## Review and install (operator action; not run here)

```bash
cd ~/my-sniper
./scripts/install-user-service.sh
systemctl --user daemon-reload
systemctl --user status niftydesk.service
```

The first command creates the unit and environment file. Review the generated files and set only required local environment variables before activation.

## Start, stop, restart and logs

```bash
systemctl --user start niftydesk.service
systemctl --user stop niftydesk.service
systemctl --user restart niftydesk.service
systemctl --user status niftydesk.service
journalctl --user -u niftydesk.service -f
```

Do not run a second server against the same `data/` directory. The SQLite lease rejects a competing worker. Monitoring stays disabled until it is explicitly turned on in Algo Desk. PAPER remains disarmed, the kill switch active, and live trading disabled.

Optional `loginctl enable-linger "$USER"` can keep the user manager active after logout, but it does not keep the machine alive. A powered-off or suspended laptop cannot monitor markets.

## Uninstall and rollback (operator action; not run here)

```bash
systemctl --user disable --now niftydesk.service
rm -f ~/.config/systemd/user/niftydesk.service
systemctl --user daemon-reload
```

If NiftyDesk code is rolled back, stop the service first and restore only reviewed changed files. Keep the SQLite database and source JSON archive. Back up SQLite only after a clean stop so WAL data is checkpointed. Never restore any historical armed-state audit backup.

`systemd-analyze verify` was attempted on the rendered unit without installing it. Host systemd validation was blocked by permission-denied reads of system units and manager connection attempts; this is not evidence that the local user service was installed or started.
