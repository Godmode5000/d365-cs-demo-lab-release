# Security policy

## Reporting a vulnerability

Please report security problems **privately**. Do not open a public issue or pull request for them.

Use GitHub's private vulnerability reporting: open this repository's **Security** tab and choose **Report a vulnerability** ([direct link](../../security/advisories/new)).

Please include:

- what is affected (file, workflow or document);
- how to reproduce it;
- the impact you expect.

Never include credentials, tenant or environment identifiers, or personal data in a report.

## Scope

This repository is an experimental public preview maintained on a best-effort basis. There is no guaranteed response time, and only the current `main` branch is maintained.

In scope: the code, workflows and documentation in this repository, in particular the guard jobs that refuse live writes in a public repository, and the secret and identifier scanning.

Out of scope:

- vulnerabilities in Microsoft products or services; report those to the [Microsoft Security Response Center](https://msrc.microsoft.com/);
- the configuration of your own copy, demo sandbox or Azure subscription.

The threat model, trust boundaries and accepted residual risks are described in [docs/security.md](docs/security.md).
