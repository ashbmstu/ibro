# ibro

**Compare marketplace offers from PowerShell or an MCP agent.** Save listings in a local library, add delivery costs and see how prices change between visits. Use Microsoft Edge for supported sites or supply offers yourself.

[Quick start](#quick-start) · [Marketplace coverage](#marketplace-coverage) · [User guide](docs/guide.md) · [Agent guide](AGENTS.md) · [Security and privacy](SECURITY.md) · [MIT licence](LICENSE)

## Quick start

### Windows x64 portable

[Download ibro 0.5.0 for Windows x64](https://github.com/ashbmstu/ibro/releases/download/v0.5.0/ibro-0.5.0-win-x64.zip) · [SHA-256 checksum](https://github.com/ashbmstu/ibro/releases/download/v0.5.0/ibro-0.5.0-win-x64.zip.sha256)

Extract the entire ZIP into a folder you own. Open PowerShell there and run

```powershell
.\demo.cmd
.\ibro.cmd --help
```

The ZIP includes Node.js and the required packages. The demo prints the path to an HTML comparison. Browser actions require Microsoft Edge. For agent setup, see [portable MCP configuration](docs/guide.md#connect-an-mcp-client). For direct Edge sharing, follow the [local setup guide](docs/guide.md#send-offers-directly-to-a-collection).

### From source (0.5)

Use Windows with [Node.js 24 or later](https://nodejs.org/en/download) and [Git](https://git-scm.com/downloads/win). Run these commands in PowerShell. If you already have a checkout, start in that folder and skip the first two commands.

```powershell
git clone https://github.com/ashbmstu/ibro.git
Set-Location ibro
npm ci --ignore-scripts
npm run demo
```

The [offline demo](scripts/demo.mjs) saves two fictional offers in the `demo` profile and prints a local HTML file path. Open it to see why a **52 USD** offer beats a **49 USD** offer with **8 USD** delivery. The table links each title to its listing and shows known costs alongside the asking price. The demo uses placeholder links and needs no account, API key or marketplace connection.

![Demo report showing the eBay offer at 52 USD delivered and the Amazon offer at 57 USD delivered](docs/shortlist.png)

## Choose a workflow

| I want to… | Start here |
| --- | --- |
| Compare Amazon and eBay prices I already have | [Enter supplied offers](docs/guide.md#compare-supplied-amazon-and-ebay-offers) |
| Read a search I have open in Edge | [Select a tab and use `open_search`](docs/guide.md#read-an-existing-tab) |
| Search in a separate Edge profile | [Run a managed search](docs/guide.md#start-a-managed-search) |
| Share a page or screenshot with an agent | [Install the optional Edge extension](docs/guide.md#share-a-tab-with-the-optional-edge-extension) |
| Save offers as I scroll through Ozon or Avito searches | [Share a tab for 15 minutes](docs/guide.md#send-offers-directly-to-a-collection) |
| Compare several models across marketplaces | [Review captures and compare queries](docs/guide.md#compare-several-models) |
| Combine pages and track price changes | [Save a collection and monitor it](docs/guide.md#keep-offers-across-pages) |
| Connect an AI assistant | [Configure MCP and browse all 19 tools](docs/guide.md#connect-an-mcp-client) |

## Marketplace coverage

**Seven browser readers** support managed searches, selected Edge searches and structured extension exports. All seven also accept supplied offers. Page layouts, location and access checks can affect results. Selected product reading with `open_card` covers Ozon and Avito.

| Marketplace | ID | Marketplace | ID |
| --- | --- | --- | --- |
| Ozon | `ozon` | Wildberries | `wb` |
| AliExpress | `aliexpress` | Yandex Market | `yandex` |
| DNS | `dns` | Citilink | `citilink` |
| Avito | `avito` | | |

**Thirteen more marketplaces accept supplied offers.** Use `collect` or `ibro_collect` with a listing URL, title and observed details. These sites have no built-in live search or automatic price reader. For permitted public pages, the extension can share selected text or a screenshot for review.

| Domain | ID | Domain | ID |
| --- | --- | --- | --- |
| amazon.com | `amazon` | ebay.com | `ebay` |
| walmart.com | `walmart` | etsy.com | `etsy` |
| target.com | `target` | bestbuy.com | `bestbuy` |
| alibaba.com | `alibaba` | temu.com | `temu` |
| shein.com | `shein` | flipkart.com | `flipkart` |
| rakuten.co.jp | `rakuten` | mercadolibre.com.mx | `mercadolibre` |
| shopee.sg | `shopee` | | |

Only the listed domain families are recognised for these additional markets. Prices stay in their original currency. [Check variants, costs and exclusions](docs/guide.md#interpreting-results) before relying on a comparison. Monitoring reads saved observations. Capture fresh offers to update prices.

## Access and privacy

Use ibro only where you have permission. Respect site terms and rate limits. Stop on access denials. If verification is offered, the user completes it in Edge. Browser profiles can retain sign-in sessions. Review exports before sharing them with an agent or model provider. See [what ibro stores and how to remove it](SECURITY.md#where-data-goes).

## Development

Run `npm test` on Windows with [Microsoft Edge](https://www.microsoft.com/edge/download) installed. The suite uses synthetic data, including [comparison checks across 20 markets](test/collect.test.mjs) and [browser fixtures for seven readers](test/engine.test.mjs). These checks do not establish current storefront availability.

[Contributing](CONTRIBUTING.md) · [Report a bug](https://github.com/ashbmstu/ibro/issues/new) · [Report a security concern](SECURITY.md#report-a-security-concern)

Developed independently with [Playwright](https://playwright.dev/) and the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk). [ru-marketplace-mcp](https://github.com/Vladimir-Human/ru-marketplace-mcp) informed the initial research. This project is independent of the marketplaces listed above.
