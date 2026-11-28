# Security policy

## Reporting a vulnerability

Please do not open a public issue for security problems.

Report vulnerabilities privately through GitHub: open the repository's **Security**
tab and choose **Report a vulnerability**. Include the affected component
(frontend, backend or deployment tooling), steps to reproduce, and the impact you
expect.

You can expect an acknowledgement within a few days. Please give a reasonable
amount of time for a fix before any public disclosure.

## Scope

Only the latest commit on `main` is supported. The deployment tooling under
`deploy/` is provided for reference; its rehearsal and automation modules are not
production services.

Never include real API keys, passwords or personal data in a report.
