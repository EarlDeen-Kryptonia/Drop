# Contributing to Drop

Thank you for your interest in contributing to Drop.

Drop is an actively developed ride-hailing and mobility project with a Laravel backend/administration interface and a unified Flutter application for passenger and driver experiences.

## Before you start

- Check the existing issues and documentation to avoid duplicating work.
- For significant changes, open an issue or discussion first so the proposed direction can be reviewed.
- Work only with code, assets and data that you are authorised to contribute.
- Do not commit credentials, private keys, signing files, production data, personal information or populated environment files.

## Issues

When reporting a bug, include:

- A clear summary of the problem.
- The affected component (`backend-admin/` or `apps/drop/`).
- Steps to reproduce the issue.
- Expected and actual behaviour.
- Relevant environment and version information.
- Sanitised logs or screenshots, where useful.

Do not publish secrets, tokens, personal data or details of an unpatched security vulnerability.

## Pull requests

1. Keep each pull request focused on one logical change.
2. Explain the problem and why the proposed change is appropriate.
3. Identify the affected component and any API, database, configuration or user-facing impact.
4. Follow the existing code style and architecture in the component being changed.
5. Update relevant documentation when behaviour, setup or configuration changes.
6. Run the checks and builds available for the affected component, and report the exact commands and results.
7. Include screenshots or a short recording for material UI changes when practical.
8. Disclose any new dependency and its licence.
9. Confirm that you have the right to submit all code and assets in the contribution.

Do not claim that tests passed unless you actually ran them. If a check could not be run, explain why.

## Scope and compatibility

- Avoid unrelated refactoring in feature or bug-fix pull requests.
- Preserve the unified-app architecture: passenger and driver experiences belong to the same Drop app.
- Do not introduce breaking API or database changes without documenting migration and compatibility implications.
- Never commit real production credentials or configuration.

## Security reports

Please do not report exploitable vulnerabilities in public issues. Send a private report to the repository maintainer with enough information to reproduce and assess the issue safely. Avoid accessing, changing or exposing other people's data while investigating.

## Licensing

By submitting a contribution, you agree that your contribution may be distributed under the repository's MIT License, unless a different written arrangement is agreed with the project maintainers.

You retain ownership of your contribution. You must have the legal right to submit it and must identify third-party code, assets or dependencies with separate licensing terms. The repository's MIT License does not change the licences of third-party materials.

## Review

Maintainers may ask for clarification, changes or additional validation before merging a pull request. Submitting a contribution does not guarantee that it will be accepted or included in a release.
