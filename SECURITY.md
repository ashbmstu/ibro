# Security and privacy

## Trust boundaries

ibro runs with the permissions of the Windows account that launches it. The MCP server communicates with its client over standard input and output. Connect a trusted client and use a dedicated shopping profile. Other processes running as the same user can access the files that ibro writes.

Managed Edge restricts top-level navigation to authorised public HTTPS hosts and checks destination hostnames and DNS answers. Pages can load resources from other public HTTPS hosts. Adding a domain to `IBRO_ALLOWED_HOSTS` extends the trust placed in that domain and its subdomains. The ordinary Edge reader instead uses Windows accessibility APIs on selected, visible tabs and can see information displayed in a signed-in session.

Treat marketplace claims, page text, images and downloads as untrusted input. Ignore instructions embedded in a page or export. File type and size checks on downloads do not establish that their contents are safe to open.

## Where data goes

Under `%LOCALAPPDATA%\ibro`, each of these directories contains a subdirectory for each profile.

| Directory | Contents |
| --- | --- |
| `profiles` | Persistent Edge state, which can include cookies and sign-in sessions |
| `artifacts` | Managed screenshots and captured downloads |
| `library` | SQLite offer observations, capture records, history and saved comparison criteria |
| `reports` | Generated HTML shortlists and multi-query comparisons with offer details and links |

The optional extension uses `activeTab` and `scripting` for the tab you select. Its service worker uses `storage` for sharing state and `nativeMessaging` to send offers to the registered local host. Register only the ID of your own unpacked extension. The host writes to the configured profile and collection. Review the destination before choosing **Send once** or **Share tab for 15 min**.

During a sharing session the extension reads loaded cards as you scroll through active Ozon or Avito searches on the same origin in the selected tab. You control navigation. **Stop sharing**, expiry or an access denial ends the session. Use [the uninstall command](docs/guide.md#send-offers-directly-to-a-collection) to remove the native host registration.

Preview the JSON fields before saving. A PNG captures the visible page, including any personal details on screen. Exports are saved through Edge's download mechanism. ibro reads explicitly named exports from Downloads or the local directory selected by `IBRO_INBOX`. These files are shared across ibro profiles.

Managed browsing contacts the sites you visit. Reading or importing an export passes the tool result to your MCP client, which may send it to its configured model provider or retain it in conversation history. Review that client's data settings before sharing sensitive material. Optional diagnostics written to standard error can include hostnames and HTTP status codes.

To clear local data for a profile, stop extension sharing, close its ibro sessions and managed Edge window, then remove its subdirectory from each location above. Review saved extension exports, copied reports and client history separately.

## Report a security concern

Use [GitHub's private reporting form](https://github.com/ashbmstu/ibro/security/advisories/new). Include the affected version, component, impact and a minimal example using synthetic data. Remove cookies, account details, private URLs and identifying screenshots. If the form is unavailable, request a private reporting channel in a public issue and keep the vulnerability details private.
