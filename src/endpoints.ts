/** Public discovery URLs are operator configuration, never request headers. */
export function publicOrigin(value: string | undefined, fallback: string): string {
  const url = new URL(value || fallback);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('MCP public endpoints must be HTTPS origins without credentials, paths or queries');
  }
  return url.origin;
}

export const RESOURCE_ORIGIN = publicOrigin(process.env.MCP_PUBLIC_ORIGIN, 'https://mcp.dailey.cloud');
export const AUTH_ORIGIN = publicOrigin(process.env.MCP_AUTH_ORIGIN, 'https://core.dailey.cloud');
export const DASHBOARD_ORIGIN = publicOrigin(process.env.MCP_DASHBOARD_ORIGIN, 'https://os.dailey.cloud');
