import { spawn } from "node:child_process";

export function openExternalUrl(url: string, onError?: (message: string) => void): void {
  const command = process.platform === "win32" ? "rundll32.exe" : process.platform === "darwin" ? "open" : "xdg-open";
  const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
  const child = spawn(command, args, { stdio: "ignore", windowsHide: true });
  child.on("error", () => {
    onError?.("Не удалось открыть браузер");
  });
  child.unref();
}
