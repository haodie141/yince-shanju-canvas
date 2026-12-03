import { afterEach, expect, test } from "bun:test";
import { canvasNodeModelMode, rememberCanvasModel, rememberedCanvasModel } from "@/lib/canvas/canvas-model-memory";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

const storage = new Map<string, string>();
const originalWindow = (globalThis as { window?: unknown }).window;

function installWindow() {
    Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: {
            localStorage: {
                getItem: (key: string) => storage.get(key) ?? null,
                setItem: (key: string, value: string) => storage.set(key, String(value)),
                removeItem: (key: string) => storage.delete(key),
            },
        },
    });
}

afterEach(() => {
    storage.clear();
    if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
});

test("remembers the last model per canvas and generation mode", () => {
    installWindow();
    rememberCanvasModel("canvas-a", "image", "channel::c");
    rememberCanvasModel("canvas-a", "video", "channel::v");
    expect(rememberedCanvasModel("canvas-a", "image")).toBe("channel::c");
    expect(rememberedCanvasModel("canvas-a", "video")).toBe("channel::v");
    expect(rememberedCanvasModel("canvas-a", "text")).toBeUndefined();
    expect(rememberedCanvasModel("canvas-b", "image")).toBeUndefined();
    rememberCanvasModel("canvas-a", "image", "channel::d");
    expect(rememberedCanvasModel("canvas-a", "image")).toBe("channel::d");
});

test("no window or malformed storage degrades to the global default", () => {
    delete (globalThis as { window?: unknown }).window;
    expect(rememberedCanvasModel("canvas-a", "image")).toBeUndefined();
    installWindow();
    storage.set("yingce:canvas-model-memory:user:guest", "{bad json");
    expect(rememberedCanvasModel("canvas-a", "image")).toBeUndefined();
});

test("derives the remembered mode from the node type and config mode", () => {
    const node = (type: CanvasNodeData["type"], generationMode?: "image" | "video" | "audio" | "text") =>
        ({ type, metadata: generationMode ? { generationMode } : {} }) as Pick<CanvasNodeData, "type" | "metadata">;
    expect(canvasNodeModelMode(node(CanvasNodeType.Image))).toBe("image");
    expect(canvasNodeModelMode(node(CanvasNodeType.Video))).toBe("video");
    expect(canvasNodeModelMode(node(CanvasNodeType.Audio))).toBe("audio");
    expect(canvasNodeModelMode(node(CanvasNodeType.Text))).toBe("text");
    expect(canvasNodeModelMode(node(CanvasNodeType.Config, "video"))).toBe("video");
});
