# PrimeAI for Astra

PrimeAI gives Astra access to AI chat, web search, and image and video generation through a single plugin.

## Features

- **AI chat (`ai_provider`)** — text models with automatic routing or manual model selection, native vision support (`AiMessage.images` + `acceptsImages`), and direct tool loading (`toolLoading: "all"`).
- **Image generation (`image_provider`)** — serves Astra's built-in `generate_image` tool directly with PNG/JPEG/WEBP bytes and model selection.
- **Web search (`primeai_web_search`)** — search tool for current information.
- **Video generation (`primeai_generate_video`)** — video generation tool returning temporary links.

## Settings

The PrimeAI plugin page lets you sign in with Google, pick chat/image/video models, toggle strict model mode and concise responses, and test server/model availability.

To point the plugin to a custom deployment, create `deployment.json` in the plugin directory:

```json
{
  "serverUrl": "https://<host>/",
  "pluginToken": ""
}
```

## Build

```sh
bun install
bun run typecheck
bun run build
bun run bundle
```

Output: `dwertyfa-prime-ai-<version>-noarch.astraplugin`.
