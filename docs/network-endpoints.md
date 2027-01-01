# Outbound Network Endpoints Inventory (Zero Phone-Home Guarantee)

Dovo Studio ships **zero analytics, zero telemetry, zero crash-reporting phone-home, and zero
mandatory account servers**. At idle startup, Dovo Studio sends **0 non-loopback bytes** (verified
dynamically by `scripts/benchmarks/desktop/byte-ledger.mjs`).

Every non-loopback hostname referenced in shipped source code is audited automatically by
`scripts/security/privacy-endpoints.test.mjs`. Adding a new outbound host requires documenting its
purpose and trigger below.

## Documented Hosts

### User-Initiated Integrations & Forges

- `api.github.com` — GitHub PR/issue/release operations and opt-in release update checks
- `github.com` — GitHub OAuth, repository links, and release downloads
- `raw.githubusercontent.com` — Opt-in runtime release manifests
- `gitlab.com` — User-configured GitLab forge integration
- `bitbucket.org` — User-configured Bitbucket forge integration
- `api.bitbucket.org` — User-configured Bitbucket API integration
- `codeberg.org` — User-configured Codeberg forge integration
- `dev.azure.com` — User-configured Azure DevOps forge integration
- `api.linear.app` — User-configured Linear issue tracker integration
- `linear.app` — User-configured Linear issue link target
- `gmail.googleapis.com` — User-configured Gmail bot integration
- `slack.com` — User-configured Slack bot connector
- `api.telegram.org` — User-configured Telegram bot connector
- `open.feishu.cn` — User-configured Feishu bot connector
- `open.larksuite.com` — User-configured Lark bot connector
- `team.atlassian.net` — Jira URL format example/template for user-configured Jira hosts
- `catalog.atlassian.net` — Mobile catalog preview mock Jira URL

### User-Configured AI Providers, Agent CLIs & Registries

- `api.openai.com` — User-configured OpenAI API / account integration
- `api.anthropic.com` — User-configured Anthropic API / Claude usage integration
- `chatgpt.com` — User-configured ChatGPT usage/account link
- `developers.openai.com` — Setup/diagnostics docs link for OpenAI/Codex CLI
- `opencode.ai` — Setup/diagnostics docs link for OpenCode CLI
- `hermes-agent.nousresearch.com` — Setup/diagnostics docs link for Hermes CLI
- `docs.x.ai` — Setup/diagnostics docs link for xAI CLI
- `meta-models.github.io` — Setup/diagnostics docs link for model catalog
- `cursor.com` — Setup/diagnostics docs link for Cursor CLI
- `code.claude.com` — Setup/diagnostics docs link for Claude Code CLI
- `cdn.agentclientprotocol.com` — User-initiated ACP agent installation registry
- `agentclientprotocol.com` — ACP protocol reference link
- `agent-plugins.org` — User-initiated ACP plugin reference link
- `registry.modelcontextprotocol.io` — User-initiated MCP server registry search
- `registry.npmjs.org` — User-initiated npm package / CLI version lookup
- `pypi.org` — User-initiated Python MCP package metadata lookup
- `docker.io` — User-initiated Docker MCP image reference
- `skills.sh` — User-initiated agent skills catalog
- `glama.ai` — User-initiated MCP catalog source
- `registry.smithery.ai` — User-initiated Smithery MCP catalog source
- `smithery.ai` — User-initiated Smithery MCP catalog link
- `play.google.com` — User-initiated Android app update link

### User-Initiated MCP Presets & Tool Setup Docs

- `api.githubcopilot.com` — Opt-in GitHub Copilot MCP preset endpoint
- `mcp.atlassian.com` — Opt-in Atlassian MCP preset endpoint
- `mcp.linear.app` — Opt-in Linear MCP preset endpoint
- `mcp.notion.com` — Opt-in Notion MCP preset endpoint
- `console.cloud.google.com` — Setup help link for user-configured Google integrations
- `developers.google.com` — Setup help link for user-configured Google integrations
- `dl.google.com` — Chrome/Chromium helper link in setup instructions
- `cua.ai` — Documentation link for desktop automation helpers

### User-Chosen Browser Search Engines & Optional Browser Features

- `duckduckgo.com` — User-selectable search engine
- `kagi.com` — User-selectable search engine
- `www.google.com` — User-selectable search engine
- `www.bing.com`: User-triggered browser search bang (`!b`)
- `search.brave.com`: User-triggered browser search bang (`!brave`)
- `www.startpage.com`: User-triggered browser search bang (`!sp`)
- `images.google.com`: User-triggered browser search bang (`!gi`)
- `news.google.com`: User-triggered browser search bang (`!gn`)
- `scholar.google.com`: User-triggered browser search bang (`!gs`)
- `developer.mozilla.org`: User-triggered browser search bang (`!mdn`)
- `www.npmjs.com`: User-triggered browser search bang (`!npm`)
- `stackoverflow.com`: User-triggered browser search bang (`!so`)
- `crates.io`: User-triggered browser search bang (`!crates`)
- `docs.rs`: User-triggered browser search bang (`!docsrs`)
- `pkg.go.dev`: User-triggered browser search bang (`!go`)
- `caniuse.com`: User-triggered browser search bang (`!caniuse`)
- `devdocs.io`: User-triggered browser search bang (`!devdocs`)
- `hub.docker.com`: User-triggered browser search bang (`!docker`)
- `formulae.brew.sh`: User-triggered browser search bang (`!brew`)
- `search.nixos.org`: User-triggered browser search bang (`!nix`)
- `wiki.archlinux.org`: User-triggered browser search bang (`!arch`)
- `man7.org`: User-triggered browser search bang (`!man`)
- `datatracker.ietf.org`: User-triggered browser search bang (`!rfc`)
- `en.wikipedia.org`: User-triggered browser search bang (`!w`)
- `en.wiktionary.org`: User-triggered browser search bang (`!wt`)
- `www.wolframalpha.com`: User-triggered browser search bang (`!wa`)
- `translate.google.com`: User-triggered browser search bang (`!tr`)
- `www.deepl.com`: User-triggered browser search bang (`!deepl`)
- `web.archive.org`: User-triggered browser search bang (`!wayback`)
- `www.dictionary.com`: User-triggered browser search bang (`!dict`)
- `arxiv.org`: User-triggered browser search bang (`!arxiv`)
- `www.youtube.com`: User-triggered browser search bang (`!yt`)
- `www.imdb.com`: User-triggered browser search bang (`!imdb`)
- `open.spotify.com`: User-triggered browser search bang (`!spotify`)
- `www.twitch.tv`: User-triggered browser search bang (`!twitch`)
- `www.openstreetmap.org`: User-triggered browser search bang (`!osm`)
- `www.reddit.com`: User-triggered browser search bang (`!r`)
- `hn.algolia.com`: User-triggered browser search bang (`!hn`)
- `news.ycombinator.com`: User-triggered browser search bang (`!hnnew`)
- `x.com`: User-triggered browser search bang (`!x`)
- `bsky.app`: User-triggered browser search bang (`!bsky`)
- `www.linkedin.com`: User-triggered browser search bang (`!li`)
- `www.perplexity.ai`: User-triggered browser search bang (`!pplx`)
- `claude.ai`: User-triggered browser search bang (`!claude`)
- `www.amazon.com`: User-triggered browser search bang (`!a`)
- `www.ebay.com`: User-triggered browser search bang (`!ebay`)
- `chromewebstore.google.com` — User-initiated Chrome Web Store extension installation
- `clients2.google.com` — User-initiated Chrome Web Store CRX download/update check
- `open-vsx.org` — User-initiated theme catalog browsing
- `huggingface.co` — User-initiated local dictation model download
- `api.frankfurter.dev` — User-triggered launcher currency conversion query

### Optional Peer Relay (Disabled by Default; Direct LAN/VPN HTTP Always Supported)

- `connect.dovo.studio` — Opt-in peer relay URL when the user explicitly enables relay connectivity

### Static Attribution, Theme Credits, XML/Schema Namespace URIs & Placeholders (Never Contacted at Runtime)

- `www.w3.org` — SVG / XML namespace URI (`http://www.w3.org/2000/svg`)
- `www.apple.com` — macOS LaunchAgent plist DTD URI
  (`http://www.apple.com/DTDs/PropertyList-1.0.dtd`)
- `schemas.openxmlformats.org` — Office Open XML schema namespace URI for document preview parsing
- `purl.oclc.org` — EPUB OPF/container XML namespace URI for document preview parsing
- `json-schema.org` — JSON Schema `$schema` URI
- `catppuccin.com` — Built-in theme attribution URL
- `claude.com` — Built-in theme attribution URL
- `dovocode.com` — Built-in theme attribution URL
- `dovo.dev` — A2UI schema namespace URI
- `draculatheme.com` — Built-in theme attribution URL
- `learn.chatgpt.com` — Built-in theme attribution URL
- `primer-docs-preview.github.com` — Built-in theme attribution URL
- `rosepinetheme.com` — Built-in theme attribution URL
- `www.nordtheme.com` — Built-in theme attribution URL
- `dovo-local-file.invalid` — Synthetic RFC 2606 `.invalid` placeholder for local file links
- `dovo-navigation.invalid` — Synthetic RFC 2606 `.invalid` placeholder for internal navigation
- `effect.invalid` — Synthetic RFC 2606 `.invalid` placeholder for schema validation
- `repository.invalid` — Synthetic RFC 2606 `.invalid` placeholder for repo markdown links
- `proxy.internal` — Settings placeholder example for HTTP proxy input
