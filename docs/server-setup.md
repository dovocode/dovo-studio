# Run Dovo on your own computer or server

A Dovo runtime owns projects, tasks, Git operations, agent sessions, terminals, scheduled jobs, and
SQLite persistence. Desktop, web, and mobile are clients of that runtime. A phone connects directly
to the host over LAN, Tailscale, NetBird, or an HTTPS reverse proxy. Optional Connect adds
account-authorized internet access and TURN relay fallback; see
[custom service setup](self-hosting.md).

The thread list syncs status and editable drafts; opening a conversation subscribes to its history.
Split panes subscribe to both conversations. Search runs on each connected runtime, so it can find
messages in threads that have not been opened. Previously opened history stays available in the
local cache while offline; an uncached thread waits for its host instead of appearing empty. When
the host reports a history removal or rewind, clients invalidate older cached history and reload the
expanded conversation. Offline clients wait for the host if their saved history predates that
change.

At startup, Studio shows saved threads from paired computers while it checks their connections. An
offline computer can still show its saved threads. Its connection status updates when it reconnects.

Delegated agents appear as active pills on their main thread. Completed agents remain in the
thread's **Agents** view. Settling, snoozing, archiving, restoring, or deleting a thread applies to
all its delegated descendants. Stop active work and close live terminals before archiving or
deleting the family.

Desktop and mobile save supported actions before sending them, separately from the read cache.
Reconnect delivers them in order using persistent action IDs. A lost response returns the runtime's
saved result instead of repeating an action. If a runtime interruption leaves an action uncertain,
review the host's current state and discard that saved action before issuing it again. Connection
status exposes pending actions with retry and discard controls. Older runtimes still accept new
actions, but must be updated before saved actions can be recovered safely. Pending actions must be
recovered or explicitly discarded before forgetting a paired runtime. Browser tabs share one
transactional action journal, so a write or acknowledgement in one tab preserves actions saved by
another.

Sync uses bounded cursor replay during brief disconnects and a scoped baseline after a restart or
expired cursor. `node scripts/check-runtime-sync.mjs` (after building the runtime) verifies both
paths and reports payload sizes. Connections remain direct over HTTP or optional HTTPS, with pairing
codes and device tokens; no relay or account is required.

Use the background server when work should stay available after closing the desktop app or shell. It
survives those applications closing, but this command does **not** install a boot service, prevent
computer sleep, or automatically restart a crashed process.

The desktop app includes copyable Linux installation and pairing commands under **Settings → Devices
& runtime → Set up Linux server**. Choose Stable or Nightly, run the commands on the new host, then
select **Server ready — connect computer** to pair it.

For a server-only macOS or Linux host, use a user-level service instead:

On Linux x64/arm64, the quickest path needs Bash, curl, jq, tar, sha256sum, and a running systemd
user manager:

```sh
bash -o pipefail -c 'curl -fsSL https://raw.githubusercontent.com/dovocode/dovo-studio/main/scripts/install-linux-server.sh | bash'
~/.local/bin/dovo-server pair
```

Run the same installer again to upgrade. It downloads only the matching server archive, verifies
GitHub's SHA-256 digest before extraction, installs a user service, and switches the service to the
new release only after the new launcher passes its checks. The previous release remains available
for rollback. Use `bash scripts/install-linux-server.sh --data-dir /path/to/workspace` from a
checkout if you need a custom data directory. For Nightly, use `bash -s -- --channel nightly` after
the pipe in the quoted command. Run as your normal user, without `sudo`. To keep the service running
after logout or boot, an administrator can enable user lingering with
`sudo loginctl enable-linger "$USER"`. A failed update keeps the existing data and pairings.

Release checks use `GH_TOKEN`, then `GITHUB_TOKEN`, then an existing GitHub CLI login
(`gh auth token --hostname github.com`) to avoid GitHub's unauthenticated API rate limit. If `gh` is
missing or signed out, installation and updates still try anonymously. Run `gh auth login` as the OS
user that runs Dovo to enable this fallback. Tokens are used only for GitHub API metadata; public
archive downloads remain unauthenticated.

```sh
# From a source checkout:
pnpm server service install --host 0.0.0.0
pnpm server service status
pnpm server pair

# Or after installing the packaged dovo-server command:
dovo-server service install --host 0.0.0.0
dovo-server service status
dovo-server pair
```

The install command creates or reuses the same data directory, builds source installs, captures only
supported provider environment variables in a private file, registers launchd or systemd for the
current user, and starts the runtime. Use `--data-dir` on every command when using a nondefault
workspace. An existing runtime must be stopped before registering its service; the command never
starts a second process on its database. Pairing still requires a code and device token, and HTTP
LAN/VPN addresses remain supported.

Use `server service restart` after changing settings or credentials, and `server service update` to
stage and verify a source checkout update before restarting. On macOS, a Homebrew-installed server
can use `dovo-server service update` to upgrade its formula and restart. For mise or manually
extracted packages, install the new release with that tool and run
`dovo-server service update --launcher /absolute/path/to/new/bin/dovo-server` from the current
installation. `server service remove` unregisters and stops the service while preserving its
database and pairings. macOS starts the LaunchAgent at login; Linux enables a systemd user unit.
Linux boot startup without a login session requires your administrator to enable user lingering.

On Linux, service restart/update reloads systemd units and repairs the quoted `WorkingDirectory`
written by older versions. If an older installation reports
`WorkingDirectory= path is not absolute`, remove the surrounding quotes from that directive in its
`~/.config/systemd/user/dovo-server-*.service` file, run `systemctl --user daemon-reload`, then
restart that service. Reloading alone does not fix an invalid path. Updating or removing the service
preserves its database and pairings.

### Optional Linux memory-pressure protection

By default, systemd stops a whole service when the kernel kills any one of its processes for memory,
so a single runaway agent can take the runtime and every other agent down with it. Protection is
opt-in and changes nothing until you run `enable`:

```sh
dovo-server service protect preview   # print the drop-in and why, change nothing
dovo-server service protect enable    # write it and reload systemd; restart later to apply
dovo-server service protect status    # effective settings, overrides and running scores
dovo-server service protect disable   # remove Dovo's drop-in only
```

Use `pnpm server service protect …` from a source checkout. Enable writes one file,
`~/.config/systemd/user/dovo-server-*.service.d/90-dovo-protect.conf`, marked as Dovo's. Dovo
refuses to overwrite or remove a file of that name that it did not write, leaves other drop-ins
alone, never uses sudo and never edits system units. `service remove` also removes this drop-in. The
drop-in sets:

- `OOMPolicy=continue`, so the runtime and other agents keep running when one process is OOM-killed.
- `OOMScoreAdjust` at the user manager's own score, when that is lower than the default for user
  services. This is the lowest score an unprivileged service may request. Linux copies the score
  into every child, so the service supervisor raises the agents, terminals and tools in the
  service's own cgroup back to the default score within about two seconds of starting. They can
  inherit the lower score during that interval. Dovo only lowers the runtime score when unified
  cgroup membership is readable; cgroup v1 hosts keep their existing score. If the scores cannot be
  read or there is no difference, the score is left alone. If membership becomes unavailable after
  enabling, the supervisor returns its own and the runtime's scores to normal.
- `MemoryLow` only when you pass `--memory-low <size>` (for example `512M`). Dovo picks no size for
  you. It covers the whole service, agents included, and protects nothing unless an administrator
  grants protection to every ancestor cgroup; `status` names the first ancestor without it.

Run `service restart` when no work is running to apply the score. This makes losing the runtime less
likely but does not guarantee it: the kernel can still kill it, and `systemd-oomd`, when active,
acts on whole cgroups and ignores user-service preferences. It does not protect SSH, Tailscale,
NetBird or any other system service: a user service cannot configure those, so remote access under
memory pressure depends on your administrator's settings. HTTP LAN/VPN access, pairing codes and
device tokens are unchanged.

Runtime readiness diagnostics in Settings also show the runtime's memory, the resident memory of the
processes it started (Linux only), recent expensive snapshot, history, diff and file operations, and
heap spike reports with the operations that were running. Heap growth includes concurrent work and
garbage collection, so the listed operations are leads rather than proof.

## Homebrew

With [Homebrew](https://brew.sh/) installed, add the tap explicitly (the tap is hosted in the Studio
repository):

```sh
brew tap dovocode/studio https://github.com/dovocode/dovo-studio
```

For the desktop app on Apple silicon macOS 13 or later:

```sh
brew install --cask dovocode/studio/dovo-studio
```

For a standalone server on macOS ARM64 or Linux x64/ARM64 with glibc:

```sh
brew install dovocode/studio/dovo-server
dovo-server service install --host 0.0.0.0
dovo-server pair
```

The service command starts the runtime and registers a user-level login service; Homebrew alone does
not start it. Dovo manages the service, not `brew services`. Agent CLIs and Git remain separate host
tools. Use your host's reachable LAN/VPN address and the printed pairing code; HTTP is supported.
The default workspace is `~/.dovo` and is preserved when upgrading or uninstalling.

To try Nightly instead, use the separate package and launcher names:

```sh
brew install --cask dovocode/studio/dovo-studio-nightly
# Or a standalone Nightly server:
brew install dovocode/studio/dovo-server-nightly
dovo-server-nightly service install --host 0.0.0.0
dovo-server-nightly pair
```

Choose the desktop app or standalone server, and run one local runtime at a time. Stable and Nightly
share workspace and pairing data. Finish active work before updates. On macOS, a registered service
can use `dovo-server service update` (or `dovo-server-nightly service update`), which upgrades the
Homebrew formula and restarts the service. On Linux, stop and unregister the service before
upgrading, then register it again; data, saved addresses and pairings are preserved:

```sh
dovo-server service remove
brew upgrade dovocode/studio/dovo-server
dovo-server service install
```

For a server started with plain `start`, stop it, run `brew upgrade dovocode/studio/dovo-server`,
then start it again. Update the desktop with its in-app updater or
`brew upgrade --cask dovocode/studio/dovo-studio`; substitute `-nightly` for the Nightly channel.

To host your own optional connection broker and publishing service, follow
[Custom Connect and artifact store](self-hosting.md). Those are separate services from the runtime.

## Docker

The `ghcr.io/dovocode/dovo-server` image runs the standalone runtime from the Linux server release
archive. It supports `linux/amd64` and `linux/arm64`. The image includes Git, the OpenSSH client and
Node. It does not include agent CLIs or the GitHub CLI. It is about 620 MB to download and 2.3 GB on
disk.

When a release is published, the distribution workflow pushes the image to GHCR. Stable releases get
the `X.Y.Z` and `latest` tags. Nightly releases get `X.Y.Z-nightly.N` and `nightly`. The first image
comes with the first release that includes Docker support. Until then,
[build the image locally](#build-the-image-locally).

| Item           | Value                                                    |
| -------------- | -------------------------------------------------------- |
| User           | `node`, uid 1000, gid 1000                               |
| Listen address | `0.0.0.0:51464` over HTTP                                |
| Home volume    | `/home/node`. Runtime data is in `/home/node/.dovo`.     |
| Projects       | Mount them under `/projects`.                            |
| Health check   | `GET /health`, the same unauthenticated connection probe |

The home volume also keeps agent logins, Git settings, SSH keys and agent CLIs that you install with
npm. It contains the owner credential and device trust records. Keep it and its backups private.

### Run with Compose

From an empty folder on the Docker host:

```sh
curl -fsSLO https://raw.githubusercontent.com/dovocode/dovo-studio/main/apps/api/compose.yaml
mkdir projects
echo 'DOVO_PUBLIC_ADDRESS=http://192.168.1.10:51464' > .env
docker compose up -d
docker compose ps
```

Replace `192.168.1.10` with the host's LAN or VPN address. Phones and other computers connect to
that address. The container cannot see the host's addresses, so set it here. `docker compose ps`
shows `healthy` when the runtime answers `/health`.

The container saves `DOVO_PUBLIC_ADDRESS` each time it starts. To change the address, edit `.env`
and run `docker compose up -d`. To remove it, delete the line from `.env` and run
`docker compose up -d`. Pairings and paired devices stay. Do not save the address with
`dovo-server setup --public-address` inside the container. The next start replaces it with the
`DOVO_PUBLIC_ADDRESS` value.

Compose reads these optional settings from `.env`:

| Variable              | Default                               | Purpose                                                      |
| --------------------- | ------------------------------------- | ------------------------------------------------------------ |
| `DOVO_PUBLIC_ADDRESS` | None                                  | Address in pairing codes and QR codes.                       |
| `DOVO_PROJECTS`       | `./projects`                          | Host folder mounted at `/projects`.                          |
| `DOVO_PORT`           | `51464`                               | Host port. Use the same port in `DOVO_PUBLIC_ADDRESS`.       |
| `DOVO_BIND`           | `0.0.0.0`                             | Host address that Docker publishes the port on.              |
| `DOVO_HOSTNAME`       | `dovo-docker`                         | Computer name that clients show.                             |
| `DOVO_IMAGE`          | `ghcr.io/dovocode/dovo-server:latest` | Image to run. Use the `nightly` tag for the Nightly channel. |

Without Compose, use the same volume, port and address:

```sh
docker run -d --name dovo --restart unless-stopped \
  -p 51464:51464 \
  -e DOVO_PUBLIC_ADDRESS=http://192.168.1.10:51464 \
  -v dovo-home:/home/node \
  -v "$PWD/projects:/projects" \
  ghcr.io/dovocode/dovo-server:latest
```

Then use `docker exec dovo` where this section shows `docker compose exec dovo`.

### Pair a device from the container

```sh
docker compose exec dovo dovo-server pair
```

The command prints the runtime address, an eight-digit code and a QR code. Scan the QR code in the
mobile app, or enter the address and code. The code expires after two minutes. The output also lists
an `eth0` address. That is the container's internal address. Do not use it on a phone. If
`DOVO_PUBLIC_ADDRESS` is not set, add `--public-address http://192.168.1.10:51464` to the command.
`pair --manual`, `pair devices`, `pair approve` and `pair deny` work as in
[Pair phones, browsers, and other computers](#pair-phones-browsers-and-other-computers).

### Tailscale and NetBird

Run the VPN on the Docker host, not in the container.

1. Connect the Docker host and the phone to the same tailnet.
2. Find the host's address with `tailscale ip -4`, or use its MagicDNS name.
3. Put that address in `.env`, for example
   `DOVO_PUBLIC_ADDRESS=http://my-server.tailnet-name.ts.net:51464`.
4. Optionally, set `DOVO_BIND` to the host's Tailscale IP. Docker then publishes the port only on
   the tailnet. If that address does not exist when the container starts, Docker cannot publish the
   port.
5. Run `docker compose up -d`, then pair.

HTTP is supported over Tailscale. Tailscale encrypts the connection. `--host tailscale` and
`pair --network tailscale` do not work in the container, because the container cannot see the host's
VPN interface. Use `DOVO_PUBLIC_ADDRESS` instead. NetBird works the same way with the host's NetBird
IP or DNS name. For HTTPS, put a reverse proxy in front of the published port, as described in
[LAN, Tailscale, NetBird, and DNS](#lan-tailscale-netbird-and-dns).

### Add agent CLIs

The image includes no agent CLIs. The runtime finds them on its `PATH`, which includes
`/home/node/.local/bin`. Install them into the home volume, so they stay after upgrades:

```sh
docker compose exec dovo npm install -g @openai/codex
docker compose exec dovo npm install -g @anthropic-ai/claude-code
docker compose exec dovo npm install -g opencode-ai
```

The image sets `NPM_CONFIG_PREFIX=/home/node/.local`, so npm writes to the volume. Run the same
command with `@latest` to update a CLI. To pin versions instead, build a derived image:

```dockerfile
FROM ghcr.io/dovocode/dovo-server:latest
USER root
RUN npm install --global --prefix /usr/local @openai/codex @anthropic-ai/claude-code \
 && apt-get update \
 && apt-get install -y --no-install-recommends gh \
 && rm -rf /var/lib/apt/lists/*
USER node
```

Use `--prefix /usr/local` in a derived image. The default prefix is in the home volume, and the
volume hides files that the image puts there. The `gh` package is the version that Debian ships.

Sign in to each CLI inside the container, for example `docker compose exec -it dovo codex login`.
The logins stay in the home volume. Run `docker compose exec dovo dovo-server doctor` to see which
CLIs the runtime detects. See [Agent adapters and updates](#agent-adapters-and-updates).

### Project files, Git and SSH

The runtime runs as uid 1000 and gid 1000, and needs write access to each project. On a Linux host,
check the owner of a project with `ls -nd projects/my-app`. If another user owns it, do one of
these:

- Give uid 1000 access, for example `sudo chown -R 1000:1000 projects/my-app`.
- Build a derived image that uses your uid and gid. Do this before the first start, or also change
  the owner of the files in the volume.

```dockerfile
FROM ghcr.io/dovocode/dovo-server:latest
USER root
RUN groupmod -g 1001 node && usermod -u 1001 -g 1001 node
USER node
```

Git refuses to work in a repository that another user owns and reports "dubious ownership". Fix the
owner rather than trusting every directory with `safe.directory`. On Docker Desktop for macOS or
Windows, check write access with `docker compose exec dovo touch /projects/my-app/.dovo-write-test`,
then delete that file.

In Dovo, add a mounted project by its container path, such as `/projects/my-app`. Projects that Dovo
clones go to `/home/node/.dovo/projects`. Task worktrees go to `/home/node/.dovo/worktrees`. Both
are in the home volume. The host repository records the container paths of those worktrees, so
`git worktree list` on the host shows them as prunable. Do not run `git worktree prune` on the host
while Dovo uses them.

Set a Git identity and create an SSH key for the container:

```sh
docker compose exec dovo git config --global user.name "Your Name"
docker compose exec dovo git config --global user.email you@example.com
docker compose exec dovo ssh-keygen -t ed25519 -C dovo-docker
docker compose exec dovo cat /home/node/.ssh/id_ed25519.pub
```

Add the public key to your Git host.

### Upgrade the container

Finish or stop active work first. An upgrade replaces the container, so running tasks stop.

```sh
docker compose pull
docker compose up -d
```

The home volume keeps the database, owner credential, pairings, agent logins and agent CLIs. Paired
devices reconnect without pairing again. `dovo-server update` and the `service` commands do not
apply in a container. A new image is the update.

### Back up the volume

To back up the database while the runtime runs:

```sh
docker compose exec dovo dovo-server backup
```

This writes a verified SQLite backup to `/home/node/.dovo/backups`, inside the volume. To copy the
complete volume, stop the runtime first:

```sh
docker compose stop
docker run --rm -v dovo-home:/data:ro -v "$PWD":/backup alpine tar -czf /backup/dovo-home.tar.gz -C /data .
docker compose start
```

To restore, extract the archive into an empty `dovo-home` volume before you start the container:

```sh
docker compose down
docker volume rm dovo-home
docker run --rm -v dovo-home:/data -v "$PWD":/backup alpine tar -xzf /backup/dovo-home.tar.gz -C /data
docker compose up -d
```

`docker volume rm` deletes the current data. Run it only when the backup is complete. The volume
does not contain projects that you mount from the host. Back them up separately.

### Build the image locally

The Dockerfile does not compile Dovo. It packages a Linux server archive from `release/`, the same
archive that the release publishes. Run these commands from the repository root. To build the
archive from your checkout, use a Linux host with the same CPU architecture as the image, Node 26,
CMake and a C++ compiler:

```sh
pnpm install --frozen-lockfile
pnpm --filter @dovo/api... -r build
pnpm package:server
```

On any other host, download a published archive instead. Replace `vX.Y.Z` with a release tag:

```sh
gh release download vX.Y.Z --repo dovocode/dovo-studio --pattern 'Dovo-Server-*-linux-*.tar.gz' --dir release
```

Then build and check the image:

```sh
docker build -f apps/api/Dockerfile -t dovo-server:local .
node scripts/packaging/runtime-image-smoke.mjs dovo-server:local
```

The check runs the packaged native modules in the image, waits for the health check, pairs a test
device over the published port and confirms that the pairing survives a new container. To run the
local image, add `DOVO_IMAGE=dovo-server:local` to `.env` next to `compose.yaml`. `release/` must
contain one archive per architecture. Remove older archives first. For both architectures, put both
archives in `release/` and run
`docker buildx build --platform linux/amd64,linux/arm64 -f apps/api/Dockerfile .`. This needs QEMU
for the architecture that is not native.

## Crash records

If the runtime process ends on an uncaught exception, it writes `last-crash.json` beside its
database and exits non-zero so its supervisor restarts it. The next start shows the time and message
in **Devices & runtime** until you dismiss it. The desktop app relaunches a local runtime that exits
unexpectedly, backing off from two seconds to a minute and giving up after six attempts in a row
with a dialog that names the reason. A renderer window that crashes reloads once; a window that
stops responding offers to wait or reload. On the phone, an unexpected error is kept on the device
and shown once in **Settings**; nothing is reported anywhere.

## Packaged Mac desktop

The packaged Mac app provisions a per-profile launchd agent when no existing runtime is available.
The runtime stays running after **Quit**, starts at login, and restarts after a crash. Existing
external runtimes are attached without restarting them. Development desktop and other platforms
continue to use the explicit background-server commands below.

The agent lives at `~/Library/LaunchAgents/com.dovo.studio.runtime.<profile-hash>.plist`; its
`DOVO_DATABASE_PATH` identifies the desktop profile. Logs are in `runtime-service.log` in that data
directory. The plist is private to your account. The service uses the bundled Node runtime and the
same owner credential, database, saved bind address, and device pairings as desktop. Keep the app at
its installed location. The desktop updater unloads its own service before replacing the app bundle;
the restarted app provisions the new runtime. Failed installation restores the previous service. An
externally managed runtime must be stopped or updated through its own supervisor. Desktop checks the
runtime protocol version before attaching, so incompatible builds produce an explicit error. The
window and updater remain available for recovery. Runtime connection requests are blocked while an
update is pending and become available again if installation fails.

Provider credentials and supported network settings supplied on the first launch are saved in
`runtime-environment.json` in the profile directory, with owner-only permissions. The plist contains
the path to that file plus `NODE_EXTRA_CA_CERTS` and `SSL_CERT_FILE` paths, which Node must receive
before startup. Provider credentials stay in the private JSON file. Later GUI launches retain the
saved settings. Supported values include `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`,
`ANTHROPIC_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_BASE_URL`, OpenAI organization/project IDs, GitHub
tokens, proxy/CA settings and the explicit Bedrock/Vertex settings listed in
`apps/api/src/runtime-environment.ts`. Unrelated environment variables and `NODE_OPTIONS` are
excluded. Edit this JSON object and restart the service to change settings; an empty string clears a
captured value. Never commit this file or include it in bug reports. For CA path changes, quit
desktop, unload the launch agent as below, then reopen desktop to regenerate its startup
environment.

To stop and remove a provisioned service, quit desktop, then substitute its actual plist filename:

```sh
launchctl bootout "gui/$(id -u)" "$HOME/Library/LaunchAgents/<agent-filename>.plist"
rm "$HOME/Library/LaunchAgents/<agent-filename>.plist"
```

This preserves your workspace. Opening packaged desktop again provisions the service again. A login
agent cannot keep the runtime reachable while the Mac is asleep or logged out.

## Prerequisites

- Node **24.11 or newer** and the pnpm version pinned in the root `package.json`.
- This repository and its locked dependencies. Run commands from its root.
- Git (2.36 or newer for worktree creation); GitHub CLI (`gh`) and `gh auth login` for GitHub PRs
  and private GitHub repositories.
- The agents you want to use, installed and authenticated **on the runtime host**, under the same
  operating-system account that runs Dovo. See [agent adapters](#agent-adapters-and-updates).
- Reachability between client and server: the same LAN or a connected private VPN on both devices.

Install and build the server dependencies:

```sh
pnpm install
pnpm --filter @dovo/api... -r build
```

Native SQLite and terminal dependencies must match the server's operating system, CPU architecture,
and Node installation. Run the install on that host; do not copy `node_modules` from another OS.

## Keep your existing desktop workspace

Do this before creating a fresh server if you already have tasks on desktop. Both clients must use
the **same data directory**. A second directory is a separate workspace with separate pairings.

Desktop keeps runtime history and encrypted saved connections under `~/.dovo/desktop`, with
preferences in `~/.dovo/settings.json`. Electron's browser storage and caches use the operating
system's application-data directory. Upgrading moves a legacy workspace after stopping its managed
runtime and restores known Electron storage files to the native profile without overwriting existing
files. Unknown files remain in the workspace. An explicit `--user-data-dir` keeps its isolated
runtime and Electron profile at the selected location. Phone-local data stays on the phone.

Development desktop uses `~/.dovo-dev/desktop` and `~/.dovo-dev/settings.json`, a separate native
`Dovo Studio (Dev)` Electron profile, and external port 8788 by default. The internal desktop
connection uses a free loopback port. It starts with its own workspace and never imports production
data. Development worktrees, agent installs, and device helpers also stay under `~/.dovo-dev`. The
API development command likewise defaults to `~/.dovo-dev/runtime.sqlite` and port 8789, with custom
ports supported. Production supervisor environment files are not inherited by development launches.
For CLI pairing during development, use
`pnpm pair --connection ~/.dovo-dev/desktop/runtime-connection.json` (desktop) or
`pnpm pair --connection ~/.dovo-dev/runtime-connection.json` (API).

Older development desktop data on macOS is normally:

```text
~/Library/Application Support/@dovo/desktop
```

Older packaged desktop commonly uses `~/Library/Application Support/Dovo Studio`. If that profile
has no runtime data or saved connections, desktop reuses an existing `@dovo/desktop` workspace
automatically before migration. An already configured packaged profile takes precedence over the
development profile. If both the old and new locations contain workspace data, desktop retains the
old profile and reports the conflict rather than overwriting either. On Linux, check
`$XDG_CONFIG_HOME` or `~/.config`; on Windows, check `%APPDATA%`. Select the directory that contains
your existing `runtime.sqlite`. Do not move or copy a running SQLite database by itself.

Close desktop first if it currently owns the runtime, then:

```sh
pnpm server setup --data-dir "$HOME/Library/Application Support/@dovo/desktop"
pnpm server start --data-dir "$HOME/Library/Application Support/@dovo/desktop"
pnpm server status --data-dir "$HOME/Library/Application Support/@dovo/desktop"
pnpm server pair --data-dir "$HOME/Library/Application Support/@dovo/desktop"
```

Setup retains an existing `server.json`, or reuses the bind address and port in
`runtime-listen.json`. It does not replace the database, device pairings, or owner credential.
Desktop now attaches to an authenticated server already running in its own data directory and leaves
that external server running when desktop closes.

If the saved bind is loopback, make it reachable before starting:

```sh
pnpm server setup --data-dir "$HOME/Library/Application Support/@dovo/desktop" --host 0.0.0.0 --port 51464
```

Use `restart` after changing settings on a running managed server. Setup saves configuration; it
does not change a live listener.

## Create a fresh server

```sh
pnpm server setup
pnpm server start
pnpm server pair
```

Defaults are `~/.dovo`, bind `0.0.0.0`, and port `51464`. Setup and start are separate so you can
inspect the configuration before launching. `start` runs Node in the background and waits for an
authenticated health check. Repeating `start` uses the healthy existing process rather than opening
a second process over its database.

Use `--data-dir /absolute/path` on **every** command when selecting another workspace. With no
explicit directory, `DOVO_DATABASE_PATH` selects its parent directory; otherwise `~/.dovo` is used.
For a nonstandard database filename, setup accepts `--database /data/dovo/custom.sqlite`; the file
must be inside the selected data directory.

## Lifecycle commands

| Command                              | Behavior                                                                                     |
| ------------------------------------ | -------------------------------------------------------------------------------------------- |
| `pnpm server setup`                  | Save validated host, port, database, and optional advertised address.                        |
| `pnpm server start`                  | Start independently of the current terminal and desktop application.                         |
| `pnpm server status`                 | Show health, process ownership, actual address, reachable interface addresses, and log path. |
| `pnpm server stop`                   | Gracefully stop a process launched by `server start`. Preserve workspace and credentials.    |
| `pnpm server restart`                | Stop and start with the saved configuration and selected release.                            |
| `pnpm server pair`                   | Create a short-lived pairing code for this data directory.                                   |
| `pnpm server doctor`                 | Inspect runtime health, local Node/platform, configured adapter executables and SDKs.        |
| `pnpm server doctor --check-updates` | Also compare adapter versions with the official npm registry.                                |
| `pnpm server update`                 | Build and activate an isolated release of the current source checkout.                       |

All accept `--data-dir` and `--json`. JSON never includes permanent owner tokens. An offline
`status`/`doctor` exits nonzero. `stop` refuses to signal a process belonging to another launcher or
one whose identity it cannot verify. Stop desktop, a foreground API, or an OS service using its
original launcher instead.

Inspect logs with your usual tools:

```sh
tail -n 100 "$HOME/.dovo/server.log"
tail -f "$HOME/.dovo/server.log"
```

## LAN, Tailscale, NetBird, and DNS

`--host` controls where the runtime **listens**. It accepts `0.0.0.0`, an IPv4/IPv6 address,
`localhost`, `local`, `tailscale`, or `netbird`.

```sh
pnpm server setup --host 0.0.0.0 --port 51464
pnpm server restart
pnpm server pair --network local
# Or, after connecting both devices to the chosen VPN:
pnpm server pair --network tailscale
pnpm server pair --network netbird
```

- **Never enter `0.0.0.0` on your phone.** It means all host IPv4 interfaces. Use an address shown
  by `status`/`pair`, such as `http://192.168.1.10:51464` or the host's VPN address.
- `localhost`/`127.0.0.1` on a phone refers to the phone, not the server.
- `--host local`, `tailscale`, or `netbird` resolves to one active interface. If multiple addresses
  match, select an explicit IP. VPN discovery requires its installed CLI on `PATH`; explicit IPs and
  private DNS names work without automatic CLI discovery.
- LAN addresses usually work only on the same network. For cellular/remote access, connect both
  devices to the VPN and use the VPN address. Allow the runtime port in the host firewall and VPN
  access rules.
- An advertised interface address means Dovo is listening there. It does not prove a remote client's
  firewall, DNS, Wi-Fi isolation, or VPN policy permits access.

Save a stable private hostname or reverse-proxy URL:

```sh
pnpm server setup --public-address http://my-computer.internal.example:51464
pnpm server pair
# A one-time override, without editing the saved configuration:
pnpm server pair --public-address https://dovo.example.com
```

`--public-address` changes the address shown to clients; it does not create DNS, configure TLS,
change the bind address, or open a port. It must be a reachable HTTP(S) origin without a path,
query, or embedded credentials. An explicit public address takes precedence over `--network`. To
remove a saved address, run `pnpm server setup --public-address ""`. Setup without
`--public-address` keeps the saved address.

For HTTPS, terminate TLS at your reverse proxy and forward both HTTP and WebSocket traffic to the
runtime. An HTTPS web frontend needs an HTTPS/WSS runtime endpoint because browsers block mixed
content. The native mobile app supports HTTP for user-selected private runtimes; use VPN encryption
or HTTPS for remote transport. Restrict a wildcard listener to networks and peers you intend to
trust. Pairing credentials authorize project files, agents, and shell access.

## Pair phones, browsers, and other computers

1. Run `pnpm server pair` for the correct data directory.
2. On mobile, open **Settings → Devices & runtime → Add computer** (or the initial pairing form).
3. Choose **Scan pairing QR code** and scan the QR printed by the server. Confirm the filled address
   and code, then tap **Connect**. You can also enter the full address and eight-digit code
   manually.
4. Keep both devices reachable while pairing completes. The CLI's default code automatically
   approves one device; `--manual` requires approval on the host.

Codes expire after **two minutes**. Generate a new one instead of retrying an expired code. Share
the short-lived code and reachable address with the intended device; do not share `owner-token` or
`runtime-connection.json`.

For explicit per-device approval:

```sh
pnpm server pair --manual
pnpm server pair devices
pnpm server pair approve <request-id>
pnpm server pair deny <request-id>
```

`devices` lists pending requests and trusted devices, not live network presence. The older
`pnpm pair` command still works and discovers runtime connection files; use
`--connection /path/to/runtime-connection.json` if several hosts are running locally.

Add each computer separately to the client. Tasks, PRs, Issues, Pipelines, Automations and Settings
combine saved hosts while keeping their IDs and credentials separate. Each row shows its computer.
Opening an item selects its owner automatically; projects and terminals continue to run on that
host. Project filters narrow the list without switching runtime. Choose a destination when creating
work or configuring a connection. Offline snapshots remain visible, but cannot run commands on an
unavailable host. See [unified collections](design/source-navigation.md#unified-collections).

Settings shows all hosts together. Open a computer’s row to reconnect it or manage its commands,
activity and trusted devices. Agent, account and resource edits remain bound to their owner without
switching the open workspace.

Mobile credentials are stored in Keychain/Keystore. **Forget computer** removes its saved connection
from that client and asks the host to revoke its credential. If Studio cannot confirm revocation,
check **Trusted devices** on the host and remove the old pairing there. A normal server restart
preserves pairings.

## Updating Dovo safely

First obtain the source revision you want using your normal Git workflow. Dovo does not pull, reset,
switch branches, edit dependency versions, or discard local changes for you. The update uses the
current checkout, including intentional local source changes, and its existing lockfile.

```sh
pnpm server doctor --check-updates
pnpm server update
pnpm server status
```

The update command:

1. Copies runtime source, workspace manifests, TypeScript configuration, patches, and the lockfile
   into a private directory under `<data-dir>/releases/`.
2. Installs frozen dependencies there, builds the runtime packages, and smoke-tests a temporary
   in-memory runtime and a real PTY shell. It does not reuse or prune the working checkout's
   `node_modules`, copy repository credentials, or modify the live database during this stage.
3. Leaves the current server running if installation, compilation, or smoke checks fail. The error
   identifies the release's `update.log`.
4. Gracefully stops the managed server after validation, backs up its SQLite database with the
   SQLite backup API, selects the new release, and starts it against the existing workspace.
5. If activation fails and the new process has stopped, restores the database backup and previous
   release, then restarts the previous server when it was running. If a process cannot be stopped,
   it refuses to restore a database underneath that process and reports the recovery paths.

Activation briefly disconnects clients. A remembered standalone terminal on a runtime with live
recovery reattaches to its existing local PTY. After loss of the holder or on a runtime with shell
recovery only, Dovo reopens its shell or resumes a supported tool by its saved session ID. Thread
terminals and ordinary shell commands are never replayed. Running tasks may require continuation.
See [terminal recovery](unified-workspace.md) for sleep behavior and multiplexer limits. Finish or
stop important running work before updating. Paired credentials and project paths are preserved.
This updates the server, not installed mobile/desktop application binaries.

Releases and backups are retained for diagnosis/recovery; there is no automatic retention policy.
The selected entrypoint and previous entrypoint are in `server-release.json`. Do not delete a
selected or previous release while it is in use. Backups are in `<data-dir>/backups/`; keep them
private because they contain workspace data and device trust records.

## Agent adapters and updates

```sh
pnpm server doctor
pnpm server doctor --check-updates --json
```

Doctor reads the running runtime's configured CLI paths and agent endpoints. If the runtime is
offline it explicitly falls back to default executable names. Version checks do not submit model
requests, log in, install software, or upgrade anything. An installed executable or healthy server
does not prove the provider account has valid model access or quota.

| Adapter  | What Dovo uses                                                                  | Update the component actually in use                                                                                                                                                                                                                                    |
| -------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Codex    | Host `codex` executable/App Server                                              | Use its original installer: npm, Homebrew, mise, or another managed installation. For an npm installation: `npm install -g @openai/codex@latest`.                                                                                                                       |
| Claude   | Bundled Agent SDK plus user-installed Claude CLI on the runtime host            | Update Dovo for its locked SDK. Use `claude update` for a native CLI installation, or the original package manager for a managed/custom executable.                                                                                                                     |
| OpenCode | OpenCode CLI or an explicitly configured server, plus Dovo's bundled client SDK | Upgrade OpenCode on the runtime host using its installer or `opencode upgrade`. With a blank server URL, Dovo owns the local server; restart the Dovo runtime after upgrading. For explicit URLs, restart the external OpenCode server. Update Dovo for its client SDK. |
| ACP      | The custom agent's configured executable and bundled ACP SDK                    | Update that agent through its own installer. There is no universal executable or version for every ACP agent.                                                                                                                                                           |
| MCP      | Bundled MCP SDK and separately configured project/agent servers                 | Update Dovo for its SDK; update individual MCP servers using their configured package or deployment.                                                                                                                                                                    |

`--check-updates` queries official npm metadata and reports current, update available, ahead, or
unknown. Registry/network failures remain unknown; they are not treated as proof that a component is
current. A newer upstream version is information, not a compatibility guarantee. Locked SDK updates
should pass the repository's adapter tests before deployment.

Configure executable paths in **Settings → Coding → CLI commands & shell**. Provider authentication
stays on the host. Authenticate `gh` on that host for PRs; authenticate the chosen agent separately.
OpenCode requires its server to be running; installing its CLI alone is not enough. Dovo detects
OpenCode 1 and 2 from the configured Serve URL and uses the matching client protocol.

### Antigravity through the installed CLI

Dovo includes the **Antigravity** agent profile (`dovo:antigravity`). It runs the installed `agy`
executable with the single argument `acp`. The ACP configuration ships with desktop, mobile and the
runtime. The CLI and its Google credentials stay on the runtime host.

1. Run `agy --version` as the same operating-system user that runs Dovo. Use a CLI version with
   `agy acp` support. T3's current CLI integration targets 1.5.1 or later for open model discovery.
2. Sign in through the installed CLI on that host. Use `agy --help` for its sign-in commands.
3. Select **Antigravity** in the agent picker. On mobile, select the computer with that
   installation.
4. If `agy` is outside the runtime's `PATH`, set its executable path in the Antigravity profile.
   Keep its arguments set to `acp`.

Models come from the CLI's ACP session. The profile does not pin a model or copy credentials between
computers. An existing profile override still takes precedence over the built-in profile. Dovo does
not install, bundle or update the CLI.

On macOS and Linux, Dovo respects the login shell's `PATH`. When it checks fallback directories, it
looks in `~/.local/bin` before mise's shims. If you use an `agy` wrapper to set up a proxy, you can
also select the wrapper explicitly in **Connection / executable**.

If you installed `agy` with mise and already have a private dotenv file, you can use it without a
custom wrapper. In **Settings → Agents**, select **Computer**, then **Antigravity**. Open
**Connection & account** and set **Connection / executable** to `~/.local/share/mise/shims/agy` or
your actual shim path. Keep `acp` as the only argument. In **Environment variables**, add
`MISE_ENV_FILE=/absolute/path/to/proxy.env`. Use the full path on that computer and keep the
credentials in the file. Save and refresh the model picker to verify that Gemini models appear.

The launcher follows
[T3's CLI support](https://github.com/pingdotgg/t3code/blob/1e438c8f806c361943f6f20ed5b1a5cc7ec70e4e/apps/server/src/provider/AntigravityInstallation.ts).
The subprocess regression uses a test executable. It checks model discovery, `agy acp` arguments,
streamed output and session cleanup. It does not verify Google sign-in or model access.

## Caching and offline behavior

The runtime keeps PR pages and details in SQLite, with up to 500 cached entries. Results older than
60 seconds can be shown while a refresh runs in the background. Visible clients automatically
revalidate their cached views; Refresh requests an immediate check. A cached approval or check
result is not a live merge-readiness guarantee.

Desktop/web and mobile also retain a workspace snapshot and up to 100 successful read responses per
saved runtime. Browser storage uses IndexedDB; native mobile uses app-private files so large
histories do not exceed Android AsyncStorage limits. Entries are scoped to the runtime origin and a
credential hash, so data from two hosts or different credentials cannot replace one another. The
credential itself stays in the connection's credential storage, not the cache key.

Cached tasks, messages, PRs, issues, and pipeline details make reopening screens faster and preserve
context during a network outage. They remain stale until the host is reachable again. Cached reads
do not queue or authorize offline mutations: sending messages, running agents, applying edits, and
terminal input require the correct live runtime. **Forget computer** removes that host's local
cached data alongside its saved connection. This does not delete the workspace on the server.

Desktop workspace edits use a separate durable outbox, scoped to the same host and credential. The
working workspace and pending changes are saved before a patch is sent. After an interrupted session
or cold restart, pending edits remain visible and **Retry sync** resumes them explicitly. Host
snapshots cannot replace those pending edits. **Reload host workspace** first preserves a local
recovery backup, then clears the outbox; forgetting a host is blocked while its pending edits remain
unresolved. These saved edits do not start agents or run terminal commands while offline.

During migration from older clients, a previous local workspace whose edits cannot be attributed to
a host is preserved as `dovo.workspace.v1.before-outbox-migration` in IndexedDB, with a recovery
notice when it differs from the saved host snapshot. Corrupt pending outboxes are preserved and
reported rather than automatically deleted as disposable cache entries.

Unchanged authenticated snapshot polls use ETags and HTTP 304 responses without another snapshot
body. The bounded in-memory response cache is separate from persistent offline data; it expires
after five idle minutes and is limited to eight credential/origin entries and 32 MiB. Authentication
is still checked for each poll, and changes to approvals, devices, or other live state invalidate
the validator even when the workspace revision has not changed. Unchanged snapshot polls also skip
repeated workspace/cache writes. Offline snapshot metadata is refreshed at least once a minute while
connected; changed snapshots or PR counts are saved sooner. Local desktop edits still enter the
durable outbox immediately before transmission.

## Files, backups, and recovery

| Data-directory entry                           | Purpose                                                                           |
| ---------------------------------------------- | --------------------------------------------------------------------------------- |
| `settings.json` (at `~/.dovo/`)                | Desktop and runtime preferences.                                                  |
| `runtime.sqlite` (or configured filename)      | Workspace, history, device trust, job state, and server-side caches.              |
| `owner-token`                                  | Persistent desktop/server owner credential; owner-only permissions.               |
| `runtime-connection.json`                      | Live local CLI discovery, including owner credentials; removed on clean shutdown. |
| `runtime-listen.json`                          | Desktop's saved listening address, reused during setup.                           |
| `server.json`                                  | Durable managed-server configuration.                                             |
| `server-process.json`                          | Managed process identity.                                                         |
| `server.log`                                   | Background runtime stdout/stderr.                                                 |
| `server-release.json`, `releases/`, `backups/` | Selected releases, update logs, and pre-activation SQLite backups.                |

Back up project directories and any associated runtime data/attachment directories alongside the
database; a SQLite backup is not a backup of repository files. Use SQLite's backup API for a live
database, or stop the runtime before copying the complete data directory. Copying only
`runtime.sqlite` while WAL writes are active can lose committed work. Preserve file permissions and
the owner credential. Do not publish backups or runtime connection files in Git.

After restoring, use `setup`/`start` with the restored directory. Database-backed device credentials
must match the clients' saved credentials; a backup predating a phone's pairing may require pairing
that phone again. Avoid operating two processes over the same database.

## Troubleshooting

Review dependency parsing runs in a separate, short-lived Node process. It uses baseline WebAssembly
compilation to avoid excessive native compiler memory with the Swift grammar, a 128 MiB JavaScript
heap limit, and a 15-second deadline including queue time. Only one parser runs at once; oversized
or overloaded requests use folder grouping. A parser crash, timeout, or invalid response logs a
warning and falls back to folder groups without stopping agent threads. The heap limit does not cap
all native memory; process isolation and baseline compilation protect the runtime from the observed
compiler failure.

Project terminals do not inherit the runtime's `PORT` setting; development servers use their own
defaults or an explicitly configured command port. A terminal connection drop preserves the shell
and its running commands. Reconnecting attaches to that same session and replays recent output;
hide/show also keeps commands running. Closing the terminal tab stops its commands and child
processes.

| Symptom                                      | Check and next action                                                                                                                                                                                     |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phone says offline or never connects         | Run `server status` on the host. If stopped, run `server start`. Verify host sleep, VPN connection on both devices, and the exact address/port.                                                           |
| Address works on desktop but not phone       | Replace loopback or `0.0.0.0` with LAN/VPN IP or reachable private DNS. Check iOS Local Network permission, firewall, VPN access policy, and Wi-Fi client isolation.                                      |
| Works on Wi-Fi but not cellular              | Use the host's VPN address and connect the phone to the VPN. A private LAN address generally is not reachable over cellular.                                                                              |
| Pairing waits for approval                   | A manual code was used. Run `server pair devices` and approve its request, or generate a default automatic code and retry.                                                                                |
| Pairing code fails                           | Generate a fresh two-minute code from the runtime/data directory matching the phone's address. A code from another runtime cannot pair this one.                                                          |
| Pairing succeeds but later login is rejected | Confirm the saved address still reaches the same workspace, and that the device was not revoked or the database restored. Re-pair only when its credential is no longer valid.                            |
| Multiple runtimes are found                  | Use `server ... --data-dir` or `pair --connection` explicitly.                                                                                                                                            |
| Port is already occupied                     | Check `server status` and `server.log`. Attach to the intended server or stop its owning launcher; do not start a second process over the same database.                                                  |
| `server stop` refuses to stop a process      | It is owned by desktop/another launcher or cannot be authenticated. Inspect the process and use its original launcher; the CLI intentionally does not kill an unrelated PID.                              |
| PRs fail or look stale                       | On the runtime host, run `gh auth status`, check repository permissions/network, then refresh PRs. Cached data may remain visible during an outage; it is not confirmation of the latest remote PR state. |
| An agent does not start                      | Run `server doctor`; check its configured executable, provider login, and server-side logs. Reproduce the provider login/version check under the runtime's OS account.                                    |
| Native SQLite/PTY errors after changing Node | Reinstall/build on that host with its current supported Node, then activate a tested release. Do not reuse native modules built for another Node ABI or architecture.                                     |
| Staged update fails                          | Read its `update.log`. The old runtime continues running when failure occurs before activation. Fix installation/build problems and retry; no Git changes are made automatically.                         |
| Server disappears after reboot or crashes    | Background mode is not a boot service or watchdog. Start it again, or configure the operating system's service manager explicitly.                                                                        |

`GET /health` is an unauthenticated connectivity probe and contains no workspace data. For example,
open `http://<host>:51464/health` from the phone's browser; a healthy response identifies
`dovo-runtime`. `server status` additionally authenticates the stored owner connection.

### Check runtime responsiveness

On an owner connection, open **Runtime readiness & recovery** and expand **Runtime memory**. On
supported runtimes, the report shows the 95th percentile, 99th percentile and peak of up to 300
local samples. Timer delay measures how late the existing monitoring timer ran. The timer runs less
often while idle, so short stalls can fall between samples. Notification preparation includes SQLite
capture and batch selection. It excludes network delivery. Restarting clears the samples. Older
runtimes omit these fields.

## Running under an OS service manager

For an always-on host, configure launchd/systemd or your existing process supervisor to run the
foreground API with a supported Node binary, explicit working directory, stable data path, and the
same user's provider credentials. The foreground API accepts:

```sh
DOVO_DATABASE_PATH=/absolute/data/runtime.sqlite DOVO_HOST=0.0.0.0 PORT=51464 node /absolute/checkout/apps/api/dist/index.js
```

Unlike `server setup`, the raw API defaults to loopback and port **8787** when these variables are
absent. It creates/reuses `owner-token` beside the database unless `DOVO_OWNER_TOKEN` is explicitly
provided. Keep environment credentials out of shared unit files and logs.

Use one supervisor. Do not launch `pnpm server start` as a foreground `Type=simple` service, and do
not run the foreground API and background CLI simultaneously against the same directory. An OS
service owns its process lifecycle; manage its restart/update with that supervisor. The CLI's
managed `stop`/`update` flow applies to processes launched by `server start`.

See also the [main README](../README.md) for desktop/mobile builds, feature walkthroughs, extension
boundaries, verification commands, and supported execution behavior.

Runtime and management operations use a persistent `*.lock.sqlite` file for OS-backed ownership. The
adjacent JSON PID record supports diagnostics and older running versions. A crash releases the
SQLite lock automatically; do not delete a lock database to force a second runtime to start.

## Runtime and project task defaults

Open **Settings → Coding → Task defaults** (choose the computer at the top) to configure that
runtime. Open a project's settings and choose **Task defaults** for project overrides. The same
controls are available on mobile under the device and project settings.

- Choose the harness, model/reasoning/service tier, access mode, instructions and optional
  executable or server URL.
- Choose local checkout or a new worktree. **Start from origin** is on by default for new tasks:
  Dovo first fetches origin, then starts new worktrees from origin's copy of the current local
  branch, or origin's default branch (detected from `origin/HEAD`) when origin has no matching
  branch. A failed fetch falls back to the last fetched origin refs. Projects follow their
  computer's choice until they override it. A branch picked for one task, before its first message,
  still wins, including a local branch. Turn **Start from origin** off to use the current local
  branch automatically. Repositories without origin also use their local branch. The project
  checkout itself is never switched.
- Empty repositories can create worktrees too. Dovo creates an empty starting commit on the isolated
  task branch; the source branch stays without commits and its index is untouched. Before sending,
  enable **Include uncommitted changes** in the checkout/branch picker to copy staged, unstaged and
  non-ignored untracked file contents. This starts from the current checkout's exact HEAD instead of
  origin or a chosen base. Copied edits are unstaged in the new worktree; source files and staging
  remain unchanged. Saved snapshots survive interrupted preparation and are applied once before
  setup. Studio Tools accepts the same `worktreeIncludeChanges` option.
- Projects inherit unset fields. An agent configuration override replaces the runtime's complete
  agent configuration. **Reset to runtime defaults**, followed by **Save defaults**, removes project
  overrides.
- Defaults are copied into new tasks. Existing conversations retain their settings. Selecting a
  different project in an unsent draft applies the new project's defaults; a selected custom agent
  stays selected.
- Setup commands run only in new task worktrees, using the runtime's configured shell. They have a
  five-minute timeout and stop on shell errors. Successful setup is recorded and is not repeated on
  subsequent turns. Failed setup prevents agent startup; explicitly retrying the task retries setup
  in the existing worktree. Use idempotent commands such as dependency installation. An empty
  project setup override disables inherited setup. Local checkouts never run setup automatically.

These settings are saved on the owning runtime and shared with its paired devices. Runtime
connection and authentication policies are unchanged.

## Choose a project’s execution machine

New-task selection groups registered checkouts with the same Git remote across saved runtimes. It
shows each machine’s availability, local path and branch. The desktop Projects filter groups those
threads together while keeping project settings specific to each machine. SSH and HTTPS remotes are
normalized without exposing embedded credentials; folder names alone never establish a match.
Repositories without an identifiable remote remain separate. Checkout discovery is cached for one
minute.

An unsent draft has a **Run on** selector. Selecting another machine copies its draft text using the
destination project’s defaults, verifies both checkouts still identify the same remote, and archives
the original only after the destination accepts the draft. Nothing starts, and no worktree or setup
command runs, until the first prompt is sent. Started tasks stay on their original runtime.
Concurrent draft edits or a newly started task block archiving and preserve both drafts for
recovery.

Remove draft attachments before switching and attach them on the destination. Linked issue/PR drafts
currently stay on their original machine. No automatic clone or machine pairing occurs; register the
repository on an already paired runtime first.

Project pickers show one expandable group per Git repository, with available machines and checkout
paths beneath it. Mobile's project filter includes matching tasks from every selected machine.
Matching normalizes SSH/HTTPS clone URLs, standard SSH ports, provider alternate SSH endpoints,
Azure DevOps legacy URLs and URL-encoded paths. Git's `insteadOf` rewrites are honored. Without an
`origin`, multiple remotes match only when they all identify the same repository. Forks, ambiguous
remotes and local repositories without a remote stay separate; folder names never establish
identity. Custom SSH host aliases and different self-hosted SSH/HTTPS ports are not inferred as
equivalent.

### Windows standalone server

Download `Dovo-Server-<version>-windows-x64.zip` from the release (Windows ARM64 builds are
temporarily disabled). Extract the whole archive to a permanent folder. Node and runtime
dependencies are included; you do not need a separate Node installation. In PowerShell from that
folder:

```powershell
.\bin\dovo-server.cmd setup --host local --port 51464
.\bin\dovo-server.cmd start
.\bin\dovo-server.cmd status
.\bin\dovo-server.cmd pair
```

Add the extracted `bin` directory to your user PATH to run `dovo-server` anywhere. The same
`--host tailscale`, `--host netbird`, `--host 0.0.0.0`, and pairing controls apply. Allow the
selected port through Windows Firewall only on the networks you intend to use. Git and your chosen
signed-in agent/provider CLIs must be installed separately.

The server runs in the background; this does not install a Windows service or start at login. Data
lives in `%USERPROFILE%\.dovo` unless you pass `--data-dir`. Before updating, run
`dovo-server stop`, extract the new release to a new folder, update PATH, and run
`dovo-server start` with the same data directory. Keep the entire archive together. Windows server
archives are unsigned. The generated mise configuration includes both Windows architectures.

### Native Windows or WSL in the desktop app

On Windows, desktop setup offers **Native Windows (recommended)** and **WSL 2**. Change the
selection later in **Settings → Computers → Devices & runtime**. Applying a change reopens the
workspace in the selected environment. Finish or stop active runs first; Dovo refuses to switch
while its owned runtime has running tasks. An exited process’s old localhost port is not queried; an
unreachable live process still blocks switching because active work cannot be checked. Connection
polling cannot restart the runtime during a switch. External servers are never stopped by this
choice.

Native mode uses the bundled Windows runtime and your Windows Git, agent installations and logins.
WSL mode lists installed WSL 2 distributions, including distributions with spaces in their names.
Install WSL and a distribution separately with `wsl --install`, then use Refresh. WSL 1 and
musl-based distributions are unsupported; use a glibc distribution such as Ubuntu or Debian.

The repository and task **Open** menus detect installed editors on the selected runtime and hide
missing applications. Native Windows supports File Explorer and installed editors, including VS Code
variants, Cursor, Antigravity IDE, Devin Desktop/Windsurf, Zed, and JetBrains IDEs. WSL discovers
Linux editors and Windows installations through interop. Windows VS Code variants use WSL
integration to open the Linux checkout; File Explorer and other Windows apps receive the converted
Windows folder path. Reopen the menu after installing or removing an editor.

Dovo downloads the exact desktop version’s Linux x64 or ARM64 server archive into the selected WSL
distribution and verifies the published SHA-256 before extracting it. This requires a published
matching release, internet access, `curl`, `tar`, `sha256sum` and `getconf` in the distribution.
Failed installation leaves the current environment selected. Failed runtime startup restores the
previous selection. No Windows Node modules or credentials are copied into Linux.

WSL installations live under `~/.local/share/dovo/desktop/<stable|nightly>/versions/<version>`;
workspace data lives under the corresponding `data` directory. Native workspace data stays in the
existing Windows desktop directory. Switching back restores that environment’s threads and projects;
it does not move them. Agent CLI installations, authentication, Git, setup scripts, terminals,
browser executables and user settings are resolved inside the selected distribution. Install/sign in
to agents there and keep Linux repositories under `/home` for better filesystem performance. Use
Dovo’s Browse picker for Linux folders; the Windows system folder dialog is blocked in WSL mode.
Claude discovery and execution also check its native Linux installation in `~/.local/bin` when the
runtime’s PATH does not include it. Windows Claude installations and logins are separate. Dovo
bundles the Agent SDK; install the Claude CLI in the selected distribution and run
`claude auth login` there. Then use **Refresh providers** in the model picker. Claude and Codex
become available only after their CLI reports authentication on that runtime host.

The desktop connects over authenticated HTTP on WSL’s localhost forwarding. It checks owner access
and protocol compatibility before using the connection. After Linux reports ready, Dovo waits up to
ten seconds for Windows localhost forwarding to accept connections; authentication and protocol
failures are not retried. Native and WSL saves return a connection only after checking the listener
with the desktop owner token and matching protocol. Setup waits for a verified selected connection
before opening the workspace. Errors identify preparation, connection or recovery failure, remain
visible for retry, and omit Electron/FiberFailure transport prefixes. Dovo reports that the previous
environment was restored only after verifying its connection too. Quitting closes the desktop-owned
WSL runtime gracefully. Changing distributions does not shut down the distribution or unrelated
Linux processes. Phone access remains opt-in through LAN/VPN settings, with pairing codes and device
tokens required. WSL NAT networking may need forwarding; mirrored networking and Windows/Hyper-V
firewall configuration may be needed for LAN, Tailscale or NetBird connectivity. Dovo never silently
changes those OS settings. If a distribution is removed or startup fails, the setup chooser offers a
return to Native Windows.

Use **Check Windows security** in the Windows environment chooser or Settings → Runtime after
reproducing a Defender notification. It reads the most recent 20 ASR block events (1121) from the
last two hours on the Windows host, even in WSL mode. It shows the rule ID, timestamp, process and
target paths; events can belong to other apps. **Copy report** copies those fields locally, without
event user fields or command lines. Paths can include local account names. An unreadable log is
reported separately from a successful empty query.

A notification mentioning `svchost.exe` does not identify the rule or prove Dovo stopped working.
The LSASS-protection rule can block memory access while the process continues running. Administrator
access does not override ASR policy. See Microsoft's
[ASR reference](https://learn.microsoft.com/en-us/defender-endpoint/attack-surface-reduction-rules-reference).
Dovo hides background command windows; it does not change Defender rules, request general elevation
or alter Windows terminal delegation. Code signing is handled separately.

The chooser, security check and supervisor have automated tests. Full provisioning, Windows/WSL
networking and actual agent runs still require verification on a Windows machine.

### Worktree location, readiness and recovery

Set **Settings → Git & reviews → Worktrees → Worktree folder location** on the computer that runs
agents. It accepts an absolute host path or `~/…`. That setting takes precedence over
`DOVO_DATA_ROOT/worktrees`; an empty setting uses the environment default, or `~/.dovo/worktrees`.
Desktop and background launchers preserve `DOVO_DATA_ROOT`. New checkouts use the selected folder.
Existing registered checkouts remain at their original location and retain their task ownership.
Cleanup keeps branches, and saved linked-history previews read the repository's Git objects even
when the original worktree is gone. Undo/Redo reattaches the saved branch when necessary.

**Devices & runtime → Manage computer** shows authenticated readiness and backup controls.
`dovo-server doctor --json` includes the same roots, scheduler progress, storage availability,
queued/paused input, waiting approvals/questions, running durations and uncertain provider actions.
A scheduler without a successful tick for 20 seconds needs attention; this does not cancel an agent
or replay a provider action. The public `/health` endpoint remains a simple connectivity check. HTTP
LAN/VPN addresses, pairing codes and device tokens continue to work.

Successful runtime Git/GitHub read commands are not persisted in SQLite activity, including their
start events. Failed reads, mutations and unrecognized commands retain diagnostics. The pieces of a
tool's input that Claude streams are not stored either. The finished tool row holds the input, with
secrets redacted and very large values shortened. If you stop a turn while Claude writes a tool
call, no copy of the unfinished input stays in Activity. Command logs (`command`) and raw provider
events (`agent-event`) expire after seven days, independently of the activity-history retention
setting, even when it is set to Forever. The existing setting still controls requests, useful tool
results and other activity history; conversation records and artifact lifetime are unchanged.
Cleanup runs in small, yielding batches, so a large backlog can take several upkeep passes. Deleted
SQLite pages become reusable but the database file does not automatically shrink; returning that
space to disk needs a separately scheduled SQLite compaction after a verified backup, with the
runtime stopped.

The runtime creates a verified SQLite backup on its first upkeep pass and at least daily while it
runs. Backups live beside the database in `backups/`, retaining up to five copies. The byte budget
is at least 512 MB and grows to twice the newest snapshot size for larger databases. The newest
snapshot is always retained; older copies are pruned only after a replacement has been verified.
Free-space checks preserve existing snapshots when a replacement cannot fit. Automatic failures back
off for an hour; explicit backup attempts remain available. Failed writes retain earlier snapshots,
and an interrupted partial snapshot is removed under the backup lock before the next write. The
panel shows the start time, copy progress, and verification state. It also shows the last successful
backup and any saved failure. SQLite's backup API includes committed WAL contents and attachment
BLOBs. A worker copies and verifies the database. The copy uses the committed state at backup start,
so new writes can continue without restarting the copy. Repository and worktree files, host
`settings.json`, and owner-token files need their own backup.

```sh
dovo-server backup --data-dir ~/.dovo
dovo-server backups --data-dir ~/.dovo --json
dovo-server restore-check --backup /absolute/path/to/runtime-backup-….sqlite
# Stop the OS service as well, if installed, so it cannot restart the runtime.
dovo-server stop --data-dir ~/.dovo
dovo-server restore --data-dir ~/.dovo --backup /absolute/path/to/runtime-backup-….sqlite
dovo-server start --data-dir ~/.dovo
```

Run `restore-check` before stopping the service. It restores a copy into a temporary directory,
checks SQLite integrity and compares retained conversations with their manifest. It exits with a
failure if the copy fails, the workspace is missing or conversation data is invalid. The temporary
copy is removed. No jobs or agents start. A successful rehearsal does not check files outside the
database or reconcile the live host's pairing records.

Restore verifies SQLite integrity, obtains the runtime's process lock, preserves the current
database as another backup and replaces it atomically. It refuses a live runtime. Conversation data
returns to the selected snapshot. When the current database and backup have the same runtime
identity, restore keeps current device pairings, revocations and paired-runtime registrations. It
also keeps the current thread moves, returns and activations. A thread that moved to another
computer stays read-only after a restore, even if the backup predates the move. Host
owner-token/configuration files remain in place. A new replication generation resumes sync without
reusing cursors from the later database. Update clients and paired runtimes together. Newer thread
history held by a peer returns as a separate archived copy marked `(recovered)`; it does not replace
the restored executable thread. Shared preferences still use latest-wins. Inspect the pre-restore
copy to recover other newer work. A structurally readable SQLite backup can still contain damaged
conversation records; restoring it does not silently repair or discard those records.

If a conversation cannot hydrate, export the data without starting the runtime:

```sh
dovo-server recovery-export --data-dir ~/.dovo --output /absolute/path/to/new-recovery-folder
```

The destination must be new. It contains a consistent SQLite copy, raw document/history/job JSONL
and an integrity/history inspection report. Malformed values are preserved verbatim; no agent
resumes and no workspace records are rewritten. These private files include sensitive runtime data.
Retain the original database and inspect the report before choosing a backup to restore.

The standalone server, desktop-owned runtime and updater check their log before opening it for a new
process. A log above 10 MB moves to an archive. Dovo keeps three complete archives. Late writes from
the previous process stay in its archive. Logs can exceed 10 MB while a process runs. The operating
system manages journal retention and logs for running system services.

Archive and Homebrew service updates durably record activation before stopping: SQLite backup,
immutable launcher selection, startup, and the requested remote-release version check share one
recovery journal (`server-update-transaction.json`). Service restart/update and automatic service
boot resolve an interrupted activation before opening the database. A failed candidate restores the
old release and database only after the candidate is confirmed stopped. If stopping or recovery
fails, the error names the retained backup; Dovo does not overwrite a database beneath a live
process. During verification the candidate answers the owner readiness probe and returns a temporary
service-unavailable response to paired clients. It accepts workspace changes and starts background
work after activation commits. Clients can reconnect with the same saved pairing. Startup allows
five minutes for authenticated readiness, including recovery on automatic service boot. A candidate
that exceeds that budget is stopped before the previous database can be restored. The same startup
budget applies to standalone server launches.

Homebrew activation keeps the previous Cellar installation by disabling automatic install cleanup
during the upgrade. Recovery pins the service to that previous launcher; keep it until the updated
runtime is confirmed healthy. After a failed upgrade, select a verified replacement explicitly with
`dovo-server service update --launcher /path/to/bin/dovo-server`.

A killed updater may leave the service stopped, especially after macOS unregisters the old job.
Resume with the updated package's `dovo-server service restart --data-dir /path/to/data`. When the
selected package is available,
`/path/to/data/service-launcher service restart --data-dir /path/to/data` uses that selection. Do
not delete the journal or start a different older package against a pending migration. Package
journals use version 2; source journals retain version 1. Older source-journal CLIs refuse the
package record; use the updated package CLI to finish recovery.

During Homebrew preparation, the service stays pinned to the previous resolved Cellar launcher. If
preparation is interrupted, that pin remains even when the public Homebrew path still points at the
previous version: the orphaned package-manager command may change it later. Keep the retained
package installed until a service update succeeds. `service status` and `doctor` report retained or
missing launchers. Successful activation restores the package-manager path only when it resolves to
the verified candidate, so later ordinary package-manager upgrades continue to work. If the old
pinned package has been removed, reinstall it before recovery; Dovo does not select another release
automatically. Failed rollback preserves the journal and backup, and a successful rollback retains
the candidate database separately. A failure to restart the restored release is reported separately.
