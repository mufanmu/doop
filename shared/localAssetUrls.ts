/* Loopback URLs and links produced by the hosted Doop instance may be left
 * in a copied design. Reuse the disk asset under the current origin when
 * rendering it. Keep the authored HTML intact in storage. */
const doopAssetUrl =
  /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|doop\.design)(?::\d+)?(\/a\/[A-Za-z0-9_-]{10}\.[a-z0-9]+)(?=[^a-z0-9]|$)/gi

export function rebaseLocalAssetUrls(html: string, origin: string): string {
  return html.replace(doopAssetUrl, (_url, asset: string) => origin + asset)
}
