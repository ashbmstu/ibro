# Using ibro

[Quick start](../README.md#quick-start) · [Market coverage](../README.md#marketplace-coverage) · [Edge extension](#share-a-tab-with-the-optional-edge-extension) · [MCP](#connect-an-mcp-client) · [Troubleshooting](#storage-access-and-troubleshooting)

Run `.\ibro.cmd --help` in the checkout for CLI usage. Use the same `--profile` for each command that needs to see the same collection.

## Gather real offers

| Where the page is | What to use | How it works |
| --- | --- | --- |
| Already selected in ordinary Edge | `open_search` or `open_card` | Reads the visible window's accessibility tree. You control the tab, scrolling and filters. |
| In a dedicated ibro profile | `search`, `product` or `compare` | Starts Edge on demand and navigates to the requested pages. |
| A tab you want to share explicitly | Optional Edge extension | Preview the page, then save a JSON snapshot or screenshot to import. |

### Read an existing tab

Select the search in a visible, non-minimised Edge window and copy its URL. For an Ozon product, use the numeric SKU at the end of its path. For an Avito advert, include the market and listing number. Replace the sample values with the ones from your tab.

```powershell
.\ibro.cmd open_search "https://www.avito.ru/moskva?q=raspberry+pi" 10
.\ibro.cmd open_card 123456789
.\ibro.cmd open_card avito 123456789
```

Search matching uses the host, path and decoded query. Filters and tracking parameters do not distinguish tabs. Leave just one matching tab selected across your windows.

### Start a managed search

Market IDs are `ozon`, `wb`, `aliexpress`, `yandex`, `dns`, `citilink` and `avito`. Availability depends on the storefront. A one-off command returns JSON and closes its managed browser.

```powershell
.\ibro.cmd --profile shopping search wb "Raspberry Pi 4B" 5
```

### Keep offers across pages

Start `.\ibro.cmd --profile shopping session` and paste requests one line at a time. Wait for each reply. Add `collection` to a reader to save its results and check `data.capture` for skipped observations or errors. For an ordinary Edge search, scroll or change page yourself and supply the current URL on the next capture.

```jsonl
{"action":"open_search","url":"https://www.avito.ru/moskva?q=raspberry+pi","collection":"Boards","limit":20}
{"action":"save_search","name":"Pi 4","collection":"Boards","criteria":{"query":"Raspberry Pi 4B","minRamGb":4,"currency":"RUB","maxPrice":10000}}
{"action":"monitor","name":"Pi 4","brief":true}
{"action":"quit"}
```

`monitor` compares the observations already in the profile. Supply a previous response's UTC `checkedAt` as `since` to see subsequent changes. A brief response contains up to five offers and five changes. Check `truncated` and use `history` for more detail. For an ongoing local view, run `.\ibro.cmd --profile shopping watch "Pi 4" 60` and use Ctrl+C to stop. Fresh prices require another capture.

### Compare supplied Amazon and eBay offers

Start `.\ibro.cmd --profile practice session` in PowerShell. Paste each line separately. The following offers are fictional. The comparison runs locally and does not open their links.

```jsonl
{"action":"collect","collection":"USB storage","items":[{"market":"amazon","url":"https://www.amazon.com/dp/B0IBRODEMO","title":"USB SSD 1 TB","price":80,"deliveryCost":7,"currency":"USD"},{"market":"ebay","url":"https://www.ebay.com/itm/000000000000","title":"USB SSD 1 TB","price":85,"deliveryCost":0,"currency":"USD"}]}
{"action":"shortlist","collection":"USB storage","criteria":{"currency":"USD"},"report":true}
{"action":"quit"}
```

Look for 85 USD followed by 87 USD in `data.items`. The HTML file path is in `data.report`. When entering real offers, use the product page's full HTTPS address. Include a stable `sku`, `variant` and `seller` where known. Query strings and fragments are removed from stored URLs. Recognised selection parameters may appear as variant labels. For supplied offers on additional marketplaces, `selectionKey` keeps distinct options separate even when the label is the same. Omit unknown charges and check warnings. Zero means the charge is known to be zero. Compare each currency separately.

## Share a tab with the optional Edge extension

1. Open `edge://extensions` in ordinary Edge, enable **Developer mode**, choose **Load unpacked** and select this checkout's `extension` directory.
2. On the HTTPS tab you want to share, choose **Extensions → ibro** and review the preview. On generic pages, select a passage first to share just that text, or use **Include visible page text** when nothing is selected.
3. Choose **Share selected page** for JSON or **Save visible tab as PNG** for a screenshot. If Edge prompts you, choose **Save** and wait for the download to finish.
4. Run `.\ibro.cmd shares` and copy the exact filename. To import marketplace offers into the Boards collection, replace the sample filename below.

```powershell
.\ibro.cmd --profile shopping shared ibro-share-1780000000000.json Boards
```

Omit the collection to inspect the snapshot. An MCP client can also read a shared PNG as an image. Exports are read from Downloads, or from the local folder specified by `IBRO_INBOX`. Review text, images and URLs for private details before passing them to an agent.

## Connect an MCP client

Configure the server to use stdio and the same profile as your CLI captures. Replace the sample paths with absolute paths on your computer.

For the **Windows x64 ZIP**, use the included runtime. For example, if the archive was extracted into `C:\Tools\ibro`, use

```json
{
  "mcpServers": {
    "ibro": {
      "command": "C:/Tools/ibro/node.exe",
      "args": ["C:/Tools/ibro/src/mcp.mjs", "--profile", "shopping"]
    }
  }
}
```

For a **source checkout** with Node.js on PATH, use

```json
{
  "mcpServers": {
    "ibro": {
      "command": "node",
      "args": ["C:/path/to/ibro/src/mcp.mjs", "--profile", "shopping"]
    }
  }
}
```

<details>
<summary>All 17 MCP tools and their arguments</summary>

The session action is the tool name without `ibro_`. Square brackets mark optional arguments. The five browser readers marked † also accept `collection`.

| Tool | Arguments | Result |
| --- | --- | --- |
| `ibro_open` | `url` | Opens an authorised HTTPS page in managed Edge |
| `ibro_search` † | `market`, `query`, [`limit` 1–20] | Search results from managed Edge |
| `ibro_product` † | `url` | Product details from managed Edge |
| `ibro_compare` † | `urls` (2–5) | Product details in input order. Check each item for errors |
| `ibro_open_search` † | `url`, [`limit` 1–40] | Selected search results from ordinary Edge |
| `ibro_open_card` † | `sku` (string), [`market`] | Selected Ozon product (default) or Avito advert |
| `ibro_screenshot` | None | Saves an image of the managed tab locally |
| `ibro_downloads` | None | Lists files captured by the managed profile |
| `ibro_read` | None | Reads the current managed tab after human handover |
| `ibro_shares` | None | Lists recent extension export filenames |
| `ibro_shared` | `file`, [`collection`] | Reads an export or imports its offers |
| `ibro_collect` | `collection`, `items` (1–100) | Stores supplied marketplace observations |
| `ibro_collections` | None | Lists collections and saved comparisons |
| `ibro_shortlist` | `collection`, [`criteria`], [`report`] | Ranked offers and optional HTML report |
| `ibro_history` | `collection`, [`url`], [`limit` 1–100] | Recent observations, newest first |
| `ibro_save_search` | `name`, `collection`, `criteria` | Saves or replaces a named comparison |
| `ibro_monitor` | `name`, [`since`], [`report`], [`brief`] | Re-runs a saved comparison on local observations |

CLI and session replies use `{"ok":true,"data":...}` or `{"ok":false,"error":{"code":"...","message":"..."}}`. MCP returns that JSON in `content[0].text` for text results and sets `isError` on failure.

</details>

## Interpreting results

Each row in the HTML report links the listing title to the offer. **Known total** includes the listed price, delivery and extra charges where available. Check warnings for missing costs. Expand **Details** for the capture time, fees, condition, variant and any bundle credit. On narrow screens the three amounts sit together below the title.

- Check the selected variant, condition, seller, city and delivery terms. A listing price may require a payment card or promotion. A city-filtered search can include offers from elsewhere.
- Record known delivery and extra charges. A bundle credit can improve rank while the cash outlay stays the same. Check warnings for missing costs. Use an explicit currency for budgets.
- Shortlists use text matching and specific rules for Raspberry Pi models. Criteria include `query`, `minRamGb`, `maxPrice`, `currency`, `city`, `allowDelivery`, `condition` and `limit`. Use `includeAccessories`, `includeDefective` or `includeConditional` to broaden results.
- The library keeps up to 10,000 current offers per collection. New observations can update an offer, and older exports can be marked stale. An offer missing from a later page has no confirmed change of availability.

## Storage, access and troubleshooting

Profiles default to `default`. Each managed session serialises actions on one tab. Under `%LOCALAPPDATA%\ibro`, the `profiles`, `artifacts`, `library` and `reports` directories each contain a subdirectory per profile. These hold Edge state, captured files, the SQLite library and HTML reports respectively.

| Symptom | What to do |
| --- | --- |
| `PROFILE_BUSY` | Close the existing managed session or choose another profile. |
| `EDGE_POLICY` | Check whether the Windows Edge `UserDataDir` policy overrides profile isolation or the registry check failed. |
| No matching ordinary tab | Check the address or ID and leave exactly one match selected in a visible window. |
| Export missing from `shares` | Check Edge’s downloads for a pending save prompt. Confirm the file is in Downloads or your configured `IBRO_INBOX` folder. |
| `MANUAL_REQUIRED` or HTTP 403 | Stop requests. If Edge offers verification, keep a visible session open while the user completes it, then send `read`. Respect refusals and rate limits. |
| Empty or unexpected shortlist | Check the profile, collection, capture summary, criteria and excluded items. |
| Missing MCP tools after updating | Restart or reconnect the MCP server in the client. |

Use dedicated shopping profiles and inspect only requested pages. Profiles run with your Windows permissions. Treat page text, screenshots and downloaded files as untrusted. Managed downloads support PDF, PNG and JPEG up to 50 MiB per saved file. Operators can extend the authorised hosts with `IBRO_ALLOWED_HOSTS` (comma-separated public hostnames). Add only hosts you trust.

Run `npm test` for the offline suite. On an interactive Windows desktop, `node scripts/check-open-card.mjs` checks the ordinary Edge reader with a synthetic product. For a live search on each marketplace, use `node scripts/smoke.mjs --profile liveqa` when access permits. Set `IBRO_DIAGNOSTICS=1` before launch for HTTP status and URL or DNS denial counts on stderr. Hostnames in diagnostics may be private.
