# QuantumVault — project description

Last reviewed: 14 December 2026. This document describes the local source code. GitHub, Netlify, and AWS can be at different revisions; check each deployment before assuming a local change is live.

## Overview

QuantumVault is a personal and thesis project for storing and sharing files. Its web interface encrypts file contents in the browser before upload. The frontend is built with Next.js, React, TypeScript, and Tailwind CSS. The backend uses AWS Lambda, API Gateway, DynamoDB, and S3, with infrastructure defined using AWS CDK. Netlify hosts the static frontend.

## Features

- Account registration, sign-in, email verification, password changes, and recovery-key flows.
- Optional email and authenticator-app verification at sign-in; either or both methods can be enabled.
- File upload, download, preview, organization into folders, sorting, starring, trash, and sharing.
- Account settings and an account-deletion flow.
- Public landing pages, articles, FAQ, privacy policy, and a downloadable user manual.
- Storage-plan screens are a user interface; payment and plan upgrades are not implemented by those screens.

The local frontend specifies a 200 MiB maximum file size and a 5 GiB account storage limit. Backend enforcement and deployed behavior should be checked when changing or reporting these limits. Pricing screens do not by themselves change the storage quota.

## How data is protected

The browser generates a fresh AES-GCM data key for each file. It uses ML-KEM-768, HKDF-SHA256, and AES key wrap to protect that key for a recipient. Argon2id and HKDF derive account-related keys from the password, and an encrypted private-key backup supports access across sessions. A recovery-key flow is present in the local source. File data is encrypted before it is sent to S3; the backend stores account records, access grants, and other metadata in DynamoDB.

Encryption does not hide all metadata: account information, file sizes, timing, access patterns, and some service-side records may be visible to the operator or service providers. The integrity of the delivered frontend and the authenticity of recipient public keys are also important. No independent security certification or audit is established by this document.

The current local session implementation keeps the unlocked private key and bearer token in memory and clears a legacy session-storage entry. A page reload requires a new sign-in. See `QuantumVault-Frontend-v1/lib/crypto.ts`, `session-keys.ts`, and `persisted-session.ts` for implementation details.

## Project structure

- `QuantumVault-Frontend-v1/app/` — application entry and public routes, including articles, FAQ, How It Works, and privacy policy.
- `QuantumVault-Frontend-v1/components/` — interface components for the landing page, dashboard, files, sharing, and settings.
- `QuantumVault-Frontend-v1/lib/` — browser-side encryption, API calls, session handling, and file and folder state.
- `QuantumVault-Frontend-v1/public/` — public assets and the user manual.
- `backend/lambdas/` — handlers and supporting code for authentication, verification, file operations, sharing, and account deletion.
- `backend/lib/backend-stack.ts` and `backend/bin/backend.ts` — AWS infrastructure and its CDK entry point.
- `netlify.toml` — frontend build and browser security-header configuration.
- `artifacts/` — local historical release packages; these are not the source of truth for the current deployment.

Previous project notes and handoffs were moved outside the repository to the `QuantumVault Docs` folder in Documents. They may describe older states and should be checked against the source before use. The project test files were removed from the local tree at the owner's request; historical test results do not prove the current release is safe.

## Run locally

Install dependencies separately for the frontend and backend using their npm lockfiles:

```bash
cd QuantumVault-Frontend-v1
npm ci
npm run dev
```

Configure the API URL for the intended environment; see `.env.example` and `next.config.mjs`. Local preview may be configured to use the live AWS backend, in which case uploads, account actions, and deletions affect real data.

```bash
cd backend
npm ci
npx tsc --noEmit
```

The frontend production build is `npm run build`. It creates a static export in `out/`. Dependency folders and generated build output can be recreated and need not be included when sharing the source.

## Deployment

The configured GitHub repository is `https://github.com/Khan-87/QuantumVault`. The last known Netlify site is `https://quantumvault0.netlify.app/`. The last known AWS stack is `QuantumVaultFresh` in `us-east-1`, with API `https://g0d5ca251b.execute-api.us-east-1.amazonaws.com/prod/`.

The local branch contains changes that have not all been reconciled with GitHub or production. A focused sign-in update was previously deployed to AWS, but that does not establish that the complete local backend is deployed. Before releasing, inspect the exact Git changes, Netlify build and deployment status, and a current CloudFormation change set or CDK diff. Do not deploy the full local stack without reviewing resource, permission, and replacement changes. A GitHub push alone does not confirm a successful Netlify or AWS deployment.

Gmail SMTP via Nodemailer is used for verification email. Credentials belong in the configured AWS secret or parameter service, not in source files or documentation. Never commit passwords, tokens, private keys, or verification codes.
