import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { scopedStorageKey } from "@/lib/user-scope";

// 画布级模型习惯只存在本机：按「用户作用域 + 画布 + 生成模式」记住上次选用模型。
// 不写入画布文档，避免参与云端同步、内容哈希和历史版本。
export type CanvasModelMemoryMode = "text" | "image" | "video" | "audio";

type CanvasModelMemoryEntry = Partial<Record<CanvasModelMemoryMode, string>>;
type CanvasModelMemory = Record<string, CanvasModelMemoryEntry>;

const STORAGE_KEY = "yingce:canvas-model-memory";

function readMemory(): CanvasModelMemory {
    if (typeof window === "undefined") return {};
    try {
        const parsed: unknown = JSON.parse(window.localStorage.getItem(scopedStorageKey(STORAGE_KEY)) || "{}");
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as CanvasModelMemory) : {};
    } catch {
        return {};
    }
}

export function rememberedCanvasModel(canvasId: string | undefined, mode: CanvasModelMemoryMode): string | undefined {
    if (!canvasId) return undefined;
    const value = readMemory()[canvasId]?.[mode];
    return typeof value === "string" && value ? value : undefined;
}

export function rememberCanvasModel(canvasId: string | undefined, mode: CanvasModelMemoryMode, model: string) {
    if (!canvasId || !model || typeof window === "undefined") return;
    const memory = readMemory();
    const next = { ...memory, [canvasId]: { ...(memory[canvasId] || {}), [mode]: model } };
    try {
        window.localStorage.setItem(scopedStorageKey(STORAGE_KEY), JSON.stringify(next));
    } catch {
        // 记忆失败不影响生成主流程。
    }
}

/** 节点实际使用的生成模式；Config 节点以当前选择的 mode 为准。 */
export function canvasNodeModelMode(node: Pick<CanvasNodeData, "type" | "metadata">): CanvasModelMemoryMode {
    const configured = node.metadata?.generationMode;
    if (configured === "text" || configured === "image" || configured === "video" || configured === "audio") return configured;
    if (node.type === CanvasNodeType.Text || node.type === CanvasNodeType.Skill) return "text";
    if (node.type === CanvasNodeType.Video) return "video";
    if (node.type === CanvasNodeType.Audio) return "audio";
    return "image";
}
