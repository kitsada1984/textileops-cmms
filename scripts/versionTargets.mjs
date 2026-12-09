// Pure helpers for the release version bumper so the target files can be
// tested without running the script's filesystem side effects.
export const MANUAL_VERSION_PATTERN = /v(?:--patch|\d+\.\d+\.\d+) \(Latest Enterprise Build\)/

export function syncManualVersion(html, versionWithV) {
  if (typeof html !== 'string' || !MANUAL_VERSION_PATTERN.test(html)) {
    return { html, updated: false }
  }
  return {
    html: html.replace(
      MANUAL_VERSION_PATTERN,
      `${versionWithV} (Latest Enterprise Build)`
    ),
    updated: true,
  }
}
