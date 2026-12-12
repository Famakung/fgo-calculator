import type { Handle } from "@sveltejs/kit/hooks";
import { getBuildMeta } from "$lib/server/build-meta";

/**
 * Prerendered pages are static, so the build-id / data-version / changelog
 * timestamps are baked into <html> here rather than fetched at runtime.
 */
export const handle: Handle = async ({ event, resolve }) => {
  const meta = getBuildMeta();
  return resolve(event, {
    transformPageChunk: ({ html }) =>
      html
        .replace("%fgo.buildId%", meta.buildId)
        .replace("%fgo.dataVersion%", meta.dataVersion)
        .replace("%fgo.changelogTs%", meta.changelogTs),
  });
};
