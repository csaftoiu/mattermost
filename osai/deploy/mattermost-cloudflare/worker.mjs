import { DurableObject } from "cloudflare:workers";
import { routeRequest } from "./route.mjs";

const portNumber = 8065;
const inactivityTimeout = 6 * 60 * 60 * 1000;

export class MattermostContainer extends DurableObject {
  starting;
  ready = false;

  async fetch(request) {
    const container = this.ctx.container;
    if (!this.ready || !container.running) {
      this.starting ??= this.startAndCheck().finally(() => { this.starting = undefined; });
      await this.starting;
    }

    const url = new URL(request.url);
    url.protocol = "http:";
    return container.getTcpPort(portNumber).fetch(new Request(url, request));
  }

  async startAndCheck() {
    this.ready = false;
    const container = this.ctx.container;
    if (!container.running) {
      container.start({
        image: container.images.base,
        instance: "basic",
        enableInternet: true,
        env: {
          OSAI_MM_CONFIG_JSON: this.env.OSAI_MM_CONFIG_JSON,
          ...(this.env.OSAI_MM_POSTGRES_CA_PEM
            ? { OSAI_MM_POSTGRES_CA_PEM: this.env.OSAI_MM_POSTGRES_CA_PEM }
            : {}),
        },
      });
    }
    await container.setInactivityTimeout(inactivityTimeout);

    const upstream = new URL(this.env.OSAI_MM_ORIGIN);
    upstream.protocol = "http:";
    const port = container.getTcpPort(portNumber);
    const deadline = Date.now() + 75_000;
    while (Date.now() < deadline) {
      try {
        const response = await port.fetch(new URL("/api/v4/system/ping", upstream), {
          signal: AbortSignal.timeout(1_000),
        });
        await response.body?.cancel();
        if (response.ok) break;
      } catch {
        // The socket may not be listening during migration and plugin startup.
      }
      await scheduler.wait(250);
    }

    const pluginPaths = [
      "/plugins/org.osaidefense.sso/v2/api/v1/status",
      "/plugins/org.osaidefense.public-reader/",
    ];
    const plugins = await Promise.all(pluginPaths.map((path) => port.fetch(new URL(path, upstream), {
      method: "HEAD",
      signal: AbortSignal.timeout(5_000),
    })));
    if (!plugins.every((response) => response.ok)) {
      throw new Error("Mattermost plugins did not pass startup checks");
    }
    this.ready = true;
  }
}

export default {
  fetch(request, env) {
    return routeRequest(request, env, (upstream) => env.MATTERMOST.getByName("primary").fetch(upstream));
  },
};
