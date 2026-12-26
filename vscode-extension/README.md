# Aether Intent Tracker for VS Code

Connects VS Code directly to your local or deployed **Aether** project so file creates, saves, diffs, deletes, and renames are tracked live and mapped to approved requirements.

## How it works

1. Click the **Aether** icon in the VS Code Activity Bar (left sidebar).
2. Click **Sign in to Aether** once (token is stored securely in VS Code `SecretStorage`).
3. Open any folder whose Git remote matches a connected Aether GitHub repository — Aether auto-links and starts tracking automatically!
4. Edit and save any source file to see live diffs and mapped requirements (`REQ-xxx`) inside both VS Code and the Aether dashboard (`PHASE 4 · Live Activity`).

Secrets and build folders (`.env*`, `*.pem`, `secrets/`, `node_modules/`, `.next/`, `.git/`) are automatically ignored.
