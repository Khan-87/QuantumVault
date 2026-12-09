# QuantumVault: Project Description and Functionality

## Project overview

QuantumVault is a web-based cloud storage project for uploading, organizing, accessing, and sharing files. It combines a familiar drive-style interface with client-side encryption and post-quantum cryptography. The project is intended to explore how a practical storage application can protect file contents while providing everyday features such as folders, search, previews, and sharing.

The main audience is people who want a straightforward place to manage files. The technical design also serves the project's research and development goals around encrypted storage and post-quantum key protection.

**Project site:** https://quantumvault0.netlify.app/
**Repository:** https://github.com/Khan-87/QuantumVault

The descriptions below reflect the project code and ongoing work as of December 2026. Features present locally may not yet be deployed to the public site. The live configuration and feature availability should be verified before making public claims.

## User experience

The application uses a drive-style dashboard. Users can navigate through their files and folders, switch between list and grid views, and use dark or light themes. The interface aims to keep cryptographic operations in the background so that routine actions are easy to understand.

The project includes or has local implementations for:

- **Accounts:** Sign up and sign in using an email address and password; change a password while signed in.
- **File uploads:** Upload files and folders, including drag-and-drop uploads. The current client supports individual files up to 200 MB.
- **File management:** View, rename, move, download, and delete files; use a trash area and restore items.
- **Folders:** Create and organize folders and subfolders, move files between folders, and view folder sizes.
- **Browsing:** Use Home, My Files, Recent, Starred, and Shared views. Search for files and folders, sort by modified date, and choose a list or grid layout.
- **File previews:** Open supported files such as images, PDFs, and text files in the application. Preview availability depends on the file type and browser.
- **Favorites and details:** Star files and folders and view available file or folder details.
- **Storage overview:** See an overview of storage usage and file types on the dashboard.
- **Account settings:** Access a profile/settings area and password-change controls.

Actual behavior depends on the deployed frontend and backend versions. Some features and recent interface changes exist only in the local working copy until they are reviewed and deployed.

## Sharing and collaboration

QuantumVault includes a file-sharing approach in which an owner can grant another registered user access using the email address associated with their account. The application has controls and backend operations for reviewing or revoking access and setting expiry where supported. The project also contains folder-sharing functionality and work toward sharing files added to a folder later.

**Shared-folder editing is not included.** Sharing is intended for accessing and downloading files; recipients cannot edit the owner’s files through the sharing interface.

Public-link sharing for people without an account has been discussed but is deferred; it is not a completed feature. Access revocation and expiry can prevent future authorized access, but they cannot make a recipient forget keys or files they have already obtained.

## Security and cryptography

QuantumVault's design performs file encryption in the user's browser before the encrypted data is uploaded. It uses a hybrid approach:

1. A random data-encryption key is generated for a file.
2. The file is encrypted using AES-256-GCM, and file metadata is encrypted separately.
3. ML-KEM-768, a post-quantum key-encapsulation mechanism, helps protect the file key for an account or an authorized recipient. HKDF and AES key wrapping are used in the key-protection process.
4. The backend stores encrypted file content and encrypted metadata. The browser uses the appropriate private key and file key to read the content.

The account's private key is backed up in encrypted form. The password helps unlock the account's key material; losing the password may prevent recovery of encrypted data. The project also encrypts the user's folder organization snapshot before syncing it to the backend.

This is a research and development project, not a guarantee of absolute security or proof that the application is quantum-proof. Metadata such as file sizes, timing, file counts, and access patterns can remain visible to service operators. The security of browser-delivered code, the handling and authenticity of public keys, and the sharing design require careful review. The project should not claim an independent security audit or certification without evidence.

## Technology and architecture

| Component | Role |
| --- | --- |
| Next.js, React, TypeScript | Web interface and client-side application logic |
| Browser cryptography and post-quantum library | Client-side file, metadata, and key protection |
| Netlify | Hosts the deployed frontend |
| Amazon API Gateway | Exposes backend API endpoints |
| AWS Lambda | Runs authentication, file, sharing, and other backend operations |
| Amazon S3 | Stores encrypted file objects |
| Amazon DynamoDB | Stores account records, encrypted metadata, sharing information, and application state |
| AWS CDK and CloudFormation | Define and deploy the AWS infrastructure |
| AWS Secrets Manager | Stores backend secrets used by the application |

The configured project region is **US East (N. Virginia), `us-east-1`**. The frontend is configured with the relevant backend API URL; deploying a frontend change alone does not automatically deploy backend changes.

## Typical file flow

1. A user signs in and unlocks their account key material in the browser.
2. The user selects a file and chooses where to put it.
3. The browser encrypts the file and associated metadata, then requests an upload location from the backend.
4. The encrypted content is uploaded to S3 and the backend records the file's status and metadata.
5. When the user previews or downloads the file, the browser retrieves the encrypted content and decrypts it using the appropriate key.

For supported sharing, a file key can be wrapped for another registered user's public key so that the recipient can use their own private key to access the file. Sharing and key distribution require continued validation.

## Current development status

- The local project includes ongoing work to make interrupted uploads and deletions recoverable and protect file organization.
- An isolated AWS service test passed for selected upload confirmation, version-pinned download, concurrent deletion, and late-upload recovery scenarios. Deployed Lambda permissions, scheduled cleanup, and browser behavior still require verification.
- The isolated AWS test deployment failed because the account's Lambda concurrency quota was too low. A quota increase was requested and its approval was pending at the last update.
- Collaborative shared-folder editing and its migration are no longer part of the current scope.
- Local modifications have not necessarily been pushed to GitHub or deployed to Netlify and AWS.

## Repository structure

- `QuantumVault-Frontend-v1/` — Next.js frontend and browser-side encryption code.
- `backend/` — AWS Lambda handlers, API and infrastructure definitions, and backend tests.
- `docs/` — Project notes, migration analysis, and upload/deletion recovery documentation.
- `netlify.toml` — Frontend build and hosting configuration.

This document is an overview of the project and its intended functionality. Consult the current code, deployment configuration, and test results for the latest implementation status.
