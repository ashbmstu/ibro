# Contributing to ibro

Please follow our [community guidelines](CODE_OF_CONDUCT.md). For vulnerabilities, use the [security reporting process](SECURITY.md#report-a-security-concern).

## Report a bug

Include your Windows, Node.js and Edge versions, the ibro commit, and the steps to reproduce the problem. Describe what you expected and what happened. For a marketplace issue, name the site and include the error code if available.

Use fictional offers and a short, redacted error excerpt. Keep browser profiles, screenshots, page exports and shopping histories private. Remove account details, local paths, tokens and URL query strings before posting.

## Run the tests

Install Node.js 24 and Microsoft Edge on Windows. From the repository root in PowerShell, run

```powershell
npm ci --ignore-scripts
npm test
```

The suite opens headless Edge with offline fixtures. It needs no marketplace account. GitHub Actions runs these commands on pull requests and pushes to `main`.

## Check a Windows x64 release

Use PowerShell 7 on Windows with Git, Microsoft Edge and an OpenJS-signed x64 Node.js 24 installation. Run these commands from the repository root for a trusted release tag.

```powershell
./scripts/package-win.ps1 -Revision v0.3.0
./scripts/test-win.ps1 -Zip ./dist/ibro-0.3.0-win-x64.zip
```

The builder reads committed files from the tag, installs production packages from its lockfile and includes the signed runtime and its licence. The smoke test checks the adjacent checksum and executes the archive with system Node.js off PATH. Use only archives you trust. Upload the ZIP and checksum together after testing.

For a bug fix, add a regression test under `test/` using synthetic data. In your pull request, describe the change and how you tested it. Include `package-lock.json` when changing dependencies.
