# PrimeAI for Astra

PrimeAI gives Astra access to AI chat, web search, and image and video generation through a single plugin.

## Features

- **AI chat (`ai_provider`)** — text models with automatic routing or manual model selection and native vision support (`AiMessage.images` + `acceptsImages`).
- **Image generation (`image_provider`)** — serves Astra's built-in `generate_image` tool directly with PNG/JPEG/WEBP bytes and model selection.
- **Web search (`primeai_web_search`)** — search tool for current information.
- **Video generation (`primeai_generate_video`)** — video generation tool returning temporary links.

## Live (Windows x64)

Start Live from the plugin page with an instruction and the primary screen or active window. Selected JPEG frames and a short history go to the server for analysis. Close sensitive content first. Voice uses Astra's `speak` permission for output; Live sends no audio.

Enable annotations for on-screen guidance. Enabling actions allows scrolling; each click requires separate confirmation. Confirm the highlighted point with Ctrl+Alt+Enter or decline with Ctrl+Alt+Backspace. With voice and mouse control enabled, Live checks final Astra speech events locally only after the spoken prompt, for up to 15 seconds. Say “confirm click” or “cancel” while Astra is listening. The plugin cannot turn the microphone on. Keep voice off around untrusted audio. Pause or stop to end capture, or press Ctrl+Alt+Esc to exit the helper. Live uses separate 5-hour and 7-day token limits.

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

Local bundles use `dwertyfa-prime-ai-<version>-windows-x64.astraplugin` on Windows x64 and `-noarch.astraplugin` elsewhere. Windows x64 bundles require stable Rust and the MSVC C++ build tools. Without Cargo, `build` produces only the JavaScript plugin.

The `v*` workflow builds and attests three bundles. Only `windows-x64` includes `dist/primeai-live.exe`; `linux-x64` and `macos-arm64` retain the standard plugin. To verify the release set locally on Windows x64, install Astra CLI 0.6.3 and Python 3.11+ and run `python scripts/release.py`.

AstraPlugins — a Minice project — https://minice.ai. See [third-party notices](THIRD_PARTY_NOTICES.txt) for OpenPersist, Open Skydive and bundled components.
