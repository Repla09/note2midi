declare module "cloudflare:workers" {
  export const env: Record<string, never>;
}

interface Fetcher {
  fetch(request: Request): Promise<Response>;
}
