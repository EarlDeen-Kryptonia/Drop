# Drop

**Mobility, made simpler.**

Drop is a ride-hailing and mobility software project developed by Kryptonia. It is organized as a monorepo, bringing together a Laravel backend and administration interface with a Flutter mobile application.

The mobile application is designed as one unified app: passengers can use the passenger experience and switch to driver mode within the same application.

## Project overview

Drop is being developed to support a connected mobility experience, with the mobile client and backend maintained in one repository. The project is under active development; features, integrations and deployment readiness should be assessed against the current implementation rather than assumed from this overview.

## Repository structure

| Path | Component | Technology |
|---|---|---|
| `backend-admin/` | Backend services and administration interface | Laravel / PHP |
| `apps/drop/` | Unified Drop mobile app, including passenger and driver experiences | Flutter |

Some directories may retain legacy names from earlier implementation work. These names do not change the current product identity: **Drop**.

## Development

Development is organized by component:

1. Review the component's own README and configuration before making changes.
2. Install the toolchain and dependency versions specified by that component.
3. Configure local environment variables and service credentials.
4. Use development or test services and credentials; do not point local experiments at production systems.
5. Run the checks and build commands documented by the relevant component.
6. Record meaningful setup, configuration or operational changes in the relevant documentation.

There is no single repository-wide setup command documented here because the Laravel and Flutter components have separate toolchains and configuration requirements.

## Project status

Drop is an actively developed software project. Repository presence, a successful local build, or a demonstrated screen does not by itself establish that a feature is production-ready. Authentication, authorization, payment flows, location handling, notifications, data protection, reliability and operational procedures require appropriate testing and review before a production deployment.

## Security

- Never commit passwords, API secrets, private keys, signing keys, production database dumps, populated environment files or other confidential material.
- Keep server-side secrets out of Flutter applications and other client-side bundles.
- Use test credentials and non-production services during development.
- Review authentication, authorization, payment integrations, API permissions, location access and personal-data handling before release.
- Report suspected security vulnerabilities privately. See [SECURITY.md](SECURITY.md) if available; otherwise contact the repository maintainer through a private channel rather than publishing exploit details in an issue.

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening an issue or pull request.

Keep changes focused, explain the problem being solved, identify the affected component and state which checks you ran. Do not include secrets, personal data or third-party material unless you have the right to contribute it.

## Licensing and third-party components

The original Drop project files in this repository are made available under the MIT License; see [LICENSE](LICENSE).

This repository also uses third-party packages, libraries, assets and potentially vendored components. Those materials may be governed by their own copyright notices and licences. The MIT licence for Drop does **not** replace, override or relicense third-party materials. Review the licence files and notices distributed with each dependency or asset before redistributing or using it.

## About

Drop is part of the Kryptonia technology portfolio.

