import { defineCloudflareConfig } from '@opennextjs/cloudflare';

// Every page here is dynamic (logged-in pages), so no extra cache store is needed.
export default defineCloudflareConfig({});
