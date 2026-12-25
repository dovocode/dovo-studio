# Mobile notifications and the Dovo relay

The notification relay is a separate application in `apps/notification-relay`. It forwards
notifications directly to Apple APNs for iOS and Firebase FCM for Android. It does not run agents,
expose runtime workspaces, require an account, or proxy the app's runtime connection. Pairing and
LAN/VPN HTTP support remain unchanged.

## Managed delivery through Connect

Sign in on the phone under **Computers**, then enable **Settings → Updates & about → Task
notifications**. A switch for each paired computer lets you choose which servers notify this phone.
Servers need the updated runtime, but no account login, account directory link, or per-server relay
environment. Pairing is still required before the phone can register notifications on a computer.

The phone creates a separate delivery grant for each enabled paired computer through Connect. The
runtime keeps only that scoped grant and its existing native push registration in its private
database. It sends to the fixed `https://connect.dovo.studio/v1/push/send` endpoint; no arbitrary
relay URL is accepted from a paired device. A grant cannot read the account directory, pair devices,
or send to a different phone, platform, environment, or computer profile. Grants rotate on
registration refresh. Renewing a grant preserves queued messages and uses the current credential at
delivery time. Only credential hashes are stored by Connect; no account session is shared with a
runtime.

Turning off one computer revokes its grant on Connect even if that computer is offline. Turning off
the main switch or revoking OS permission revokes all this phone session's grants on its next active
sync. Removing a computer also prunes its grant. An unavailable Connect service shows a revocation
error and retries on foreground/reconnect or the periodic active sync. In-flight deliveries already
accepted by Apple/Google cannot be recalled. Signing out or account-session expiry invalidates all
that session's grants. Other phones and enabled computers remain independent.

Connect forwards delivery to the separate private APNs/FCM relay using its backend-only
`DOVO_NOTIFICATION_RELAY_URL` and `DOVO_NOTIFICATION_RELAY_TOKEN`. Deploy the relay as described
below, reachable from Connect (a private container network is sufficient). Configure provider keys
on the relay only. Connect stores native phone tokens in its private SQLite database and transiently
processes notification titles/previews while forwarding; it never stores those message contents. The
relay retains its bounded in-memory retry cache. Include Connect's private database in backups.
Managed registration reports unavailable if the relay connection is not configured; a successful
end-to-end delivery is still required to validate Apple/Google credentials and native signing.

When Connect also joins Dokploy's shared ingress network, give its private relay a unique network
alias, such as `dovo-studio-connect-push-relay`, and set `DOVO_NOTIFICATION_RELAY_URL` to
`http://dovo-studio-connect-push-relay:8080`. Configure that alias on the relay's private network in
the persisted Compose definition, with both services attached to that network. Avoid the generic
hostname `relay`: Docker can resolve it to an unrelated service on another attached network, even
when the intended relay is healthy. Keep the relay detached from the shared ingress network. Verify
`/health` from inside the Connect container using that exact hostname; checking the relay's
localhost health alone does not verify Connect's delivery route.

Without sign-in, the existing standalone relay flow below continues to work. Per-computer switches
also control standalone registrations, but an offline standalone computer can unregister only after
reconnecting.

## Deploy with Docker

From the repository root:

```sh
cp apps/notification-relay/.env.example apps/notification-relay/.env
mkdir -p apps/notification-relay/secrets
openssl rand -hex 32
```

Put the generated value in `DOVO_RELAY_TOKEN` in the `.env` file. Keep that file and the provider
keys private. For iOS, mount your Apple APNs `.p8` key as `secrets/apns.p8` and set its key ID and
Apple team ID. The relay supports both sandbox and production device tokens. For Android, mount a
Firebase service-account JSON as `secrets/firebase.json`, set
`DOVO_FIREBASE_CREDENTIALS=/run/secrets/firebase.json`, and set `DOVO_FCM_PROJECT_ID`. The service
account needs permission to send FCM messages in the application's Firebase project. Leave
`DOVO_FIREBASE_CREDENTIALS` empty for an iOS-only relay; leave the Apple IDs empty for an
Android-only relay.

Apple environment-scoped keys need separate credentials for development installs (sandbox) and
TestFlight/App Store apps (production). Set `DOVO_APNS_SANDBOX_KEY_PATH` and
`DOVO_APNS_SANDBOX_KEY_ID`, plus `DOVO_APNS_PRODUCTION_KEY_PATH` and `DOVO_APNS_PRODUCTION_KEY_ID`,
on the relay. Both use `DOVO_APNS_TEAM_ID`; paths refer to the mounted files inside the container,
for example `/run/secrets/apns-sandbox.p8`. An existing key that supports both environments can
continue using `DOVO_APNS_KEY_PATH` and `DOVO_APNS_KEY_ID` as the fallback. Each
environment-specific key must have both its path and ID configured. A production-only key cannot
send to development tokens: Apple returns `BadEnvironmentKeyInToken`, even when the token and push
entitlement are valid.

```sh
docker compose --env-file apps/notification-relay/.env \
  -f apps/notification-relay/compose.yaml up --build -d
curl http://localhost:8080/health
```

The container runs as an unprivileged user with a read-only filesystem. Ensure its user can read the
mounted provider keys. The default UID/GID is 1000; set `DOVO_RELAY_UID` and `DOVO_RELAY_GID` in the
relay `.env` to the host account’s `id -u` and `id -g` when using owner-only key files on a
different host UID. `/health` reports which providers have configuration. It does not verify the
provider keys; an actual delivery is needed to verify them. Deploy behind your existing ingress when
exposing it publicly. The relay accepts only authenticated `POST /v1/notifications` requests. It
bounds requests, limits concurrent deliveries, and coalesces matching retries. It never logs tokens,
message previews, or provider response bodies. Apple and Google credentials stay on the relay.

### Keep delivery receipts across relay restarts

Set `DOVO_RELAY_RECEIPT_PATH` to a writable SQLite file on a persistent local volume to retain
delivery decisions across restarts. The relay stores a digest of each notification, its expiry and
delivery flags for one hour. Concurrent retries in the same process share a request. A retry of a
confirmed delivery returns the saved result. If the relay stops or a provider throws before
confirming delivery, an identical retry receives HTTP 409 until expiry. This can delay a
notification that was never delivered. The relay cannot determine the provider's outcome from a lost
reply. Leave the variable unset for in-memory behavior.

## Connect a Dovo runtime

Configure each desktop/server host with:

```sh
export DOVO_NOTIFICATION_RELAY_URL=http://your-relay-host:8080
export DOVO_NOTIFICATION_RELAY_TOKEN=YOUR_SHARED_RELAY_TOKEN
```

Restart the runtime with these variables. For a managed service, its profile's
`runtime-environment.json` accepts these two settings and stores them with owner-only permissions.
Service installation/start preserves the exported variables in that file. The desktop background
service uses the same environment file. Merge the two keys into an existing file rather than
replacing other credentials. Provider keys are not needed on the runtime. HTTP remains supported for
private LAN/VPN deployments; HTTPS is optional.

The runtime registers push tokens only for authenticated paired devices. Tokens and delivery records
stay in its private database and are excluded from workspace snapshots and activity logs. Revoking a
paired device stops future delivery. Delivery records survive runtime restarts and retry temporary
relay failures with bounded backoff for up to one hour. Backoff applies to each device: while one
phone's notification waits for its retry, that phone's other notifications wait too, and other
devices still receive theirs. Invalid device tokens are removed and the phone registers a
replacement on its next connection. Each pending request carries its own identity. Pending input
notifications are discarded if the exact request has already been answered or replaced.
Notifications for archived threads and superseded runs are also discarded before delivery. An
unreadable queued notification is held until expiry while other notifications continue, including
notifications for the same device. The device's status shows the problem. The runtime rebuilds
unreadable notification state from the current task and any saved completion. Notification delivery
is best effort: provider outages, OS settings, and relay restarts can affect timing. The relay's
retry cache is in memory; runtime records are durable.

Each delivery pass sends to up to four devices at once. Individual devices keep their own
notification order and retry delay. A relay request pending for one device no longer holds back
other devices in the same batch when capacity is available.

## Build and enable the mobile app

### Answer questions from a notification

With current mobile, runtime and relay builds, a single ordinary text question offers **Reply**
inside the notification. A question with up to three short choices offers direct answer buttons.
Expand the notification to see the complete question and options. On iOS the buttons say **Option
1**, **Option 2**, and **Option 3**, matching the numbered notification text; Android uses the
option labels. Tap the notification or **Open question** for the complete form, including custom
answers. Multiple fields, multiple selections, sensitive fields and longer questions always open the
form.

Native handlers submit replies while the app is backgrounded or cold-started. They use the phone's
saved pairing credential directly against the owning runtime. The phone must be able to reach that
runtime over its configured LAN/VPN address; the notification relay does not proxy answers. HTTP
remains supported. Pairing tokens never appear in notification payloads or go to the relay.

A confirmed answer dismisses the notification. If delivery fails or cannot be confirmed, an **Answer
needs attention** notification opens the exact question. Unconfirmed answers are encrypted on the
phone for up to 24 hours (at most 20 drafts) and restored in the form for review. Answers are never
automatically retried. Already answered or cancelled questions cannot receive a second, conflicting
answer. Turning off notifications for a computer also removes its native background answer
credential on the next active sync. Android force-stop, disabled notifications and OS delivery
limits can prevent notifications from arriving; they do not bypass the in-app form.

The feature requires a native rebuild. Older clients register without the action capability and
continue opening the exact question in the app. Update the relay along with the runtime to enable
iOS categories and Android's high-priority data delivery; Android background question notifications
are constructed natively so their buttons work without a running React session.

### Platform setup

Use a new native app build; a JavaScript reload cannot add native notification support. Enable Push
Notifications for `com.dovo.studio` in your Apple app identifier and signing profile. Local
development builds use sandbox tokens; set `DOVO_APNS_ENVIRONMENT=production` when building for App
Store/TestFlight distribution. The OS entitlement must match that environment.
`DOVO_PUSH_NOTIFICATIONS=0` retains the local-only iOS build option when push signing capabilities
are unavailable.

For Android, supply your application's Firebase `google-services.json` when building:

```sh
export DOVO_GOOGLE_SERVICES_FILE=/private/path/google-services.json
pnpm --filter @dovo/mobile android
```

Both platforms use native device push tokens, not Expo's hosted push relay. In the mobile app, open
**Settings → Updates & about → Push notifications** and enable Task notifications. The app requests
system permission and registers with its connected computers. It sends completion, failure, and
input-request notifications with a task title and short preview. Shortening a title, project name,
or preview keeps each Unicode code point intact. Tapping a notification opens the originating thread
and computer, including from cold launch. Question notifications include an **Answer question**
action that opens the full form for that exact request, including all choices and fields, alongside
its thread, computer, and project. An answered request is shown as no longer pending instead of
silently opening another question. A question from a delegated child thread on another computer
opens on the computer that owns it when the phone is paired with that computer; otherwise it opens
the directly paired child thread. Permission is opt-in; input requests show foreground banners and
sound, while other task events remain quiet in the foreground. Turning the setting off unregisters
it from reachable runtimes; disconnected runtimes can only unregister when they reconnect. Until
then, Dovo shows no banner, sound or Notification Center entry for their pushes while it is open,
and the same applies to a computer whose notifications are off. The operating system still shows
such pushes while Dovo is in the background. In-app input notices follow their own setting. Changes
during registration are applied after the in-flight request finishes. Revoking system notification
permission unregisters reachable runtimes on the next foreground sync; restoring permission
registers them again if Task notifications remain enabled. Revoking the device on the runtime also
stops delivery.

The runtime sends a delegated child thread's request as a notification for the parent thread. While
Dovo is open and that request's form shows on screen, Dovo shows no banner, sound or in-app notice
for it. An open thread is not enough. If the thread shows a different request, or another pane or a
sheet covers the form, Dovo shows the in-app notice. The notice stays until the form itself shows on
screen. Tapping the notice or the system notification opens that exact question or permission
request. If the request has closed, the thread shows its recorded decision, including a child's
request opened from its parent, or says that it ended with no decision. **Return to** then opens the
thread you left, with the same question or permission request and parent thread. This applies in the
parent thread, in the child thread on the same computer and in the child thread on its own computer
when the phone can see the parent. The notification stays in Notification Center, and background
delivery does not change. A notification tap during cold launch keeps its thread open, even when
**Open on launch** names another tab.

Push-capable iOS builds enable Live Activity push tokens and frequent updates by default. Set
`DOVO_LIVE_ACTIVITY_PUSH=0` to opt out, or `DOVO_PUSH_NOTIFICATIONS=0` for a local-only build. Live
Activities use a separate **Show task Live Activities** switch. They start while Dovo is open, then
the runtime updates and ends them through the same relay while the phone app is suspended. Progress
changes update the Lock Screen and Dynamic Island without notification banners. Ordinary
notifications are limited to input requests, task failures and completed turns; PR-check results and
cancellations do not send banners.

Local and runtime Live Activity progress updates at most once every 30 seconds. Each update uses the
latest state. Status changes and end events bypass that interval. Unchanged content refreshes every
three minutes. Direct APNs and updated relays use priority `5` for ordinary progress and priority
`10` for input requests and end events. Alert notifications retain priority `10`. Update the relay
to apply the priority change to managed delivery. Older relays still receive fewer progress updates
from updated runtimes. These limits do not establish measured battery savings.

Signed-in phones create a separate Connect grant for each activity at `/v1/push/activities`. Only
that activity's runtime profile, ActivityKit token, task turn and Apple environment can use the
grant at `/v1/push/activities/send`. Grants cannot send alert notifications or start new activities.
They expire within eight hours, survive host restarts and are revoked when an activity ends, is
dismissed, or is disabled on the next foreground sync, even if its computer is offline. Signing out
or account session expiry also revokes them. Ordinary notification switches and permission are
independent.

Standalone runtimes use `DOVO_NOTIFICATION_RELAY_URL` and `DOVO_NOTIFICATION_RELAY_TOKEN` for both
alerts and activity updates. Existing direct host APNs configuration remains supported. Without
Connect or a configured host delivery path, foreground updates still work. Push-to-start is not
enabled: tasks started while the phone app stays closed appear after opening Dovo.
