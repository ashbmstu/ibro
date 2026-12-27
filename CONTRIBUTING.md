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

For a bug fix, add a regression test under `test/` using synthetic data. In your pull request, describe the change and how you tested it. Include `package-lock.json` when changing dependencies.
