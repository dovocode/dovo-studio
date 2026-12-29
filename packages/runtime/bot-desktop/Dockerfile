# Private Ubuntu XFCE computer for one Bot. Everything runs as the unprivileged user `bot`, and
# only /home/bot is meant to outlive a container.
FROM ubuntu:26.04@sha256:a8417def3fc37c2d8cf513fe69ef871d415a45a27847779fae461c5047710edd AS downloads

ARG TARGETARCH
# Keep these three in step with scripts/packaging/cua-driver-manifest.json. smoke.mjs checks them.
ARG CUA_DRIVER_VERSION=0.87.0
ARG CUA_DRIVER_SHA256_AMD64=cfa4e0088dd8d75933021a1335cbec99a426407a6001dcbfb1a716ba798eab64
ARG CUA_DRIVER_SHA256_ARM64=dd5edb532a7ce8b3697eb6ae3f4f3ef4cb17d09e2d13910e73fe57e2cb2ac409
# Google's Linux package signing key, from https://www.google.com/linuxrepositories/
ARG GOOGLE_SIGNER_FINGERPRINT=EB4C1BFD4F042F6DDDCCEC917721F63BD38B4796

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
 && rm -rf /var/lib/apt/lists/*

RUN set -eu; \
    arch="${TARGETARCH:-$(dpkg --print-architecture)}"; \
    case "$arch" in \
      amd64) cua_arch=x86_64; cua_sum="$CUA_DRIVER_SHA256_AMD64" ;; \
      arm64) cua_arch=arm64; cua_sum="$CUA_DRIVER_SHA256_ARM64" ;; \
      *) echo "Unsupported architecture: $arch" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/cua.tar.gz \
      "https://github.com/trycua/cua/releases/download/cua-driver-rs-v${CUA_DRIVER_VERSION}/cua-driver-rs-${CUA_DRIVER_VERSION}-linux-${cua_arch}-cli.tar.gz"; \
    echo "${cua_sum}  /tmp/cua.tar.gz" | sha256sum -c -; \
    mkdir /cua; \
    tar -xzf /tmp/cua.tar.gz -C /cua --no-same-owner cua-driver LICENSE THIRD_PARTY_NOTICES.md

# Exporting by full fingerprint drops any other key the download might contain.
RUN set -eu; \
    curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --batch --import; \
    gpg --batch --export "$GOOGLE_SIGNER_FINGERPRINT" > /google-chrome.gpg; \
    test -s /google-chrome.gpg

FROM ubuntu:26.04@sha256:a8417def3fc37c2d8cf513fe69ef871d415a45a27847779fae461c5047710edd

COPY --from=downloads /google-chrome.gpg /usr/share/keyrings/google-chrome.gpg

# libxkbcommon0, libx11-6 and libxi6 are the driver's own libraries, and its doctor command uses
# gdbus from libglib2.0-bin. Google's repository only serves the current Chrome, so a rebuild
# without cache is how Chrome gets security updates.
RUN set -eu; \
    export DEBIAN_FRONTEND=noninteractive; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates; \
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" \
      > /etc/apt/sources.list.d/google-chrome.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
      xvfb xclip x11-utils dbus at-spi2-core \
      libxkbcommon0 libx11-6 libxi6 libglib2.0-bin libgl1-mesa-dri \
      xfce4-session xfwm4 xfce4-panel xfdesktop4 xfce4-settings xfce4-appfinder \
      libxfce4ui-utils thunar xfce4-terminal mousepad \
      greybird-gtk-theme elementary-xfce-icon-theme \
      fonts-liberation fonts-noto-core fonts-noto-color-emoji \
      dconf-gsettings-backend xdg-utils procps less tzdata \
      google-chrome-stable; \
    rm -f /etc/apt/sources.list.d/google-chrome.list; \
    apt-get install -y --no-install-recommends \
      git git-lfs curl jq ripgrep fd-find fzf file tmux shellcheck \
      python3 sqlite3 zip unzip poppler-utils; \
    ln -s /usr/bin/fdfind /usr/local/bin/fd; \
    rm -rf /var/lib/apt/lists/*

COPY --from=downloads /cua/cua-driver /usr/local/bin/
COPY --from=downloads /cua/LICENSE /cua/THIRD_PARTY_NOTICES.md /usr/share/doc/cua-driver/
# The runtime writes this build context from file contents alone, so every mode is set here.
COPY --chmod=0755 bin/ /usr/local/bin/
COPY xdg/ /etc/xdg/
# Menu entries, xdg-open and cua-driver all end up at this path, so the wrapper has to live there.
RUN mv /opt/google/chrome/google-chrome /opt/google/chrome/google-chrome.original
COPY --chmod=0755 google-chrome /opt/google/chrome/google-chrome
# This computer has no keyring, so Chrome could only save passwords with a key anyone can look up.
COPY chrome-policy.json /etc/opt/chrome/policies/managed/bot-desktop.json

# The uid avoids 1000, which is usually a real person's account on the Docker host. The link supplies
# XFCE's default wallpaper, which points to a Xubuntu file that is not installed here.
RUN set -eu; \
    userdel -r ubuntu 2>/dev/null || true; \
    useradd --create-home --uid 10001 --shell /bin/bash bot; \
    install -d -m 0700 -o bot -g bot /run/bot; \
    install -d -m 1777 /tmp/.X11-unix /tmp/.ICE-unix; \
    chmod -R u=rwX,go=rX /etc/xdg /etc/opt/chrome; \
    ln -s ../../backgrounds/xfce/xfce-leaves.svg /usr/share/xfce4/backdrops/xubuntu-wallpaper.png

COPY dovo-app-center.desktop /usr/local/share/
ARG APP_CENTER
RUN if [ "$APP_CENTER" = 1 ]; then \
      apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        appstream python3-gi gir1.2-appstream-1.0 gir1.2-gtk-3.0 \
      && apt-get update && dovo-app-center --build-catalog \
      && install -Dm644 /usr/local/share/dovo-app-center.desktop /usr/local/share/applications/dovo-app-center.desktop \
      && rm -rf /var/lib/apt/lists/*; \
    fi

# Install only presets and the selected Ubuntu catalog packages in a separate image layer.
ARG BOT_PACKAGES
RUN if [ -n "$BOT_PACKAGES" ]; then \
      apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends $BOT_PACKAGES \
      && rm -rf /var/lib/apt/lists/*; \
    fi

# `docker exec` gets these too, so a command run there joins the desktop session.
ENV LANG=C.UTF-8 \
    DISPLAY=:99 \
    XDG_RUNTIME_DIR=/run/bot \
    DBUS_SESSION_BUS_ADDRESS=unix:path=/run/bot/bus \
    XDG_SESSION_TYPE=x11 \
    XDG_CURRENT_DESKTOP=XFCE \
    XDG_MENU_PREFIX=xfce- \
    XDG_CONFIG_DIRS=/etc/xdg \
    XDG_DATA_DIRS=/usr/local/share:/usr/share \
    CUA_DRIVER_RS_ENABLE_WAYLAND=0 \
    CUA_TELEMETRY=0 \
    DO_NOT_TRACK=1

USER bot
WORKDIR /home/bot
ENTRYPOINT ["/usr/local/bin/start-desktop"]
