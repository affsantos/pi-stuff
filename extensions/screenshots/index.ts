/**
 * Screenshots Extension — browse, capture, and attach screenshots to prompts.
 *
 * Commands:
 *   /ss            Open the screenshot picker
 *   /ss-clear      Clear all staged screenshots
 *   /ss-capture    Take a screenshot (macOS only) and auto-stage it
 *
 *
 * Picker keys:
 *   ↑/↓            Navigate
 *   Enter          Select/deselect screenshot
 *   x              Clear all staged
 *   o              Open in system viewer
 *   Esc            Close picker
 */

import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";
import {
	Key,
	matchesKey,
	truncateToWidth,
	visibleWidth,
} from "@mariozechner/pi-tui";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ScreenshotFile {
	path: string;
	name: string;
	mtime: Date;
	size: number;
}

interface StagedImage {
	path: string;
	data: string;
	mimeType: string;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const MAX_RECENT = 50;
const LIST_VISIBLE = 8;
const IS_MAC = process.platform === "darwin";

// ---------------------------------------------------------------------------
// Helpers — file system
// ---------------------------------------------------------------------------

function getScreenshotDir(): string {
	const settingsPath = join(homedir(), ".pi", "agent", "settings.json");
	if (existsSync(settingsPath)) {
		try {
			const settings = JSON.parse(readFileSync(settingsPath, "utf-8"));
			const dir = settings?.["pi-screenshots"]?.dir;
			if (typeof dir === "string") {
				const expanded = dir.startsWith("~/") ? join(homedir(), dir.slice(2)) : dir;
				if (existsSync(expanded)) return expanded;
			}
		} catch { /* ignore */ }
	}

	if (process.env.PI_SCREENSHOTS_DIR && existsSync(process.env.PI_SCREENSHOTS_DIR)) {
		return process.env.PI_SCREENSHOTS_DIR;
	}

	if (IS_MAC) {
		try {
			const loc = execSync("defaults read com.apple.screencapture location 2>/dev/null", {
				encoding: "utf-8",
			}).trim();
			if (loc && existsSync(loc)) return loc;
		} catch { /* ignore */ }
		return join(homedir(), "Desktop");
	}

	for (const d of ["Pictures/Screenshots", "Pictures", "Screenshots", "Desktop"]) {
		const full = join(homedir(), d);
		if (existsSync(full)) return full;
	}
	return join(homedir(), "Desktop");
}

function scanImages(dir: string): ScreenshotFile[] {
	if (!existsSync(dir)) return [];
	const files: ScreenshotFile[] = [];
	try {
		for (const name of readdirSync(dir)) {
			const ext = name.slice(name.lastIndexOf(".")).toLowerCase();
			if (!IMAGE_EXTENSIONS.has(ext)) continue;
			const full = join(dir, name);
			try {
				const st = statSync(full);
				if (!st.isFile()) continue;
				files.push({ path: full, name, mtime: st.mtime, size: st.size });
			} catch { /* skip */ }
		}
	} catch { /* dir unreadable */ }
	files.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
	return files.slice(0, MAX_RECENT);
}

// ---------------------------------------------------------------------------
// Helpers — images
// ---------------------------------------------------------------------------

function mimeFromPath(p: string): string {
	const ext = p.slice(p.lastIndexOf(".")).toLowerCase();
	if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
	if (ext === ".webp") return "image/webp";
	return "image/png";
}

function loadBase64(path: string): { data: string; mimeType: string } | null {
	try {
		return { data: readFileSync(path).toString("base64"), mimeType: mimeFromPath(path) };
	} catch { return null; }
}

// ---------------------------------------------------------------------------
// Helpers — formatting
// ---------------------------------------------------------------------------

function relTime(date: Date): string {
	const diff = Date.now() - date.getTime();
	const m = Math.floor(diff / 60_000);
	const h = Math.floor(m / 60);
	const d = Math.floor(h / 24);
	if (d > 1) return `${d}d ago`;
	if (d === 1) return "yesterday";
	if (h > 0) return `${h}h ago`;
	if (m > 0) return `${m}m ago`;
	return "just now";
}

function fmtSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fmtTime(date: Date): string {
	return date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function fmtDate(date: Date): string {
	return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// ---------------------------------------------------------------------------
// Extension
// ---------------------------------------------------------------------------

export default function screenshotsExtension(pi: ExtensionAPI) {
	let staged: StagedImage[] = [];

	// ------ input hook: attach staged images on send ------
	pi.on("input", (event, ctx) => {
		if (staged.length === 0) return { action: "continue" as const };

		const images = staged.map((s) => ({
			type: "image" as const,
			data: s.data,
			mimeType: s.mimeType,
		}));
		staged = [];
		updateWidget(ctx);

		return {
			action: "transform" as const,
			text: event.text,
			images: [...(event.images || []), ...images],
		};
	});

	// ------ widget ------
	function updateWidget(ctx: ExtensionContext) {
		if (staged.length > 0) {
			const n = staged.length;
			ctx.ui.setWidget("ss-staged", [`📷 ${n} screenshot${n > 1 ? "s" : ""} staged`], {
				placement: "belowEditor",
			});
		} else {
			ctx.ui.setWidget("ss-staged", undefined);
		}
	}

	// ------ capture (macOS) ------
	async function captureScreenshot(ctx: ExtensionContext): Promise<void> {
		if (!IS_MAC) {
			ctx.ui.notify("Screenshot capture is only supported on macOS", "warning");
			return;
		}

		const dir = getScreenshotDir();
		const ts = new Date().toISOString().replace(/[:.]/g, "-");
		const file = join(dir, `Screenshot ${ts}.png`);

		try {
			execSync(`screencapture -i -o "${file}"`, { timeout: 30_000 });
		} catch {
			ctx.ui.notify("Screenshot cancelled", "info");
			return;
		}

		if (!existsSync(file)) {
			ctx.ui.notify("Screenshot cancelled", "info");
			return;
		}

		const img = loadBase64(file);
		if (!img) {
			ctx.ui.notify("Failed to read screenshot", "error");
			return;
		}

		staged.push({ path: file, ...img });
		updateWidget(ctx);
		ctx.ui.notify("Screenshot captured and staged. Type your message and send.", "info");
	}

	// ------ picker ------
	async function showPicker(ctx: ExtensionContext): Promise<void> {
		const dir = getScreenshotDir();
		let files = scanImages(dir);

		if (files.length === 0) {
			ctx.ui.notify(`No images found in ${dir}`, "warning");
			return;
		}

		const stagedAtOpen = new Set(staged.map((s) => s.path));

		function isStagedPath(p: string): boolean {
			return staged.some((s) => s.path === p);
		}

		// Total output: exactly 11 lines every render.
		// 1 border + 1 header + 8 list rows + 1 footer + 1 border = 12
		const TOTAL_LINES = 2 + LIST_VISIBLE + 2;

		const result = await ctx.ui.custom<"confirm" | null>((tui, theme, _kb, done) => {
			let cursor = 0;
			let scroll = 0;
			function clampCursor() {
				if (files.length === 0) return;
				if (cursor >= files.length) cursor = files.length - 1;
				if (cursor < 0) cursor = 0;
				if (cursor < scroll) scroll = cursor;
				if (cursor >= scroll + LIST_VISIBLE) scroll = cursor - LIST_VISIBLE + 1;
			}

			return {
				render(width: number): string[] {
					const lines: string[] = [];
					const hr = theme.fg("accent", "─".repeat(width));

					// --- top border ---
					lines.push(hr);

					// --- header ---
					const countInfo = files.length > LIST_VISIBLE
						? theme.fg("dim", ` (${cursor + 1}/${files.length})`)
						: "";
					const dirShort = dir.replace(homedir(), "~");
					const dirHint = dirShort.length > 25 ? "…" + dirShort.slice(-24) : dirShort;
					lines.push(truncateToWidth(
						" " + theme.fg("accent", theme.bold("Screenshots")) + countInfo +
						"  " + theme.fg("dim", dirHint),
						width,
					));
					// --- selected file name ---
					const sel = files[cursor];
					lines.push(truncateToWidth(
						" " + theme.fg("dim", sel ? sel.name : ""),
						width,
					));

					// --- list rows (always exactly LIST_VISIBLE lines) ---
					for (let i = 0; i < LIST_VISIBLE; i++) {
						const idx = scroll + i;
						if (idx >= files.length) {
							lines.push("");
							continue;
						}

						const f = files[idx];
						const isStaged = isStagedPath(f.path);
						const isCur = idx === cursor;
						const ptr = isCur ? "▸" : " ";
						const check = isStaged ? "✓" : "○";

						const rel = relTime(f.mtime);
						const size = fmtSize(f.size);
						const meta = `${rel}  ${size}`;
						const nameSpace = width - 7 - visibleWidth(meta) - 2;
						const shortName = f.name.length > nameSpace
							? f.name.slice(0, nameSpace - 1) + "…"
							: f.name;

						const left = ` ${ptr} ${check} ${shortName}`;
						const gap = width - visibleWidth(left) - visibleWidth(meta) - 1;
						const row = gap > 0
							? left + " ".repeat(gap) + meta
							: truncateToWidth(left, width);

						let styled: string;
						if (isStaged) styled = theme.fg("success", row);
						else if (isCur) styled = theme.fg("accent", row);
						else styled = theme.fg("text", row);

						lines.push(truncateToWidth(styled, width));
					}

					// --- footer ---
					const n = staged.length;
					if (n > 0) {
						lines.push(truncateToWidth(
							" " + theme.fg("success", `✓ ${n} staged`) +
							theme.fg("dim", " │ ↵ toggle • x clear all • o open • esc done"),
							width,
						));
					} else {
						lines.push(truncateToWidth(
							" " + theme.fg("dim", "↵ select • o open • esc done"),
							width,
						));
					}

					// --- bottom border ---
					lines.push(hr);

					return lines;
				},

				invalidate() {},

				handleInput(data: string) {
					if (matchesKey(data, Key.up)) {
						if (cursor > 0) { cursor--; clampCursor(); tui.requestRender(); }
					} else if (matchesKey(data, Key.down)) {
						if (cursor < files.length - 1) { cursor++; clampCursor(); tui.requestRender(); }
					} else if (matchesKey(data, Key.enter)) {
						// Toggle: stage if not staged, unstage if already staged
						const f = files[cursor];
						if (!f) return;
						if (isStagedPath(f.path)) {
							staged = staged.filter((s) => s.path !== f.path);
						} else {
							const img = loadBase64(f.path);
							if (img) staged.push({ path: f.path, ...img });
						}
						tui.requestRender();
					} else if (data === "x" || data === "X") {
						if (staged.length > 0) { staged = []; tui.requestRender(); }
					} else if (data === "o") {
						const f = files[cursor];
						if (f) {
							try {
								if (IS_MAC) execSync(`open "${f.path}"`);
								else execSync(`xdg-open "${f.path}" &`);
							} catch { /* ignore */ }
						}
					} else if (matchesKey(data, Key.escape)) {
						done("confirm");
					}
				},
			};
		});

		if (result === "confirm" && staged.length > 0) {
			const n = staged.length;
			ctx.ui.notify(`${n} screenshot${n > 1 ? "s" : ""} staged. Type your message and send.`, "info");
		}
		updateWidget(ctx);
	}

	// ------ commands ------
	pi.registerShortcut(Key.ctrl("\\"), {
		description: "Browse and stage screenshots (/ss)",
		handler: async (ctx) => { await showPicker(ctx); },
	});

	pi.registerCommand("ss", {
		description: "Browse and stage screenshots",
		handler: async (_args, ctx) => { await showPicker(ctx); },
	});

	pi.registerCommand("ss-clear", {
		description: "Clear all staged screenshots",
		handler: async (_args, ctx) => {
			const n = staged.length;
			staged = [];
			updateWidget(ctx);
			ctx.ui.notify(n > 0 ? `Cleared ${n} staged screenshot${n > 1 ? "s" : ""}` : "Nothing staged", "info");
		},
	});

	pi.registerCommand("ss-capture", {
		description: "Take a screenshot and stage it (macOS)",
		handler: async (_args, ctx) => { await captureScreenshot(ctx); },
	});

}
