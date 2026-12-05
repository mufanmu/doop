# Local project backups

From Home, open the canvas tile’s **…** menu and choose **Download project backup**. Keep the `.doop-backup` file somewhere you can reach from the receiving device. From Home on that device, choose **Restore project backup**, select the file, review its contents, and restore. Doop opens the restored canvas when it finishes.

A project backup contains one editable personal canvas. It preserves pages, artboards, element and component IDs, instance overrides, tokens and modes, prototype links, artboard and component versions, comments, Memory, and original project media. The backup records the file sizes and SHA‑256 checksums. Use the developer handoff and export tools when sharing previews or implementation material.

Doop checks the file and installs its data and media before opening the new canvas. If Doop already has the project ID, use a separate fresh data folder. This keeps an existing canvas and its changes available. Incomplete agent work is paused in the restored history so it does not start on the receiving device. Ownership goes to the person restoring the project. Accounts, sessions, sharing permissions, external connections, and credentials stay in their original installation.

For uploaded fonts, confirm that you have permission to copy the font files. The manifest records the included faces and license information found in their files. System fonts depend on the receiving device’s installed fonts and the design’s CSS fallbacks. Review **linked resources** before restoring offline. Import linked images into the canvas to include their originals in a later backup. If an image already stored by Doop is missing or belongs to a different project, add its original to the current canvas before downloading again.

## Local availability

The feature is available when a Doop instance binds to loopback and uses embedded PGlite. Set `HOST=127.0.0.1` for a loopback self-host or use the personal desktop’s local server. The signed-in self-host uses its normal account. The personal desktop supplies its local owner through the same authenticated API. Restoration requires the local disk asset store. A loopback instance that already stores assets in a bucket can export through its configured store.

## Integration details

- The Home entries use `GET /api/project-backups` for capabilities, `POST /api/project-backups/:id/download` to download, and `POST /api/project-backups/restore` to restore the binary file.
- Version 1 starts with `DOOP-PROJECT-BACKUP\n`, a four-byte big-endian manifest length, and the manifest’s 32-byte SHA‑256 digest. UTF‑8 JSON follows, then the original file bytes in manifest order. Each payload has a path, length and SHA‑256. The limit is 128 MiB per backup.
- The persisted project uses portable URLs for Doop-hosted media. On restore, the local media URLs use the receiving installation’s origin. The canonical content hashes can be compared across installations for a project with settled edits and no running agent work.
- Media files are staged and installed without overwriting an existing file. The project becomes visible after the database transaction commits. If a process stops between media installation and commit, retrying can reuse byte-identical files.
