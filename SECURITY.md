# Security Policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's private vulnerability reporting: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue.

Include what you found, the steps to reproduce it, the affected endpoint or file, and the impact you expect. You will get an acknowledgement, and a fix will be prioritized by severity.

## Supported versions

Only the latest commit on `main` receives security fixes.

## Scope

In scope: the backend API and worker, the frontend application, webhook endpoints, and the deployment manifests in this repository.

Out of scope: third-party services the platform integrates with (Meta, Shopify, payment providers), and findings that need a compromised account or device.

## Security model

How authentication, authorization, tenant isolation, encryption and webhook verification work is documented in [docs/SECURITY.md](docs/SECURITY.md).
