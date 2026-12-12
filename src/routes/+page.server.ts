import { getBuildMeta } from "$lib/server/build-meta";

export const load = () => ({ meta: getBuildMeta() });
