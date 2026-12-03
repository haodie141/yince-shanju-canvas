import { sha256 } from "@noble/hashes/sha256";

/**
 * SHA-256 十六进制摘要。`crypto.subtle` 只在安全上下文（HTTPS / localhost）暴露，
 * HTTP 内网部署下为 undefined；这里退回纯 JS 实现，两条路径的输出完全一致。
 */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
    const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
    const subtle = globalThis.crypto?.subtle;
    const digest = subtle ? new Uint8Array(await subtle.digest("SHA-256", bytes as BufferSource)) : sha256(bytes);
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
